// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// What the server sends (К4a/К4b, `src/pos/tables.service.ts` and
// `src/pos/bills.service.ts`). Mirrored rather than imported: this bundle is
// built on its own and never links against the backend's types.

export type TableShape = 'rect' | 'round';

export interface PosTable {
  id: number;
  hall_id: number;
  name: string;
  seats: number;
  /** Whole grid CELLS, never pixels — the owner's layout, §4.8 of the doc. */
  pos_x: number;
  pos_y: number;
  width: number;
  height: number;
  shape: TableShape;
  is_active: boolean;
}

export interface PosHall {
  id: number;
  name: string;
  sort_order: number;
  is_active: boolean;
  tables: PosTable[];
}

/** A seated table, as the map needs it. */
export interface OpenBillSummary {
  id: number;
  bill_no: number;
  table_id: number;
  guests: number;
  opened_at: string;
  /**
   * Who seated it — «мій стіл». Absent in a mirror an older till wrote; null
   * when a guest's order opened it (Q9) and no waiter has said «Бачу» yet.
   */
  opened_by?: number | null;
  opened_by_name: string;
  /**
   * The customer on the bill, for the tile — «Ірина Коваль». Null with none;
   * absent from an older backend, which reads the same.
   */
  customer_name?: string | null;
  /** Set when the pre-bill was printed: the guests asked for the bill. */
  precheck_printed_at: string | null;
  /** Money owed — fired rounds at their locked price. */
  fired_total_cents: number;
  /** Lines typed but not sent: the dot that says «не відправлено». */
  draft_count: number;
  /**
   * Rounds not cancelled. With `draft_count` it says the bill holds nothing —
   * the tile reads «Без замовлення». Absent from an older backend (and from a
   * mirror one wrote), which then never reads as empty.
   */
  live_rounds?: number;
  /** What the table is waiting for, or null when nothing is. */
  prep_status: 'new' | 'ready' | null;
}

// ── the bill itself (К4b–К4d) ──────────────────────────────────────────────

/** One answer chosen on a line, as the bill recorded it. */
export interface LineModifier {
  modifier_id: number | null;
  group_name: string;
  name: string;
  price_delta_cents: number;
  sort_order: number;
}

export interface BillLine {
  id: number;
  variant_id: number;
  quantity: number;
  product_name: string;
  variant_label: string;
  unit: string;
  /** The money this line locked when its round was fired. Null on a draft. */
  unit_price_cents: number | null;
  compare_at_unit_cents: number | null;
  /** Today's card price + today's deltas, for a draft only. Indicative. */
  preview_unit_price_cents: number | null;
  components: Array<{ component_variant_id: number; quantity: number }> | null;
  modifiers: LineModifier[];
  note: string;
  /**
   * The sale that paid for this plate, or null while it is still owed. After
   * the first guest of a split pays, this is what tells the screen which
   * lines are still on the table.
   */
  sale_id: number | null;
  /** Null when a guest's order put it there by itself (Q9); the name then reads «Гість · QR-меню». */
  added_by: number | null;
  added_by_name: string;
  sort_order: number;
  /**
   * A bottle sold whole (track ДК, ДК4): one excise stamp per unit, scanned
   * before the round goes to the kitchen. Absent on every other line and
   * from a backend older than ДК4-Б.
   */
  excise_per_unit?: boolean;
  /** The stamps scanned onto this line so far. */
  excise_labels?: string[];
  /**
   * A fired line that pours from a bottle the bar has not opened yet (track
   * ДК, ДК5, Д18): it went to the kitchen, but its part of the bill cannot be
   * paid until the bar scans the new bottle's stamp. Absent otherwise and
   * from a backend older than ДК5-Б.
   */
  bottle_pending?: boolean;
  /**
   * A fired line: how many of `quantity` the waiters have carried to the
   * table («Роздача», TechDocs/POS_PASS.md). Absent on a draft line and from
   * a server older than migration 115.
   */
  served_quantity?: number;
}

export interface BillRound {
  id: number;
  seq: number;
  fired_at: string;
  /** Null for a round a guest's order sent straight to the kitchen (Q9). */
  fired_by: number | null;
  fired_by_name: string;
  prep_status: 'new' | 'ready' | 'served';
  ready_at: string | null;
  served_at: string | null;
  cancelled_at: string | null;
  items: BillLine[];
  total_cents: number;
}

/** The customer on a bill, as the header chip and the pre-bill name them. */
export interface BillCustomer {
  id: number;
  name: string;
  phone: string | null;
  /** The card's personal discount, whole percent, 0 for none. */
  discount_percent: number;
}

export interface Bill {
  id: number;
  bill_no: number;
  status: 'open' | 'paid' | 'cancelled';
  table_id: number;
  table_name: string;
  hall_id: number;
  hall_name: string;
  guests: number;
  note: string | null;
  customer_id: number | null;
  /**
   * The customer the waiter put on the bill (the header's «Клієнт»). Paying
   * rings the sale to them and takes their card percent off on the server.
   * Absent from an older backend, which reads as none.
   */
  customer?: BillCustomer | null;
  precheck_printed_at: string | null;
  /** Null while a bill a guest's order opened (Q9) has no waiter yet. */
  opened_by: number | null;
  opened_by_name: string;
  opened_at: string;
  closed_at: string | null;
  rounds: BillRound[];
  /** Lines not yet fired. */
  draft: BillLine[];
  /** Σ of fired lines at their locked price — the money owed so far. */
  fired_total_cents: number;
  /** Σ of the draft at today's prices. Indicative; it is not owed yet. */
  draft_preview_cents: number;
  /**
   * The feedback sheet keyed to this table, printed as the QR «Оцініть нас» on
   * the pre-bill (phase F7). Null where the owner takes no feedback; absent
   * from a backend older than F7, which reads the same.
   */
  feedback_url?: string | null;
}

// ── a guest's request (Q6/Q7, `src/pos/guest-orders.service.ts`) ────────────

/** One dish a guest asked for, as the waiter sees it before accepting. */
export interface GuestOrderLine {
  id: number;
  name: string;
  /** The size and answers the guest chose, as the menu captioned them. */
  caption: string;
  quantity: number;
  note: string;
  /** Why this line cannot be accepted right now (stopped, taken off the menu), or null. */
  problem: string | null;
}

/** A request waiting for a waiter. Nothing in it has reached the bill, the stock or the kitchen. */
export interface GuestOrder {
  id: number;
  table_id: number;
  table_name: string;
  hall_name: string;
  created_at: string;
  expires_at: string;
  /** The table already has an open bill: accepting adds to it rather than opening one. */
  has_open_bill: boolean;
  lines: GuestOrderLine[];
}

/** What accepting answers with — the bill as it stands, and whether the round went out. */
export interface GuestOrderAccepted {
  bill: Bill;
  /** The lines went to the kitchen as a round. */
  fired: boolean;
  /** Set when the lines are in the bill but the round did not go out. */
  warning: string | null;
  /** The request had been accepted already; nothing was done a second time. */
  already: boolean;
}

// ── calls and orders that went straight to the kitchen (Q8/Q9) ──────────────

/** «Покликати офіціанта» or «Попросити рахунок». */
export type WaiterCallKind = 'waiter' | 'bill';

/** A guest calling from the table, until a waiter answers «Іду» (or 15 minutes pass). */
export interface WaiterCall {
  id: number;
  kind: WaiterCallKind;
  table_id: number;
  table_name: string;
  hall_name: string;
  created_at: string;
  expires_at: string;
  /** The table has an open bill — «Попросити рахунок» has something to bring. */
  has_open_bill: boolean;
}

/** One dish of an order that went to the kitchen by itself. */
export interface SentGuestOrderLine {
  name: string;
  caption: string;
  quantity: number;
  note: string;
}

/**
 * A guest's order the owner's auto-send put straight on the bill and into the
 * kitchen (Q9). Already cooking — the waiter's part is to know, carry it out,
 * and say «Бачу».
 */
export interface SentGuestOrder {
  id: number;
  table_id: number;
  table_name: string;
  hall_name: string;
  created_at: string;
  bill_id: number;
  /** The round it became, or null if that round is gone. */
  round_seq: number | null;
  /** This order opened the bill: nobody has the table yet, and «Бачу» gives it to the waiter. */
  bill_opened_by_guest: boolean;
  total_cents: number;
  lines: SentGuestOrderLine[];
}

/**
 * Everything the waiter's screens poll for. `sent` and `calls` are absent from
 * a backend older than Q8/Q9, which is the same as none.
 */
/**
 * A low score (1–3) a guest gave from a table's QR in the last half hour that
 * nobody has walked over to (F6). The owner's page has the phone; the waiter
 * gets the table, the score and the words — enough to go and ask.
 */
export interface LowFeedback {
  id: number;
  score: number;
  score_word: string;
  tag_labels: string[];
  comment: string | null;
  table_id: number;
  table_name: string;
  hall_name: string;
  created_at: string;
  has_open_bill: boolean;
}

/**
 * A phone a guest left in the QR menu for the waiter to put their customer
 * card on the bill (Q11). An offer: nothing is on the bill until the waiter
 * taps «Привʼязати». A guest could type anybody's number — the card names
 * whose it is.
 */
export interface GuestPhone {
  id: number;
  table_id: number;
  table_name: string;
  hall_name: string;
  /** Digits, 380… for a Ukrainian number. */
  phone: string;
  created_at: string;
  expires_at: string;
  /** The store's customer with this number, or null — none, or several that fit equally (`matches`). */
  customer: { id: number; name: string; discount_percent: number } | null;
  /** How many of the store's cards fit the number; above one with no `customer`, the waiter picks. */
  matches?: number;
  bill_id: number | null;
}

export interface GuestFeed {
  orders: GuestOrder[];
  sent?: SentGuestOrder[];
  calls?: WaiterCall[];
  /** Absent from a backend older than F6. */
  feedback?: LowFeedback[];
  /** Absent from a backend older than Q11. */
  phones?: GuestPhone[];
}
