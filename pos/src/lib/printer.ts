// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { invoke } from '@tauri-apps/api/core';
import { setMeta } from '../offline/db';
import {
  DEFAULT_PRINTER_ENCODING,
  normalizeEncoding,
  printerEncodingMetaKey,
  type EncodingCandidate,
  type PrinterEncoding,
} from './printerEncoding';
import { notePrinted, rememberDrivers, resolvePrinterEncoding } from './printerProfiles';
import { storeAttribution } from './attribution';

export interface PrinterInfo {
  name: string;
  is_default: boolean;
  /**
   * The operating system's driver for the printer — the key shared printer
   * profiles are approved under (TechDocs/POS_PRINTER_PROFILES.md). Absent
   * from a desktop built before 2.9.1; '' when the system names none.
   */
  driver?: string;
}

export interface ReceiptItem {
  name: string;
  variant_label: string;
  quantity: number;
  unit_price_cents: number;
  line_total_cents: number;
  /** Letter of the VAT rate (рядок 11 of Положення № 13); absent in a non-fiscal store. */
  tax_symbol?: string | null;
  /**
   * The quantity row ready to print, when «quantity x price» would lie — a
   * weighed line is «0.350 кг x 189.90», not «350 x 189.90» (Положення № 13,
   * рядок 6: the quantity of weighed goods in kilograms to the gram). Absent
   * on every other line; a Rust build older than G4 PR3 ignores it.
   */
  quantity_text?: string | null;
  /** A line under the row — «вагу введено вручну» for a hand-typed weight. */
  note?: string | null;
  /**
   * The excise stamps of the line's bottles (рядок 9: «цифрове значення
   * штрихового коду марки акцизного податку»), one row each under it (ДК4).
   * A Rust build older than ДК4 ignores them.
   */
  excise_labels?: string[];
}

/**
 * Рядки 1–5: who sold and where, as the ПРРО provider has it registered.
 * Absent for a store that does not fiscalise — its paper stays as it was.
 */
export interface ReceiptHeader {
  org_name: string | null;
  point_name: string | null;
  address: string | null;
  /** «ПН 1234567890» for a VAT payer, «ІД 12345678» otherwise. */
  tax_id_line: string | null;
}

/** Рядок 21: one «ПДВ» line per rate letter. */
export interface ReceiptVatLine {
  symbol: string;
  rate: number;
  amount_cents: number;
  /**
   * The tax's name at the head of the row (рядок 22): «Акциз» for the retail
   * excise (ДК4). Absent = «ПДВ», as every row was before.
   */
  name?: string | null;
}

export interface ReceiptPayment {
  method: string;
  amount_cents: number;
  /**
   * Рядок 19 where `method` does not say it: `internet_acquiring`, a card paid
   * on the store's website. Absent otherwise; a desktop built before it prints
   * «Картка».
   */
  means?: string;
}

/** A refund prints as its own document referencing the sale it undoes. */
export type ReceiptKind = 'sale' | 'refund';

/** The ПРРО result our own layout prints as a fiscal block. */
export interface ReceiptFiscal {
  fiscal_code: string;
  /** Already formatted for the paper, like `created_at`. */
  fiscal_date: string | null;
  /** Tax-office verification link — printed as a QR on ESC/POS, as a link on paper-less PDF. */
  tax_url: string | null;
  /**
   * Stamped from the offline reserve: the paper must carry the «ОФЛАЙН» mark.
   * Optional so a Rust build that predates it keeps printing the online block.
   */
  offline?: boolean;
  /**
   * Контрольне число — part of an offline receipt's required content. Null
   * while the document has not reached the provider yet, which is exactly the
   * case the cashier must not mistake for a complete receipt.
   */
  control_number?: string | null;
  /** Рядок 34: «ФН ПРРО …». Cached from the provider; null before the first online contact. */
  register_fiscal_number?: string | null;
  /** Рядок 31: the mode mark is printed on every ПРРО receipt, «ОНЛАЙН» included. */
  mode?: 'online' | 'offline';
  /** Рядок 35: the ПРРО software's name next to «ФІСКАЛЬНИЙ ЧЕК». */
  producer?: string | null;
}

export interface ReceiptData {
  store_name: string;
  kind: ReceiptKind;
  receipt_number: string;
  /** Sale this refund is against; null on a normal sale receipt. */
  refund_of_receipt: string | null;
  /**
   * The short daily number the counter calls out, printed large above the
   * receipt number. Only a café sets it; absent on an older host, and a Rust
   * build that predates it ignores it.
   */
  order_no?: number | null;
  /**
   * The till's own «К17» for a receipt printed before the sale reached the
   * server (К3d). Printed in the same place and size as `order_no`, which wins
   * when both are present. Absent on an older host; ignored by an older Rust.
   */
  order_label?: string | null;
  created_at: string;
  staff_name: string;
  customer_name: string | null;
  items: ReceiptItem[];
  subtotal_cents: number;
  discount_cents: number | null;
  total_cents: number;
  payments: ReceiptPayment[];
  /**
   * The fiscal provider's own pre-rendered receipt. When present it is
   * printed verbatim and every other field is ignored — the store chose
   * `receipt_source: 'provider'` and the text arrived. Optional so an older
   * host or Rust build that predates it keeps printing the layout.
   */
  provider_text?: string | null;
  /** Fiscal block for our own layout. Null/absent for a non-fiscal store. */
  fiscal?: ReceiptFiscal | null;
  /** Рядки 1–5. Absent for a non-fiscal store. */
  header?: ReceiptHeader | null;
  /** Рядок 21. Empty/absent when the store is not a VAT payer or has no rate table. */
  vat_lines?: ReceiptVatLine[];
  /** Рядок 25: cash handed back. Null when nothing was. */
  change_cents?: number | null;
  /**
   * Рядок 23 «Заокруглення» (Положення № 13 розд. II п. 9; НБУ № 25), signed:
   * what was paid — or handed back — is `total_cents + rounding_cents`. Null
   * or 0 when nothing was rounded, and an older Rust build that does not know
   * the field prints the receipt exactly as before.
   */
  rounding_cents?: number | null;
  /**
   * The guest menu's feedback sheet, printed as the QR «Оцініть нас» after
   * «Дякуємо за покупку!» (phase F7, `auth.store.feedback_url`). Set only on
   * a sale and only where the owner takes feedback; a Rust build older than
   * it ignores the field, and the web renderer prints it as a link.
   */
  feedback_url?: string | null;
  /**
   * The Live Shop's attribution as the last lines (`lib/attribution.ts`).
   * Nobody sets it by hand: `printReceipt` fills it from the cached login on
   * the way to the printer, and the web and phone renderers read the same
   * login when it is absent. A Rust build older than it prints none.
   */
  attribution?: boolean;
  /**
   * A receipt printed again — from «Чеки» or a phone's «Друкувати ще раз» —
   * says «КОПІЯ ЧЕКА» on top (`COPY_MARK`), so a second paper of one sale is
   * never taken for another sale. Nothing fiscal changes. A Rust build older
   * than it prints the receipt without the mark.
   */
  copy?: boolean;
}

/** What a copy says on top — the same words as `COPY_MARK` in receipt.rs. */
export const COPY_MARK = 'КОПІЯ ЧЕКА';

export async function listPrinters(): Promise<PrinterInfo[]> {
  const printers = await invoke<PrinterInfo[]>('list_printers');
  rememberDrivers(printers);
  return printers;
}

/**
 * The character profile this device prints a printer's Cyrillic with
 * (`hardware/encoding.rs`): the one kept per printer name in the device's
 * settings, set on «Обладнання» by looking at a test sheet; else the profile
 * the super admin approved for the printer's driver (`lib/printerProfiles.ts`);
 * else the default — Windows-1251 at its standard number — which is exactly
 * what every release before profiles printed with. Never throws.
 */
export async function loadPrinterEncoding(printerName: string): Promise<PrinterEncoding> {
  try {
    return (await resolvePrinterEncoding(printerName)).encoding;
  } catch {
    return { ...DEFAULT_PRINTER_ENCODING };
  }
}

/** One document to a printer, then — in the background — counted toward reporting its profile. */
async function printThrough(
  command: string,
  printerName: string,
  paperWidthMm: ReceiptPaperWidth,
  args: Record<string, unknown>
): Promise<void> {
  const encoding = await loadPrinterEncoding(printerName);
  await invoke(command, { printerName, ...args, paperWidthMm, encoding });
  void notePrinted(printerName, paperWidthMm);
}

export function savePrinterEncoding(printerName: string, encoding: PrinterEncoding): Promise<void> {
  return setMeta(printerEncodingMetaKey(printerName), normalizeEncoding(encoding));
}

/**
 * Prints one test sheet with every candidate profile in its own table, so the
 * owner can read off which one their printer understands — the Rust
 * `print_encoding_test` command.
 */
export function printEncodingTest(
  printerName: string,
  paperWidthMm: ReceiptPaperWidth,
  candidates: EncodingCandidate[]
): Promise<void> {
  return invoke('print_encoding_test', { printerName, paperWidthMm, candidates });
}

/** Thermal roll width in millimetres. 58mm ≈ 32 chars/line, 80mm ≈ 48. */
export type ReceiptPaperWidth = 58 | 80;

export const RECEIPT_PAPER_WIDTHS: ReceiptPaperWidth[] = [58, 80];
export const DEFAULT_RECEIPT_PAPER_WIDTH: ReceiptPaperWidth = 58;

export async function printReceipt(
  printerName: string,
  receipt: ReceiptData,
  paperWidthMm: ReceiptPaperWidth = DEFAULT_RECEIPT_PAPER_WIDTH,
): Promise<void> {
  return printThrough('print_receipt', printerName, paperWidthMm, {
    receipt: { ...receipt, attribution: storeAttribution() },
  });
}

/** One line of a kitchen ticket — what to make, how many, and how. */
export interface KitchenTicketItem {
  name: string;
  variant_label: string;
  quantity: number;
  /** The answers the line chose, by name — «вівсяне», «без цукру». */
  modifiers: string[];
  /** The kitchen note for this line. */
  note: string | null;
}

/**
 * A kitchen ticket (café phase К3e): not a receipt — no prices, no fiscal
 * block — but the order number at triple size, the station it is for and one
 * loud line per item. Built by `lib/kitchenTicket.ts`, drawn by Rust
 * `hardware/kitchen_ticket.rs`.
 */
export interface KitchenTicketData {
  /** What the counter calls out: the server's «17», or the till's own «К17». */
  order_label: string;
  /** «КУХНЯ» / «БАР»; null when the store routes nothing by station. */
  station: string | null;
  /**
   * Under the number, ordinary size: a table's round says «Раунд 2 · Тераса»
   * there (TechDocs/POS_TABLES.md §11). Absent on a counter sale; a Rust build
   * older than it ignores the field.
   */
  subtitle?: string | null;
  /** Already formatted — the time the sale was rung. */
  created_at: string;
  staff_name: string;
  /** The order-level note, if any. */
  note: string | null;
  /** Small, at the bottom: what to look for on the till if something is off. */
  receipt_number: string | null;
  items: KitchenTicketItem[];
  /**
   * The round was taken back after this ticket went out: «СКАСОВАНО» in
   * reverse print on top, «Не готувати» under it, then the same lines so the
   * cook finds what to stop. A Rust build before 2.9.3 ignores the field.
   */
  cancelled?: boolean;
}

/** Print one kitchen ticket to a named OS printer — the Rust `print_kitchen_ticket` command. */
export async function printKitchenTicket(
  printerName: string,
  ticket: KitchenTicketData,
  paperWidthMm: ReceiptPaperWidth
): Promise<void> {
  return printThrough('print_kitchen_ticket', printerName, paperWidthMm, { ticket });
}

/** One line of a pre-bill: what was served, how many, at what the round locked. */
export interface PrecheckItem {
  name: string;
  /** Composed by the round when it fired — modifiers included. */
  variant_label: string;
  quantity: number;
  unit_price_cents: number;
  line_total_cents: number;
}

/**
 * A pre-bill (tables phase К4h): what the guests are handed when they ask for
 * the bill. Deliberately not a receipt — no «ЧЕК №», no fiscal block, no
 * tax-office QR — and it says so on the paper twice, because under Закон
 * 265/95-ВР the settlement document is the fiscal receipt and this is not it.
 * Built by `modules/tables/lib/precheck.ts`, drawn by Rust
 * `hardware/precheck.rs`.
 */
export interface PrecheckData {
  table_name: string;
  hall_name: string;
  bill_no: number | null;
  guests: number | null;
  /** Already formatted — when the table was seated. */
  opened_at: string;
  /** Already formatted — now. */
  printed_at: string;
  waiter_name: string;
  items: PrecheckItem[];
  /** Σ of the lines, before any discount. */
  total_cents: number;
  /**
   * The bill customer's card discount (the table's «Клієнт»): printed as its
   * own line under the subtotal, and «РАЗОМ» then reads the sum after it.
   * Absent with none, and ignored by a Rust build older than it — which then
   * prints the subtotal as the total, as it always did.
   */
  discount_cents?: number;
  /** «Знижка клієнта 10%» — the words for that line. */
  discount_label?: string;
  /**
   * The feedback sheet keyed to this table (`Bill.feedback_url`), printed as
   * the QR «Оцініть нас» between the total and the closing line (phase F7).
   * Null where the owner takes no feedback; absent from a module built before
   * it, and ignored by a Rust build older than it.
   */
  feedback_url?: string | null;
}

/** Print one pre-bill to a named OS printer — the Rust `print_precheck` command. */
export async function printPrecheck(
  printerName: string,
  bill: PrecheckData,
  paperWidthMm: ReceiptPaperWidth = DEFAULT_RECEIPT_PAPER_WIDTH
): Promise<void> {
  return printThrough('print_precheck', printerName, paperWidthMm, {
    bill: { ...bill, attribution: storeAttribution() },
  });
}

/** One line of a non-fiscal slip: what, how much, and — when it matters — for how much. */
export interface SlipItem {
  name: string;
  /** Already formatted by the caller: «2», «0,350 кг». */
  quantity: string;
  unit_price_cents?: number | null;
  line_total_cents?: number | null;
}

export interface SlipTotal {
  /** «Разом», «Борг після». Never «До сплати» — the Rust side refuses it. */
  label: string;
  amount_cents: number;
}

/**
 * A non-fiscal slip a feature module prints to its own station printer (phase
 * Г2, TechDocs/grocery/PLAN.md §4) — the debt journal's «ПІД ЗАПИС» first.
 * Drawn by Rust `hardware/slip.rs`, which prints «НЕ Є РОЗРАХУНКОВИМ
 * ДОКУМЕНТОМ» at the top and at the bottom whatever the caller sends and
 * refuses a title or a total that would pass for a fiscal receipt's.
 */
export interface SlipData {
  title: string;
  store_name?: string;
  /** Under the title, one per row: who, when, which document. Already formatted. */
  lines?: string[];
  items?: SlipItem[];
  totals?: SlipTotal[];
  /** Above the bottom disclaimer: «Підпис покупця ______». */
  footer?: string[];
  /** Already formatted — now. */
  printed_at?: string;
}

/** Print one non-fiscal slip to a named OS printer — the Rust `print_slip` command. */
export async function printSlip(
  printerName: string,
  slip: SlipData,
  paperWidthMm: ReceiptPaperWidth = DEFAULT_RECEIPT_PAPER_WIDTH
): Promise<void> {
  return printThrough('print_slip', printerName, paperWidthMm, {
    slip: { ...slip, attribution: storeAttribution() },
  });
}

/**
 * One price label for the Rust `print_label` command: the head's rows, the
 * blank rows that carry the roll on to the next gap, and the cut
 * (`lib/labelRaster.ts`; `hardware/label.rs` says why it is a picture and why
 * the cut is the one that does not feed).
 */
export interface LabelJob {
  /** Dots in a row — a multiple of 8. */
  width_dots: number;
  /** Rows of picture in `data`; 0 moves the roll and cuts with nothing printed. */
  rows: number;
  /** Base64 of `rows × width_dots / 8` bytes, the leftmost dot in the high bit, 1 = black. */
  data: string;
  /** Blank rows after the picture. */
  feed_rows: number;
  cut: boolean;
}

/**
 * Send one label to a named OS printer as a raw job. No character profile is
 * involved (it is a picture) and it is not counted toward reporting one: that
 * count is of documents whose Cyrillic the owner has seen come out right.
 */
export function printLabel(printerName: string, label: LabelJob): Promise<void> {
  return invoke('print_label', { printerName, label });
}
