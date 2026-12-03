// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

//! The pre-bill (café phase К4h, TechDocs/POS_TABLES.md §4.5): what the
//! guests are handed when they ask «рахунок, будь ласка».
//!
//! It is emphatically **not** a receipt, and the layout has to say so out
//! loud. Under Закон 265/95-ВР the settlement document is the fiscal receipt;
//! a pre-bill has no legal force whatever it looks like. So this document
//! carries «ПЕРЕДЧЕК» at double size and the line «НЕ Є РОЗРАХУНКОВИМ
//! ДОКУМЕНТОМ» right under it, and it carries none of the things that would
//! make it look like the real one: no «ЧЕК №», no fiscal block, no tax-office
//! QR, no «Дякуємо за покупку!». A guest who is given one and walks out has
//! not been given a receipt, and the paper must not be able to suggest
//! otherwise.
//!
//! Its own file with its own command, exactly like `kitchen_ticket.rs`: a
//! second document type shares the ESC/POS primitives (`receipt.rs`) and
//! nothing else. Same Win-1251 page code and the same raw job to a named OS
//! printer; paper carries no «·», so the parts of a heading are joined with
//! two spaces rather than a glyph the table would mangle.

use std::fs::OpenOptions;

use escpos::driver::FileDriver;
use escpos::utils::JustifyMode;
use serde::Deserialize;

use crate::hardware::encoding::{PrinterEncoding, TextPrinter};
use crate::hardware::receipt::{
    chars_per_line, divider, feedback_block, money, now_nanos, send_raw, two_col,
};

#[derive(Deserialize, Default)]
pub struct PrecheckItem {
    pub name: String,
    /// Already composed by the round when it fired — modifiers included.
    #[serde(default)]
    pub variant_label: String,
    pub quantity: i64,
    pub unit_price_cents: i64,
    pub line_total_cents: i64,
}

#[derive(Deserialize, Default)]
pub struct PrecheckData {
    pub table_name: String,
    #[serde(default)]
    pub hall_name: String,
    #[serde(default)]
    pub bill_no: Option<i64>,
    #[serde(default)]
    pub guests: Option<i64>,
    /// Already formatted by the host: when the table was seated.
    #[serde(default)]
    pub opened_at: String,
    /// Already formatted by the host: now.
    #[serde(default)]
    pub printed_at: String,
    #[serde(default)]
    pub waiter_name: String,
    pub items: Vec<PrecheckItem>,
    /// Σ of the lines, before any discount.
    pub total_cents: i64,
    /// The bill customer's card discount (the table's «Клієнт»), in kopecks:
    /// printed as its own line under the subtotal, and «РАЗОМ» then says the
    /// sum after it. Absent (0) from an older host and with no customer.
    #[serde(default)]
    pub discount_cents: i64,
    /// The words for that line — «Знижка клієнта 10%».
    #[serde(default)]
    pub discount_label: String,
    /// The guest menu's feedback sheet keyed to this table, printed as the QR
    /// «Оцініть нас» between the total and the closing line (phase F7). The
    /// host sends it only where the owner takes feedback; absent from an
    /// older host. It names no money and nothing fiscal, so the paper is no
    /// more a receipt with it than without.
    #[serde(default)]
    pub feedback_url: Option<String>,
    /// The Live Shop's attribution as the last lines of the paper — only where
    /// the super admin switched it on for the store (`store.attribution`). The
    /// host reads it, never a module; absent from an older host.
    #[serde(default)]
    pub attribution: bool,
}

const TITLE: &str = "ПЕРЕДЧЕК";
const DISCLAIMER: &str = "НЕ Є РОЗРАХУНКОВИМ ДОКУМЕНТОМ";

/// The profile-less form the tests use: Windows-1251 at its standard number, as
/// every release before encoding profiles printed.
#[cfg(test)]
fn build_precheck(bill: &PrecheckData, width: usize) -> Result<Vec<u8>, String> {
    build_precheck_with(bill, width, &PrinterEncoding::default())
}

fn build_precheck_with(
    bill: &PrecheckData,
    width: usize,
    encoding: &PrinterEncoding,
) -> Result<Vec<u8>, String> {
    let dir = std::env::temp_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("pos-precheck-{}.bin", now_nanos()));

    let mut open_opts = OpenOptions::new();
    open_opts.read(true).write(true).create(true).truncate(true);
    let driver = FileDriver::open_with_options(&path, &open_opts).map_err(|e| e.to_string())?;
    let mut printer = TextPrinter::new(driver, encoding, width);

    printer.init().map_err(|e| e.to_string())?;
    printer.justify(JustifyMode::CENTER).map_err(|e| e.to_string())?;

    // The two lines that do the legal work, and they come before anything a
    // guest could mistake for a total.
    printer.bold(true).map_err(|e| e.to_string())?;
    printer.size(2, 2).map_err(|e| e.to_string())?;
    printer.writeln(TITLE).map_err(|e| e.to_string())?;
    printer.reset_size().map_err(|e| e.to_string())?;
    printer.writeln(DISCLAIMER).map_err(|e| e.to_string())?;
    printer.bold(false).map_err(|e| e.to_string())?;

    printer.justify(JustifyMode::LEFT).map_err(|e| e.to_string())?;
    printer.writeln(&divider(width)).map_err(|e| e.to_string())?;

    let hall = bill.hall_name.trim();
    let head = if hall.is_empty() {
        format!("Стіл {}", bill.table_name)
    } else {
        format!("Стіл {}  {hall}", bill.table_name)
    };
    printer.bold(true).map_err(|e| e.to_string())?;
    printer.writeln(&head).map_err(|e| e.to_string())?;
    printer.bold(false).map_err(|e| e.to_string())?;

    let mut facts: Vec<String> = Vec::new();
    if let Some(no) = bill.bill_no {
        facts.push(format!("Рахунок {no}"));
    }
    if let Some(guests) = bill.guests.filter(|g| *g > 0) {
        facts.push(format!("{guests} гост."));
    }
    if !facts.is_empty() {
        printer.writeln(&facts.join("  ")).map_err(|e| e.to_string())?;
    }

    let mut when: Vec<String> = Vec::new();
    if !bill.opened_at.trim().is_empty() {
        when.push(format!("Відкрито {}", bill.opened_at.trim()));
    }
    if !bill.waiter_name.trim().is_empty() {
        when.push(bill.waiter_name.trim().to_string());
    }
    if !when.is_empty() {
        printer.writeln(&when.join("  ")).map_err(|e| e.to_string())?;
    }

    printer.writeln(&divider(width)).map_err(|e| e.to_string())?;

    for item in &bill.items {
        let label = item.variant_label.trim();
        let title = if label.is_empty() {
            item.name.clone()
        } else {
            format!("{} {label}", item.name)
        };
        printer.writeln(&title).map_err(|e| e.to_string())?;
        printer
            .writeln(&two_col(
                width,
                &format!("  {} x {}", item.quantity, money(item.unit_price_cents)),
                &money(item.line_total_cents),
            ))
            .map_err(|e| e.to_string())?;
    }

    printer.writeln(&divider(width)).map_err(|e| e.to_string())?;
    // A customer's discount: the subtotal, the discount, then the total after
    // it — so the guest sees what came off and why. Never more than the lines.
    let discount = bill.discount_cents.clamp(0, bill.total_cents.max(0));
    let total = bill.total_cents - discount;
    if discount > 0 {
        let label = if bill.discount_label.trim().is_empty() {
            "Знижка"
        } else {
            bill.discount_label.trim()
        };
        printer
            .writeln(&two_col(width, "Сума", &money(bill.total_cents)))
            .map_err(|e| e.to_string())?;
        printer
            .writeln(&two_col(width, label, &format!("-{}", money(discount))))
            .map_err(|e| e.to_string())?;
    }
    // «РАЗОМ», never «ДО СПЛАТИ»: the second is the regulation's own wording
    // for a fiscal receipt (рядок 24), and a pre-bill borrowing it would be
    // the very impersonation the disclaimer above denies.
    printer.bold(true).map_err(|e| e.to_string())?;
    printer.size(1, 2).map_err(|e| e.to_string())?;
    printer
        .writeln(&two_col(width, "РАЗОМ", &money(total)))
        .map_err(|e| e.to_string())?;
    printer.reset_size().map_err(|e| e.to_string())?;
    printer.bold(false).map_err(|e| e.to_string())?;

    // Under the total, above the closing line: the guest has the paper in
    // hand at exactly the moment Toast's «while they are still in the room»
    // means, and the disclaimer still closes the sheet.
    if let Some(url) = bill.feedback_url.as_deref().map(str::trim).filter(|u| !u.is_empty()) {
        feedback_block(&mut printer, width, url)?;
    }

    printer.writeln(&divider(width)).map_err(|e| e.to_string())?;
    printer.justify(JustifyMode::CENTER).map_err(|e| e.to_string())?;
    // Said twice on purpose: the guest reads the bottom of the paper, and
    // this is the one sentence the law cares about.
    printer.writeln(DISCLAIMER).map_err(|e| e.to_string())?;
    printer
        .writeln("Розрахунковий документ видається після оплати")
        .map_err(|e| e.to_string())?;
    if !bill.printed_at.trim().is_empty() {
        printer.writeln(bill.printed_at.trim()).map_err(|e| e.to_string())?;
    }
    if bill.attribution {
        printer.attribution().map_err(|e| e.to_string())?;
    }

    printer.print_cut().map_err(|e| e.to_string())?;

    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&path);
    Ok(bytes)
}

/// Print one pre-bill to a named OS printer. Same trust surface as
/// `print_receipt` and `print_kitchen_ticket` — a printer name and text —
/// and the same checklist answer (TechDocs/POS_MODULE_TAURI_CAPABILITIES.md
/// §7): no paths, no network, nothing beyond the printer the host names.
#[tauri::command]
pub fn print_precheck(
    printer_name: String,
    bill: PrecheckData,
    paper_width_mm: Option<u16>,
    encoding: Option<PrinterEncoding>,
) -> Result<(), String> {
    let bytes = build_precheck_with(&bill, chars_per_line(paper_width_mm), &encoding.unwrap_or_default())?;
    send_raw(&printer_name, &bytes, "Передчек")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hardware::receipt::test_util::{contains, win1251};

    const CHARS_58MM: usize = 32;

    fn base() -> PrecheckData {
        PrecheckData {
            table_name: "5".into(),
            hall_name: "Зала".into(),
            bill_no: Some(12),
            guests: Some(4),
            opened_at: "19:40".into(),
            printed_at: "20:41".into(),
            waiter_name: "Марта".into(),
            items: vec![
                PrecheckItem {
                    name: "Латте".into(),
                    variant_label: "M вівсяне".into(),
                    quantity: 2,
                    unit_price_cents: 8000,
                    line_total_cents: 16000,
                },
                PrecheckItem {
                    name: "Чізкейк".into(),
                    variant_label: "".into(),
                    quantity: 1,
                    unit_price_cents: 7500,
                    line_total_cents: 7500,
                },
            ],
            total_cents: 23500,
            discount_cents: 0,
            discount_label: String::new(),
            feedback_url: None,
            attribution: false,
        }
    }

    #[test]
    fn a_customer_discount_is_its_own_line_and_the_total_follows_it() {
        let mut bill = base();
        bill.discount_cents = 2350;
        bill.discount_label = "Знижка клієнта 10%".into();
        let bytes = build_precheck(&bill, CHARS_58MM).unwrap();
        let subtotal = position(&bytes, &win1251("Сума"));
        let line = position(&bytes, &win1251("Знижка клієнта 10%"));
        let total = position(&bytes, &win1251("РАЗОМ"));
        assert!(subtotal < line && line < total);
        assert!(contains(&bytes[subtotal..line], &win1251("235.00")));
        assert!(contains(&bytes[line..total], &win1251("-23.50")));
        assert!(contains(&bytes[total..], &win1251("211.50")));
        assert!(!contains(&bytes, &win1251("ДО СПЛАТИ")));
    }

    #[test]
    fn without_a_discount_there_is_no_subtotal_line() {
        let bytes = build_precheck(&base(), CHARS_58MM).unwrap();
        assert!(!contains(&bytes, &win1251("Сума")));
        assert!(!contains(&bytes, &win1251("Знижка")));
    }

    fn position(bytes: &[u8], needle: &[u8]) -> usize {
        bytes.windows(needle.len()).position(|w| w == needle).unwrap()
    }

    fn count(bytes: &[u8], needle: &[u8]) -> usize {
        bytes.windows(needle.len()).filter(|w| *w == needle).count()
    }

    #[test]
    fn it_says_what_it_is_before_it_says_any_money() {
        let bytes = build_precheck(&base(), CHARS_58MM).unwrap();
        // GS ! 0x11 = width ×2, height ×2 — before the title.
        let double = position(&bytes, &[0x1D, 0x21, 0x11]);
        let title = position(&bytes, &win1251(TITLE));
        let disclaimer = position(&bytes, &win1251(DISCLAIMER));
        let first_price = position(&bytes, &win1251("80.00"));
        assert!(double < title);
        assert!(title < disclaimer);
        assert!(disclaimer < first_price);
        // And again at the bottom, where the guest reads.
        assert_eq!(count(&bytes, &win1251(DISCLAIMER)), 2);
    }

    #[test]
    fn it_carries_none_of_the_marks_of_a_real_receipt() {
        let bytes = build_precheck(&base(), CHARS_58MM).unwrap();
        // «чек» appears on this paper only as the tail of «ПЕРЕДЧЕК» — never
        // as «ЧЕК №», which is the fiscal receipt's own line.
        assert_eq!(count(&bytes, &win1251("ЧЕК")), count(&bytes, &win1251("ПЕРЕДЧЕК")));
        assert!(!contains(&bytes, &win1251("ЧЕК №")));
        assert!(!contains(&bytes, &win1251("ФІСКАЛЬНИЙ")));
        assert!(!contains(&bytes, &win1251("ФН ПРРО")));
        assert!(!contains(&bytes, &win1251("ДО СПЛАТИ")));
        assert!(!contains(&bytes, &win1251("ПДВ")));
        assert!(!contains(&bytes, &win1251("Дякуємо")));
        // The word it does use for the sum.
        assert!(contains(&bytes, &win1251("РАЗОМ")));
    }

    #[test]
    fn the_table_and_the_lines_read_in_the_order_the_evening_happened() {
        let bytes = build_precheck(&base(), CHARS_58MM).unwrap();
        let table = position(&bytes, &win1251("Стіл 5  Зала"));
        let facts = position(&bytes, &win1251("Рахунок 12  4 гост."));
        let opened = position(&bytes, &win1251("Відкрито 19:40  Марта"));
        let latte = position(&bytes, &win1251("Латте M вівсяне"));
        let qty = position(&bytes, &win1251("  2 x 80.00"));
        let cheesecake = position(&bytes, &win1251("Чізкейк"));
        let total = position(&bytes, &win1251("РАЗОМ"));
        assert!(table < facts && facts < opened && opened < latte);
        assert!(latte < qty && qty < cheesecake && cheesecake < total);
        assert!(contains(&bytes[total..], &win1251("235.00")));
        assert!(contains(&bytes, &win1251("20:41")));
    }

    #[test]
    fn the_feedback_qr_sits_between_the_total_and_the_closing_line() {
        use crate::hardware::receipt::{FEEDBACK_CAPTION, FEEDBACK_TITLE};
        let url = "https://the-live.shop/m/shablya?t=5&k=abcdefgh#feedback";
        let mut bill = base();
        bill.feedback_url = Some(url.into());
        let bytes = build_precheck(&bill, CHARS_58MM).unwrap();
        let total = position(&bytes, &win1251("РАЗОМ"));
        let title = position(&bytes, &win1251(FEEDBACK_TITLE));
        let qr = position(&bytes, &[0x1D, 0x28, 0x6B]);
        let caption = position(&bytes, &win1251(FEEDBACK_CAPTION));
        let disclaimer = win1251(DISCLAIMER);
        let closing = bytes.windows(disclaimer.len()).rposition(|w| w == disclaimer.as_slice()).unwrap();
        assert!(total < title && title < qr && qr < caption && caption < closing);
        assert!(contains(&bytes, url.as_bytes()));
        // The block adds nothing the law would read as a receipt.
        assert_eq!(count(&bytes, &win1251(DISCLAIMER)), 2);
        assert_eq!(count(&bytes, &win1251("ЧЕК")), count(&bytes, &win1251("ПЕРЕДЧЕК")));
    }

    #[test]
    fn no_qr_at_all_without_a_feedback_address() {
        let bytes = build_precheck(&base(), CHARS_58MM).unwrap();
        assert!(!contains(&bytes, &[0x1D, 0x28, 0x6B]));
        assert!(!contains(&bytes, &win1251("Оцініть нас")));
    }

    #[test]
    fn a_minimal_payload_parses_with_every_optional_field_defaulted() {
        // A host older than this layout, or a table nobody named a hall for.
        let json = serde_json::json!({
            "table_name": "3",
            "items": [{
                "name": "Еспресо",
                "quantity": 1,
                "unit_price_cents": 5500,
                "line_total_cents": 5500
            }],
            "total_cents": 5500
        });
        let bill: PrecheckData = serde_json::from_value(json).unwrap();
        assert_eq!(bill.bill_no, None);
        assert_eq!(bill.guests, None);
        let bytes = build_precheck(&bill, CHARS_58MM).unwrap();
        assert!(contains(&bytes, &win1251("Стіл 3")));
        assert!(!contains(&bytes, &win1251("Рахунок")));
        assert!(!contains(&bytes, &win1251("Відкрито")));
        assert!(contains(&bytes, &win1251("Еспресо")));
    }

    #[test]
    fn a_pre_bill_has_its_margins_and_the_attribution_last_only_when_on() {
        use crate::hardware::receipt::test_util::{
            assert_attribution_last, assert_no_attribution, assert_paper_margins,
        };
        let plain = build_precheck(&base(), CHARS_58MM).unwrap();
        assert_paper_margins(&plain);
        assert_no_attribution(&plain);
        let mut bill = base();
        bill.attribution = true;
        bill.feedback_url = Some("https://the-live.shop/m/x?t=5&k=abcdefgh#feedback".into());
        let bytes = build_precheck(&bill, CHARS_58MM).unwrap();
        assert_paper_margins(&bytes);
        assert_attribution_last(&bytes);
        // Under the closing disclaimer, not between the two.
        assert!(position(&bytes, &win1251("20:41")) < position(&bytes, &win1251("Каса: The Live Shop")));
    }
}
