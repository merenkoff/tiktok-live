// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

//! Ingenico card terminals over the «B-POS Light» protocol
//! (TechDocs/POS_CARD_TERMINAL_UKRSIBBANK.md). The description is Ingenico's
//! «B-POS Light. Протокол для простої інтеграції», version 1.10 of 30.04.2024,
//! published by UKRSIBBANK (ukrsibbank.com/wp-content/uploads/Other/B-POS_Light_v1.10_UA.pdf)
//! together with its integration instruction (Intruktsiya_integratsii_s_kassoy.pdf).
//!
//! The protocol is the bank-neutral one of Ingenico's Ukrainian terminal
//! software, not UKRSIBBANK's own, so this command is named after the protocol:
//! another acquirer whose Ingenico terminals the bank switches to B-POS Light
//! (ПУМБ's DESK 2600 / AXIUM DX8000 are said to use B-POS) reuses it as is,
//! with a module of its own.
//!
//! Wire format (clause 2 of the description):
//!   STX(0x02) · length (2 bytes, big-endian, the C reader in the description
//!   reads them as raw bytes) · data · LRC.
//! The data is ASCII `TAG=value;` pairs. The LRC is the XOR of the bytes «from
//! the packet's length to the end of the packet, i.e. only the data» — the
//! description says both; we SEND the XOR over the length bytes and the data
//! and ACCEPT either reading. The receiver answers ACK (0x06) within 6 s, or
//! NAK (0x15) on a bad LRC, the sender repeats up to three times and then sends
//! EOT (0x04). EOT from the till while the terminal waits for the card cancels
//! the purchase: its answer then comes with RC=1001.
//!
//! A purchase (`REQ=PUR`) MUST be confirmed (`REQ=CON;INVOICE=n;`), otherwise
//! the terminal cancels it by itself once the bank's timeout passes. This side
//! confirms at once, in the same operation, and ONLY an approved purchase of
//! exactly the asked sum — a partial approval is left unconfirmed and so
//! cancelled by the terminal.
//!
//! Over Ethernet/Wi-Fi the bank's instruction gives port 2100 or 2000 and an
//! address the terminal takes by DHCP; the till connects to it as a client,
//! one operation per connection. USB/COM (115200 8N1) is not done here yet.
//!
//! The trust limits are those of `privat_terminal.rs`: the command is not
//! ACL-gated (TechDocs/POS_MODULE_TAURI_CAPABILITIES.md), so the address is an
//! IP literal on the local network and the operations are a closed list
//! (`BposOp`): the terminal's acquirer list and a PURCHASE. Never a void
//! (CAN), a partial void (PRV), a refund (REF) or a settlement (SET).

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::{ErrorKind, Read, Write};
use std::net::{IpAddr, SocketAddr, TcpStream};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// One of the two ports of the bank's instruction (the other is 2100).
pub const DEFAULT_PORT: u16 = 2000;

const STX: u8 = 0x02;
const ACK: u8 = 0x06;
const NAK: u8 = 0x15;
const EOT: u8 = 0x04;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
const WRITE_TIMEOUT: Duration = Duration::from_secs(5);
/// How long a read blocks before the deadline is looked at again.
const READ_SLICE: Duration = Duration::from_millis(250);
/// «протягом 6 секунд підтвердити прийом відправкою байта ACK».
const ACK_WAIT: Duration = Duration::from_secs(6);
/// «NAK може відправлятися до трьох разів».
const MAX_NAKS: u32 = 3;
/// The acquirer list: the terminal answers at once.
const QUICK_DEADLINE: Duration = Duration::from_secs(15);
/// A purchase waits for the customer's card, PIN and the bank's host.
const PURCHASE_DEADLINE: Duration = Duration::from_secs(180);
/// The confirmation is local to the terminal.
const CONFIRM_DEADLINE: Duration = Duration::from_secs(15);
/// 100 000 ₴ — the same cap as PrivatBank's command.
const MAX_AMOUNT_CENTS: u64 = 10_000_000;
/// AMOUNT is a DWORD in the description.
const _: () = assert!(MAX_AMOUNT_CENTS <= u32::MAX as u64);

/// What the webview may ask the terminal. Nothing else reaches it.
#[derive(Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum BposOp {
    /// `REQ=ACQ` — the MIDs and TIDs on the terminal: the connection check.
    Acquirers,
    /// `REQ=PUR;AMOUNT=n;` and, if approved for exactly n, `REQ=CON`.
    Purchase { amount_cents: u64 },
}

/// One answer of the terminal: its `TAG=value` pairs.
pub type Fields = BTreeMap<String, String>;

/// `sent` false: nothing reached the terminal, nothing can have been charged.
/// `sent` true and no `response`: the request left and the answer was lost.
/// `confirmation`: the terminal's answer to `REQ=CON`, after an approved
/// purchase only; `None` with a `response` approved means the confirmation did
/// not go through and `error` says why.
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct BposReply {
    pub sent: bool,
    pub response: Option<Fields>,
    pub confirmation: Option<Fields>,
    pub error: Option<String>,
}

impl BposReply {
    fn not_sent(error: impl Into<String>) -> Self {
        BposReply {
            sent: false,
            response: None,
            confirmation: None,
            error: Some(error.into()),
        }
    }
    fn lost(error: impl Into<String>) -> Self {
        BposReply {
            sent: true,
            response: None,
            confirmation: None,
            error: Some(error.into()),
        }
    }
}

/// The terminal's address must be an IP on THIS network — the rule of
/// `privat_terminal::allowed_address`, kept in one place.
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
        return Err("Вкажіть порт термінала (зазвичай 2000 або 2100)".to_string());
    }
    Ok(SocketAddr::new(ip, port))
}

/// The XOR the description's `getLRC` computes.
pub fn lrc(bytes: &[u8]) -> u8 {
    bytes.iter().fold(0, |acc, b| acc ^ b)
}

/// One packet: STX, the data's length (2 bytes, big-endian), the data, LRC
/// over the length and the data.
pub fn encode(data: &str) -> Result<Vec<u8>, String> {
    let bytes = data.as_bytes();
    if !data.is_ascii() || bytes.len() > u16::MAX as usize {
        return Err("Запит до термінала не ASCII або задовгий".to_string());
    }
    let len = (bytes.len() as u16).to_be_bytes();
    let mut out = Vec::with_capacity(bytes.len() + 4);
    out.push(STX);
    out.extend_from_slice(&len);
    out.extend_from_slice(bytes);
    let mut sum = lrc(&len);
    sum ^= lrc(bytes);
    out.push(sum);
    Ok(out)
}

/// The data of a request — only from values this side made, so no escaping.
pub fn request_of(op: &BposOp) -> Result<(String, &'static str), String> {
    Ok(match op {
        BposOp::Acquirers => ("REQ=ACQ;".to_string(), "ACQ"),
        BposOp::Purchase { amount_cents } => {
            if *amount_cents == 0 || *amount_cents > MAX_AMOUNT_CENTS {
                return Err("Сума для термінала поза межами".to_string());
            }
            (format!("REQ=PUR;AMOUNT={amount_cents};"), "PUR")
        }
    })
}

/// `REQ=CON;INVOICE=n;` — the receipt number the purchase answered with.
pub fn confirm_request(invoice: &str) -> Result<String, String> {
    let invoice = invoice.trim();
    if invoice.is_empty() || invoice.len() > 10 || !invoice.chars().all(|c| c.is_ascii_digit()) {
        return Err("Термінал не дав номер чека — оплату не підтверджено".to_string());
    }
    Ok(format!("REQ=CON;INVOICE={invoice};"))
}

/// `RESP=PUR;RC=0000;…` → its pairs. Tags are upper case; `;` and `=` inside a
/// value come escaped as `##3B##` / `##3D##` (QRDATA).
pub fn parse_fields(data: &str) -> Fields {
    data.split(';')
        .filter_map(|pair| pair.split_once('='))
        .map(|(k, v)| {
            (
                k.trim().to_ascii_uppercase(),
                v.replace("##3B##", ";").replace("##3D##", "="),
            )
        })
        .filter(|(k, _)| !k.is_empty())
        .collect()
}

/// `RC=0000` → 0; missing or not a number → None.
pub fn rc_of(fields: &Fields) -> Option<u32> {
    fields.get("RC").and_then(|v| v.trim().parse().ok())
}

/// What came off the wire.
#[derive(Debug, PartialEq, Eq)]
pub enum Event {
    Ack,
    Nak,
    Eot,
    /// A whole packet whose LRC checked out.
    Packet(String),
    /// A whole packet with a bad LRC (or not ASCII): answer NAK.
    Corrupt,
}

enum Stage {
    Idle,
    LenHi,
    LenLo(u8),
    Data { len: usize, hi: u8, lo: u8 },
}

/// Splits what the socket gives into events, however the network cut them.
pub struct PacketReader {
    stage: Stage,
    buf: Vec<u8>,
}

impl Default for PacketReader {
    fn default() -> Self {
        PacketReader {
            stage: Stage::Idle,
            buf: Vec::new(),
        }
    }
}

impl PacketReader {
    pub fn push(&mut self, bytes: &[u8]) -> Vec<Event> {
        let mut out = Vec::new();
        for &b in bytes {
            self.stage = match std::mem::replace(&mut self.stage, Stage::Idle) {
                Stage::Idle => match b {
                    STX => Stage::LenHi,
                    ACK => {
                        out.push(Event::Ack);
                        Stage::Idle
                    }
                    NAK => {
                        out.push(Event::Nak);
                        Stage::Idle
                    }
                    EOT => {
                        out.push(Event::Eot);
                        Stage::Idle
                    }
                    // Line noise between packets.
                    _ => Stage::Idle,
                },
                Stage::LenHi => Stage::LenLo(b),
                Stage::LenLo(hi) => {
                    self.buf.clear();
                    Stage::Data {
                        len: u16::from_be_bytes([hi, b]) as usize,
                        hi,
                        lo: b,
                    }
                }
                Stage::Data { len, hi, lo } => {
                    if self.buf.len() < len {
                        self.buf.push(b);
                        Stage::Data { len, hi, lo }
                    } else {
                        // `b` is the LRC. Either reading of the description.
                        let data_only = lrc(&self.buf);
                        let with_len = data_only ^ hi ^ lo;
                        let data = std::mem::take(&mut self.buf);
                        match String::from_utf8(data) {
                            Ok(s) if s.is_ascii() && (b == with_len || b == data_only) => {
                                out.push(Event::Packet(s))
                            }
                            _ => out.push(Event::Corrupt),
                        }
                        Stage::Idle
                    }
                }
            };
        }
        out
    }
}

/// One connection, one operation.
struct Session {
    stream: TcpStream,
    reader: PacketReader,
    /// Packets that came while an ACK was awaited.
    pending: Vec<String>,
}

impl Session {
    fn open(addr: SocketAddr) -> Result<Session, String> {
        let stream = TcpStream::connect_timeout(&addr, CONNECT_TIMEOUT)
            .map_err(|e| format!("Термінал не відповідає за адресою {addr}: {e}"))?;
        let _ = stream.set_nodelay(true);
        stream
            .set_write_timeout(Some(WRITE_TIMEOUT))
            .map_err(|e| e.to_string())?;
        stream
            .set_read_timeout(Some(READ_SLICE))
            .map_err(|e| e.to_string())?;
        Ok(Session {
            stream,
            reader: PacketReader::default(),
            pending: Vec::new(),
        })
    }

    fn read_events(&mut self) -> Result<Vec<Event>, String> {
        let mut chunk = [0u8; 1024];
        match self.stream.read(&mut chunk) {
            Ok(0) => Err("Термінал закрив з'єднання".to_string()),
            Ok(n) => Ok(self.reader.push(&chunk[..n])),
            Err(e)
                if matches!(
                    e.kind(),
                    ErrorKind::WouldBlock | ErrorKind::TimedOut | ErrorKind::Interrupted
                ) =>
            {
                Ok(Vec::new())
            }
            Err(e) => Err(format!("Зв'язок з терміналом обірвався: {e}")),
        }
    }

    fn write(&mut self, bytes: &[u8]) -> Result<(), String> {
        self.stream
            .write_all(bytes)
            .map_err(|e| format!("Зв'язок з терміналом обірвався: {e}"))
    }

    /// Sends a packet and waits for its ACK. `Err(Refused)` — the terminal
    /// NAKed it every time, so it did not take it; `Err(Lost)` — no ACK came.
    fn send(&mut self, data: &str) -> Result<(), SendError> {
        let packet = encode(data).map_err(SendError::Refused)?;
        let mut naks = 0;
        'attempt: loop {
            self.write(&packet).map_err(SendError::Lost)?;
            let deadline = Instant::now() + ACK_WAIT;
            while Instant::now() < deadline {
                // One read can hold the ACK and the answer behind it: every
                // event of the read is handled before returning, or the
                // answer is lost and the terminal waits for its own ACK.
                let mut acked = false;
                for event in self.read_events().map_err(SendError::Lost)? {
                    match event {
                        Event::Ack => acked = true,
                        // A late NAK after the ACK changes nothing.
                        Event::Nak if acked => {}
                        Event::Nak => {
                            naks += 1;
                            if naks >= MAX_NAKS {
                                let _ = self.write(&[EOT]);
                                return Err(SendError::Refused(
                                    "Термінал не прийняв запит (NAK)".to_string(),
                                ));
                            }
                            continue 'attempt;
                        }
                        // The answer came with the ACK or outran it (the ACK
                        // is then implied): keep it for `answer`.
                        Event::Packet(p) => {
                            let _ = self.write(&[ACK]);
                            self.pending.push(p);
                            acked = true;
                        }
                        Event::Corrupt => {
                            let _ = self.write(&[NAK]);
                        }
                        Event::Eot if acked => {
                            return Err(SendError::Lost(
                                "Термінал перервав обмін (EOT)".to_string(),
                            ))
                        }
                        Event::Eot => {
                            return Err(SendError::Refused(
                                "Термінал відмовився від обміну (EOT)".to_string(),
                            ))
                        }
                    }
                }
                if acked {
                    return Ok(());
                }
            }
            return Err(SendError::Lost(
                "Термінал не підтвердив прийом запиту".to_string(),
            ));
        }
    }

    /// Waits for `RESP=<code>`, ACKing every good packet and NAKing a bad one.
    fn answer(&mut self, code: &str, limit: Duration) -> Result<Fields, String> {
        let deadline = Instant::now() + limit;
        loop {
            for p in std::mem::take(&mut self.pending) {
                let fields = parse_fields(&p);
                if fields.get("RESP").map(String::as_str) == Some(code) {
                    return Ok(fields);
                }
            }
            if Instant::now() >= deadline {
                return Err("Термінал не відповів вчасно".to_string());
            }
            for event in self.read_events()? {
                match event {
                    Event::Packet(p) => {
                        self.write(&[ACK])?;
                        self.pending.push(p);
                    }
                    Event::Corrupt => self.write(&[NAK])?,
                    Event::Eot => return Err("Термінал перервав обмін (EOT)".to_string()),
                    Event::Ack | Event::Nak => {}
                }
            }
        }
    }
}

enum SendError {
    /// The terminal did not take the request.
    Refused(String),
    /// The bytes left and no ACK came.
    Lost(String),
}

/// One terminal link per till: the operation lock and, beside it, a clone of
/// the socket the cancel (EOT) goes through while a purchase holds the lock.
pub struct Terminal {
    busy: Mutex<()>,
    interrupt: Mutex<Option<TcpStream>>,
}

impl Terminal {
    pub const fn new() -> Self {
        Terminal {
            busy: Mutex::new(()),
            interrupt: Mutex::new(None),
        }
    }

    pub fn run(&self, addr: SocketAddr, op: &BposOp) -> BposReply {
        let (request, code) = match request_of(op) {
            Ok(r) => r,
            Err(e) => return BposReply::not_sent(e),
        };
        let _guard = match self.busy.try_lock() {
            Ok(g) => g,
            Err(std::sync::TryLockError::Poisoned(p)) => p.into_inner(),
            Err(std::sync::TryLockError::WouldBlock) => {
                return BposReply::not_sent("Термінал ще виконує попередню операцію")
            }
        };
        let mut session = match Session::open(addr) {
            Ok(s) => s,
            Err(e) => return BposReply::not_sent(e),
        };
        if let Ok(clone) = session.stream.try_clone() {
            *self.interrupt.lock().unwrap_or_else(|p| p.into_inner()) = Some(clone);
        }
        let reply = Self::exchange(&mut session, op, &request, code);
        *self.interrupt.lock().unwrap_or_else(|p| p.into_inner()) = None;
        reply
    }

    fn exchange(session: &mut Session, op: &BposOp, request: &str, code: &str) -> BposReply {
        match session.send(request) {
            Ok(()) => {}
            Err(SendError::Refused(e)) => return BposReply::not_sent(e),
            Err(SendError::Lost(e)) => return BposReply::lost(e),
        }
        let (deadline, asked) = match op {
            BposOp::Purchase { amount_cents } => (PURCHASE_DEADLINE, Some(*amount_cents)),
            BposOp::Acquirers => (QUICK_DEADLINE, None),
        };
        let response = match session.answer(code, deadline) {
            Ok(f) => f,
            Err(e) => return BposReply::lost(e),
        };
        let mut reply = BposReply {
            sent: true,
            response: Some(response.clone()),
            confirmation: None,
            error: None,
        };
        let Some(asked) = asked else { return reply };
        if rc_of(&response) != Some(0) {
            return reply;
        }
        // The example answers carry no AMOUNT; when it is there it must be the
        // asked sum, or the purchase is left to the terminal's auto-cancel.
        if let Some(took) = response.get("AMOUNT") {
            if took.trim().parse::<u64>().ok() != Some(asked) {
                reply.error = Some(format!(
                    "Термінал провів іншу суму ({took}) — оплату не підтверджено"
                ));
                return reply;
            }
        }
        let confirm = match confirm_request(response.get("INVOICE").map_or("", String::as_str)) {
            Ok(c) => c,
            Err(e) => {
                reply.error = Some(e);
                return reply;
            }
        };
        let sent = match session.send(&confirm) {
            Ok(()) => session.answer("CON", CONFIRM_DEADLINE),
            Err(SendError::Refused(e)) | Err(SendError::Lost(e)) => Err(e),
        };
        match sent {
            Ok(con) => reply.confirmation = Some(con),
            Err(e) => reply.error = Some(format!("Підтвердження оплати не дійшло: {e}")),
        }
        reply
    }

    /// «Скасувати» while the terminal waits for the card: EOT, after which the
    /// purchase answers RC=1001.
    pub fn interrupt(&self) -> Result<(), String> {
        let mut guard = self.interrupt.lock().unwrap_or_else(|p| p.into_inner());
        let Some(stream) = guard.as_mut() else {
            return Err("Термінал не підключено".to_string());
        };
        stream
            .write_all(&[EOT])
            .map_err(|e| format!("Не вдалося перервати: {e}"))
    }
}

impl Default for Terminal {
    fn default() -> Self {
        Self::new()
    }
}

static TERMINAL: Terminal = Terminal::new();

/// The one door from the webview to a B-POS Light terminal. Blocking network
/// work runs off the main thread, so the window stays live while the customer pays.
#[tauri::command]
pub async fn bpos_terminal(
    host: String,
    port: Option<u16>,
    op: BposOp,
) -> Result<BposReply, String> {
    let addr = allowed_address(&host, port.unwrap_or(DEFAULT_PORT))?;
    tauri::async_runtime::spawn_blocking(move || TERMINAL.run(addr, &op))
        .await
        .map_err(|e| e.to_string())
}

/// «Скасувати на терміналі» while it waits for the card.
#[tauri::command]
pub async fn bpos_terminal_interrupt() -> Result<(), String> {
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
    fn a_packet_is_stx_length_data_lrc() {
        let p = encode("REQ=CON;INVOICE=3;").unwrap();
        assert_eq!(p[0], STX);
        // 18 bytes of data — «0012» in the description's example.
        assert_eq!(&p[1..3], &[0x00, 0x12]);
        assert_eq!(&p[3..p.len() - 1], b"REQ=CON;INVOICE=3;");
        assert_eq!(p[p.len() - 1], lrc(&p[1..p.len() - 1]));
        assert!(encode("Сума").is_err());
    }

    #[test]
    fn the_reader_takes_either_lrc_and_naks_a_bad_one() {
        let data = b"RESP=CON;RC=0000;";
        let with_len = encode("RESP=CON;RC=0000;").unwrap();
        let mut data_only = with_len.clone();
        *data_only.last_mut().unwrap() = lrc(data);
        let mut bad = with_len.clone();
        *bad.last_mut().unwrap() ^= 0xff;
        let mut r = PacketReader::default();
        let mut stream = vec![ACK, b'x'];
        stream.extend(&with_len);
        stream.extend(&data_only);
        stream.extend(&bad);
        stream.push(EOT);
        let got = r.push(&stream);
        assert_eq!(
            got,
            vec![
                Event::Ack,
                Event::Packet("RESP=CON;RC=0000;".into()),
                Event::Packet("RESP=CON;RC=0000;".into()),
                Event::Corrupt,
                Event::Eot,
            ]
        );
    }

    #[test]
    fn the_reader_joins_cut_packets() {
        let p = encode("RESP=ACQ;RC=0;MID=BANK;TID=1,2;").unwrap();
        let mut r = PacketReader::default();
        assert!(r.push(&p[..2]).is_empty());
        assert!(r.push(&p[2..9]).is_empty());
        assert_eq!(
            r.push(&p[9..]),
            vec![Event::Packet("RESP=ACQ;RC=0;MID=BANK;TID=1,2;".into())]
        );
    }

    #[test]
    fn fields_are_the_descriptions_pairs() {
        let f = parse_fields("RESP=PUR;RC=0000;PAN=1234*1213;AUTH=123456;QRDATA=a##3B##b##3D##c;;");
        assert_eq!(f["RESP"], "PUR");
        assert_eq!(rc_of(&f), Some(0));
        assert_eq!(f["PAN"], "1234*1213");
        assert_eq!(f["QRDATA"], "a;b=c");
        assert_eq!(rc_of(&parse_fields("RESP=PUR;RC=1001;")), Some(1001));
        assert_eq!(rc_of(&parse_fields("RESP=PUR;")), None);
    }

    #[test]
    fn requests_are_a_closed_list() {
        assert_eq!(
            request_of(&BposOp::Purchase { amount_cents: 1500 }).unwrap(),
            ("REQ=PUR;AMOUNT=1500;".to_string(), "PUR")
        );
        assert!(request_of(&BposOp::Purchase { amount_cents: 0 }).is_err());
        assert!(request_of(&BposOp::Purchase {
            amount_cents: MAX_AMOUNT_CENTS + 1
        })
        .is_err());
        assert_eq!(
            request_of(&BposOp::Acquirers).unwrap(),
            ("REQ=ACQ;".to_string(), "ACQ")
        );
        assert_eq!(confirm_request("3").unwrap(), "REQ=CON;INVOICE=3;");
        assert!(confirm_request("").is_err());
        assert!(confirm_request("1;REQ=CAN").is_err());
        let parse = |s: &str| serde_json::from_str::<BposOp>(s);
        assert_eq!(parse(r#"{"op":"acquirers"}"#).unwrap(), BposOp::Acquirers);
        assert!(parse(r#"{"op":"cancel","invoice":"1"}"#).is_err());
        assert!(parse(r#"{"op":"refund","amount_cents":100}"#).is_err());
        assert!(parse(r#"{"op":"purchase","amount_cents":-1}"#).is_err());
    }

    #[test]
    fn only_a_local_ip_is_a_terminal() {
        assert!(allowed_address("192.168.1.50", 2100).is_ok());
        assert!(allowed_address("127.0.0.1", 2000).is_ok());
        assert!(allowed_address("8.8.8.8", 2000).is_err());
        assert!(allowed_address("terminal.local", 2000).is_err());
        assert!(allowed_address("192.168.1.50", 0).is_err());
    }

    // ── A terminal on the loopback that speaks the description's protocol ──

    struct Fake {
        s: TcpStream,
        r: PacketReader,
    }

    impl Fake {
        /// The next packet from the till, ACKed.
        fn recv(&mut self) -> String {
            loop {
                let mut b = [0u8; 1];
                self.s.read_exact(&mut b).unwrap();
                for e in self.r.push(&b) {
                    if let Event::Packet(p) = e {
                        self.s.write_all(&[ACK]).unwrap();
                        return p;
                    }
                }
            }
        }
        /// The next single control byte from the till.
        fn control(&mut self) -> Event {
            loop {
                let mut b = [0u8; 1];
                self.s.read_exact(&mut b).unwrap();
                if let Some(e) = self.r.push(&b).pop() {
                    return e;
                }
            }
        }
        /// A packet to the till; waits for its ACK.
        fn send(&mut self, data: &str) {
            self.s.write_all(&encode(data).unwrap()).unwrap();
            assert_eq!(self.control(), Event::Ack);
        }
    }

    fn fake_terminal(script: impl FnOnce(&mut Fake) + Send + 'static) -> SocketAddr {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        thread::spawn(move || {
            let (s, _) = listener.accept().unwrap();
            script(&mut Fake {
                s,
                r: PacketReader::default(),
            });
        });
        addr
    }

    const APPROVED: &str = "RESP=PUR;RC=0000;PAN=1234*1213;DATETIM=20170101120000;AUTH=123456;MID=BANK;TID=12123123;INVOICE=3;BATCH=1;CARDTYPE=CHIP;PAYSYS=VISA;RRN=000000123456;";

    #[test]
    fn an_approved_purchase_is_confirmed_at_once() {
        let addr = fake_terminal(|t| {
            assert_eq!(t.recv(), "REQ=PUR;AMOUNT=1500;");
            t.send(APPROVED);
            assert_eq!(t.recv(), "REQ=CON;INVOICE=3;");
            t.send("RESP=CON;RC=0000;");
        });
        let reply = Terminal::new().run(addr, &BposOp::Purchase { amount_cents: 1500 });
        assert!(reply.sent, "{reply:?}");
        assert_eq!(reply.response.unwrap()["AUTH"], "123456");
        assert_eq!(reply.confirmation.unwrap()["RC"], "0000");
        assert!(reply.error.is_none());
    }

    #[test]
    fn an_answer_in_the_same_read_as_the_ack_is_kept() {
        let addr = fake_terminal(|t| {
            // Read the request without ACKing it, then send ACK and the
            // answer in one write — one read on the till's side.
            loop {
                let mut b = [0u8; 1];
                t.s.read_exact(&mut b).unwrap();
                if t.r.push(&b).iter().any(|e| matches!(e, Event::Packet(_))) {
                    break;
                }
            }
            let mut bytes = vec![ACK];
            bytes.extend(encode("RESP=ACQ;RC=0;MID=BANK;TID=12123123;").unwrap());
            t.s.write_all(&bytes).unwrap();
            assert_eq!(t.control(), Event::Ack);
        });
        let reply = Terminal::new().run(addr, &BposOp::Acquirers);
        assert_eq!(reply.response.unwrap()["TID"], "12123123");
    }

    #[test]
    fn a_nak_resends_the_request() {
        let addr = fake_terminal(|t| {
            // Read the first copy, refuse it.
            loop {
                let mut b = [0u8; 1];
                t.s.read_exact(&mut b).unwrap();
                if t.r.push(&b).iter().any(|e| matches!(e, Event::Packet(_))) {
                    break;
                }
            }
            t.s.write_all(&[NAK]).unwrap();
            assert_eq!(t.recv(), "REQ=ACQ;");
            t.send("RESP=ACQ;RC=0;MID=BANK;TID=12123123;");
        });
        let reply = Terminal::new().run(addr, &BposOp::Acquirers);
        assert_eq!(reply.response.unwrap()["TID"], "12123123");
        assert!(reply.confirmation.is_none());
    }

    #[test]
    fn a_decline_or_another_sum_is_never_confirmed() {
        let addr = fake_terminal(|t| {
            t.recv();
            t.send("RESP=PUR;RC=0051;MID=BANK;TID=1;INVOICE=4;");
            // Nothing more must come: the next byte is the till hanging up.
            let mut b = [0u8; 1];
            assert_eq!(t.s.read(&mut b).unwrap(), 0);
        });
        let reply = Terminal::new().run(addr, &BposOp::Purchase { amount_cents: 100 });
        assert_eq!(reply.response.unwrap()["RC"], "0051");
        assert!(reply.confirmation.is_none());

        let addr = fake_terminal(|t| {
            t.recv();
            t.send("RESP=PUR;RC=0;AMOUNT=50;INVOICE=5;");
            let mut b = [0u8; 1];
            assert_eq!(t.s.read(&mut b).unwrap(), 0);
        });
        let reply = Terminal::new().run(addr, &BposOp::Purchase { amount_cents: 100 });
        assert!(reply.confirmation.is_none());
        assert!(reply.error.unwrap().contains("іншу суму"));
    }

    #[test]
    fn a_lost_confirmation_says_so() {
        let addr = fake_terminal(|t| {
            t.recv();
            t.send(APPROVED);
            t.recv();
            // The terminal goes away before answering CON.
        });
        let reply = Terminal::new().run(addr, &BposOp::Purchase { amount_cents: 1500 });
        assert!(reply.response.is_some());
        assert!(reply.confirmation.is_none());
        assert!(reply.error.unwrap().contains("Підтвердження"));
    }

    #[test]
    fn nothing_listening_is_not_sent_and_silence_after_sending_is_lost() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        drop(listener);
        let reply = Terminal::new().run(addr, &BposOp::Purchase { amount_cents: 100 });
        assert!(!reply.sent);

        let addr = fake_terminal(|t| {
            t.recv();
            // The terminal goes away mid-payment.
        });
        let reply = Terminal::new().run(addr, &BposOp::Purchase { amount_cents: 100 });
        assert!(reply.sent);
        assert!(reply.response.is_none());
    }

    #[test]
    fn the_cancel_is_an_eot_and_the_purchase_answers_1001() {
        let (tx, rx) = mpsc::channel::<()>();
        let addr = fake_terminal(move |t| {
            t.recv();
            tx.send(()).unwrap();
            assert_eq!(t.control(), Event::Eot);
            t.send("RESP=PUR;RC=1001;DATETIM=20170101120000;MID=BANK;TID=12123123;");
        });
        let term = std::sync::Arc::new(Terminal::new());
        let buyer = {
            let term = term.clone();
            thread::spawn(move || term.run(addr, &BposOp::Purchase { amount_cents: 100 }))
        };
        rx.recv().unwrap();
        // A second operation is refused, not queued behind the first.
        assert!(!term.run(addr, &BposOp::Acquirers).sent);
        term.interrupt().unwrap();
        let reply = buyer.join().unwrap();
        assert_eq!(reply.response.unwrap()["RC"], "1001");
        assert!(reply.confirmation.is_none());
    }
}
