// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

//! Card terminals that speak SSI's «ECR JSON» protocol
//! (TechDocs/POS_CARD_TERMINAL_SSI.md; «Протокол інтеграції SSI JSON» 1.4.9 of
//! 20.11.2026, ssi.com.ua/downloads). SSI writes the payment application that
//! several Ukrainian acquirers put on their Android terminals — monobank,
//! PUMB's Verifone X990 / Newland 950, Pivdennyi, Ukreximbank, A-Bank's
//! Android terminals — so one command serves them all.
//!
//! The terminal listens on TCP, port 3000 by default. Every message is a frame:
//! `02 66 01` (start, protocol id, protocol version), two bytes of the JSON's
//! length, high byte first, the UTF-8 JSON, and one byte — the XOR of the JSON's
//! bytes (clause 2.1, 6.1). There is no ACK/NAK. After an answer the till waits
//! at least 0.25 s before the next request (clause 1.1).
//!
//! A purchase is not one exchange. The terminal acknowledges `Purchase` at once
//! and does the payment on its own; the till follows it with `GetStatus` until
//! the terminal is idle (`S00`) and then reads the result with `GetLastResult`
//! (clause 3.1). Each purchase carries a `transactionUid` this file makes up,
//! so an answer that is lost can still be found with `GetResultByUid`.
//!
//! Only this file talks to the network, and only to what the cashier typed on
//! «Обладнання»: an IP literal on the local network (`allowed_address`), never
//! a host name. The command is not ACL-gated (TechDocs/
//! POS_MODULE_TAURI_CAPABILITIES.md), so what a script in the webview can ask
//! is a closed list of operations (`TerminalOp`) — a ping, the terminal's
//! model, a PURCHASE, the result of the last purchase — plus an interrupt, and
//! never a void, a refund, cash or any other method that moves money back out.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{ErrorKind, Read, Write};
use std::net::{IpAddr, SocketAddr, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// The protocol's own default (clause 1.1).
pub const DEFAULT_PORT: u16 = 3000;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
const WRITE_TIMEOUT: Duration = Duration::from_secs(5);
/// How long a read blocks before the deadline is looked at again.
const READ_SLICE: Duration = Duration::from_millis(250);
/// «Відповіді від термінала можуть формуватися до 15 секунд» (clause 1.1).
const ANSWER_DEADLINE: Duration = Duration::from_secs(20);
/// A purchase waits for the customer's card, PIN and the bank's host.
const PURCHASE_DEADLINE: Duration = Duration::from_secs(180);
/// How often the till asks the terminal how the purchase is going.
const POLL_EVERY: Duration = Duration::from_millis(1000);
/// The terminal may still say «idle» for a moment after acknowledging a
/// purchase; a result read then would be the previous one.
const IDLE_GRACE: Duration = Duration::from_secs(5);
/// «Пауза ... щонайменше 0.25 секунд» (clause 1.1), with a margin.
pub const MIN_PAUSE: Duration = Duration::from_millis(300);
/// The protocol caps the JSON at 64 KB (clause 2.1); the length field can't say more.
const MAX_DATA: usize = 0xFFFF;
/// 100 000 ₴ — far above a shop's receipt, far below anything absurd.
const MAX_AMOUNT_CENTS: u64 = 10_000_000;
/// Hryvnia, ISO 4217.
const CURRENCY_UAH: &str = "980";

/// Frame start: STX, protocol id 0x66, protocol version 1.
pub const STX: [u8; 3] = [0x02, 0x66, 0x01];

/// What the webview may ask the terminal. Nothing else reaches it.
#[derive(Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum TerminalOp {
    /// «Термінал на зв'язку» — `PingDevice`, clause 5.5.3.
    Ping,
    /// The terminal's model — `GetTerminalInfo`, clause 5.5.10.
    Info,
    /// A card payment of `amount_cents` — `Purchase`, clause 5.2.1. The
    /// merchant is needed only on a terminal with several (clause 4.3.2); with
    /// none given the till asks the terminal for its list and takes the one.
    Purchase {
        amount_cents: u64,
        merchant_id: Option<String>,
    },
    /// What became of the last purchase this till sent (`GetResultByUid`), or
    /// the terminal's last operation (`GetLastResult`) when there was none.
    LastResult,
}

/// What came back: `sent` false means the request never reached the terminal
/// (nothing can have been charged); `response` is the terminal's own JSON;
/// `uid` is the purchase's `transactionUid` the answer must carry.
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct TerminalReply {
    pub sent: bool,
    pub response: Option<Value>,
    pub error: Option<String>,
    pub uid: Option<String>,
    /// Original amount for a lookup by uid, never taken from the bank's response.
    pub asked_cents: Option<u64>,
}

impl TerminalReply {
    fn not_sent(error: impl Into<String>) -> Self {
        TerminalReply {
            sent: false,
            response: None,
            error: Some(error.into()),
            uid: None,
            asked_cents: None,
        }
    }
    fn lost(error: impl Into<String>, uid: Option<String>) -> Self {
        TerminalReply {
            sent: true,
            response: None,
            error: Some(error.into()),
            uid,
            asked_cents: None,
        }
    }
    fn answer(response: Value, uid: Option<String>) -> Self {
        TerminalReply {
            sent: true,
            response: Some(response),
            error: None,
            uid,
            asked_cents: None,
        }
    }
}

/// The terminal's address must be an IP on THIS network: private, link-local
/// or the loopback (a bridge program on the same computer). A host name is
/// refused so the webview cannot make the till knock on the internet.
pub fn allowed_address(host: &str, port: u16) -> Result<SocketAddr, String> {
    let ip: IpAddr = host
        .trim()
        .parse()
        .map_err(|_| "Вкажіть IP-адресу термінала, наприклад 192.168.1.50".to_string())?;
    let local = match ip {
        IpAddr::V4(v4) => v4.is_private() || v4.is_link_local() || v4.is_loopback(),
        IpAddr::V6(v6) => {
            let first = v6.segments()[0];
            v6.is_loopback() || (first & 0xfe00) == 0xfc00 || (first & 0xffc0) == 0xfe80
        }
    };
    if !local {
        return Err(
            "Термінал має бути в локальній мережі (192.168.…, 10.…, 172.16–31.…)".to_string(),
        );
    }
    if port == 0 {
        return Err("Вкажіть порт термінала (зазвичай 3000)".to_string());
    }
    Ok(SocketAddr::new(ip, port))
}

/// A merchant id as the terminal lists it: letters and digits, nothing that
/// could step outside the JSON string.
pub fn merchant_ok(id: &str) -> bool {
    !id.is_empty() && id.len() <= 32 && id.chars().all(|c| c.is_ascii_alphanumeric())
}

/// The protocol's XOR of the JSON's bytes (clause 6.1).
pub fn lrc(data: &[u8]) -> u8 {
    data.iter().fold(0u8, |acc, b| acc ^ b)
}

/// One message on the wire.
pub fn frame(message: &Value) -> Result<Vec<u8>, String> {
    let data = message.to_string().into_bytes();
    if data.len() > MAX_DATA {
        return Err("Повідомлення для термінала задовге".to_string());
    }
    let mut out = Vec::with_capacity(data.len() + 6);
    out.extend_from_slice(&STX);
    out.extend_from_slice(&(data.len() as u16).to_be_bytes());
    out.extend_from_slice(&data);
    out.push(lrc(&data));
    Ok(out)
}

/// Splits what the socket gives into whole messages, however the network cut
/// or glued them. Bytes before a frame start are skipped; a frame whose LRC
/// is wrong, or whose JSON does not parse, is dropped and reading goes on.
#[derive(Default)]
pub struct FrameReader {
    buf: Vec<u8>,
}

impl FrameReader {
    pub fn push(&mut self, bytes: &[u8]) -> Vec<Value> {
        self.buf.extend_from_slice(bytes);
        let mut out = Vec::new();
        loop {
            // Find the start; keep a tail that may be the start's first bytes.
            match self.buf.windows(STX.len()).position(|w| w == STX) {
                Some(0) => {}
                Some(at) => {
                    self.buf.drain(..at);
                }
                None => {
                    let keep = self.buf.len().min(STX.len() - 1);
                    let cut = self.buf.len() - keep;
                    self.buf.drain(..cut);
                    return out;
                }
            }
            if self.buf.len() < STX.len() + 2 {
                return out;
            }
            let len = u16::from_be_bytes([self.buf[3], self.buf[4]]) as usize;
            let total = STX.len() + 2 + len + 1;
            if self.buf.len() < total {
                return out;
            }
            let data = &self.buf[5..5 + len];
            let good = lrc(data) == self.buf[total - 1];
            let parsed = if good {
                serde_json::from_slice::<Value>(data).ok()
            } else {
                None
            };
            match parsed {
                Some(v) => {
                    out.push(v);
                    self.buf.drain(..total);
                }
                // Not a frame after all (or a damaged one): step past this
                // start and look for the next.
                None => {
                    self.buf.drain(..1);
                }
            }
        }
    }
}

/// Whether a message is the answer to `method`. The terminal names the method
/// it answers, or `Unknown` when it could not read the request (clause 4.3.1).
pub fn answers(message: &Value, method: &str) -> bool {
    let got = message.get("method").and_then(Value::as_str).unwrap_or("");
    // The description's own example spells this answer «GeResultByUid».
    got == method
        || (method == "GetResultByUid" && got == "GeResultByUid")
        || (got == "Unknown" && message.get("error").and_then(Value::as_bool) == Some(true))
}

/// A `transactionUid` of letters and digits ("ans", clause 4.1), unique per
/// till run: the time and a counter.
pub fn next_uid() -> String {
    static COUNTER: AtomicU32 = AtomicU32::new(0);
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let n = COUNTER.fetch_add(1, Ordering::Relaxed) % 10_000;
    format!("LS{secs}{n:04}")
}

/// The terminal's status code from a `GetStatus` answer.
fn status_of(answer: &Value) -> String {
    answer
        .get("status")
        .or_else(|| answer.get("params").and_then(|p| p.get("status")))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string()
}

fn uid_of(answer: &Value) -> String {
    answer
        .get("params")
        .and_then(|p| p.get("transactionUid"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string()
}

fn is_error(answer: &Value) -> bool {
    answer.get("error").and_then(Value::as_bool) == Some(true)
}

/// Idle: free (`S00`) or free but asking for a Z report (`S06`).
fn is_idle(status: &str) -> bool {
    status == "S00" || status == "S06"
}

/// The states clause 5.3.2 lets `Interrupt` stop: card, PIN, second step.
fn interruptible(status: &str) -> bool {
    matches!(status, "S02" | "S03" | "S08")
}

struct Link {
    addr: SocketAddr,
    stream: TcpStream,
    reader: FrameReader,
    last_answer: Option<Instant>,
}

impl Link {
    /// Send one request and wait for its answer.
    fn ask(&mut self, request: &Value, method: &str, pause: Duration) -> Result<Value, Lost> {
        let bytes = self.prepare(request, pause)?;
        self.exchange(&bytes, method)
    }

    fn prepare(&mut self, request: &Value, pause: Duration) -> Result<Vec<u8>, Lost> {
        if let Some(at) = self.last_answer {
            let since = at.elapsed();
            if since < pause {
                std::thread::sleep(pause - since);
            }
        }
        let bytes = frame(request).map_err(Lost::NotSent)?;
        self.drop_stale();
        Ok(bytes)
    }

    fn exchange(&mut self, bytes: &[u8], method: &str) -> Result<Value, Lost> {
        self.stream
            .write_all(bytes)
            .map_err(|e| Lost::Sent(format!("Зв'язок з терміналом обірвався: {e}")))?;
        let answer = read_answer(self, method, ANSWER_DEADLINE).map_err(Lost::Sent)?;
        self.last_answer = Some(Instant::now());
        Ok(answer)
    }
}

impl Link {
    /// The terminal speaks only when asked, so whatever is already waiting on
    /// the socket before a request (a late answer, the rest of a cut frame)
    /// is stale and must not pass for the answer to this one.
    fn drop_stale(&mut self) {
        self.reader = FrameReader::default();
        if self.stream.set_nonblocking(true).is_err() {
            return;
        }
        let mut chunk = [0u8; 4096];
        while let Ok(n) = self.stream.read(&mut chunk) {
            if n == 0 {
                break;
            }
        }
        let _ = self.stream.set_nonblocking(false);
    }
}

/// Why an exchange failed: before the request left, or after.
#[derive(Debug)]
enum Lost {
    NotSent(String),
    Sent(String),
}

impl Lost {
    fn text(self) -> String {
        match self {
            Lost::NotSent(e) | Lost::Sent(e) => e,
        }
    }
}

/// One terminal link per till, one operation at a time. The interrupt is a
/// flag the purchase's own loop sends at its next turn: the terminal answers
/// requests one by one, so a second writer on the socket would steal answers.
pub struct Terminal {
    link: Mutex<Option<Link>>,
    /// Keep the uid and requested amount together across a reconnect.
    last_purchase: Mutex<Option<(String, u64)>>,
    paying: AtomicBool,
    stop: AtomicBool,
    pause: Duration,
    poll: Duration,
}

impl Terminal {
    pub const fn new(pause: Duration, poll: Duration) -> Self {
        Terminal {
            link: Mutex::new(None),
            last_purchase: Mutex::new(None),
            paying: AtomicBool::new(false),
            stop: AtomicBool::new(false),
            pause,
            poll,
        }
    }

    fn connect(&self, addr: SocketAddr) -> Result<Link, String> {
        let stream = TcpStream::connect_timeout(&addr, CONNECT_TIMEOUT)
            .map_err(|e| format!("Термінал не відповідає за адресою {addr}: {e}"))?;
        let _ = stream.set_nodelay(true);
        stream
            .set_write_timeout(Some(WRITE_TIMEOUT))
            .map_err(|e| e.to_string())?;
        stream
            .set_read_timeout(Some(READ_SLICE))
            .map_err(|e| e.to_string())?;
        Ok(Link {
            addr,
            stream,
            reader: FrameReader::default(),
            last_answer: None,
        })
    }

    /// The live link to `addr`, checked by a ping; a fresh one if that fails.
    fn ready_link<'a>(
        &self,
        slot: &'a mut Option<Link>,
        addr: SocketAddr,
    ) -> Result<&'a mut Link, String> {
        let ping = json!({ "method": "PingDevice" });
        let alive = match slot.as_mut() {
            Some(link) if link.addr == addr => link.ask(&ping, "PingDevice", self.pause).is_ok(),
            _ => false,
        };
        if !alive {
            *slot = None;
            let mut link = self.connect(addr)?;
            link.ask(&ping, "PingDevice", self.pause)
                .map_err(|e| format!("Термінал не відповів на перевірку зв'язку: {}", e.text()))?;
            *slot = Some(link);
        }
        Ok(slot.as_mut().expect("link just set"))
    }

    /// One operation, start to finish. Another one running is a refusal
    /// before anything is sent.
    pub fn run(&self, addr: SocketAddr, op: &TerminalOp) -> TerminalReply {
        if let TerminalOp::Purchase {
            amount_cents,
            merchant_id,
        } = op
        {
            if *amount_cents == 0 || *amount_cents > MAX_AMOUNT_CENTS {
                return TerminalReply::not_sent("Сума для термінала поза межами");
            }
            if let Some(m) = merchant_id {
                if !merchant_ok(m) {
                    return TerminalReply::not_sent("Merchant ID — лише латинські літери й цифри");
                }
            }
        }
        let mut guard = match self.link.try_lock() {
            Ok(g) => g,
            Err(std::sync::TryLockError::Poisoned(p)) => p.into_inner(),
            Err(std::sync::TryLockError::WouldBlock) => {
                return TerminalReply::not_sent("Термінал ще виконує попередню операцію")
            }
        };
        let purchase = matches!(op, TerminalOp::Purchase { .. });
        if purchase {
            self.stop.store(false, Ordering::SeqCst);
            self.paying.store(true, Ordering::SeqCst);
        }
        let reply = self.run_locked(&mut guard, addr, op);
        if purchase {
            self.paying.store(false, Ordering::SeqCst);
            self.stop.store(false, Ordering::SeqCst);
        }
        reply
    }

    fn run_locked(
        &self,
        guard: &mut Option<Link>,
        addr: SocketAddr,
        op: &TerminalOp,
    ) -> TerminalReply {
        let link = match self.ready_link(guard, addr) {
            Ok(link) => link,
            Err(e) => {
                *guard = None;
                return TerminalReply::not_sent(e);
            }
        };
        let reply = match op {
            TerminalOp::Ping => self.simple(link, json!({ "method": "PingDevice" }), "PingDevice"),
            TerminalOp::Info => self.simple(
                link,
                json!({ "method": "GetTerminalInfo" }),
                "GetTerminalInfo",
            ),
            TerminalOp::LastResult => self.last_result(link),
            TerminalOp::Purchase {
                amount_cents,
                merchant_id,
            } => self.purchase(link, *amount_cents, merchant_id.as_deref()),
        };
        if reply.sent && reply.response.is_none() {
            // A link that lost an answer is not trusted for the next one.
            *guard = None;
        }
        reply
    }

    fn simple(&self, link: &mut Link, request: Value, method: &str) -> TerminalReply {
        match link.ask(&request, method, self.pause) {
            Ok(answer) => TerminalReply::answer(answer, None),
            Err(Lost::NotSent(e)) => TerminalReply::not_sent(e),
            Err(Lost::Sent(e)) => TerminalReply::lost(e, None),
        }
    }

    /// The merchant to pay to: the one given, or the terminal's only one.
    fn merchant(&self, link: &mut Link, given: Option<&str>) -> Result<Option<String>, String> {
        if let Some(m) = given {
            return Ok(Some(m.to_string()));
        }
        let answer = link
            .ask(
                &json!({ "method": "GetMerchantList" }),
                "GetMerchantList",
                self.pause,
            )
            .map_err(|e| format!("Термінал не дав список мерчантів: {}", e.text()))?;
        if is_error(&answer) {
            // A terminal that does not list merchants has one; let it choose.
            return Ok(None);
        }
        let list: Vec<String> = answer
            .get("params")
            .and_then(|p| p.get("merchantList"))
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(|m| {
                        m.as_str()
                            .or_else(|| m.get("merchantId").and_then(Value::as_str))
                            .map(str::to_string)
                    })
                    .collect()
            })
            .unwrap_or_default();
        match list.as_slice() {
            [] => Ok(None),
            [one] if merchant_ok(one) => Ok(Some(one.clone())),
            [_] => Err(
                "Термінал назвав мерчанта незрозуміло — вкажіть Merchant ID на «Обладнанні»"
                    .to_string(),
            ),
            _ => Err(format!(
                "На терміналі {} мерчантів — вкажіть потрібний Merchant ID на «Обладнанні»",
                list.len()
            )),
        }
    }

    fn purchase(
        &self,
        link: &mut Link,
        amount_cents: u64,
        merchant: Option<&str>,
    ) -> TerminalReply {
        if self.stop.load(Ordering::SeqCst) {
            return TerminalReply::not_sent("cancelled");
        }
        let merchant = match self.merchant(link, merchant) {
            Ok(m) => m,
            // Only a read happened; nothing was asked of the card.
            Err(e) => return TerminalReply::not_sent(e),
        };
        let uid = next_uid();
        let mut params = json!({
            "transAmount": amount_cents.to_string(),
            "transCurrency": CURRENCY_UAH,
            "transactionUid": uid,
        });
        if let Some(m) = merchant {
            params["merchantId"] = Value::String(m);
        }
        let request = json!({ "method": "Purchase", "params": params });
        let bytes = match link.prepare(&request, self.pause) {
            Ok(bytes) => bytes,
            Err(e) => return TerminalReply::not_sent(e.text()),
        };
        // Cancellation can arrive during the merchant lookup or the mandatory pause.
        if self.stop.load(Ordering::SeqCst) {
            return TerminalReply::not_sent("cancelled");
        }
        *self.last_purchase.lock().unwrap_or_else(|p| p.into_inner()) =
            Some((uid.clone(), amount_cents));
        let ack = match link.exchange(&bytes, "Purchase") {
            Ok(a) => a,
            Err(Lost::NotSent(e)) => return TerminalReply::not_sent(e),
            Err(Lost::Sent(e)) => return TerminalReply::lost(e, Some(uid)),
        };
        if is_error(&ack) {
            // Refused before the card: busy, a merchant it doesn't know, a limit.
            return TerminalReply::answer(ack, Some(uid));
        }
        let started = Instant::now();
        let deadline = started + PURCHASE_DEADLINE;
        let mut seen_busy = false;
        let mut stepped_out = false;
        loop {
            if Instant::now() >= deadline {
                return TerminalReply::lost(
                    "Термінал не завершив оплату вчасно — перевірте останню операцію",
                    Some(uid),
                );
            }
            std::thread::sleep(self.poll);
            let status = match link.ask(&json!({ "method": "GetStatus" }), "GetStatus", self.pause)
            {
                Ok(a) => status_of(&a),
                Err(e) => return TerminalReply::lost(e.text(), Some(uid)),
            };
            if is_idle(&status) {
                let result = match link.ask(
                    &json!({ "method": "GetLastResult" }),
                    "GetLastResult",
                    self.pause,
                ) {
                    Ok(a) => a,
                    Err(e) => return TerminalReply::lost(e.text(), Some(uid)),
                };
                // Unknown is a refusal of GetLastResult here, not of Purchase.
                if result["method"] != "GetLastResult" {
                    return TerminalReply::lost(
                        "Термінал не розпізнав запит результату оплати",
                        Some(uid),
                    );
                }
                if uid_of(&result) == uid || seen_busy || started.elapsed() >= IDLE_GRACE {
                    return TerminalReply::answer(result, Some(uid));
                }
                continue;
            }
            seen_busy = true;
            // A second step the till never asked for: the card was only read,
            // so stopping it takes nothing (clause 3.2).
            let want_stop =
                self.stop.swap(false, Ordering::SeqCst) || (status == "S08" && !stepped_out);
            if want_stop && interruptible(&status) {
                if status == "S08" {
                    stepped_out = true;
                }
                // The answer says only whether it was taken; the status says the rest.
                if let Err(e) = link.ask(&json!({ "method": "Interrupt" }), "Interrupt", self.pause)
                {
                    return TerminalReply::lost(e.text(), Some(uid));
                }
            } else if want_stop {
                // Too late to stop (the bank is already asked): keep the press
                // for the next turn, in case the terminal comes back to the card.
                self.stop.store(true, Ordering::SeqCst);
            }
        }
    }

    /// The last purchase's result: by its uid when this till sent one, else
    /// whatever the terminal did last. Never while the terminal is busy — the
    /// answer would be an older operation.
    fn last_result(&self, link: &mut Link) -> TerminalReply {
        let status = match link.ask(&json!({ "method": "GetStatus" }), "GetStatus", self.pause) {
            Ok(a) => status_of(&a),
            Err(Lost::NotSent(e)) => return TerminalReply::not_sent(e),
            Err(Lost::Sent(e)) => return TerminalReply::lost(e, None),
        };
        if !is_idle(&status) {
            return TerminalReply {
                sent: true,
                response: None,
                error: Some(format!(
                    "Термінал ще проводить операцію (стан {status}) — зачекайте й перевірте ще раз"
                )),
                uid: None,
                asked_cents: None,
            };
        }
        let (uid, asked_cents) = self
            .last_purchase
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
            .unzip();
        let (request, method) = match &uid {
            Some(u) => (
                json!({ "method": "GetResultByUid", "params": { "transactionUid": u } }),
                "GetResultByUid",
            ),
            None => (json!({ "method": "GetLastResult" }), "GetLastResult"),
        };
        match link.ask(&request, method, self.pause) {
            Ok(a) => TerminalReply {
                asked_cents,
                ..TerminalReply::answer(a, uid)
            },
            Err(Lost::NotSent(e)) => TerminalReply::not_sent(e),
            Err(Lost::Sent(e)) => TerminalReply::lost(e, uid),
        }
    }

    /// «Скасувати на терміналі»: the purchase loop sends `Interrupt` at its
    /// next turn, while the terminal still waits for the card or the PIN.
    pub fn interrupt(&self) -> Result<(), String> {
        if !self.paying.load(Ordering::SeqCst) {
            return Err("Термінал зараз не проводить оплату".to_string());
        }
        self.stop.store(true, Ordering::SeqCst);
        Ok(())
    }
}

fn read_answer(link: &mut Link, method: &str, limit: Duration) -> Result<Value, String> {
    let deadline = Instant::now() + limit;
    let mut chunk = [0u8; 4096];
    loop {
        if Instant::now() >= deadline {
            return Err("Термінал не відповів вчасно".to_string());
        }
        match link.stream.read(&mut chunk) {
            Ok(0) => return Err("Термінал закрив з'єднання".to_string()),
            // One read may hold several frames (glued) or part of one (cut):
            // the reader keeps the cut tail for the next read. Frames before
            // the answer are stale, and nothing after it can answer a request
            // not yet sent, so both are dropped.
            Ok(n) => {
                for message in link.reader.push(&chunk[..n]) {
                    if answers(&message, method) {
                        return Ok(message);
                    }
                }
            }
            Err(e)
                if matches!(
                    e.kind(),
                    ErrorKind::WouldBlock | ErrorKind::TimedOut | ErrorKind::Interrupted
                ) => {}
            Err(e) => return Err(format!("Зв'язок з терміналом обірвався: {e}")),
        }
    }
}

static TERMINAL: Terminal = Terminal::new(MIN_PAUSE, POLL_EVERY);

/// The one door from the webview to an SSI terminal. Blocking network work
/// runs off the main thread, so the window stays live while the customer pays.
#[tauri::command]
pub async fn ssi_terminal(
    host: String,
    port: Option<u16>,
    op: TerminalOp,
) -> Result<TerminalReply, String> {
    let addr = allowed_address(&host, port.unwrap_or(DEFAULT_PORT))?;
    tauri::async_runtime::spawn_blocking(move || TERMINAL.run(addr, &op))
        .await
        .map_err(|e| e.to_string())
}

/// «Скасувати на терміналі» while the terminal waits for the card.
#[tauri::command]
pub async fn ssi_terminal_interrupt() -> Result<(), String> {
    TERMINAL.interrupt()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::sync::mpsc;
    use std::thread;

    #[test]
    fn only_a_local_ip_is_a_terminal() {
        assert!(allowed_address("192.168.1.50", 3000).is_ok());
        assert!(allowed_address(" 10.0.0.7 ", 3000).is_ok());
        assert!(allowed_address("127.0.0.1", 3000).is_ok());
        assert!(allowed_address("fd00::5", 3000).is_ok());
        assert!(allowed_address("8.8.8.8", 3000).is_err());
        assert!(allowed_address("172.32.0.1", 3000).is_err());
        assert!(allowed_address("terminal.local", 3000).is_err());
        assert!(allowed_address("192.168.1.50", 0).is_err());
    }

    /// The description's HTTP v1 example (clause 1.3): the request
    /// `{"method":"PingDevice"}`-like JSON framed with header 0x0080 and LRC 0x42
    /// is not reproduced there in full, so the frame is checked by its parts.
    #[test]
    fn a_frame_is_start_length_json_and_xor() {
        let msg = json!({ "method": "PingDevice" });
        let data = msg.to_string().into_bytes();
        let f = frame(&msg).unwrap();
        assert_eq!(&f[..3], &[0x02, 0x66, 0x01]);
        assert_eq!(u16::from_be_bytes([f[3], f[4]]) as usize, data.len());
        assert_eq!(&f[5..5 + data.len()], &data[..]);
        assert_eq!(*f.last().unwrap(), data.iter().fold(0, |a, b| a ^ b));
        assert_eq!(f.len(), data.len() + 6);
    }

    #[test]
    fn the_length_is_high_byte_first() {
        let big = json!({ "method": "PrintXml", "params": { "x": "a".repeat(300) } });
        let f = frame(&big).unwrap();
        let len = big.to_string().len();
        assert_eq!(f[3], (len >> 8) as u8);
        assert_eq!(f[4], (len & 0xff) as u8);
        assert!(len > 255);
    }

    #[test]
    fn lrc_is_xor_of_data_only() {
        assert_eq!(lrc(b""), 0);
        assert_eq!(lrc(&[0x7b, 0x7d]), 0x7b ^ 0x7d);
    }

    #[test]
    fn the_reader_joins_cut_frames_splits_glued_ones_and_drops_bad_ones() {
        let a = frame(&json!({ "method": "GetStatus", "status": "S01" })).unwrap();
        let b = frame(&json!({ "method": "PingDevice" })).unwrap();
        let mut bad = frame(&json!({ "method": "Bad" })).unwrap();
        *bad.last_mut().unwrap() ^= 0xff;
        let mut r = FrameReader::default();
        assert!(r.push(&a[..4]).is_empty());
        let got = r.push(&a[4..]);
        assert_eq!(got.len(), 1);
        assert_eq!(got[0]["method"], "GetStatus");
        let mut r = FrameReader::default();
        let mut glued = Vec::new();
        glued.extend_from_slice(b"noise");
        glued.extend_from_slice(&bad);
        glued.extend_from_slice(&a);
        glued.extend_from_slice(&b[..2]);
        let got = r.push(&glued);
        assert_eq!(got.len(), 1);
        assert_eq!(got[0]["status"], "S01");
        let got = r.push(&b[2..]);
        assert_eq!(got, vec![json!({ "method": "PingDevice" })]);
    }

    #[test]
    fn answers_match_the_method_or_an_unreadable_request() {
        assert!(answers(&json!({ "method": "Purchase" }), "Purchase"));
        assert!(!answers(&json!({ "method": "GetStatus" }), "Purchase"));
        assert!(answers(
            &json!({ "method": "GeResultByUid" }),
            "GetResultByUid"
        ));
        assert!(answers(
            &json!({ "method": "Unknown", "error": true }),
            "Purchase"
        ));
        assert!(!answers(&json!({ "method": "Unknown" }), "Purchase"));
    }

    #[test]
    fn the_ops_the_webview_can_name_are_closed() {
        let parse = |s: &str| serde_json::from_str::<TerminalOp>(s);
        assert_eq!(parse(r#"{"op":"ping"}"#).unwrap(), TerminalOp::Ping);
        assert_eq!(
            parse(r#"{"op":"purchase","amount_cents":100,"merchant_id":null}"#).unwrap(),
            TerminalOp::Purchase {
                amount_cents: 100,
                merchant_id: None
            }
        );
        assert!(parse(r#"{"op":"refund","amount_cents":100}"#).is_err());
        assert!(parse(r#"{"op":"void"}"#).is_err());
        assert!(parse(r#"{"op":"purchase","amount_cents":-1}"#).is_err());
    }

    #[test]
    fn uids_are_letters_and_digits_and_differ() {
        let a = next_uid();
        let b = next_uid();
        assert_ne!(a, b);
        assert!(a.chars().all(|c| c.is_ascii_alphanumeric()));
    }

    #[test]
    fn merchants_are_letters_and_digits() {
        assert!(merchant_ok("000000060007176"));
        assert!(!merchant_ok(""));
        assert!(!merchant_ok("1\",\"x"));
        assert!(!merchant_ok(&"1".repeat(33)));
    }

    // ---- A terminal on the loopback that answers like the description. ----

    fn send(s: &mut TcpStream, v: Value) {
        s.write_all(&frame(&v).unwrap()).unwrap();
    }

    fn ok(method: &str) -> Value {
        json!({ "method": method, "error": false, "errorCode": "", "errorDescription": "", "params": {} })
    }

    fn status(code: &str) -> Value {
        json!({ "method": "GetStatus", "error": false, "errorCode": "", "errorDescription": "", "status": code, "params": {} })
    }

    fn result(uid: &str, amount: &str, verdict: &str) -> Value {
        json!({ "method": "GetLastResult", "error": false, "errorCode": "", "errorDescription": "", "params": {
            "originalTrnName": "Purchase", "transAmount": amount, "authCode": "A1B2C3", "invoiceNum": "17",
            "rrn": "634512345678", "terminalId": "T0001", "pan": "4731 22** **** 9838", "binName": "VISA",
            "responseCode": "00", "transactionResult": verdict, "transactionUid": uid } })
    }

    /// A scripted terminal: it answers each request with what `reply` says.
    fn fake_terminal(
        mut reply: impl FnMut(&Value) -> Option<Value> + Send + 'static,
    ) -> (SocketAddr, mpsc::Receiver<Value>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut r = FrameReader::default();
            loop {
                let mut b = [0u8; 512];
                let n = match s.read(&mut b) {
                    Ok(0) | Err(_) => return,
                    Ok(n) => n,
                };
                for req in r.push(&b[..n]) {
                    let _ = tx.send(req.clone());
                    match reply(&req) {
                        Some(v) => send(&mut s, v),
                        None => return,
                    }
                }
            }
        });
        (addr, rx)
    }

    fn quick() -> Terminal {
        Terminal::new(Duration::ZERO, Duration::from_millis(5))
    }

    #[test]
    fn a_purchase_is_acknowledged_followed_and_read_back() {
        let uid = std::sync::Arc::new(Mutex::new(String::new()));
        let seen = uid.clone();
        let mut polls = 0;
        let (addr, rx) = fake_terminal(move |req| {
            let m = req["method"].as_str().unwrap().to_string();
            Some(match m.as_str() {
                "PingDevice" => ok("PingDevice"),
                "GetMerchantList" => {
                    json!({ "method": "GetMerchantList", "error": false, "params": { "merchantCount": 1, "merchantList": ["M1"] } })
                }
                "Purchase" => {
                    *seen.lock().unwrap() = req["params"]["transactionUid"]
                        .as_str()
                        .unwrap()
                        .to_string();
                    ok("Purchase")
                }
                "GetStatus" => {
                    polls += 1;
                    status(match polls {
                        1 => "S02",
                        2 => "S04",
                        _ => "S00",
                    })
                }
                "GetLastResult" => result(&seen.lock().unwrap(), "15000", "APPROVED_ONLINE"),
                _ => return None,
            })
        });
        let reply = quick().run(
            addr,
            &TerminalOp::Purchase {
                amount_cents: 15_000,
                merchant_id: None,
            },
        );
        assert!(reply.sent);
        let response = reply.response.unwrap();
        assert_eq!(response["params"]["rrn"], "634512345678");
        assert_eq!(reply.uid.as_deref(), Some(uid.lock().unwrap().as_str()));
        let methods: Vec<String> = rx
            .try_iter()
            .map(|v| v["method"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(
            methods,
            [
                "PingDevice",
                "GetMerchantList",
                "Purchase",
                "GetStatus",
                "GetStatus",
                "GetStatus",
                "GetLastResult"
            ]
        );
    }

    #[test]
    fn the_purchase_is_the_descriptions_shape() {
        let (addr, rx) = fake_terminal(|req| {
            Some(match req["method"].as_str().unwrap() {
                "PingDevice" => ok("PingDevice"),
                "Purchase" => {
                    json!({ "method": "Purchase", "error": true, "errorCode": "E06", "errorDescription": "busy", "params": {} })
                }
                _ => return None,
            })
        });
        let reply = quick().run(
            addr,
            &TerminalOp::Purchase {
                amount_cents: 24_500,
                merchant_id: Some("000000060007176".into()),
            },
        );
        assert_eq!(reply.response.unwrap()["errorCode"], "E06");
        let sent: Vec<Value> = rx.try_iter().collect();
        let buy = &sent[1];
        assert_eq!(buy["method"], "Purchase");
        assert!(buy.get("step").is_none(), "one step, no second request");
        assert_eq!(buy["params"]["transAmount"], "24500");
        assert_eq!(buy["params"]["transCurrency"], "980");
        assert_eq!(buy["params"]["merchantId"], "000000060007176");
        assert!(buy["params"]["transactionUid"]
            .as_str()
            .unwrap()
            .starts_with("LS"));
    }

    #[test]
    fn several_merchants_and_none_given_sends_no_purchase() {
        let (addr, rx) = fake_terminal(|req| {
            Some(match req["method"].as_str().unwrap() {
                "PingDevice" => ok("PingDevice"),
                "GetMerchantList" => {
                    json!({ "method": "GetMerchantList", "error": false, "params": { "merchantCount": 2, "merchantList": ["M1", "M2"] } })
                }
                _ => return None,
            })
        });
        let reply = quick().run(
            addr,
            &TerminalOp::Purchase {
                amount_cents: 100,
                merchant_id: None,
            },
        );
        assert!(!reply.sent);
        assert!(reply.error.unwrap().contains("Merchant ID"));
        assert!(rx.try_iter().all(|v| v["method"] != "Purchase"));
    }

    #[test]
    fn a_result_of_another_purchase_is_not_taken_while_the_terminal_may_still_start() {
        let mut polls = 0;
        let (addr, _rx) = fake_terminal(move |req| {
            Some(match req["method"].as_str().unwrap() {
                "PingDevice" => ok("PingDevice"),
                "GetMerchantList" => {
                    json!({ "method": "GetMerchantList", "error": true, "errorCode": "E05", "params": {} })
                }
                "Purchase" => ok("Purchase"),
                "GetStatus" => {
                    polls += 1;
                    // Idle at first (it has not started yet), then busy, then done.
                    status(match polls {
                        1 => "S00",
                        2 => "S01",
                        _ => "S00",
                    })
                }
                "GetLastResult" if polls < 2 => result("OLD", "999", "APPROVED"),
                "GetLastResult" => result("ignored-uid-check", "100", "DECLINED_ONLINE"),
                _ => return None,
            })
        });
        let reply = quick().run(
            addr,
            &TerminalOp::Purchase {
                amount_cents: 100,
                merchant_id: None,
            },
        );
        let response = reply.response.unwrap();
        assert_eq!(response["params"]["transactionResult"], "DECLINED_ONLINE");
    }

    #[test]
    fn cancelling_during_setup_never_sends_a_purchase() {
        for cancel_at in ["PingDevice", "GetMerchantList"] {
            let terminal = std::sync::Arc::new(quick());
            let cancelling = terminal.clone();
            let (addr, rx) = fake_terminal(move |req| {
                let method = req["method"].as_str().unwrap();
                if method == cancel_at {
                    cancelling.interrupt().unwrap();
                }
                match method {
                    "PingDevice" | "GetMerchantList" => Some(ok(method)),
                    _ => None,
                }
            });
            let reply = terminal.run(
                addr,
                &TerminalOp::Purchase {
                    amount_cents: 22000,
                    merchant_id: None,
                },
            );
            assert!(!reply.sent);
            assert_eq!(reply.error.as_deref(), Some("cancelled"));
            assert!(rx.try_iter().all(|req| req["method"] != "Purchase"));
            assert!(terminal.interrupt().is_err());
            assert!(terminal.last_purchase.lock().unwrap().is_none());
        }
    }

    #[test]
    fn unreadable_result_request_after_ack_keeps_the_purchase_for_reconciliation() {
        let mut busy = true;
        let (addr, _) = fake_terminal(move |req| {
            Some(match req["method"].as_str().unwrap() {
                "PingDevice" => ok("PingDevice"),
                "Purchase" => ok("Purchase"),
                "GetStatus" if busy => {
                    busy = false;
                    status("S02")
                }
                "GetStatus" => status("S00"),
                "GetLastResult" => json!({"method":"Unknown", "error":true, "errorCode":"E03"}),
                _ => return None,
            })
        });
        let terminal = quick();
        let reply = terminal.run(
            addr,
            &TerminalOp::Purchase {
                amount_cents: 22000,
                merchant_id: Some("M1".into()),
            },
        );
        assert!(reply.sent && reply.response.is_none());
        assert_eq!(
            *terminal.last_purchase.lock().unwrap(),
            Some((reply.uid.unwrap(), 22000))
        );
        assert!(terminal.interrupt().is_err());
    }

    #[test]
    fn an_interrupt_is_sent_by_the_purchase_loop_while_the_card_is_awaited() {
        let (go_tx, go_rx) = mpsc::channel::<()>();
        let stopped = std::sync::Arc::new(AtomicBool::new(false));
        let seen = stopped.clone();
        let (addr, rx) = fake_terminal(move |req| {
            Some(match req["method"].as_str().unwrap() {
                "PingDevice" => ok("PingDevice"),
                "GetMerchantList" => {
                    json!({ "method": "GetMerchantList", "error": false, "params": { "merchantList": [] } })
                }
                "Purchase" => {
                    let _ = go_tx.send(());
                    ok("Purchase")
                }
                "GetStatus" => status(if seen.load(Ordering::SeqCst) {
                    "S00"
                } else {
                    "S02"
                }),
                "Interrupt" => {
                    seen.store(true, Ordering::SeqCst);
                    ok("Interrupt")
                }
                "GetLastResult" => {
                    json!({ "method": "GetLastResult", "error": false, "params": { "transactionResult": "CANCELLED", "transactionUid": "" } })
                }
                _ => return None,
            })
        });
        let t = std::sync::Arc::new(quick());
        assert!(t.interrupt().is_err(), "nothing to stop before a purchase");
        let buyer = {
            let t = t.clone();
            thread::spawn(move || {
                t.run(
                    addr,
                    &TerminalOp::Purchase {
                        amount_cents: 100,
                        merchant_id: None,
                    },
                )
            })
        };
        go_rx.recv().unwrap();
        // A second operation is refused, not queued behind the first.
        assert!(!t.run(addr, &TerminalOp::Ping).sent);
        thread::sleep(Duration::from_millis(30));
        t.interrupt().unwrap();
        let reply = buyer.join().unwrap();
        assert_eq!(
            reply.response.unwrap()["params"]["transactionResult"],
            "CANCELLED"
        );
        assert!(stopped.load(Ordering::SeqCst));
        assert!(rx.try_iter().any(|v| v["method"] == "Interrupt"));
    }

    #[test]
    fn a_second_step_the_till_never_asked_for_is_stopped() {
        let stopped = std::sync::Arc::new(AtomicBool::new(false));
        let seen = stopped.clone();
        let (addr, _rx) = fake_terminal(move |req| {
            Some(match req["method"].as_str().unwrap() {
                "PingDevice" => ok("PingDevice"),
                "Purchase" => ok("Purchase"),
                "GetStatus" => status(if seen.load(Ordering::SeqCst) {
                    "S00"
                } else {
                    "S08"
                }),
                "Interrupt" => {
                    seen.store(true, Ordering::SeqCst);
                    ok("Interrupt")
                }
                "GetLastResult" => {
                    json!({ "method": "GetLastResult", "error": false, "params": { "transactionResult": "CANCELLED" } })
                }
                _ => return None,
            })
        });
        let reply = quick().run(
            addr,
            &TerminalOp::Purchase {
                amount_cents: 100,
                merchant_id: Some("M1".into()),
            },
        );
        assert!(stopped.load(Ordering::SeqCst));
        assert_eq!(
            reply.response.unwrap()["params"]["transactionResult"],
            "CANCELLED"
        );
    }

    #[test]
    fn a_link_lost_after_the_purchase_left_is_sent_without_answer() {
        let (addr, _rx) = fake_terminal(|req| {
            Some(match req["method"].as_str().unwrap() {
                "PingDevice" => ok("PingDevice"),
                "Purchase" => ok("Purchase"),
                // The terminal goes away mid-payment.
                _ => return None,
            })
        });
        let reply = quick().run(
            addr,
            &TerminalOp::Purchase {
                amount_cents: 100,
                merchant_id: Some("M1".into()),
            },
        );
        assert!(reply.sent);
        assert!(reply.response.is_none());
        assert!(reply.uid.is_some());
    }

    #[test]
    fn nothing_listening_is_not_sent() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        drop(listener);
        let reply = quick().run(
            addr,
            &TerminalOp::Purchase {
                amount_cents: 100,
                merchant_id: None,
            },
        );
        assert!(!reply.sent);
        assert!(reply.response.is_none());
    }

    #[test]
    fn the_last_result_asks_by_the_purchases_uid_and_only_when_idle() {
        let mut last = String::from("BEFORE");
        let (addr, rx) = fake_terminal(move |req| {
            Some(match req["method"].as_str().unwrap() {
                "PingDevice" => ok("PingDevice"),
                "Purchase" => {
                    last = req["params"]["transactionUid"]
                        .as_str()
                        .unwrap()
                        .to_string();
                    ok("Purchase")
                }
                "GetStatus" => status("S00"),
                "GetLastResult" => result(&last, "100", "APPROVED"),
                "GetResultByUid" => {
                    json!({ "method": "GeResultByUid", "error": false, "params": { "transactionUid": req["params"]["transactionUid"], "transactionResult": "APPROVED" } })
                }
                _ => return None,
            })
        });
        let t = Terminal::new(Duration::ZERO, Duration::from_millis(5));
        // Before any purchase: the terminal's last operation.
        let first = t.run(addr, &TerminalOp::LastResult);
        assert_eq!(first.response.unwrap()["method"], "GetLastResult");
        assert_eq!(first.asked_cents, None);
        let paid = t.run(
            addr,
            &TerminalOp::Purchase {
                amount_cents: 100,
                merchant_id: Some("M1".into()),
            },
        );
        let uid = paid.uid.unwrap();
        let again = t.run(addr, &TerminalOp::LastResult);
        assert_eq!(again.uid.as_deref(), Some(uid.as_str()));
        assert_eq!(again.asked_cents, Some(100));
        assert_eq!(
            again.response.unwrap()["params"]["transactionUid"],
            uid.as_str()
        );
        assert!(rx.try_iter().any(|v| v["method"] == "GetResultByUid"));
    }

    #[test]
    fn the_last_result_waits_for_a_busy_terminal() {
        let (addr, _rx) = fake_terminal(|req| {
            Some(match req["method"].as_str().unwrap() {
                "PingDevice" => ok("PingDevice"),
                "GetStatus" => status("S04"),
                _ => return None,
            })
        });
        let reply = quick().run(addr, &TerminalOp::LastResult);
        assert!(reply.sent);
        assert!(reply.response.is_none());
        assert!(reply.error.unwrap().contains("S04"));
    }

    #[test]
    fn amounts_out_of_range_are_not_sent() {
        let addr: SocketAddr = "127.0.0.1:9".parse().unwrap();
        let t = quick();
        for amount_cents in [0, MAX_AMOUNT_CENTS + 1] {
            assert!(
                !t.run(
                    addr,
                    &TerminalOp::Purchase {
                        amount_cents,
                        merchant_id: None
                    }
                )
                .sent
            );
        }
        assert!(
            !t.run(
                addr,
                &TerminalOp::Purchase {
                    amount_cents: 100,
                    merchant_id: Some("a\"b".into())
                }
            )
            .sent
        );
    }

    /// A terminal that answers each request with raw byte pieces, written
    /// with a pause between them, so the till's reads see them cut or glued.
    fn raw_terminal(mut pieces: impl FnMut(&Value) -> Vec<Vec<u8>> + Send + 'static) -> SocketAddr {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let _ = s.set_nodelay(true);
            let mut r = FrameReader::default();
            loop {
                let mut b = [0u8; 512];
                let n = match s.read(&mut b) {
                    Ok(0) | Err(_) => return,
                    Ok(n) => n,
                };
                for req in r.push(&b[..n]) {
                    for piece in pieces(&req) {
                        if s.write_all(&piece).is_err() {
                            return;
                        }
                        let _ = s.flush();
                        thread::sleep(Duration::from_millis(40));
                    }
                }
            }
        });
        addr
    }

    #[test]
    fn an_answer_cut_across_several_reads_is_joined() {
        let addr = raw_terminal(|req| {
            let mut answer = ok("GetStatus");
            answer["status"] = json!("S02");
            assert_eq!(req["method"], "GetStatus");
            let bytes = frame(&answer).unwrap();
            // Inside the start, inside the length, mid-JSON, the LRC alone.
            vec![
                bytes[..2].to_vec(),
                bytes[2..4].to_vec(),
                bytes[4..20].to_vec(),
                bytes[20..bytes.len() - 1].to_vec(),
                bytes[bytes.len() - 1..].to_vec(),
            ]
        });
        let mut link = quick().connect(addr).unwrap();
        let got = link
            .ask(
                &json!({ "method": "GetStatus" }),
                "GetStatus",
                Duration::ZERO,
            )
            .unwrap();
        assert_eq!(got["status"], "S02");
    }

    #[test]
    fn frames_glued_in_one_read_give_the_answer_and_nothing_stale_later() {
        let mut turn = 0;
        let addr = raw_terminal(move |req| {
            turn += 1;
            let method = req["method"].as_str().unwrap().to_string();
            let mut stale = ok("GetStatus");
            stale["status"] = json!("S01");
            let mut fresh = ok("GetStatus");
            fresh["status"] = json!("S00");
            if turn == 1 {
                // A stale status, the answer, and a stray status after it —
                // all in one write — then another stray and half a frame
                // arriving a moment later, before the next request.
                let mut glued = frame(&stale).unwrap();
                glued.extend(frame(&ok(&method)).unwrap());
                glued.extend(frame(&stale).unwrap());
                let mut late = frame(&stale).unwrap();
                let half = frame(&stale).unwrap();
                late.extend(&half[..half.len() / 2]);
                vec![glued, late]
            } else {
                vec![frame(&fresh).unwrap()]
            }
        });
        let mut link = quick().connect(addr).unwrap();
        let got = link
            .ask(
                &json!({ "method": "PingDevice" }),
                "PingDevice",
                Duration::ZERO,
            )
            .unwrap();
        assert_eq!(got["method"], "PingDevice");
        // The strays after the ping's answer must not pass for the answer to
        // the next GetStatus, which waits the protocol's pause as the till does.
        let got = link
            .ask(
                &json!({ "method": "GetStatus" }),
                "GetStatus",
                Duration::from_millis(200),
            )
            .unwrap();
        assert_eq!(got["status"], "S00");
    }

    #[test]
    fn two_whole_answers_and_a_cut_third_in_one_read_split_right() {
        let a = frame(&json!({ "method": "GetStatus", "status": "S04" })).unwrap();
        let b = frame(&json!({ "method": "GetLastResult", "params": {} })).unwrap();
        let c = frame(&json!({ "method": "PingDevice" })).unwrap();
        let mut glued = a.clone();
        glued.extend(&b);
        glued.extend(&c[..c.len() - 3]);
        let mut r = FrameReader::default();
        let got = r.push(&glued);
        assert_eq!(got.len(), 2);
        assert_eq!(got[0]["status"], "S04");
        assert_eq!(got[1]["method"], "GetLastResult");
        assert_eq!(
            r.push(&c[c.len() - 3..]),
            vec![json!({ "method": "PingDevice" })]
        );
    }
}
