// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

//! PrivatBank's card terminal over its «касове суміщення» JSON protocol
//! (TechDocs/POS_CARD_TERMINAL_PRIVATBANK.md; the bank's «ECR PrivatBank
//! protocol (JSON based)» 1.0.3.x, privatbank.ua/handbook/sumishennya_json).
//!
//! An Android smart terminal (PAX, Newland, Castles) listens on TCP, port 2000
//! by default, once the bank switched its «Касове суміщення» on. Every message
//! is a UTF-8 JSON object ended by one 0x00 byte; the first PingDevice of a
//! connection (the handshake) also STARTS with 0x00. The terminal is not a real
//! server — one client, no access control — so the till keeps ONE connection
//! open and runs one operation at a time, as the bank's own emulator does.
//!
//! Only this file talks to the network, and only to what the cashier typed on
//! «Обладнання»: an IP literal on the local network (`allowed_address`), never
//! a host name. The command is not ACL-gated (TechDocs/
//! POS_MODULE_TAURI_CAPABILITIES.md), so what a script in the webview can ask
//! is a closed list of operations (`TerminalOp`) — a ping, the terminal's name,
//! a PURCHASE, the last receipt, an interrupt — and never a refund or any other
//! method that moves money back out.
//!
//! The TS side (`src/lib/privatTerminal.ts`) reads the terminal's answer; this
//! side says only whether the request left (`sent`), because a Purchase that
//! left and got no answer may have taken the money, and the till must then ask
//! the terminal for its last receipt rather than offer the card again.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::{ErrorKind, Read, Write};
use std::net::{IpAddr, SocketAddr, TcpStream};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// The protocol's own default (clause 1 of the bank's description).
pub const DEFAULT_PORT: u16 = 2000;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
const WRITE_TIMEOUT: Duration = Duration::from_secs(5);
/// How long a read blocks before the deadline is looked at again.
const READ_SLICE: Duration = Duration::from_millis(250);
/// After the handshake the bank asks for a pause before the next request.
const AFTER_HANDSHAKE: Duration = Duration::from_millis(1000);
/// A ping, the name, the last receipt: the terminal answers at once.
const QUICK_DEADLINE: Duration = Duration::from_secs(10);
/// A purchase waits for the customer's card, PIN and the bank's host.
const PURCHASE_DEADLINE: Duration = Duration::from_secs(180);
/// What `read_answer` says when the time ran out with the link still up.
const NO_ANSWER: &str = "Термінал не відповів вчасно";
/// A frame longer than this is not the terminal (a receipt is a few KB).
const MAX_FRAME: usize = 256 * 1024;
/// 100 000 ₴ — far above a shop's receipt, far below anything absurd.
const MAX_AMOUNT_CENTS: u64 = 10_000_000;

/// What the webview may ask the terminal. Nothing else reaches it.
#[derive(Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum TerminalOp {
    /// «Термінал вільний і приймає JSON» — clause 5.9.
    Ping,
    /// Vendor and model — service message `identify`.
    Identify,
    /// A card payment of `amount_cents` — clause 5.1.
    Purchase { amount_cents: u64 },
    /// What the terminal did last (or for a receipt number) — clause 5.32.
    LastReceipt { invoice: Option<String> },
}

/// What came back: `sent` false means the request never reached the terminal
/// (nothing can have been charged); `response` is the terminal's own JSON.
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct TerminalReply {
    pub sent: bool,
    pub response: Option<Value>,
    pub error: Option<String>,
}

impl TerminalReply {
    fn not_sent(error: impl Into<String>) -> Self {
        TerminalReply {
            sent: false,
            response: None,
            error: Some(error.into()),
        }
    }
    fn lost(error: impl Into<String>) -> Self {
        TerminalReply {
            sent: true,
            response: None,
            error: Some(error.into()),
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
        return Err("Вкажіть порт термінала (зазвичай 2000)".to_string());
    }
    Ok(SocketAddr::new(ip, port))
}

/// «12.30» — the protocol's amount: a dot and exactly two digits (clause 5.1.1).
pub fn amount_text(cents: u64) -> String {
    format!("{}.{:02}", cents / 100, cents % 100)
}

/// The JSON a request is, and the method its answer carries.
pub fn request_of(op: &TerminalOp) -> Result<(Value, &'static str), String> {
    Ok(match op {
        TerminalOp::Ping => (json!({ "method": "PingDevice", "step": 0 }), "PingDevice"),
        TerminalOp::Identify => (
            json!({ "method": "ServiceMessage", "step": 0, "params": { "msgType": "identify" } }),
            "ServiceMessage",
        ),
        TerminalOp::Purchase { amount_cents } => {
            if *amount_cents == 0 || *amount_cents > MAX_AMOUNT_CENTS {
                return Err("Сума для термінала поза межами".to_string());
            }
            (
                json!({
                    "method": "Purchase",
                    "step": 0,
                    "params": {
                        "amount": amount_text(*amount_cents),
                        "discount": "",
                        "merchantId": "0",
                        "facepay": "false",
                        "subMerchant": ""
                    }
                }),
                "Purchase",
            )
        }
        TerminalOp::LastReceipt { invoice } => {
            let invoice = invoice.as_deref().unwrap_or("").trim().to_string();
            if !invoice.chars().all(|c| c.is_ascii_digit()) || invoice.len() > 20 {
                return Err("Номер чека термінала — лише цифри".to_string());
            }
            (
                json!({ "method": "GetReceiptInfo", "step": 0, "params": { "invoiceNumber": invoice } }),
                "GetReceiptInfo",
            )
        }
    })
}

/// One message on the wire: the JSON and its 0x00; the handshake adds a 0x00 in front.
pub fn frame(message: &Value, handshake: bool) -> Vec<u8> {
    let mut out = Vec::new();
    if handshake {
        out.push(0);
    }
    out.extend_from_slice(message.to_string().as_bytes());
    out.push(0);
    out
}

/// Splits what the socket gives into whole messages at each 0x00, however the
/// network cut them; an empty message (two 0x00 in a row) is skipped.
#[derive(Default)]
pub struct FrameReader {
    buf: Vec<u8>,
}

impl FrameReader {
    pub fn push(&mut self, bytes: &[u8]) -> Result<Vec<Value>, String> {
        let mut out = Vec::new();
        for &b in bytes {
            if b == 0 {
                if !self.buf.is_empty() {
                    let raw = std::mem::take(&mut self.buf);
                    // A message that is not JSON is skipped rather than fatal:
                    // the next one may still be the answer.
                    if let Ok(v) = serde_json::from_slice::<Value>(&raw) {
                        out.push(v);
                    }
                }
            } else {
                if self.buf.len() >= MAX_FRAME {
                    return Err("Термінал надіслав завелике повідомлення".to_string());
                }
                self.buf.push(b);
            }
        }
        Ok(out)
    }
}

/// What to do with a message that came while an answer to `method` is awaited.
#[derive(Debug, PartialEq, Eq)]
pub enum Verdict {
    /// The answer — hand it to the till.
    Answer,
    /// A status or an echo of something else — keep reading.
    Skip,
}

pub fn judge(message: &Value, method: &str, msg_type: Option<&str>) -> Verdict {
    let got = message.get("method").and_then(Value::as_str).unwrap_or("");
    if got == "ServiceMessage" {
        let kind = message
            .get("params")
            .and_then(|p| p.get("msgType"))
            .and_then(Value::as_str)
            .unwrap_or("");
        // The terminal refusing the request: the till must see it.
        if kind == "deviceBusy" || kind == "methodNotImplemented" {
            return Verdict::Answer;
        }
        if method == "ServiceMessage" && Some(kind) == msg_type {
            return Verdict::Answer;
        }
        return Verdict::Skip;
    }
    if got == method {
        Verdict::Answer
    } else {
        Verdict::Skip
    }
}

struct Link {
    addr: SocketAddr,
    stream: TcpStream,
    reader: FrameReader,
}

impl Link {
    /// The terminal speaks only when asked, so whatever already waits on a
    /// kept link before a request — a late answer to the last operation, the
    /// rest or the start of a cut frame — is stale. Left there, a half frame
    /// glues onto the next answer and spoils it, and a whole one could pass
    /// for the answer to this request. Read it off and forget it.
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

/// One terminal link per till: the operation lock and, beside it, a clone of
/// the socket for the interrupt — which must reach the terminal WHILE a
/// purchase holds the lock.
pub struct Terminal {
    link: Mutex<Option<Link>>,
    interrupt: Mutex<Option<TcpStream>>,
    handshake_pause: Duration,
    purchase_deadline: Duration,
}

impl Terminal {
    pub const fn new(handshake_pause: Duration) -> Self {
        Terminal {
            link: Mutex::new(None),
            interrupt: Mutex::new(None),
            handshake_pause,
            purchase_deadline: PURCHASE_DEADLINE,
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
        let mut link = Link {
            addr,
            stream,
            reader: FrameReader::default(),
        };
        let ping = json!({ "method": "PingDevice", "step": 0 });
        link.stream
            .write_all(&frame(&ping, true))
            .map_err(|e| format!("Термінал не прийняв з'єднання: {e}"))?;
        read_answer(&mut link, "PingDevice", None, QUICK_DEADLINE)
            .map_err(|e| format!("Термінал не відповів на перевірку зв'язку: {e}"))?;
        std::thread::sleep(self.handshake_pause);
        Ok(link)
    }

    /// The live link to `addr`, checked by a ping; a fresh one if that fails.
    fn ready_link<'a>(
        &self,
        slot: &'a mut Option<Link>,
        addr: SocketAddr,
    ) -> Result<&'a mut Link, String> {
        let alive = match slot.as_mut() {
            Some(link) if link.addr == addr => {
                link.drop_stale();
                let ping = json!({ "method": "PingDevice", "step": 0 });
                link.stream.write_all(&frame(&ping, false)).is_ok()
                    && read_answer(link, "PingDevice", None, QUICK_DEADLINE).is_ok()
            }
            _ => false,
        };
        if !alive {
            *slot = None;
            *self.interrupt.lock().unwrap_or_else(|p| p.into_inner()) = None;
            let link = self.connect(addr)?;
            if let Ok(clone) = link.stream.try_clone() {
                *self.interrupt.lock().unwrap_or_else(|p| p.into_inner()) = Some(clone);
            }
            *slot = Some(link);
        }
        Ok(slot.as_mut().expect("link just set"))
    }

    fn drop_link(&self, slot: &mut Option<Link>) {
        *slot = None;
        *self.interrupt.lock().unwrap_or_else(|p| p.into_inner()) = None;
    }

    /// One operation, start to finish. Another one running is a refusal
    /// before anything is sent.
    pub fn run(&self, addr: SocketAddr, op: &TerminalOp) -> TerminalReply {
        let (request, method) = match request_of(op) {
            Ok(r) => r,
            Err(e) => return TerminalReply::not_sent(e),
        };
        let msg_type = (method == "ServiceMessage").then_some("identify");
        let deadline = match op {
            TerminalOp::Purchase { .. } => self.purchase_deadline,
            _ => QUICK_DEADLINE,
        };
        let mut guard = match self.link.try_lock() {
            Ok(g) => g,
            Err(std::sync::TryLockError::Poisoned(p)) => p.into_inner(),
            Err(std::sync::TryLockError::WouldBlock) => {
                return TerminalReply::not_sent("Термінал ще виконує попередню операцію")
            }
        };
        let link = match self.ready_link(&mut guard, addr) {
            Ok(link) => link,
            Err(e) => {
                self.drop_link(&mut guard);
                return TerminalReply::not_sent(e);
            }
        };
        link.drop_stale();
        if let Err(e) = link.stream.write_all(&frame(&request, false)) {
            // A write that failed outright on a link a ping just proved is a
            // connection lost under us; the bytes may have left. Say so.
            self.drop_link(&mut guard);
            return TerminalReply::lost(format!("Зв'язок з терміналом обірвався: {e}"));
        }
        match read_answer(link, method, msg_type, deadline) {
            Ok(answer) => TerminalReply {
                sent: true,
                response: Some(answer),
                error: None,
            },
            Err(e) => {
                // The till stops waiting, so the terminal must too: left alone
                // it would still take a card for a sale the till has given up
                // on. Ask it to stop and hear the purchase's own last word —
                // «1001» (stopped), or an approval that crossed the request.
                if matches!(op, TerminalOp::Purchase { .. }) && e == NO_ANSWER {
                    let stop = json!({ "method": "ServiceMessage", "step": 0, "params": { "msgType": "interrupt" } });
                    if link.stream.write_all(&frame(&stop, false)).is_ok() {
                        if let Ok(answer) = read_answer(link, method, msg_type, QUICK_DEADLINE) {
                            return TerminalReply {
                                sent: true,
                                response: Some(answer),
                                error: None,
                            };
                        }
                    }
                }
                self.drop_link(&mut guard);
                TerminalReply::lost(e)
            }
        }
    }

    /// Ask the terminal to stop the operation in progress (service message
    /// `interrupt`); its answer to the purchase then comes with code 1001.
    pub fn interrupt(&self) -> Result<(), String> {
        let mut guard = self.interrupt.lock().unwrap_or_else(|p| p.into_inner());
        let Some(stream) = guard.as_mut() else {
            return Err("Термінал не підключено".to_string());
        };
        let message =
            json!({ "method": "ServiceMessage", "step": 0, "params": { "msgType": "interrupt" } });
        stream
            .write_all(&frame(&message, false))
            .map_err(|e| format!("Не вдалося перервати: {e}"))
    }
}

fn read_answer(
    link: &mut Link,
    method: &str,
    msg_type: Option<&str>,
    limit: Duration,
) -> Result<Value, String> {
    let deadline = Instant::now() + limit;
    let mut chunk = [0u8; 4096];
    loop {
        if Instant::now() >= deadline {
            return Err(NO_ANSWER.to_string());
        }
        match link.stream.read(&mut chunk) {
            Ok(0) => return Err("Термінал закрив з'єднання".to_string()),
            Ok(n) => {
                for message in link.reader.push(&chunk[..n])? {
                    if judge(&message, method, msg_type) == Verdict::Answer {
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

static TERMINAL: Terminal = Terminal::new(AFTER_HANDSHAKE);

/// The one door from the webview to the terminal. Blocking network work runs
/// off the main thread, so the window stays live while the customer pays.
#[tauri::command]
pub async fn privat_terminal(
    host: String,
    port: Option<u16>,
    op: TerminalOp,
) -> Result<TerminalReply, String> {
    let addr = allowed_address(&host, port.unwrap_or(DEFAULT_PORT))?;
    tauri::async_runtime::spawn_blocking(move || TERMINAL.run(addr, &op))
        .await
        .map_err(|e| e.to_string())
}

/// «Скасувати» while the terminal waits for the card.
#[tauri::command]
pub async fn privat_terminal_interrupt() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| TERMINAL.interrupt())
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::sync::mpsc;
    use std::thread;

    #[test]
    fn amounts_have_a_dot_and_two_digits() {
        assert_eq!(amount_text(0), "0.00");
        assert_eq!(amount_text(60), "0.60");
        assert_eq!(amount_text(1230), "12.30");
        assert_eq!(amount_text(100_000), "1000.00");
    }

    #[test]
    fn only_a_local_ip_is_a_terminal() {
        assert!(allowed_address("192.168.1.50", 2000).is_ok());
        assert!(allowed_address(" 10.0.0.7 ", 2000).is_ok());
        assert!(allowed_address("172.20.1.1", 2000).is_ok());
        assert!(allowed_address("169.254.10.10", 2000).is_ok());
        assert!(allowed_address("127.0.0.1", 2000).is_ok());
        assert!(allowed_address("fe80::1", 2000).is_ok());
        assert!(allowed_address("fd00::5", 2000).is_ok());
        assert!(allowed_address("8.8.8.8", 2000).is_err());
        assert!(allowed_address("172.32.0.1", 2000).is_err());
        assert!(allowed_address("2001:4860::8888", 2000).is_err());
        assert!(allowed_address("terminal.local", 2000).is_err());
        assert!(allowed_address("the-live.shop", 443).is_err());
        assert!(allowed_address("192.168.1.50", 0).is_err());
    }

    #[test]
    fn a_purchase_is_the_banks_own_shape() {
        let (request, method) = request_of(&TerminalOp::Purchase {
            amount_cents: 22_050,
        })
        .unwrap();
        assert_eq!(method, "Purchase");
        assert_eq!(
            request,
            json!({ "method": "Purchase", "step": 0, "params": {
                "amount": "220.50", "discount": "", "merchantId": "0", "facepay": "false", "subMerchant": ""
            }})
        );
        assert!(request_of(&TerminalOp::Purchase { amount_cents: 0 }).is_err());
        assert!(request_of(&TerminalOp::Purchase {
            amount_cents: MAX_AMOUNT_CENTS + 1
        })
        .is_err());
    }

    #[test]
    fn the_last_receipt_takes_digits_only() {
        let (request, _) = request_of(&TerminalOp::LastReceipt { invoice: None }).unwrap();
        assert_eq!(request["params"]["invoiceNumber"], "");
        let (request, _) = request_of(&TerminalOp::LastReceipt {
            invoice: Some("131220".into()),
        })
        .unwrap();
        assert_eq!(request["params"]["invoiceNumber"], "131220");
        assert!(request_of(&TerminalOp::LastReceipt {
            invoice: Some("1\",\"x".into())
        })
        .is_err());
    }

    #[test]
    fn the_ops_the_webview_can_name_are_closed() {
        let parse = |s: &str| serde_json::from_str::<TerminalOp>(s);
        assert_eq!(parse(r#"{"op":"ping"}"#).unwrap(), TerminalOp::Ping);
        assert_eq!(
            parse(r#"{"op":"purchase","amount_cents":100}"#).unwrap(),
            TerminalOp::Purchase { amount_cents: 100 }
        );
        assert!(parse(r#"{"op":"refund","amount_cents":100}"#).is_err());
        assert!(parse(r#"{"op":"purchase","amount_cents":-1}"#).is_err());
    }

    #[test]
    fn frames_end_with_zero_and_the_handshake_starts_with_one() {
        let ping = json!({ "method": "PingDevice", "step": 0 });
        let plain = frame(&ping, false);
        assert_eq!(*plain.last().unwrap(), 0);
        assert_ne!(plain[0], 0);
        let hs = frame(&ping, true);
        assert_eq!(hs[0], 0);
        assert_eq!(&hs[1..], &plain[..]);
    }

    #[test]
    fn the_reader_joins_cut_messages_and_splits_glued_ones() {
        let mut r = FrameReader::default();
        assert!(r.push(br#"{"method":"Pur"#).unwrap().is_empty());
        let got = r
            .push(b"chase\"}\0\0{\"method\":\"PingDevice\"}\0{\"a\"")
            .unwrap();
        assert_eq!(got.len(), 2);
        assert_eq!(got[0]["method"], "Purchase");
        assert_eq!(got[1]["method"], "PingDevice");
        let got = r.push(b":1}\0not json\0").unwrap();
        assert_eq!(got, vec![json!({ "a": 1 })]);
    }

    #[test]
    fn busy_and_unknown_method_answer_status_messages_do_not() {
        let svc = |t: &str| json!({ "method": "ServiceMessage", "params": { "msgType": t } });
        assert_eq!(judge(&svc("deviceBusy"), "Purchase", None), Verdict::Answer);
        assert_eq!(
            judge(&svc("methodNotImplemented"), "Purchase", None),
            Verdict::Answer
        );
        assert_eq!(
            judge(&svc("getLastStatMsgCode"), "Purchase", None),
            Verdict::Skip
        );
        assert_eq!(
            judge(&svc("identify"), "ServiceMessage", Some("identify")),
            Verdict::Answer
        );
        assert_eq!(
            judge(&json!({ "method": "PingDevice" }), "Purchase", None),
            Verdict::Skip
        );
        assert_eq!(
            judge(&json!({ "method": "Purchase" }), "Purchase", None),
            Verdict::Answer
        );
    }

    /// A terminal on the loopback that answers like the bank's description.
    fn fake_terminal(
        script: impl FnOnce(&mut TcpStream, &mut FrameReader) + Send + 'static,
    ) -> SocketAddr {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut r = FrameReader::default();
            script(&mut s, &mut r);
        });
        addr
    }

    fn next(s: &mut TcpStream, r: &mut FrameReader) -> (Value, Vec<u8>) {
        let mut raw = Vec::new();
        let mut b = [0u8; 1];
        loop {
            s.read_exact(&mut b).unwrap();
            raw.push(b[0]);
            if let Some(v) = r.push(&b).unwrap().pop() {
                return (v, raw);
            }
        }
    }

    fn send(s: &mut TcpStream, v: Value) {
        s.write_all(&frame(&v, false)).unwrap();
    }

    fn pong() -> Value {
        json!({ "method": "PingDevice", "step": 0, "params": { "code": "00", "responseCode": "0000" }, "error": false, "errorDescription": "" })
    }

    #[test]
    fn a_purchase_shakes_hands_then_waits_through_status_messages() {
        let addr = fake_terminal(|s, r| {
            let (hello, raw) = next(s, r);
            assert_eq!(raw[0], 0, "the handshake starts with 0x00");
            assert_eq!(hello["method"], "PingDevice");
            send(s, pong());
            let (buy, raw) = next(s, r);
            assert_ne!(raw[0], 0);
            assert_eq!(buy["params"]["amount"], "15.00");
            send(
                s,
                json!({ "method": "ServiceMessage", "params": { "msgType": "getLastStatMsgCode", "LastStatMsgCode": "9" } }),
            );
            // Cut in two on purpose.
            let answer = frame(
                &json!({ "method": "Purchase", "step": 0, "params": { "responseCode": "0000", "rrn": "123" }, "error": false }),
                false,
            );
            s.write_all(&answer[..10]).unwrap();
            thread::sleep(Duration::from_millis(50));
            s.write_all(&answer[10..]).unwrap();
        });
        let t = Terminal::new(Duration::ZERO);
        let reply = t.run(addr, &TerminalOp::Purchase { amount_cents: 1500 });
        assert!(reply.sent);
        assert_eq!(reply.response.unwrap()["params"]["rrn"], "123");
    }

    #[test]
    fn the_link_is_kept_and_checked_by_a_ping_before_the_next_operation() {
        let addr = fake_terminal(|s, r| {
            next(s, r);
            send(s, pong());
            next(s, r); // identify
            send(
                s,
                json!({ "method": "ServiceMessage", "params": { "msgType": "identify", "vendor": "PAX", "model": "A920" }, "error": false }),
            );
            let (ping, raw) = next(s, r);
            assert_eq!(ping["method"], "PingDevice");
            assert_ne!(raw[0], 0, "a ping on a live link is not a handshake");
            send(s, pong());
            let (_, _) = next(s, r);
            send(s, pong());
        });
        let t = Terminal::new(Duration::ZERO);
        let first = t.run(addr, &TerminalOp::Identify);
        assert_eq!(first.response.unwrap()["params"]["model"], "A920");
        let second = t.run(addr, &TerminalOp::Ping);
        assert!(second.sent && second.response.is_some(), "{second:?}");
    }

    #[test]
    fn nothing_listening_is_not_sent() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        drop(listener);
        let reply =
            Terminal::new(Duration::ZERO).run(addr, &TerminalOp::Purchase { amount_cents: 100 });
        assert!(!reply.sent);
        assert!(reply.response.is_none());
    }

    #[test]
    fn a_link_lost_after_the_purchase_left_is_sent_without_answer() {
        let addr = fake_terminal(|s, r| {
            next(s, r);
            send(s, pong());
            next(s, r);
            // The terminal goes away mid-payment.
        });
        let reply =
            Terminal::new(Duration::ZERO).run(addr, &TerminalOp::Purchase { amount_cents: 100 });
        assert!(reply.sent);
        assert!(reply.response.is_none());
        assert!(reply.error.is_some());
    }

    #[test]
    fn an_interrupt_reaches_the_terminal_while_the_purchase_waits() {
        let (tx, rx) = mpsc::channel::<()>();
        let addr = fake_terminal(move |s, r| {
            next(s, r);
            send(s, pong());
            next(s, r); // purchase
            tx.send(()).unwrap();
            let (stop, _) = next(s, r);
            assert_eq!(stop["params"]["msgType"], "interrupt");
            send(
                s,
                json!({ "method": "ServiceMessage", "params": { "msgType": "interruptTransmitted" }, "error": false }),
            );
            send(
                s,
                json!({ "method": "Purchase", "params": { "responseCode": "1001" }, "error": true, "errorDescription": "Transaction cancelled" }),
            );
        });
        let t = std::sync::Arc::new(Terminal::new(Duration::ZERO));
        let buyer = {
            let t = t.clone();
            thread::spawn(move || t.run(addr, &TerminalOp::Purchase { amount_cents: 100 }))
        };
        rx.recv().unwrap();
        // A second operation is refused, not queued behind the first.
        assert!(!t.run(addr, &TerminalOp::Ping).sent);
        t.interrupt().unwrap();
        let reply = buyer.join().unwrap();
        assert_eq!(reply.response.unwrap()["params"]["responseCode"], "1001");
    }

    #[test]
    fn a_purchase_nobody_answered_in_time_is_stopped_on_the_terminal() {
        let addr = fake_terminal(|s, r| {
            next(s, r);
            send(s, pong());
            let (purchase, _) = next(s, r);
            assert_eq!(purchase["method"], "Purchase");
            // No card comes. The till gives up and says so:
            let (stop, _) = next(s, r);
            assert_eq!(stop["params"]["msgType"], "interrupt");
            send(
                s,
                json!({ "method": "Purchase", "step": 0, "params": { "responseCode": "1001" }, "error": true }),
            );
            thread::sleep(Duration::from_millis(50));
        });
        let mut t = Terminal::new(Duration::ZERO);
        t.purchase_deadline = Duration::from_millis(400);
        let reply = t.run(addr, &TerminalOp::Purchase { amount_cents: 100 });
        assert!(reply.sent);
        assert_eq!(reply.response.unwrap()["params"]["responseCode"], "1001");
    }

    fn purchase_answer(rrn: &str) -> Value {
        json!({ "method": "Purchase", "step": 0, "params": { "responseCode": "0000", "amount": "1.00", "rrn": rrn }, "error": false })
    }

    #[test]
    fn a_frame_cut_into_many_reads_is_put_back_together() {
        let addr = fake_terminal(|s, r| {
            next(s, r);
            // The handshake answer cut right before its 0x00.
            let pong = frame(&pong(), false);
            s.write_all(&pong[..pong.len() - 1]).unwrap();
            thread::sleep(Duration::from_millis(30));
            s.write_all(&pong[pong.len() - 1..]).unwrap();
            next(s, r);
            // A status and the answer, each sent a few bytes at a time.
            let mut wire = frame(
                &json!({ "method": "ServiceMessage", "params": { "msgType": "getLastStatMsgCode", "LastStatMsgCode": "3" } }),
                false,
            );
            wire.extend(frame(&purchase_answer("CUT"), false));
            for piece in wire.chunks(7) {
                s.write_all(piece).unwrap();
                s.flush().unwrap();
                thread::sleep(Duration::from_millis(5));
            }
        });
        let reply =
            Terminal::new(Duration::ZERO).run(addr, &TerminalOp::Purchase { amount_cents: 100 });
        assert!(reply.sent, "{reply:?}");
        assert_eq!(reply.response.unwrap()["params"]["rrn"], "CUT");
    }

    #[test]
    fn frames_glued_in_one_read_give_the_answer_and_leave_nothing_for_the_next_one() {
        let addr = fake_terminal(|s, r| {
            next(s, r);
            send(s, pong());
            // The purchase; then a status, the answer and the start of a
            // stray frame, in one write.
            next(s, r);
            let mut glued = frame(
                &json!({ "method": "ServiceMessage", "params": { "msgType": "getLastStatMsgCode", "LastStatMsgCode": "9" } }),
                false,
            );
            glued.extend(frame(&purchase_answer("FIRST"), false));
            let stray = frame(&purchase_answer("STRAY"), false);
            glued.extend(&stray[..stray.len() / 2]);
            s.write_all(&glued).unwrap();
            // The next operation on the same link: a ping, then the purchase.
            let (ping, _) = next(s, r);
            assert_eq!(ping["method"], "PingDevice");
            send(s, pong());
            next(s, r);
            send(s, purchase_answer("SECOND"));
        });
        let t = Terminal::new(Duration::ZERO);
        let first = t.run(addr, &TerminalOp::Purchase { amount_cents: 100 });
        assert_eq!(first.response.unwrap()["params"]["rrn"], "FIRST");
        let started = Instant::now();
        let second = t.run(addr, &TerminalOp::Purchase { amount_cents: 100 });
        assert_eq!(
            second.response.unwrap()["params"]["rrn"],
            "SECOND",
            "{:?}",
            started.elapsed()
        );
        assert!(
            started.elapsed() < Duration::from_secs(2),
            "the stray half must not stall the link"
        );
    }

    #[test]
    fn a_late_frame_from_the_last_operation_never_answers_the_next() {
        let (late_sent, late_seen) = mpsc::channel::<()>();
        let addr = fake_terminal(move |s, r| {
            next(s, r);
            send(s, pong());
            next(s, r); // first purchase
            send(s, purchase_answer("FIRST"));
            // Late: a second copy of that answer and half of another frame,
            // left on the kept link before the till's next request.
            thread::sleep(Duration::from_millis(50));
            let mut late = frame(&purchase_answer("LATE"), false);
            let half = frame(&purchase_answer("HALF"), false);
            late.extend(&half[..half.len() / 2]);
            s.write_all(&late).unwrap();
            late_sent.send(()).unwrap();
            let (ping, _) = next(s, r);
            assert_eq!(ping["method"], "PingDevice");
            send(s, pong());
            let (buy, _) = next(s, r);
            assert_eq!(buy["method"], "Purchase");
            send(s, purchase_answer("SECOND"));
        });
        let t = Terminal::new(Duration::ZERO);
        let first = t.run(addr, &TerminalOp::Purchase { amount_cents: 100 });
        assert_eq!(first.response.unwrap()["params"]["rrn"], "FIRST");
        late_seen.recv().unwrap();
        thread::sleep(Duration::from_millis(100));
        let started = Instant::now();
        let second = t.run(addr, &TerminalOp::Purchase { amount_cents: 100 });
        assert!(second.sent, "{second:?}");
        assert_eq!(second.response.unwrap()["params"]["rrn"], "SECOND");
        assert!(
            started.elapsed() < Duration::from_secs(2),
            "the late half must not stall the link"
        );
    }
}
