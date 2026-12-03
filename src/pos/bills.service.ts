// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/bills.service.ts — the open bill on a table (phase К4b; migration
// 052, TechDocs/POS_TABLES.md §8.2–8.3).
//
// What lives here: opening a table, editing the DRAFT, moving a bill to
// another table, cancelling one. Firing a round — which is what locks the
// price, moves stock and wakes the kitchen — is К4c, and paying is К4d.
//
// Four things are easy to get backwards:
//
// 1. **Opening a table is idempotent in two different ways.** Two waiters tap
//    table 5 at the same moment and both must land on the SAME bill: the one
//    already open is returned rather than refused, because tapping an
//    occupied table means «show me it», not «start a second one». On top of
//    that a `client_uuid` replay (one waiter, flaky Wi-Fi, two requests)
//    returns the row the first one made. The partial unique index
//    `(store_id, table_id) WHERE status='open'` is the backstop under both.
// 2. **A draft line has no price.** `unit_price_cents` stays null until the
//    round is fired (§4.3): a bill that lives three hours must not be
//    silently repriced mid-dinner by a menu edit. What `getBill` reports for
//    a draft is therefore a PREVIEW at today's card price — indicative, and
//    named so — while a fired line reports the money that was locked.
// 3. **The draft merges on the server's own key**, `(variant, sorted modifier
//    ids, note)` — the very string `completeSale` uses — so «ще одну таку
//    саму» becomes ×2 rather than a second line. A line carrying its own
//    composition never merges: two assembled plates are two plates.
// 4. **Only a draft is editable.** A line with a `round_id` is in the
//    kitchen's hands; changing it here would mean the paper ticket and the
//    bill disagree. It is refused in words, and К4c's «скасувати раунд» is
//    the way back.

import { claimExciseLabels, ExciseError, readExciseLabels } from './excise.js';
import { pool } from '../db.js';
import { validateComponents } from './composites.service.js';
import type { ComponentInput } from './composites.service.js';
import { dailyCounterKey, nextCounterValue } from './core/counters.js';
import { storeClock } from './core/storeClock.js';
import * as modifiers from './modifiers.service.js';
import { authorName } from './guest-author.js';
import { feedbackMenuKey, feedbackUrl } from './public-menu/urls.js';
import { getTableKeys } from './public-menu/table-keys.js';
import type { LineModifierSnapshot } from './modifiers.service.js';
import { movePoursToSale } from './bottles.service.js';
import { servedQuantitySql } from './served.js';

export class BillError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BillError';
  }
}

/** The bill, table or line is not this store's, or does not exist at all. */
export class BillNotFound extends BillError {
  constructor(message: string) {
    super(message);
    this.name = 'BillNotFound';
  }
}

/** The room is not set up, the table is taken, the line is already cooking. */
export class BillConflict extends BillError {
  constructor(message: string) {
    super(message);
    this.name = 'BillConflict';
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_GUESTS = 99;
const MAX_NOTE = 500;
/** A bill longer than this is a data-entry accident, not a dinner. */
const MAX_LINES = 300;

type DbClient = { query: typeof pool.query };

export interface BillLine {
  /**
   * The stamps scanned for this line's bottles (ДК4-Б): on a draft line of
   * goods sold with a stamp per unit, before its round may fire. Absent where
   * there are none.
   */
  excise_labels?: string[];
  /** Goods sold with a stamp per unit (ДК4-Б) — the bill screen asks for them before firing. */
  excise_per_unit?: boolean;
  /**
   * Part of what this line poured waits for the bar to scan the next
   * bottle's stamp (ДК5-Б, Д18): the line cannot be paid until it has.
   */
  bottle_pending?: boolean;
  id: number;
  variant_id: number;
  quantity: number;
  product_name: string;
  variant_label: string;
  unit: string;
  /**
   * The money this line locked when its round was fired. Null on a draft —
   * see `preview_unit_price_cents` below, which is not the same thing.
   */
  unit_price_cents: number | null;
  compare_at_unit_cents: number | null;
  /** Today's card price + today's deltas, for a draft only. Indicative. */
  preview_unit_price_cents: number | null;
  components: ComponentInput[] | null;
  modifiers: LineModifierSnapshot[];
  note: string;
  /**
   * The sale that paid for this plate, or null while it is still owed.
   *
   * This is the whole of «що лишилось оплатити» (К4d writes both directions
   * of the link), and the till cannot work a split without it: after the
   * first guest pays, the screen has to offer the OTHER lines and no others.
   */
  sale_id: number | null;
  /** Null when a guest's order sent the line straight to the kitchen (QR menu Q9). */
  added_by: number | null;
  added_by_name: string;
  sort_order: number;
  /**
   * A fired line only: how many of `quantity` the waiters have carried to
   * the table («Роздача», migration 115). Absent on a draft line.
   */
  served_quantity?: number;
}

export interface BillRound {
  id: number;
  seq: number;
  fired_at: string;
  /** Null when a guest's order fired the round straight to the kitchen (QR menu Q9). */
  fired_by: number | null;
  fired_by_name: string;
  prep_status: 'new' | 'ready' | 'served';
  ready_at: string | null;
  served_at: string | null;
  cancelled_at: string | null;
  items: BillLine[];
  total_cents: number;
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
   * The customer the waiter put on the bill (the header's «Клієнт»), as the
   * screen draws them: name, phone and the card's personal discount. Null
   * with no customer. Paying a bill with one uses it twice — the sale is
   * theirs and, unless the call names its own discount, their percent comes
   * off (`bill-payment.service.ts`).
   */
  customer: BillCustomer | null;
  precheck_printed_at: string | null;
  /** Null while a bill a guest's order opened has not been taken by a waiter (QR menu Q9). */
  opened_by: number | null;
  opened_by_name: string;
  opened_at: string;
  closed_at: string | null;
  rounds: BillRound[];
  /** Lines not yet fired (`round_id IS NULL`). */
  draft: BillLine[];
  /** Σ of fired lines at their locked price — the money owed so far. */
  fired_total_cents: number;
  /** Σ of the draft at today's prices. Indicative; it is not owed yet. */
  draft_preview_cents: number;
  /**
   * The address the pre-bill prints as the QR «Оцініть нас» (phase F7): the
   * guest menu's feedback sheet keyed to this table, so the guest rates the
   * dishes of this bill and a low score reaches the hall map while they are
   * still seated. Null unless the menu is published and the owner takes
   * feedback; then the paper carries exactly the key the table's own QR card
   * does, and nothing more.
   */
  feedback_url: string | null;
}

/** The customer on a bill, as the waiter's screen and the pre-bill name them. */
export interface BillCustomer {
  id: number;
  name: string;
  phone: string | null;
  /** The card's personal discount, whole percent, 0 for none. */
  discount_percent: number;
}

/** A `pos_customers` row joined as `c_*` columns, or null. */
function mapBillCustomer(row: Record<string, unknown>): BillCustomer | null {
  if (row.customer_id == null || row.c_name == null) return null;
  const percent = Number(row.c_discount_percent ?? 0);
  return {
    id: Number(row.customer_id),
    name: String(row.c_name),
    phone: row.c_phone == null || row.c_phone === '' ? null : String(row.c_phone),
    discount_percent: Number.isFinite(percent) ? Math.min(100, Math.max(0, Math.round(percent))) : 0,
  };
}

/**
 * A customer id from a waiter's request: null clears it, anything else must
 * be one of THIS store's customers — the column's foreign key alone would
 * happily take another store's card.
 */
async function storeCustomerId(
  db: { query: (text: string, values: unknown[]) => Promise<{ rows: unknown[] }> },
  storeId: number,
  raw: unknown
): Promise<number | null> {
  if (raw == null || raw === '') return null;
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new BillNotFound('Клієнта не знайдено');
  const found = await db.query(`SELECT 1 FROM pos_customers WHERE id = $1 AND store_id = $2`, [id, storeId]);
  if (found.rows.length === 0) throw new BillNotFound('Клієнта не знайдено');
  return id;
}

/** See `Bill.feedback_url`. */
async function tableFeedbackUrl(storeId: number, tableId: number): Promise<string | null> {
  const store = await pool.query(
    `SELECT slug, vertical, public_menu_enabled, public_menu_token, public_menu_slug_enabled, public_menu_feedback
       FROM pos_stores WHERE id = $1`,
    [storeId]
  );
  const key = store.rows[0] ? feedbackMenuKey(store.rows[0]) : null;
  if (!key) return null;
  return feedbackUrl(key, { id: tableId, key: (await getTableKeys(storeId)).get(tableId) });
}

/** A tile on the hall map. */
export interface OpenBillSummary {
  id: number;
  bill_no: number;
  table_id: number;
  guests: number;
  opened_at: string;
  /** Who seated the table — the hall map's «мій стіл». Null while a guest's order holds it. */
  opened_by: number | null;
  opened_by_name: string;
  /** The customer on the bill, for the tile — «Ірина Коваль»; null with none. */
  customer_name: string | null;
  precheck_printed_at: string | null;
  fired_total_cents: number;
  /** Lines waiting to be sent — the dot that says «не відправлено». */
  draft_count: number;
  /**
   * Rounds that are not cancelled. With `draft_count` it is what makes a tile
   * «Без замовлення» — `fired_total_cents` alone cannot, because a round of
   * zero-priced dishes is still dinner.
   */
  live_rounds: number;
  /**
   * What the table is waiting on: `ready` when any round is waiting to be
   * carried out (the waiter has something to do), else `new` while one is
   * cooking, else null.
   */
  prep_status: 'new' | 'ready' | null;
}

export interface OpenBillInput {
  storeId: number;
  /** Null only for a guest's order sent straight to the kitchen; `openedByGuest` must say so. */
  staffId: number | null;
  /** The bill is opened by a guest's order (QR menu Q9): no waiter has seated the table. */
  openedByGuest?: boolean;
  tableId: number;
  guests?: unknown;
  note?: unknown;
  customerId?: number | null;
  clientUuid?: unknown;
}

export interface DraftItemInput {
  variant_id?: unknown;
  quantity?: unknown;
  components?: ComponentInput[] | null;
  modifiers?: unknown;
  note?: unknown;
}

// ── helpers ────────────────────────────────────────────────────────────────

function intField(raw: unknown, what: string, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new BillError(`${what} має бути цілим числом від ${min} до ${max}`);
  }
  return n;
}

function cleanNote(raw: unknown): string | null {
  if (raw == null) return null;
  const note = String(raw).trim();
  if (!note) return null;
  if (note.length > MAX_NOTE) throw new BillError('Нотатка задовга');
  return note;
}

/**
 * The room has to exist before anybody can be seated in it.
 *
 * Deliberately here and not on `GET /halls`: that endpoint serves the owner
 * who is about to create the first hall, and a list refusing an empty store
 * would be a dead end (TechDocs/POS_TABLES.md §8.4).
 */
async function assertRoomExists(client: DbClient, storeId: number): Promise<void> {
  const halls = await client.query(`SELECT 1 FROM pos_halls WHERE store_id = $1 LIMIT 1`, [
    storeId,
  ]);
  if (halls.rows.length === 0) {
    throw new BillConflict('Столи не налаштовано — створіть зал у налаштуваннях');
  }
}

/** The merge key `completeSale` uses, verbatim (`sales.service.ts` plainLines). */
function lineKey(variantId: number, modifierIds: number[], note: string): string {
  return `${variantId}|${modifierIds.join(',')}|${note}`;
}

function mapLine(row: Record<string, unknown>, preview: number | null): BillLine {
  return {
    id: Number(row.id),
    variant_id: Number(row.variant_id),
    quantity: Number(row.quantity),
    // A fired line reads its own snapshot; a draft has none yet, so it reads
    // the catalogue as it is right now.
    product_name: String(row.product_name ?? row.live_product_name ?? ''),
    variant_label: String(row.variant_label ?? row.live_label ?? ''),
    unit: String(row.unit ?? row.live_unit ?? 'шт'),
    unit_price_cents: row.unit_price_cents == null ? null : Number(row.unit_price_cents),
    compare_at_unit_cents:
      row.compare_at_unit_cents == null ? null : Number(row.compare_at_unit_cents),
    preview_unit_price_cents: preview,
    components: (row.components as ComponentInput[] | null) ?? null,
    modifiers: modifiers.parseLineModifierSnapshot(row.modifiers),
    note: String(row.note ?? ''),
    sale_id: row.sale_id == null ? null : Number(row.sale_id),
    added_by: row.added_by == null ? null : Number(row.added_by),
    added_by_name: authorName(row.added_by_name, row.added_by_guest),
    sort_order: Number(row.sort_order),
    ...(Array.isArray(row.excise_labels) && row.excise_labels.length > 0
      ? { excise_labels: (row.excise_labels as unknown[]).map(String) }
      : {}),
    ...(row.excise_per_unit ? { excise_per_unit: true } : {}),
    ...(row.bottle_pending ? { bottle_pending: true } : {}),
    ...(row.round_id != null ? { served_quantity: Number(row.served_quantity ?? 0) } : {}),
  };
}

// ── opening ────────────────────────────────────────────────────────────────

/**
 * Seat a table: return the bill already open on it, or start one.
 *
 * Both halves of rule 1 in the header live here. The `FOR UPDATE` on the
 * table row is what makes the race deterministic — without it two
 * simultaneous taps both miss the open bill and the second one dies on the
 * partial unique index with a message nobody can act on.
 */
export async function openBill(input: OpenBillInput): Promise<{ bill: Bill; created: boolean }> {
  const client = await pool.connect();
  let opened: { billId: number; created: boolean };
  try {
    await client.query('BEGIN');
    opened = await openBillTx(client, input);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  return { bill: await getBill(input.storeId, opened.billId), created: opened.created };
}

/**
 * The body of `openBill` for a caller that already holds a transaction — the
 * waiter accepting a guest's request opens the bill and adds its lines in ONE,
 * so a refusal on the third dish leaves no bill and no half of an order. The
 * caller owns BEGIN/COMMIT and reads the bill back afterwards.
 */
export async function openBillTx(
  client: DbClient,
  input: OpenBillInput
): Promise<{ billId: number; created: boolean }> {
  const clientUuid =
    input.clientUuid == null ? null : String(input.clientUuid).trim().toLowerCase();
  if (clientUuid !== null && !UUID_RE.test(clientUuid)) {
    throw new BillError('client_uuid має бути UUID');
  }
  const guests = input.guests === undefined ? 1 : intField(input.guests, 'Гостей', 1, MAX_GUESTS);
  const note = cleanNote(input.note);

  await assertRoomExists(client, input.storeId);

  const table = await client.query(
    `SELECT id FROM pos_tables WHERE store_id = $1 AND id = $2 FOR UPDATE`,
    [input.storeId, input.tableId]
  );
  if (table.rows.length === 0) throw new BillNotFound('Стіл не знайдено');

  // A replay of the same tap, even if that bill has since been paid: the
  // answer must be the row the first request made, never a second bill.
  if (clientUuid) {
    const replay = await client.query(
      `SELECT id FROM pos_bills WHERE store_id = $1 AND client_uuid = $2`,
      [input.storeId, clientUuid]
    );
    if (replay.rows.length > 0) return { billId: Number(replay.rows[0].id), created: false };
  }

  const open = await client.query(
    `SELECT id FROM pos_bills WHERE store_id = $1 AND table_id = $2 AND status = 'open'`,
    [input.storeId, input.tableId]
  );
  if (open.rows.length > 0) return { billId: Number(open.rows[0].id), created: false };

  if (input.staffId == null && input.openedByGuest !== true) {
    throw new BillError('Рахунок відкриває офіціант');
  }
  const customerId = await storeCustomerId(client, input.storeId, input.customerId);
  const clock = await storeClock(client, input.storeId);
  const billNo = await nextCounterValue(client, input.storeId, dailyCounterKey('bill', clock.today));
  const inserted = await client.query(
    `INSERT INTO pos_bills
       (store_id, table_id, bill_no, guests, note, customer_id, opened_by, opened_by_guest, client_uuid)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id`,
    [
      input.storeId,
      input.tableId,
      billNo,
      guests,
      note,
      customerId,
      input.staffId,
      input.staffId == null,
      clientUuid,
    ]
  );
  return { billId: Number(inserted.rows[0].id), created: true };
}

// ── reading ────────────────────────────────────────────────────────────────

/** Today's price of a draft line: card price + today's answers. Indicative. */
async function previewPrice(
  client: DbClient,
  storeId: number,
  variantId: number,
  snapshot: LineModifierSnapshot[],
  components: ComponentInput[] | null
): Promise<number | null> {
  // A line assembled at the counter is priced from its parts at fire time;
  // previewing it would mean duplicating that arithmetic here for a number
  // nobody owes yet. Say nothing instead of saying something wrong.
  if (components?.length) return null;
  const variant = await client.query(
    `SELECT price_cents FROM pos_variants WHERE id = $1 AND store_id = $2`,
    [variantId, storeId]
  );
  if (variant.rows.length === 0) return null;
  const delta = await modifiers.liveDeltaCents(client, storeId, snapshot, variantId);
  if (delta == null) return null;
  return Number(variant.rows[0].price_cents) + delta;
}

export async function getBill(storeId: number, billId: number): Promise<Bill> {
  const head = await pool.query(
    `SELECT b.*, t.name AS table_name, t.hall_id, h.name AS hall_name,
            s.display_name AS opened_by_name,
            c.name AS c_name, c.phone AS c_phone, c.discount_percent AS c_discount_percent
       FROM pos_bills b
       JOIN pos_tables t ON t.id = b.table_id
       JOIN pos_halls h ON h.id = t.hall_id
       LEFT JOIN pos_staff s ON s.id = b.opened_by
       LEFT JOIN pos_customers c ON c.id = b.customer_id AND c.store_id = b.store_id
      WHERE b.store_id = $1 AND b.id = $2`,
    [storeId, billId]
  );
  if (head.rows.length === 0) throw new BillNotFound('Рахунок не знайдено');
  const row = head.rows[0];

  const roundRows = await pool.query(
    `SELECT r.*, s.display_name AS fired_by_name
       FROM pos_bill_rounds r
       LEFT JOIN pos_staff s ON s.id = r.fired_by
      WHERE r.bill_id = $1
      ORDER BY r.seq ASC`,
    [billId]
  );
  const itemRows = await pool.query(
    `SELECT i.*, s.display_name AS added_by_name,
            p.name AS live_product_name, v.label AS live_label, v.unit AS live_unit,
            p.excise_per_unit,
            (SELECT array_agg(l.label ORDER BY l.id) FROM pos_excise_labels l
              WHERE l.bill_item_id = i.id AND l.released_at IS NULL) AS excise_labels,
            EXISTS (SELECT 1 FROM pos_bottle_pours bp
                     WHERE bp.bill_item_id = i.id AND bp.bottle_id IS NULL AND bp.undone_at IS NULL) AS bottle_pending,
            ${servedQuantitySql('i', 'fr')} AS served_quantity
       FROM pos_bill_items i
       LEFT JOIN pos_bill_rounds fr ON fr.id = i.round_id
       LEFT JOIN pos_staff s ON s.id = i.added_by
       JOIN pos_variants v ON v.id = i.variant_id
       JOIN pos_products p ON p.id = v.product_id
      WHERE i.bill_id = $1
      ORDER BY i.sort_order ASC, i.id ASC`,
    [billId]
  );

  const draft: BillLine[] = [];
  const byRound = new Map<number, BillLine[]>();
  let firedTotal = 0;
  let draftPreview = 0;
  for (const itemRow of itemRows.rows) {
    const roundId = itemRow.round_id == null ? null : Number(itemRow.round_id);
    const snapshot = modifiers.parseLineModifierSnapshot(itemRow.modifiers);
    const preview =
      roundId == null
        ? await previewPrice(
            pool,
            storeId,
            Number(itemRow.variant_id),
            snapshot,
            (itemRow.components as ComponentInput[] | null) ?? null
          )
        : null;
    const line = mapLine(itemRow, preview);
    if (roundId == null) {
      draft.push(line);
      if (preview != null) draftPreview += preview * line.quantity;
    } else {
      const lines = byRound.get(roundId) ?? [];
      lines.push(line);
      byRound.set(roundId, lines);
    }
  }

  const rounds: BillRound[] = roundRows.rows.map((r) => {
    const items = byRound.get(Number(r.id)) ?? [];
    const total = items.reduce((sum, i) => sum + (i.unit_price_cents ?? 0) * i.quantity, 0);
    // A cancelled round owes nothing: its stock went back and its plates were
    // never served. It stays on the bill so the evening reads honestly.
    if (r.cancelled_at == null) firedTotal += total;
    return {
      id: Number(r.id),
      seq: Number(r.seq),
      fired_at: new Date(r.fired_at as string).toISOString(),
      fired_by: r.fired_by == null ? null : Number(r.fired_by),
      fired_by_name: authorName(r.fired_by_name, r.fired_by_guest),
      prep_status: r.prep_status as 'new' | 'ready' | 'served',
      ready_at: r.ready_at == null ? null : new Date(r.ready_at as string).toISOString(),
      served_at: r.served_at == null ? null : new Date(r.served_at as string).toISOString(),
      cancelled_at:
        r.cancelled_at == null ? null : new Date(r.cancelled_at as string).toISOString(),
      items,
      total_cents: total,
    };
  });

  return {
    id: Number(row.id),
    bill_no: Number(row.bill_no),
    status: row.status as 'open' | 'paid' | 'cancelled',
    table_id: Number(row.table_id),
    table_name: String(row.table_name),
    hall_id: Number(row.hall_id),
    hall_name: String(row.hall_name),
    guests: Number(row.guests),
    note: row.note == null ? null : String(row.note),
    customer_id: row.customer_id == null ? null : Number(row.customer_id),
    customer: mapBillCustomer(row),
    precheck_printed_at:
      row.precheck_printed_at == null
        ? null
        : new Date(row.precheck_printed_at as string).toISOString(),
    opened_by: row.opened_by == null ? null : Number(row.opened_by),
    opened_by_name: authorName(row.opened_by_name, row.opened_by_guest),
    opened_at: new Date(row.opened_at as string).toISOString(),
    closed_at: row.closed_at == null ? null : new Date(row.closed_at as string).toISOString(),
    rounds,
    draft,
    fired_total_cents: firedTotal,
    draft_preview_cents: draftPreview,
    feedback_url: await tableFeedbackUrl(storeId, Number(row.table_id)),
  };
}

/** Every open bill of the store, for the hall map. One query, no N+1. */
export async function listOpenBills(storeId: number): Promise<OpenBillSummary[]> {
  const result = await pool.query(
    `SELECT b.id, b.bill_no, b.table_id, b.guests, b.opened_at, b.precheck_printed_at,
            b.opened_by, b.opened_by_guest, s.display_name AS opened_by_name,
            c.name AS customer_name,
            COALESCE(fired.total, 0) AS fired_total,
            COALESCE(draft.lines, 0) AS draft_lines,
            COALESCE(live.rounds, 0) AS live_rounds,
            waiting.prep_status
       FROM pos_bills b
       LEFT JOIN pos_staff s ON s.id = b.opened_by
       LEFT JOIN pos_customers c ON c.id = b.customer_id AND c.store_id = b.store_id
       LEFT JOIN LATERAL (
         SELECT SUM(i.unit_price_cents * i.quantity) AS total
           FROM pos_bill_items i
           JOIN pos_bill_rounds r ON r.id = i.round_id
          WHERE i.bill_id = b.id AND r.cancelled_at IS NULL
       ) fired ON TRUE
       LEFT JOIN LATERAL (
         SELECT COUNT(*) AS lines
           FROM pos_bill_items i
          WHERE i.bill_id = b.id AND i.round_id IS NULL
       ) draft ON TRUE
       LEFT JOIN LATERAL (
         SELECT COUNT(*) AS rounds
           FROM pos_bill_rounds r
          WHERE r.bill_id = b.id AND r.cancelled_at IS NULL
       ) live ON TRUE
       LEFT JOIN LATERAL (
         SELECT r.prep_status
           FROM pos_bill_rounds r
          WHERE r.bill_id = b.id AND r.cancelled_at IS NULL
            AND r.prep_status IN ('new', 'ready')
          ORDER BY CASE r.prep_status WHEN 'ready' THEN 0 ELSE 1 END, r.seq ASC
          LIMIT 1
       ) waiting ON TRUE
      WHERE b.store_id = $1 AND b.status = 'open'
      ORDER BY b.opened_at ASC`,
    [storeId]
  );
  return result.rows.map((row) => ({
    id: Number(row.id),
    bill_no: Number(row.bill_no),
    table_id: Number(row.table_id),
    guests: Number(row.guests),
    opened_at: new Date(row.opened_at as string).toISOString(),
    opened_by: row.opened_by == null ? null : Number(row.opened_by),
    opened_by_name: authorName(row.opened_by_name, row.opened_by_guest),
    customer_name: row.customer_name == null ? null : String(row.customer_name),
    precheck_printed_at:
      row.precheck_printed_at == null
        ? null
        : new Date(row.precheck_printed_at as string).toISOString(),
    fired_total_cents: Number(row.fired_total ?? 0),
    draft_count: Number(row.draft_lines ?? 0),
    live_rounds: Number(row.live_rounds ?? 0),
    prep_status: (row.prep_status as 'new' | 'ready' | null) ?? null,
  }));
}

// ── the draft ──────────────────────────────────────────────────────────────

/**
 * Lock the bill row and refuse one that is no longer open. Every write to a
 * bill — and to its rounds — takes this lock first, so the order is always
 * bill → round → lines and two writers can never wait on each other in a ring.
 */
export async function loadOpenBill(client: DbClient, storeId: number, billId: number): Promise<void> {
  const bill = await client.query(
    `SELECT status FROM pos_bills WHERE store_id = $1 AND id = $2 FOR UPDATE`,
    [storeId, billId]
  );
  if (bill.rows.length === 0) throw new BillNotFound('Рахунок не знайдено');
  const status = String(bill.rows[0].status);
  if (status === 'paid') throw new BillConflict('Рахунок уже оплачено');
  if (status === 'cancelled') throw new BillConflict('Рахунок скасовано');
}

interface CheckedDraftItem {
  variantId: number;
  quantity: number;
  modifierIds: number[];
  note: string;
  snapshot: LineModifierSnapshot[];
  components: ComponentInput[] | null;
}

/**
 * What can be validated before a price exists: the variant is this store's and
 * on the menu, the answers satisfy the product's required groups, and the dish
 * is not on today's stop-list. Price and stock are К4c's, at fire time.
 */
/**
 * A dish a remote kitchen cooks for this cafe (track РК,
 * TechDocs/POS_REMOTE_KITCHEN.md) is sold only at the till, through «З кухні»:
 * a table's round goes to THIS store's kitchen, which would cook a pizza the
 * dark kitchen never hears of. Refused in words where the waiter — or a
 * guest's QR order, which then waits for the waiter — adds it.
 */
async function assertNotRemoteDish(
  client: DbClient,
  storeId: number,
  variantId: number,
  name: string | null
): Promise<void> {
  const remote = await client.query(
    `SELECT 1 FROM pos_kitchen_link_items li
       JOIN pos_kitchen_links l ON l.id = li.link_id
      WHERE l.cafe_store_id = $1 AND l.status <> 'revoked' AND li.cafe_variant_id = $2
      LIMIT 1`,
    [storeId, variantId]
  );
  if (remote.rows.length > 0) {
    const what = name ? `«${name}»` : 'Цей варіант';
    throw new BillError(`${what} готує віддалена кухня — продайте на касі через «З кухні», не на рахунок столу`);
  }
}

async function checkDraftItem(
  client: DbClient,
  storeId: number,
  billId: number,
  input: DraftItemInput
): Promise<CheckedDraftItem> {
  const variantId = intField(input.variant_id, 'Позиція', 1, Number.MAX_SAFE_INTEGER);
  const quantity = intField(input.quantity, 'Кількість', 1, 9999);
  const modifierIds = modifiers.normalizeModifierIds(input.modifiers);
  const note = modifiers.cleanLineNote(input.note);
  if (input.components?.length && modifierIds.length > 0) {
    throw new BillError('Позиція з власним складом не приймає модифікаторів');
  }

  await loadOpenBill(client, storeId, billId);

  const clock = await storeClock(client, storeId);
  const variant = await client.query(
    `SELECT v.id, v.price_per, p.is_active, p.name, p.stop_listed_on::text AS stop_listed_on
       FROM pos_variants v
       JOIN pos_products p ON p.id = v.product_id
      WHERE v.id = $1 AND v.store_id = $2`,
    [variantId, storeId]
  );
  if (variant.rows.length === 0) throw new BillNotFound('Позицію не знайдено');
  const dish = variant.rows[0];
  if (!dish.is_active) throw new BillConflict(`«${String(dish.name)}» знято з меню`);
  // A round locks a price per line and counts plates; weighed goods (075) are
  // grams at a price per kilogram and belong at a till, never on a table's bill
  // (TechDocs/grocery/G4_WEIGHED.md, decision 10).
  if (Number(dish.price_per ?? 1) > 1) {
    throw new BillError(`«${String(dish.name)}» — ваговий товар, на рахунок столу він не додається`);
  }
  // The stop-list refuses here, where the waiter is still standing at the
  // table and can offer something else — never at payment, which would
  // refuse a dish the guest has already eaten (§9).
  if (dish.stop_listed_on === clock.today) {
    throw new BillConflict(`«${String(dish.name)}» сьогодні в стоп-листі`);
  }
  await assertNotRemoteDish(client, storeId, variantId, String(dish.name));

  const chosen = await modifiers.resolveForVariant(client, storeId, variantId, modifierIds);
  const components = input.components?.length
    ? await validateComponents(client, storeId, variantId, input.components)
    : null;
  return { variantId, quantity, modifierIds, note, snapshot: chosen.snapshot, components };
}

/** A new draft row, at the end of the bill. Returns its id. */
async function insertDraftLine(
  client: DbClient,
  storeId: number,
  billId: number,
  item: CheckedDraftItem,
  author: { staffId: number } | { guestOrderId: number }
): Promise<number> {
  const count = await client.query(`SELECT COUNT(*) AS n FROM pos_bill_items WHERE bill_id = $1`, [
    billId,
  ]);
  if (Number(count.rows[0].n) >= MAX_LINES) throw new BillError('Забагато позицій у рахунку');

  const order = await client.query(
    `SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM pos_bill_items WHERE bill_id = $1`,
    [billId]
  );
  const byGuest = 'guestOrderId' in author;
  const inserted = await client.query(
    `INSERT INTO pos_bill_items
       (store_id, bill_id, variant_id, quantity, components, modifiers, note, added_by,
        added_by_guest, guest_order_id, sort_order)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9, $10, $11)
     RETURNING id`,
    [
      storeId,
      billId,
      item.variantId,
      item.quantity,
      item.components?.length ? JSON.stringify(item.components) : null,
      item.snapshot.length ? JSON.stringify(item.snapshot) : null,
      item.note,
      byGuest ? null : author.staffId,
      byGuest,
      byGuest ? author.guestOrderId : null,
      Number(order.rows[0].next),
    ]
  );
  return Number(inserted.rows[0].id);
}

/**
 * Add to the draft, merging into an existing unfired line when the server's
 * own key matches — «ще одну таку саму» is ×2, not a second line.
 */
export async function addDraftItemTx(
  client: DbClient,
  storeId: number,
  staffId: number,
  billId: number,
  input: DraftItemInput
): Promise<void> {
  const item = await checkDraftItem(client, storeId, billId, input);

  // A line carrying its own composition never merges: two plates assembled
  // at the counter are two plates, and merging would throw one away.
  if (!item.components) {
    const existing = await client.query(
      `SELECT id, quantity, modifiers, note FROM pos_bill_items
        WHERE bill_id = $1 AND round_id IS NULL AND variant_id = $2 AND components IS NULL`,
      [billId, item.variantId]
    );
    const wanted = lineKey(item.variantId, item.modifierIds, item.note);
    for (const row of existing.rows) {
      const rowIds = modifiers
        .parseLineModifierSnapshot(row.modifiers)
        .map((m) => m.modifier_id)
        .filter((id): id is number => id != null)
        .sort((a, b) => a - b);
      if (lineKey(item.variantId, rowIds, String(row.note ?? '')) === wanted) {
        await client.query(`UPDATE pos_bill_items SET quantity = quantity + $2 WHERE id = $1`, [
          row.id,
          item.quantity,
        ]);
        return;
      }
    }
  }

  await insertDraftLine(client, storeId, billId, item, { staffId });
}

/**
 * A guest's line on its way straight to the kitchen (QR menu Q9): the same
 * checks as a waiter's tap, but ALWAYS a row of its own — never merged into a
 * line the waiter is still typing, because the round that follows fires only
 * the guest's rows and merging would send the waiter's quantity with them.
 * No author: `added_by_guest` and the order it came from say who.
 */
export async function insertGuestDraftItemTx(
  client: DbClient,
  storeId: number,
  billId: number,
  guestOrderId: number,
  input: DraftItemInput
): Promise<number> {
  const item = await checkDraftItem(client, storeId, billId, input);
  return insertDraftLine(client, storeId, billId, item, { guestOrderId });
}

/**
 * A waiter takes a table a guest's order opened (QR menu Q9): from now on the
 * bill is theirs — the hall map's «мій стіл», the pre-bill's «Офіціант». Only
 * a bill nobody holds; a waiter's own table is never taken over this way.
 */
export async function claimGuestBillTx(
  client: DbClient,
  storeId: number,
  billId: number,
  staffId: number
): Promise<void> {
  await client.query(
    `UPDATE pos_bills SET opened_by = $3, updated_at = NOW()
      WHERE store_id = $1 AND id = $2 AND opened_by IS NULL AND status = 'open'`,
    [storeId, billId, staffId]
  );
}

export async function addDraftItem(
  storeId: number,
  staffId: number,
  billId: number,
  input: DraftItemInput
): Promise<Bill> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await addDraftItemTx(client, storeId, staffId, billId, input);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  return getBill(storeId, billId);
}

/** What `PATCH /bills/:id/items/:itemId` may carry. Every field optional; absent = unchanged. */
export interface DraftItemPatch {
  quantity?: unknown;
  variant_id?: unknown;
  modifiers?: unknown;
  note?: unknown;
}

/**
 * Change a draft line: its count, its answers, its note, or its size.
 *
 * The count alone is the «−/+» on the bill; the rest is the sheet the waiter
 * opens by tapping the row (К4m). Two rules are the same as at `addDraftItem`
 * so the draft can never hold what a tap could not have produced: the answers
 * are resolved against the product's groups (a required question without an
 * answer is refused by name), and a line that after the change carries the
 * same `variant|answers|note` key as another draft line FOLDS INTO it — the
 * waiter who turns the second latte's milk back to what the first has should
 * see «2×», not two identical rows. The size may change only to another
 * variant of the same product; a different dish is remove + add, and saying
 * so beats silently relabelling a plate.
 *
 * Zero is `removeDraftItem`, not this.
 */
export async function updateDraftItem(
  storeId: number,
  billId: number,
  itemId: number,
  input: DraftItemPatch
): Promise<Bill> {
  const quantity = input.quantity === undefined ? null : intField(input.quantity, 'Кількість', 1, 9999);
  const wantedVariant =
    input.variant_id === undefined
      ? null
      : intField(input.variant_id, 'Позиція', 1, Number.MAX_SAFE_INTEGER);
  const retyped = wantedVariant != null || input.modifiers !== undefined || input.note !== undefined;
  if (quantity == null && !retyped) throw new BillError('Нічого змінювати');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await loadOpenBill(client, storeId, billId);
    const current = await client.query(
      `SELECT i.id, i.variant_id, i.quantity, i.components, i.modifiers, i.note, v.product_id
         FROM pos_bill_items i
         JOIN pos_variants v ON v.id = i.variant_id
        WHERE i.store_id = $1 AND i.bill_id = $2 AND i.id = $3 AND i.round_id IS NULL`,
      [storeId, billId, itemId]
    );
    if (current.rows.length === 0) await refuseFiredLine(client, storeId, billId, itemId);
    const line = current.rows[0];

    if (!retyped) {
      await client.query(`UPDATE pos_bill_items SET quantity = $2 WHERE id = $1`, [itemId, quantity]);
      await client.query('COMMIT');
      return await getBill(storeId, billId);
    }

    const variantId = wantedVariant ?? Number(line.variant_id);
    if (variantId !== Number(line.variant_id)) {
      const sibling = await client.query(
        `SELECT v.id, v.price_per FROM pos_variants v
          WHERE v.id = $1 AND v.store_id = $2 AND v.product_id = $3 AND v.is_active`,
        [variantId, storeId, Number(line.product_id)]
      );
      if (sibling.rows.length === 0) {
        throw new BillError('Змінити можна лише варіант тієї ж страви — іншу страву додайте окремо');
      }
      // The same rule `checkDraftItem` keeps for a new line (075).
      if (Number(sibling.rows[0].price_per ?? 1) > 1) {
        throw new BillError('Ваговий варіант на рахунок столу не додається');
      }
      await assertNotRemoteDish(client, storeId, variantId, null);
    }
    const modifierIds =
      input.modifiers === undefined
        ? modifiers
            .parseLineModifierSnapshot(line.modifiers)
            .map((m) => m.modifier_id)
            .filter((id): id is number => id != null)
            .sort((a, b) => a - b)
        : modifiers.normalizeModifierIds(input.modifiers);
    const note = input.note === undefined ? String(line.note ?? '') : modifiers.cleanLineNote(input.note);
    const components = (line.components as ComponentInput[] | null) ?? null;
    if (components?.length && modifierIds.length > 0) {
      throw new BillError('Позиція з власним складом не приймає модифікаторів');
    }
    const chosen = await modifiers.resolveForVariant(client, storeId, variantId, modifierIds);
    const count = quantity ?? Number(line.quantity);

    if (!components?.length) {
      const twins = await client.query(
        `SELECT id, modifiers, note FROM pos_bill_items
          WHERE bill_id = $1 AND round_id IS NULL AND variant_id = $2 AND components IS NULL AND id <> $3`,
        [billId, variantId, itemId]
      );
      const wanted = lineKey(variantId, modifierIds, note);
      for (const row of twins.rows) {
        const rowIds = modifiers
          .parseLineModifierSnapshot(row.modifiers)
          .map((m) => m.modifier_id)
          .filter((id): id is number => id != null)
          .sort((a, b) => a - b);
        if (lineKey(variantId, rowIds, String(row.note ?? '')) === wanted) {
          await client.query(`UPDATE pos_bill_items SET quantity = quantity + $2 WHERE id = $1`, [
            row.id,
            count,
          ]);
          // The stamps scanned for these bottles go with them (ДК4-Б).
          await client.query(
            `UPDATE pos_excise_labels SET bill_item_id = $1
             WHERE bill_item_id = $2 AND sale_item_id IS NULL AND released_at IS NULL`,
            [row.id, itemId]
          );
          await client.query(`DELETE FROM pos_bill_items WHERE id = $1`, [itemId]);
          await client.query('COMMIT');
          return await getBill(storeId, billId);
        }
      }
    }

    // Another variant is another bottle: the stamps scanned for this one
    // are not its (ДК4-Б), and are free again.
    if (variantId !== Number(line.variant_id)) await dropDraftLabels(client, itemId);
    await client.query(
      `UPDATE pos_bill_items
          SET variant_id = $2, quantity = $3, modifiers = $4::jsonb, note = $5
        WHERE id = $1`,
      [itemId, variantId, count, chosen.snapshot.length ? JSON.stringify(chosen.snapshot) : null, note]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  return getBill(storeId, billId);
}

export async function removeDraftItem(
  storeId: number,
  billId: number,
  itemId: number
): Promise<Bill> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await loadOpenBill(client, storeId, billId);
    await client.query(
      `DELETE FROM pos_excise_labels l USING pos_bill_items i
        WHERE l.bill_item_id = i.id AND i.store_id = $1 AND i.bill_id = $2 AND i.id = $3
          AND i.round_id IS NULL AND l.sale_item_id IS NULL`,
      [storeId, billId, itemId]
    );
    const result = await client.query(
      `DELETE FROM pos_bill_items
        WHERE store_id = $1 AND bill_id = $2 AND id = $3 AND round_id IS NULL
      RETURNING id`,
      [storeId, billId, itemId]
    );
    if (result.rowCount === 0) await refuseFiredLine(client, storeId, billId, itemId);
    // The bill was touched just now: an emptied bill is idle from here, not
    // from when it was opened (autoCancelEmptyBills).
    await client.query(`UPDATE pos_bills SET updated_at = NOW() WHERE id = $1`, [billId]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  return getBill(storeId, billId);
}

/** Forget the stamps scanned for a draft line that will not sell as it was (never sold, so simply gone). */
async function dropDraftLabels(client: DbClient, itemId: number): Promise<void> {
  await client.query(
    `DELETE FROM pos_excise_labels WHERE bill_item_id = $1 AND sale_item_id IS NULL`,
    [itemId]
  );
}

/**
 * The stamps of a draft line's bottles (ДК4-Б, Д4): scanned on the waiter's
 * tablet or the till before the round fires, replacing whatever the line
 * had. Only goods sold with a stamp per unit take them, never more than the
 * line's count, and a stamp already sold in this store is refused by name.
 */
export async function setDraftExciseLabels(
  storeId: number,
  staffId: number,
  billId: number,
  itemId: number,
  raw: unknown
): Promise<Bill> {
  const labels = readExciseLabels(raw, 'Позиція');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await loadOpenBill(client, storeId, billId);
    const current = await client.query(
      `SELECT i.id, i.quantity, p.name, p.excise_per_unit
         FROM pos_bill_items i
         JOIN pos_variants v ON v.id = i.variant_id
         JOIN pos_products p ON p.id = v.product_id
        WHERE i.store_id = $1 AND i.bill_id = $2 AND i.id = $3 AND i.round_id IS NULL
        FOR UPDATE OF i`,
      [storeId, billId, itemId]
    );
    if (current.rows.length === 0) await refuseFiredLine(client, storeId, billId, itemId);
    const line = current.rows[0];
    if (!line.excise_per_unit) {
      throw new ExciseError(`«${line.name}» продається без акцизної марки на кожну одиницю`, 'excise_label_not_needed', 400);
    }
    if (labels.length > Number(line.quantity)) {
      throw new ExciseError(
        `«${line.name}»: марок ${labels.length}, а пляшок ${line.quantity} — зніміть зайву`,
        'excise_labels_too_many',
        400,
        { item_id: itemId, needed: Number(line.quantity), have: labels.length }
      );
    }
    await dropDraftLabels(client, itemId);
    await claimExciseLabels(client, { storeId, labels, billItemId: itemId, staffId });
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  return getBill(storeId, billId);
}

/**
 * Say which of the two it was: a line that never existed, or one the kitchen
 * already has. «Не знайдено» for a dish being cooked right now would send the
 * waiter looking for a bug that is not there.
 */
async function refuseFiredLine(
  client: DbClient,
  storeId: number,
  billId: number,
  itemId: number
): Promise<never> {
  const row = await client.query(
    `SELECT round_id FROM pos_bill_items WHERE store_id = $1 AND bill_id = $2 AND id = $3`,
    [storeId, billId, itemId]
  );
  if (row.rows.length === 0) throw new BillNotFound('Позицію не знайдено');
  throw new BillConflict('Позиція вже на кухні — скасуйте раунд, щоб її змінити');
}

// ── the bill itself ────────────────────────────────────────────────────────

export async function updateBill(
  storeId: number,
  billId: number,
  input: { guests?: unknown; note?: unknown; customer_id?: unknown }
): Promise<Bill> {
  const sets: string[] = [];
  const values: unknown[] = [storeId, billId];
  if (input.guests !== undefined) {
    values.push(intField(input.guests, 'Гостей', 1, MAX_GUESTS));
    sets.push(`guests = $${values.length}`);
  }
  if (input.note !== undefined) {
    values.push(cleanNote(input.note));
    sets.push(`note = $${values.length}`);
  }
  if (input.customer_id !== undefined) {
    values.push(await storeCustomerId(pool, storeId, input.customer_id));
    sets.push(`customer_id = $${values.length}`);
  }
  if (sets.length === 0) return getBill(storeId, billId);
  sets.push('updated_at = NOW()');
  const result = await pool.query(
    `UPDATE pos_bills SET ${sets.join(', ')}
      WHERE store_id = $1 AND id = $2 AND status = 'open'
    RETURNING id`,
    values
  );
  if (result.rowCount === 0) await refuseClosedBill(storeId, billId);
  return getBill(storeId, billId);
}

/**
 * Move the whole bill to another table.
 *
 * The target being free is the partial unique index's job, not a check here:
 * two waiters moving two bills onto the same empty table is exactly the race
 * a check would lose. So the write is attempted and the unique violation is
 * translated into the sentence the waiter needs.
 */
export async function moveBill(
  storeId: number,
  billId: number,
  tableId: number
): Promise<Bill> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await loadOpenBill(client, storeId, billId);
    const table = await client.query(
      `SELECT id FROM pos_tables WHERE store_id = $1 AND id = $2`,
      [storeId, tableId]
    );
    if (table.rows.length === 0) throw new BillNotFound('Стіл не знайдено');
    try {
      await client.query(
        `UPDATE pos_bills SET table_id = $3, updated_at = NOW()
          WHERE store_id = $1 AND id = $2`,
        [storeId, billId, tableId]
      );
    } catch (error) {
      if ((error as { code?: string })?.code === '23505') {
        throw new BillConflict('Стіл зайнятий — там уже є відкритий рахунок');
      }
      throw error;
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  return getBill(storeId, billId);
}

/**
 * Close a bill nobody is going to pay: the guests left, the table was opened
 * by mistake.
 *
 * Only while nothing has been fired. A round that reached the kitchen took
 * stock with it, and giving that back is `cancelRound` — К4c. Until then the
 * honest answer is that this bill cannot be cancelled here, rather than a
 * silent close that leaves the shelf wrong.
 */
export async function cancelBill(
  storeId: number,
  staffId: number,
  billId: number
): Promise<Bill> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await loadOpenBill(client, storeId, billId);
    const fired = await client.query(
      `SELECT 1 FROM pos_bill_rounds WHERE bill_id = $1 AND cancelled_at IS NULL LIMIT 1`,
      [billId]
    );
    if (fired.rows.length > 0) {
      throw new BillConflict('Раунди вже на кухні — спершу скасуйте їх');
    }
    // A receipt already stands for part of it: that money is real, and a bill
    // that took it is paid in part, not «nobody is going to pay».
    if (await hasPaidLine(client, billId)) {
      throw new BillConflict('Частину рахунку вже оплачено — його не можна скасувати');
    }
    await client.query(
      `DELETE FROM pos_excise_labels l USING pos_bill_items i
        WHERE l.bill_item_id = i.id AND i.bill_id = $1 AND i.round_id IS NULL AND l.sale_item_id IS NULL`,
      [billId]
    );
    await client.query(`DELETE FROM pos_bill_items WHERE bill_id = $1 AND round_id IS NULL`, [
      billId,
    ]);
    await client.query(
      `UPDATE pos_bills
          SET status = 'cancelled', closed_by = $3, closed_at = NOW(), updated_at = NOW()
        WHERE store_id = $1 AND id = $2`,
      [storeId, billId, staffId]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  return getBill(storeId, billId);
}

async function hasPaidLine(client: DbClient, billId: number): Promise<boolean> {
  const paid = await client.query(
    `SELECT 1 FROM pos_bill_items WHERE bill_id = $1 AND sale_id IS NOT NULL LIMIT 1`,
    [billId]
  );
  return paid.rows.length > 0;
}

/**
 * A bill with nothing on it: no round that is still alive, no line in the
 * draft and no line on a receipt. Closing one loses nothing — it is a table
 * that was opened and then left alone (or whose every round was taken back).
 */
export async function isEmptyBillTx(client: DbClient, billId: number): Promise<boolean> {
  const busy = await client.query(
    `SELECT 1
       WHERE EXISTS (SELECT 1 FROM pos_bill_rounds WHERE bill_id = $1 AND cancelled_at IS NULL)
          OR EXISTS (SELECT 1 FROM pos_bill_items
                      WHERE bill_id = $1 AND (round_id IS NULL OR sale_id IS NOT NULL))`,
    [billId]
  );
  return busy.rows.length === 0;
}

/** How long an empty bill may sit untouched before the cron closes it. */
export const EMPTY_BILL_IDLE_HOURS = 3;

/**
 * Close open bills that hold nothing and have not been touched for a while
 * (TechDocs/POS_TABLES.md §4.1): a table opened by mistake, a party that sat
 * down and left before ordering, a bill whose every round was taken back. Left
 * alone they keep the table «occupied» for days — a tile reading «0 ₴ ·
 * 180:05» — and nobody can say who should close them.
 *
 * Idle is measured from the bill's last trace: its opening, any write that
 * bumps `updated_at`, a round fired or cancelled. Each candidate is closed in
 * its own transaction, re-checked under the bill's lock: a waiter may be adding
 * the first dish this very second, and a single UPDATE … WHERE NOT EXISTS would
 * not see that line (READ COMMITTED re-checks only the locked row). The close
 * names nobody (`closed_by` NULL), which is how the history tells it from a
 * waiter's «Закрити стіл».
 */
export async function autoCancelEmptyBills(
  options: { idleHours?: number; storeId?: number } = {}
): Promise<number> {
  const idleHours = options.idleHours ?? EMPTY_BILL_IDLE_HOURS;
  const idle = `GREATEST(
      b.opened_at,
      b.updated_at,
      (SELECT MAX(COALESCE(r.cancelled_at, r.fired_at)) FROM pos_bill_rounds r WHERE r.bill_id = b.id)
    ) < NOW() - make_interval(hours => $1::int)`;
  const candidates = await pool.query(
    `SELECT b.id
       FROM pos_bills b
      WHERE b.status = 'open'
        AND NOT EXISTS (SELECT 1 FROM pos_bill_rounds r WHERE r.bill_id = b.id AND r.cancelled_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM pos_bill_items i
                         WHERE i.bill_id = b.id AND (i.round_id IS NULL OR i.sale_id IS NOT NULL))
        AND ${idle}
        AND ($2::bigint IS NULL OR b.store_id = $2::bigint)
      ORDER BY b.id`,
    [idleHours, options.storeId ?? null]
  );
  let closed = 0;
  for (const row of candidates.rows) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Locked first, then every condition read again: the guests may have
      // been set, or the first dish added, since the list above was taken.
      const bill = await client.query(
        `SELECT b.status, ${idle} AS idle FROM pos_bills b WHERE b.id = $2 FOR UPDATE`,
        [idleHours, row.id]
      );
      const locked = bill.rows[0];
      if (
        locked?.status === 'open' &&
        locked.idle === true &&
        (await isEmptyBillTx(client, Number(row.id)))
      ) {
        await client.query(
          `UPDATE pos_bills
              SET status = 'cancelled', closed_by = NULL, closed_at = NOW(), updated_at = NOW()
            WHERE id = $1`,
          [row.id]
        );
        closed += 1;
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  return closed;
}

/** Mark that the sum has been read out loud. Never freezes anything (§4.6). */
export async function markPrecheckPrinted(storeId: number, billId: number): Promise<Bill> {
  const result = await pool.query(
    `UPDATE pos_bills SET precheck_printed_at = NOW(), updated_at = NOW()
      WHERE store_id = $1 AND id = $2 AND status = 'open'
    RETURNING id`,
    [storeId, billId]
  );
  if (result.rowCount === 0) await refuseClosedBill(storeId, billId);
  return getBill(storeId, billId);
}

async function refuseClosedBill(storeId: number, billId: number): Promise<never> {
  const row = await pool.query(`SELECT status FROM pos_bills WHERE store_id = $1 AND id = $2`, [
    storeId,
    billId,
  ]);
  if (row.rows.length === 0) throw new BillNotFound('Рахунок не знайдено');
  const status = String(row.rows[0].status);
  throw new BillConflict(status === 'paid' ? 'Рахунок уже оплачено' : 'Рахунок скасовано');
}

// ── paying (К4d) ───────────────────────────────────────────────────────────

/**
 * The lines of a bill that this receipt is about to pay for.
 *
 * Shaped exactly like a pre-order's locked line, because `completeSale` puts
 * both through the same branch: the price is the one the round fixed, the
 * answers are the promise as made, and nothing is re-derived from today's
 * menu. `FOR UPDATE` on the rows is what stops two tills splitting one bill
 * from both claiming the same plate.
 *
 * A line already paid for is skipped rather than refused: the second part of
 * a split legitimately asks for «everything still open», and a `line_ids`
 * naming a paid line is a stale screen, not a bug worth failing the receipt.
 * A line still in the draft is refused, though — nobody owes for a plate the
 * kitchen has not been told about.
 */
export async function lockedBillLines(
  client: DbClient,
  params: { storeId: number; billId: number; lineIds?: number[] }
): Promise<
  Array<{
    variant_id: number;
    quantity: number;
    unit_price_cents: number;
    components?: ComponentInput[];
    modifiers: LineModifierSnapshot[];
    note: string;
    bill_item_id: number;
    /**
     * The dish was under a markdown when its round fired (`compare_at_unit_cents`).
     * A cart discount — the bill customer's percent above all — passes such a
     * line by, at a table exactly as at the till (`allocateCartDiscount`).
     */
    has_product_discount: boolean;
  }>
> {
  const bill = await client.query(
    `SELECT status FROM pos_bills WHERE store_id = $1 AND id = $2 FOR UPDATE`,
    [params.storeId, params.billId]
  );
  if (bill.rows.length === 0) throw new BillNotFound('Рахунок не знайдено');
  if (String(bill.rows[0].status) === 'cancelled') throw new BillConflict('Рахунок скасовано');

  if (params.lineIds?.length) {
    const draft = await client.query(
      `SELECT 1 FROM pos_bill_items
        WHERE bill_id = $1 AND id = ANY($2::bigint[]) AND round_id IS NULL LIMIT 1`,
      [params.billId, params.lineIds]
    );
    if (draft.rows.length > 0) {
      throw new BillConflict('Позиція ще не відправлена на кухню — оплатити її не можна');
    }
  }

  const rows = await client.query(
    `SELECT i.id, i.variant_id, i.quantity, i.unit_price_cents, i.compare_at_unit_cents,
            i.components, i.modifiers, i.note
       FROM pos_bill_items i
       JOIN pos_bill_rounds r ON r.id = i.round_id
      WHERE i.bill_id = $1
        AND i.sale_id IS NULL
        AND r.cancelled_at IS NULL
        ${params.lineIds?.length ? 'AND i.id = ANY($2::bigint[])' : ''}
      ORDER BY i.sort_order ASC, i.id ASC
      FOR UPDATE OF i`,
    params.lineIds?.length ? [params.billId, params.lineIds] : [params.billId]
  );
  return rows.rows.map((row) => ({
    variant_id: Number(row.variant_id),
    quantity: Number(row.quantity),
    unit_price_cents: Number(row.unit_price_cents ?? 0),
    ...(row.components ? { components: row.components as ComponentInput[] } : {}),
    modifiers: modifiers.parseLineModifierSnapshot(row.modifiers),
    note: String(row.note ?? ''),
    bill_item_id: Number(row.id),
    has_product_discount: row.compare_at_unit_cents != null,
  }));
}

/**
 * Tie a paid sale line back to the bill line behind it, and copy what that
 * line took off the shelf — **without moving stock**, because the round did
 * that when it fired.
 *
 * Both directions are written: `pos_sale_items.bill_item_id` so a refund can
 * find the bill line, and `pos_bill_items.sale_id` so the bill knows which
 * part of a split paid for this plate — and so «what is still open» is just
 * `sale_id IS NULL`.
 */
export async function attachPaidLine(
  client: DbClient,
  params: { storeId: number; billItemId: number; saleId: number; saleItemId: number }
): Promise<void> {
  await client.query(
    `INSERT INTO pos_sale_item_components
       (store_id, sale_item_id, component_variant_id, quantity_per_unit, sort_order)
     SELECT store_id, $3, component_variant_id, quantity_per_unit, sort_order
       FROM pos_bill_item_components
      WHERE store_id = $1 AND bill_item_id = $2
      ORDER BY sort_order ASC, id ASC`,
    [params.storeId, params.billItemId, params.saleItemId]
  );
  await client.query(
    `UPDATE pos_bill_items SET sale_id = $3 WHERE store_id = $1 AND id = $2`,
    [params.storeId, params.billItemId, params.saleId]
  );
  // What it poured from the bar's bottles goes with it (ДК5-Б): the receipt
  // line is the one that carries a first pour's stamp.
  await movePoursToSale(client, params.storeId, params.billItemId, params.saleItemId);
}

/**
 * The other half of {@link attachPaidLine}: take the plates a voided sale had
 * covered back OFF that sale, so they read as unpaid again and can be paid.
 *
 * The lines' own snapshot of what they took off the shelf is untouched — the
 * round took it, and nothing here gives it back. `pos_sale_items.bill_item_id`
 * stays too: that row belongs to a voided receipt, and its link is history.
 */
export async function releasePaidLines(
  client: DbClient,
  params: { storeId: number; saleId: number }
): Promise<number> {
  const released = await client.query(
    `UPDATE pos_bill_items SET sale_id = NULL WHERE store_id = $1 AND sale_id = $2`,
    [params.storeId, params.saleId]
  );
  return released.rowCount ?? 0;
}

/** What a bill still owes, and whether anything is left unfired. */
export async function billBalance(
  client: DbClient,
  storeId: number,
  billId: number
): Promise<{ openCents: number; openLines: number; draftLines: number }> {
  const row = await client.query(
    `SELECT
       COALESCE(SUM(i.unit_price_cents * i.quantity)
                FILTER (WHERE i.sale_id IS NULL AND i.round_id IS NOT NULL), 0) AS open_cents,
       COUNT(*) FILTER (WHERE i.sale_id IS NULL AND i.round_id IS NOT NULL) AS open_lines,
       COUNT(*) FILTER (WHERE i.round_id IS NULL) AS draft_lines
     FROM pos_bill_items i
     LEFT JOIN pos_bill_rounds r ON r.id = i.round_id
     WHERE i.bill_id = $2 AND i.store_id = $1
       AND (i.round_id IS NULL OR r.cancelled_at IS NULL)`,
    [storeId, billId]
  );
  return {
    openCents: Number(row.rows[0]?.open_cents ?? 0),
    openLines: Number(row.rows[0]?.open_lines ?? 0),
    draftLines: Number(row.rows[0]?.draft_lines ?? 0),
  };
}

/** Close a bill whose lines are all paid for. Idempotent by the status check. */
export async function closeIfSettled(
  storeId: number,
  staffId: number,
  billId: number
): Promise<boolean> {
  const balance = await billBalance(pool, storeId, billId);
  if (balance.openLines > 0 || balance.draftLines > 0) return false;
  const closed = await pool.query(
    `UPDATE pos_bills
        SET status = 'paid', closed_by = $3, closed_at = NOW(), updated_at = NOW()
      WHERE store_id = $1 AND id = $2 AND status = 'open'
    RETURNING id`,
    [storeId, billId, staffId]
  );
  return (closed.rowCount ?? 0) > 0;
}
