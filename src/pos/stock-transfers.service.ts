// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/stock-transfers.service.ts — stock from one store of a group to
// another (TechDocs/POS_STORE_GROUPS.md, СК6). The kitchen sends the point
// five kilograms of dough; the boutique hands the other boutique three dresses.
//
// One act, one step, one transaction (Д14): the session's store is the
// sender, the owner names the receiver and the lines, reads the preview, and
// «Перемістити» posts TWO stock documents at once — `transfer_out` in the
// sender, `transfer_in` in the receiver, «ПМ» on each store's own counter
// (Д17) — with movements of the reason `transfer`. No «on the way», no
// receiving, no discrepancies; neither document is ever a draft, and the
// generic document routes neither make nor reverse one.
//
// Which variant of the receiver a line becomes is read from migration 140's
// `pos_copy_variants`, in either direction: A's X became B's Y when the menu
// was copied into B, or B's Y became A's X when it was copied the other way.
// A line with no such map is never guessed into: the preview shows it with a
// suggestion (the same barcode, article, or name and caption) and the owner
// chooses — `links[x] = y` «зв'язати з наявною» (written into the map, so the
// next transfer knows it) or `links[x] = 'new'` «створити копію»
// (`copyVariantsForTransfer`, the menu copy's own machinery; only between
// stores of one type of business, Д20). A line in another unit, a recipe
// assembled when it sells (`derived`), a dish the remote kitchen cooks on
// either end, or more than the sender's shelf holds is refused in words.
//
// Cost: −q in A and +q in B both carry A's purchase price per base unit
// (`cost_milli`), and B's purchase price becomes it, as after a receipt (Д16)
// — only when A knows one: a zero is «unknown», never «free».
//
// Locks: every `pos_stock` row the act moves, in ascending (store, variant)
// order, so two transfers the opposite way cannot deadlock. A copy takes B's
// recipe lock first, before any stock lock.
//
// Reversal is the WHOLE transfer: a `transfer_out` and a `transfer_in` that
// undo the two (reversal_of_id), refused when the receiver no longer has the
// goods. The receiver's purchase price stays — as after a reversed receipt.
//
// Who: the owner of the group (Д15) — a person with an active owner row in
// BOTH stores; the receiver's document is signed by that person's own row
// there. A store outside the person's group (it left, the row was untied) is
// «не знайдено», for a new transfer and for a reversal alike. No ПРРО: one ФОП,
// an internal movement (Д19). Not a remote-kitchen order either: a dish the
// kitchen cooks for a point is the kitchen's sale («Віддано на точки»).

import type { PoolClient } from 'pg';
import { pool } from '../db.js';
import { logger } from '../logger.js';
import { lineCostCents } from './cost.js';
import { recordProductChanges } from './menu-changes.js';
import { copyVariantsForTransfer, type TransferCopyResult } from './menu-copy.service.js';
import { invalidatePublicMenu } from './public-menu/menu.service.js';
import { escapeLike, searchTokens } from './searchTokens.js';
import { applyStockDelta } from './stock.service.js';
import { nextDocNumber } from './stock-documents.service.js';
import type { PosAuthContext } from './types.js';
import { verticalOrDefault } from './verticals/index.js';

type DbClient = { query: typeof pool.query };

/** One transfer carries this many lines. */
export const MAX_TRANSFER_LINES = 200;
/** A line's quantity in base units (grams, millilitres, pieces): an INTEGER's room. */
const MAX_QUANTITY = 1_000_000_000;
const NOTE_MAX = 500;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class TransferError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
    /** More for the client: the lines of a refused transfer, a code. */
    readonly extra: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = 'TransferError';
  }
}

// ── who, and between which stores ────────────────────────────────────────────

interface GroupStore {
  id: number;
  name: string;
  vertical: string;
  /** The person's own owner row in this store — who signs its document. */
  staffId: number;
}

/** The stores the session's person owns in the group (an active owner row), the session's store included. */
async function personStores(db: DbClient, auth: PosAuthContext): Promise<GroupStore[]> {
  if (auth.personId == null || auth.role !== 'owner' || auth.support) return [];
  const rows = await db.query(
    `SELECT s.id, s.name, s.vertical, st.id AS staff_id
       FROM pos_people p
       JOIN pos_staff st ON st.person_id = p.id AND st.role = 'owner' AND st.is_active
       JOIN pos_stores s ON s.id = st.store_id AND s.store_group_id = p.store_group_id
      WHERE p.id = $1 AND p.is_active
      ORDER BY lower(s.name), s.id`,
    [auth.personId]
  );
  return rows.rows.map((row) => ({
    id: Number(row.id),
    name: String(row.name),
    vertical: verticalOrDefault(row.vertical as string | null).id,
    staffId: Number(row.staff_id),
  }));
}

export interface TransferStore {
  id: number;
  name: string;
  vertical: string;
  /** «Створити копію» only between stores of one type of business (Д20). */
  same_vertical: boolean;
}

/** The two ends of a new transfer: the session's store and the one named — or one 404 for every reason. */
async function endsOf(db: DbClient, auth: PosAuthContext, toStoreId: number): Promise<{ from: GroupStore; to: GroupStore }> {
  const stores = await personStores(db, auth);
  const from = stores.find((s) => s.id === auth.storeId);
  const to = stores.find((s) => s.id === toStoreId);
  if (!from || !to || from.id === to.id) throw new TransferError('Магазин не знайдено', 404);
  return { from, to };
}

// ── shapes ───────────────────────────────────────────────────────────────────

export interface TransferGoodsRow {
  variant_id: number;
  product_id: number;
  name: string;
  label: string;
  unit: string;
  /** 1000 for a weighed variant: grams are shown as kilograms. */
  price_per: number;
  sku: string | null;
  barcode: string | null;
  on_hand: number;
  /** Held for parked carts, orders from the site, a broadcast's holds. */
  reserved: number;
  /** The sender's purchase price per base unit, thousandths of a kopeck; null = unknown. */
  cost_milli: number | null;
  /** What it already is in the receiver (the map), when a receiver was named. */
  target: TransferTarget | null;
}

export interface TransferTarget {
  variant_id: number;
  product_id: number;
  name: string;
  label: string;
  unit: string;
  price_per: number;
  on_hand: number;
}

export type TransferLineStatus = 'ok' | 'choose' | 'refuse';
export type TransferMatch = 'map' | 'reverse' | 'chosen' | 'new';

export interface TransferLineResult {
  variant_id: number;
  product_id: number;
  name: string;
  label: string;
  unit: string;
  price_per: number;
  quantity: number;
  on_hand: number;
  reserved: number;
  cost_milli: number | null;
  /** `ok` goes; `choose` waits for «зв'язати» or «створити копію»; `refuse` cannot go. */
  status: TransferLineStatus;
  matched_by: TransferMatch | null;
  target: TransferTarget | null;
  /** For a `choose` line: the receiver's goods that look like it. Never used without the owner's word. */
  suggested: (TransferTarget & { by: 'barcode' | 'sku' | 'name' }) | null;
  reason: string | null;
  notes: string[];
}

export interface TransferPreview {
  mode: 'preview';
  from: { id: number; name: string };
  to: { id: number; name: string };
  same_vertical: boolean;
  lines: TransferLineResult[];
  counts: Record<TransferLineStatus, number>;
  /** The sender's cost of what goes, in kopecks, over the lines whose cost is known. */
  cost_cents: number;
  unpriced_lines: number;
}

export interface TransferSummary {
  id: number;
  status: 'posted' | 'reversed';
  /** Seen from the session's store. */
  direction: 'out' | 'in';
  from: { id: number; name: string };
  to: { id: number; name: string };
  /** This store's half — the number it finds among its documents. */
  document: { id: number | null; doc_number: string | null };
  /** The other store's half. */
  other_document: { id: number | null; doc_number: string | null };
  /** This store's reversal document, once reversed. */
  reversal: { id: number | null; doc_number: string | null } | null;
  note: string | null;
  person_name: string;
  created_at: Date;
  reversed_at: Date | null;
  reversed_person_name: string | null;
  lines: number;
  cost_cents: number;
  unpriced_lines: number;
}

export interface TransferLineView {
  line_no: number;
  from: { variant_id: number; name: string; label: string; unit: string; price_per: number };
  to: { variant_id: number; name: string; label: string; unit: string; price_per: number };
  quantity: number;
  unit_cost_milli: number | null;
  cost_cents: number | null;
}

export interface TransferView extends TransferSummary {
  items: TransferLineView[];
}

// ── input ────────────────────────────────────────────────────────────────────

export interface TransferInput {
  to_store_id?: unknown;
  lines?: unknown;
  links?: unknown;
  note?: unknown;
  client_uuid?: unknown;
}

interface Parsed {
  toStoreId: number;
  lines: Array<{ variantId: number; quantity: number }>;
  links: Map<number, number | 'new'>;
  note: string | null;
  clientUuid: string | null;
}

const positiveInt = (value: unknown): number | null => {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null;
};

function parseInput(input: TransferInput, needKey: boolean): Parsed {
  if (!input || typeof input !== 'object') throw new TransferError('Порожній запит');
  const toStoreId = positiveInt(input.to_store_id);
  if (toStoreId == null) throw new TransferError('Оберіть, куди переміщуєте');
  if (!Array.isArray(input.lines) || input.lines.length === 0) throw new TransferError('Додайте хоча б один товар');
  if (input.lines.length > MAX_TRANSFER_LINES) {
    throw new TransferError(`За один раз — до ${MAX_TRANSFER_LINES} рядків; решту перемістіть окремо`);
  }
  // The same variant twice is one line: the quantities add up.
  const byVariant = new Map<number, number>();
  for (const raw of input.lines as unknown[]) {
    const line = (raw ?? {}) as { variant_id?: unknown; quantity?: unknown };
    const variantId = positiveInt(line.variant_id);
    if (variantId == null) throw new TransferError('Некоректний товар');
    const quantity = positiveInt(line.quantity);
    if (quantity == null || quantity > MAX_QUANTITY) throw new TransferError('Кількість — ціле число більше нуля');
    const sum = (byVariant.get(variantId) ?? 0) + quantity;
    if (sum > MAX_QUANTITY) throw new TransferError('Кількість — ціле число більше нуля');
    byVariant.set(variantId, sum);
  }
  if (byVariant.size > MAX_TRANSFER_LINES) {
    throw new TransferError(`За один раз — до ${MAX_TRANSFER_LINES} рядків; решту перемістіть окремо`);
  }
  const links = new Map<number, number | 'new'>();
  if (input.links !== undefined && input.links !== null) {
    if (typeof input.links !== 'object' || Array.isArray(input.links)) throw new TransferError('Некоректні прив’язки');
    for (const [key, value] of Object.entries(input.links as Record<string, unknown>)) {
      const variantId = positiveInt(key);
      if (variantId == null || !byVariant.has(variantId)) continue;
      if (value === 'new') links.set(variantId, 'new');
      else {
        const target = positiveInt(value);
        if (target == null) throw new TransferError('Некоректна прив’язка');
        links.set(variantId, target);
      }
    }
  }
  let note: string | null = null;
  if (input.note !== undefined && input.note !== null) {
    if (typeof input.note !== 'string') throw new TransferError('Примітка — текст');
    note = input.note.trim() || null;
    if (note && note.length > NOTE_MAX) throw new TransferError(`Примітка — до ${NOTE_MAX} символів`);
  }
  let clientUuid: string | null = null;
  if (input.client_uuid !== undefined && input.client_uuid !== null) {
    if (typeof input.client_uuid !== 'string' || !UUID_RE.test(input.client_uuid)) throw new TransferError('Некоректний ключ запиту');
    clientUuid = input.client_uuid.toLowerCase();
  }
  if (needKey && !clientUuid) throw new TransferError('Потрібен ключ запиту (client_uuid)');
  return {
    toStoreId,
    lines: [...byVariant].map(([variantId, quantity]) => ({ variantId, quantity })),
    links,
    note,
    clientUuid,
  };
}

// ── reading goods ────────────────────────────────────────────────────────────

/** SQL: is variant `v` a dish a remote kitchen cooks for its own store? */
const REMOTE_SQL = (v: string) => `EXISTS (
  SELECT 1 FROM pos_kitchen_link_items li
    JOIN pos_kitchen_links l ON l.id = li.link_id
   WHERE l.cafe_store_id = ${v}.store_id AND l.status <> 'revoked' AND li.cafe_variant_id = ${v}.id)`;

/** SQL: a recipe assembled when it sells — it has no stock of its own to move. */
const DERIVED_SQL = (p: string) => `(${p}.kind = 'composite' AND ${p}.stock_mode = 'derived')`;

interface VariantFacts {
  id: number;
  product_id: number;
  name: string;
  label: string;
  unit: string;
  price_per: number;
  sku: string | null;
  barcode: string | null;
  cost_milli: number;
  live: boolean;
  derived: boolean;
  remote: boolean;
  on_hand: number;
  reserved: number;
}

async function readVariants(db: DbClient, storeId: number, ids: number[]): Promise<Map<number, VariantFacts>> {
  const out = new Map<number, VariantFacts>();
  if (ids.length === 0) return out;
  const rows = await db.query(
    `SELECT v.id, v.product_id, p.name, v.label, v.unit, v.price_per, v.sku, v.barcode, v.cost_milli,
            (v.is_active AND p.is_active) AS live,
            ${DERIVED_SQL('p')} AS derived,
            ${REMOTE_SQL('v')} AS remote,
            COALESCE(sk.quantity, 0) AS on_hand,
            COALESCE(r.reserved, 0) AS reserved
       FROM pos_variants v
       JOIN pos_products p ON p.id = v.product_id
       LEFT JOIN pos_stock sk ON sk.variant_id = v.id
       LEFT JOIN pos_stock_reserved r ON r.variant_id = v.id AND r.store_id = v.store_id
      WHERE v.store_id = $1 AND v.id = ANY($2::bigint[])`,
    [storeId, ids]
  );
  for (const row of rows.rows) {
    out.set(Number(row.id), {
      id: Number(row.id),
      product_id: Number(row.product_id),
      name: String(row.name),
      label: String(row.label ?? ''),
      unit: String(row.unit ?? ''),
      price_per: Number(row.price_per ?? 1),
      sku: row.sku == null ? null : String(row.sku),
      barcode: row.barcode == null ? null : String(row.barcode),
      cost_milli: Number(row.cost_milli ?? 0),
      live: row.live === true,
      derived: row.derived === true,
      remote: row.remote === true,
      on_hand: Number(row.on_hand),
      reserved: Number(row.reserved),
    });
  }
  return out;
}

const targetOf = (v: VariantFacts): TransferTarget => ({
  variant_id: v.id,
  product_id: v.product_id,
  name: v.name,
  label: v.label,
  unit: v.unit,
  price_per: v.price_per,
  on_hand: v.on_hand,
});

/**
 * The receiver's variant each of A's variants already is: `map` — A's became
 * B's (a copy into B); `reverse` — B's became A's (a copy into A). The map
 * wins over the reverse.
 */
async function readMaps(db: DbClient, fromId: number, toId: number, ids: number[]): Promise<Map<number, { b: number; how: 'map' | 'reverse' }>> {
  const out = new Map<number, { b: number; how: 'map' | 'reverse' }>();
  if (ids.length === 0) return out;
  const rows = await db.query(
    `SELECT source_id AS a, target_id AS b, 'map' AS how
       FROM pos_copy_variants
      WHERE source_store_id = $1 AND target_store_id = $2 AND source_id = ANY($3::bigint[])
     UNION ALL
     SELECT target_id AS a, source_id AS b, 'reverse' AS how
       FROM pos_copy_variants
      WHERE source_store_id = $2 AND target_store_id = $1 AND target_id = ANY($3::bigint[])`,
    [fromId, toId, ids]
  );
  for (const row of rows.rows) {
    const a = Number(row.a);
    const how = row.how as 'map' | 'reverse';
    if (how === 'reverse' && out.has(a)) continue;
    out.set(a, { b: Number(row.b), how });
  }
  return out;
}

/** The sender's variant each of B's variants already stands for (either direction), for the ones asked. */
async function readTakenBy(db: DbClient, fromId: number, toId: number, bIds: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (bIds.length === 0) return out;
  const rows = await db.query(
    `SELECT target_id AS b, source_id AS a
       FROM pos_copy_variants
      WHERE source_store_id = $1 AND target_store_id = $2 AND target_id = ANY($3::bigint[])
     UNION ALL
     SELECT source_id AS b, target_id AS a
       FROM pos_copy_variants
      WHERE source_store_id = $2 AND target_store_id = $1 AND source_id = ANY($3::bigint[])`,
    [fromId, toId, bIds]
  );
  for (const row of rows.rows) if (!out.has(Number(row.b))) out.set(Number(row.b), Number(row.a));
  return out;
}

/** The receiver's goods that look like A's: same barcode, article, or name and caption — never used unasked. */
async function suggestFor(
  db: DbClient,
  fromId: number,
  toId: number,
  a: VariantFacts
): Promise<(TransferTarget & { by: 'barcode' | 'sku' | 'name' }) | null> {
  const row = (
    await db.query(
      `SELECT v.id,
              CASE WHEN $3::text IS NOT NULL AND v.barcode = $3 THEN 'barcode'
                   WHEN $4::text IS NOT NULL AND v.sku = $4 THEN 'sku'
                   ELSE 'name' END AS by
         FROM pos_variants v
         JOIN pos_products p ON p.id = v.product_id
        WHERE v.store_id = $2 AND v.is_active AND p.is_active AND NOT p.one_off AND v.unit = $5
          AND NOT ${DERIVED_SQL('p')} AND NOT ${REMOTE_SQL('v')}
          AND NOT EXISTS (SELECT 1 FROM pos_copy_variants m
                           WHERE m.source_store_id = $1 AND m.target_store_id = $2 AND m.target_id = v.id)
          AND NOT EXISTS (SELECT 1 FROM pos_copy_variants m
                           WHERE m.source_store_id = $2 AND m.target_store_id = $1 AND m.source_id = v.id)
          AND (($3::text IS NOT NULL AND v.barcode = $3)
               OR ($4::text IS NOT NULL AND v.sku = $4)
               OR (lower(p.name) = lower($6) AND lower(v.label) = lower($7)))
        ORDER BY CASE WHEN $3::text IS NOT NULL AND v.barcode = $3 THEN 1
                      WHEN $4::text IS NOT NULL AND v.sku = $4 THEN 2 ELSE 3 END, v.id
        LIMIT 1`,
      [fromId, toId, a.barcode?.trim() || null, a.sku?.trim() || null, a.unit, a.name, a.label]
    )
  ).rows[0];
  if (!row) return null;
  const facts = (await readVariants(db, toId, [Number(row.id)])).get(Number(row.id));
  return facts ? { ...targetOf(facts), by: row.by as 'barcode' | 'sku' | 'name' } : null;
}

const unitWords = (n: number, unit: string): string => `${n} ${unit}`.trim();
const goodsName = (v: { name: string; label: string }): string => (v.label ? `${v.name} · ${v.label}` : v.name);

/** Why B's variant cannot receive A's — or null when it can. */
function targetRefusal(a: VariantFacts, b: VariantFacts | undefined, toName: string): string | null {
  if (!b || !b.live) return `Обраний товар у «${toName}» не знайдено або він в архіві`;
  if (b.unit !== a.unit) {
    return `«${goodsName(b)}» у «${toName}» рахується в «${b.unit}», а тут — у «${a.unit}»: оберіть інший товар`;
  }
  if (b.derived) return `«${goodsName(b)}» у «${toName}» збирається під час продажу — залишку в нього немає`;
  if (b.remote) return `«${goodsName(b)}» у «${toName}» готує віддалена кухня — переміщення в неї не робиться`;
  return null;
}

// ── the preview and the apply share this ─────────────────────────────────────

interface Resolved {
  result: TransferLineResult;
  a: VariantFacts;
  /** B's variant once known. */
  b: number | null;
  /** The owner's «зв'язати з наявною» to write into the map. */
  link: number | null;
  copy: boolean;
}

/** What a run of copies made in B, for B's menu journal after the commit. */
type CopyJournal = Pick<TransferCopyResult, 'before' | 'after'>;

async function resolveLines(
  client: PoolClient,
  parsed: Parsed,
  from: GroupStore,
  to: GroupStore,
  mode: 'preview' | 'apply'
): Promise<{ resolved: Resolved[]; journal: CopyJournal | null }> {
  const ids = parsed.lines.map((l) => l.variantId);
  const sender = await readVariants(client, from.id, ids);
  if (ids.some((id) => !sender.has(id))) throw new TransferError('Товар цього магазину не знайдено', 404);
  const maps = await readMaps(client, from.id, to.id, ids);
  const linkIds = [...parsed.links.values()].filter((v): v is number => typeof v === 'number');
  const receiver = await readVariants(client, to.id, [...new Set([...linkIds, ...[...maps.values()].map((m) => m.b)])]);
  const takenBy = await readTakenBy(client, from.id, to.id, linkIds);
  const sameVertical = from.vertical === to.vertical;

  const resolved: Resolved[] = [];
  /** B's variant → the line that takes it in this request. */
  const claimed = new Map<number, number>();
  for (const line of parsed.lines) {
    const a = sender.get(line.variantId)!;
    const result: TransferLineResult = {
      variant_id: a.id,
      product_id: a.product_id,
      name: a.name,
      label: a.label,
      unit: a.unit,
      price_per: a.price_per,
      quantity: line.quantity,
      on_hand: a.on_hand,
      reserved: a.reserved,
      cost_milli: a.cost_milli > 0 ? a.cost_milli : null,
      status: 'ok',
      matched_by: null,
      target: null,
      suggested: null,
      reason: null,
      notes: [],
    };
    const entry: Resolved = { result, a, b: null, link: null, copy: false };
    resolved.push(entry);
    const refuse = (reason: string) => {
      result.status = 'refuse';
      result.reason = reason;
    };

    if (!a.live) {
      refuse('Цей товар в архіві — поверніть його, щоб перемістити');
      continue;
    }
    if (a.derived) {
      refuse('Збирається під час продажу — залишку немає; переміщуйте складники');
      continue;
    }
    if (a.remote) {
      refuse(`Цю страву для «${from.name}» готує віддалена кухня — переміщення не для неї`);
      continue;
    }
    if (line.quantity > a.on_hand) {
      refuse(`У «${from.name}» є лише ${unitWords(Math.max(a.on_hand, 0), a.unit)}`);
      continue;
    }
    if (a.reserved > 0 && line.quantity > a.on_hand - a.reserved) {
      result.notes.push(`${unitWords(a.reserved, a.unit)} відкладено (кошики, замовлення) — після переміщення їх може забракнути`);
    }

    const link = parsed.links.get(a.id);
    const mapped = maps.get(a.id);
    if (typeof link === 'number') {
      const b = receiver.get(link);
      const refusal = targetRefusal(a, b, to.name);
      if (refusal) {
        refuse(refusal);
        continue;
      }
      const other = takenBy.get(link);
      if (other != null && other !== a.id) {
        refuse(`«${goodsName(b!)}» у «${to.name}» уже відповідає іншому товару цього магазину`);
        continue;
      }
      entry.b = link;
      entry.link = mapped?.b === link ? null : link;
      result.matched_by = mapped?.b === link ? mapped.how : 'chosen';
      result.target = targetOf(b!);
    } else if (link === 'new') {
      if (!sameVertical) {
        refuse(`Копію можна створити лише в магазині того самого типу — зв’яжіть з наявним товаром «${to.name}»`);
        continue;
      }
      entry.copy = true;
      result.matched_by = 'new';
    } else if (mapped && receiver.get(mapped.b)?.live) {
      const b = receiver.get(mapped.b)!;
      const refusal = targetRefusal(a, b, to.name);
      if (refusal) {
        refuse(refusal);
        continue;
      }
      entry.b = b.id;
      result.matched_by = mapped.how;
      result.target = targetOf(b);
    } else {
      result.status = 'choose';
      result.reason = `Оберіть: зв’язати з наявним товаром «${to.name}» чи створити копію`;
      if (mapped) result.notes.push(`Його копія в «${to.name}» в архіві`);
      result.suggested = await suggestFor(client, from.id, to.id, a);
      continue;
    }
    if (entry.b != null) {
      const first = claimed.get(entry.b);
      if (first != null) {
        refuse(`«${result.target!.name}» у «${to.name}» уже обрано для іншого рядка`);
        entry.b = null;
        continue;
      }
      claimed.set(entry.b, a.id);
    }
  }

  // The copies: always for the preview (it is the apply, rolled back), and for
  // the apply only once nothing else stands in the way.
  const copies = resolved.filter((r) => r.copy && r.result.status === 'ok');
  const blocked = resolved.some((r) => r.result.status !== 'ok');
  let journal: CopyJournal | null = null;
  if (copies.length > 0 && (mode === 'preview' || !blocked)) {
    const made = await copyVariantsForTransfer(
      client,
      from.id,
      to.id,
      copies.map((r) => r.a.id)
    );
    const madeFacts = await readVariants(client, to.id, [...made.made.values()]);
    for (const entry of copies) {
      const failed = made.failed.get(entry.a.id);
      if (failed) {
        entry.result.status = 'refuse';
        entry.result.reason = failed;
        continue;
      }
      const b = madeFacts.get(made.made.get(entry.a.id)!);
      if (!b) {
        entry.result.status = 'refuse';
        entry.result.reason = 'Копію не створено';
        continue;
      }
      // «Створити копію» of goods the receiver already has through the map
      // answers that very variant, not a new one — and what it is today is
      // judged as a mapped line's is: another unit, a recipe assembled when it
      // sells or a remote kitchen's dish receives nothing, whatever was asked.
      const refusal = targetRefusal(entry.a, b, to.name);
      if (refusal) {
        entry.result.status = 'refuse';
        entry.result.reason = refusal;
        continue;
      }
      if (claimed.has(b.id)) {
        entry.result.status = 'refuse';
        entry.result.reason = `«${b.name}» у «${to.name}» уже обрано для іншого рядка`;
        continue;
      }
      claimed.set(b.id, entry.a.id);
      entry.b = b.id;
      entry.result.target = targetOf(b);
      entry.result.notes.push(...(made.notes.get(entry.a.id) ?? []));
    }
    journal = { before: made.before, after: made.after };
  }
  return { resolved, journal };
}

function counts(lines: TransferLineResult[]): Record<TransferLineStatus, number> {
  const out: Record<TransferLineStatus, number> = { ok: 0, choose: 0, refuse: 0 };
  for (const line of lines) out[line.status] += 1;
  return out;
}

function costOf(lines: Array<{ quantity: number; cost_milli: number | null }>): { cost_cents: number; unpriced_lines: number } {
  let cost = 0;
  let unpriced = 0;
  for (const line of lines) {
    if (line.cost_milli == null || line.cost_milli <= 0) unpriced += 1;
    else cost += lineCostCents(line.quantity, line.cost_milli);
  }
  return { cost_cents: cost, unpriced_lines: unpriced };
}

/** What the transfer would do, line by line — the apply's own code, rolled back. */
export async function previewTransfer(auth: PosAuthContext, input: TransferInput): Promise<TransferPreview> {
  const parsed = parseInput(input, false);
  const { from, to } = await endsOf(pool, auth, parsed.toStoreId);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { resolved } = await resolveLines(client, parsed, from, to, 'preview');
    const lines = resolved.map((r) => r.result);
    return {
      mode: 'preview',
      from: { id: from.id, name: from.name },
      to: { id: to.id, name: to.name },
      same_vertical: from.vertical === to.vertical,
      lines,
      counts: counts(lines),
      ...costOf(lines.filter((l) => l.status !== 'refuse')),
    };
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    client.release();
  }
}

// ── the apply ────────────────────────────────────────────────────────────────

/** Every `pos_stock` row the act moves, locked in ascending (store, variant) order. */
async function lockStock(client: DbClient, rows: Array<{ storeId: number; variantId: number }>): Promise<Map<string, number>> {
  const unique = new Map<string, { storeId: number; variantId: number }>();
  for (const row of rows) unique.set(`${row.storeId}:${row.variantId}`, row);
  const ordered = [...unique.values()].sort((x, y) => x.storeId - y.storeId || x.variantId - y.variantId);
  const out = new Map<string, number>();
  for (const row of ordered) {
    await client.query(
      `INSERT INTO pos_stock (variant_id, store_id, quantity) VALUES ($1, $2, 0) ON CONFLICT (variant_id) DO NOTHING`,
      [row.variantId, row.storeId]
    );
    const locked = await client.query(
      `SELECT quantity FROM pos_stock WHERE variant_id = $1 AND store_id = $2 FOR UPDATE`,
      [row.variantId, row.storeId]
    );
    out.set(`${row.storeId}:${row.variantId}`, Number(locked.rows[0]?.quantity ?? 0));
  }
  return out;
}

async function insertDocument(
  client: DbClient,
  params: {
    storeId: number;
    type: 'transfer_out' | 'transfer_in';
    staffId: number;
    note: string;
    reversalOf?: number | null;
  }
): Promise<{ id: number; docNumber: string }> {
  const docNumber = await nextDocNumber(client, params.storeId, params.type);
  const row = await client.query(
    `INSERT INTO pos_stock_documents
       (store_id, type, status, doc_number, occurred_at, note, created_by, posted_by, posted_at, reversal_of_id)
     VALUES ($1, $2, 'posted', $3, NOW(), $4, $5, $5, NOW(), $6)
     RETURNING id`,
    [params.storeId, params.type, docNumber, params.note, params.staffId, params.reversalOf ?? null]
  );
  return { id: Number(row.rows[0].id), docNumber };
}

async function moveLine(
  client: DbClient,
  params: {
    storeId: number;
    documentId: number;
    variantId: number;
    delta: number;
    costMilli: number | null;
    staffId: number;
    note: string;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO pos_stock_document_lines (document_id, store_id, variant_id, quantity, unit_cost_milli)
     VALUES ($1, $2, $3, $4, $5)`,
    [params.documentId, params.storeId, params.variantId, Math.abs(params.delta), params.costMilli]
  );
  await applyStockDelta(client, {
    storeId: params.storeId,
    variantId: params.variantId,
    delta: params.delta,
    reason: 'transfer',
    staffId: params.staffId,
    referenceType: 'stock_document',
    referenceId: params.documentId,
    note: params.note,
    unitCostMilli: params.costMilli,
  });
}

const withNote = (base: string, note: string | null): string => (note ? `${base} — ${note}` : base);

/**
 * Move the goods: two posted documents, the stock and B's purchase price, in
 * one transaction. A replay of the same `client_uuid` answers the transfer it
 * made (`replay: true`); a transfer with any line not `ok` writes nothing and
 * answers 409 with the lines.
 */
export async function applyTransfer(
  auth: PosAuthContext,
  input: TransferInput
): Promise<{ transfer: TransferView; replay: boolean }> {
  const parsed = parseInput(input, true);
  const { from, to } = await endsOf(pool, auth, parsed.toStoreId);
  const client = await pool.connect();
  let transferId: number;
  let journal: CopyJournal | null;
  try {
    await client.query('BEGIN');
    // The key first: a second request with it waits here for the first to
    // commit, then answers what the first made.
    const claimed = await client.query(
      `INSERT INTO pos_stock_transfers
         (store_group_id, from_store_id, to_store_id, client_uuid, note, person_id, person_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (client_uuid) DO NOTHING
       RETURNING id`,
      [auth.storeGroupId, from.id, to.id, parsed.clientUuid, parsed.note, auth.personId, auth.displayName.slice(0, 80)]
    );
    if (claimed.rows.length === 0) {
      await client.query('ROLLBACK');
      const existing = await pool.query(`SELECT id, from_store_id FROM pos_stock_transfers WHERE client_uuid = $1`, [parsed.clientUuid]);
      const row = existing.rows[0];
      if (!row || Number(row.from_store_id) !== auth.storeId) {
        throw new TransferError('Цей запит уже використано для іншого переміщення', 409);
      }
      return { transfer: (await getTransfer(auth, Number(row.id)))!, replay: true };
    }
    transferId = Number(claimed.rows[0].id);

    const run = await resolveLines(client, parsed, from, to, 'apply');
    const resolved = run.resolved;
    const lines = resolved.map((r) => r.result);
    const problem = lines.find((l) => l.status !== 'ok');
    if (problem) {
      throw new TransferError(`«${goodsName(problem)}»: ${problem.reason ?? 'не можна перемістити'}`, 409, {
        code: 'transfer_refused',
        lines,
        counts: counts(lines),
      });
    }
    journal = run.journal;

    // «Зв'язати з наявною» becomes the map, so the next transfer — and the
    // next menu copy — knows it. The card too, when that card is free.
    for (const entry of resolved) {
      if (entry.link == null) continue;
      await client.query(
        `INSERT INTO pos_copy_variants (source_id, source_store_id, target_store_id, target_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (source_id, target_store_id)
           DO UPDATE SET target_id = EXCLUDED.target_id, source_store_id = EXCLUDED.source_store_id, updated_at = NOW()`,
        [entry.a.id, from.id, to.id, entry.link]
      );
      await client.query(
        `INSERT INTO pos_copy_products (source_id, source_store_id, target_store_id, target_id)
         SELECT $1, $2, $3, $4
          WHERE NOT EXISTS (SELECT 1 FROM pos_copy_products WHERE target_id = $4 AND source_store_id = $2)
            AND NOT EXISTS (SELECT 1 FROM pos_copy_products WHERE source_id = $4 AND target_store_id = $2)
         ON CONFLICT (source_id, target_store_id) DO NOTHING`,
        [entry.a.product_id, from.id, to.id, entry.result.target!.product_id]
      );
    }

    const shelf = await lockStock(
      client,
      resolved.flatMap((r) => [
        { storeId: from.id, variantId: r.a.id },
        { storeId: to.id, variantId: r.b! },
      ])
    );
    // What the preview read may have sold meanwhile; the lock is the truth.
    for (const entry of resolved) {
      const onHand = shelf.get(`${from.id}:${entry.a.id}`) ?? 0;
      if (entry.result.quantity > onHand) {
        throw new TransferError(`«${goodsName(entry.a)}»: у «${from.name}» є лише ${unitWords(Math.max(onHand, 0), entry.a.unit)}`, 409, {
          code: 'not_enough',
        });
      }
    }

    const outNote = withNote(`Переміщення в «${to.name}»`, parsed.note);
    const inNote = withNote(`Переміщення з «${from.name}»`, parsed.note);
    const out = await insertDocument(client, { storeId: from.id, type: 'transfer_out', staffId: from.staffId, note: outNote });
    const into = await insertDocument(client, { storeId: to.id, type: 'transfer_in', staffId: to.staffId, note: inNote });
    for (const [index, entry] of resolved.entries()) {
      const cost = entry.a.cost_milli > 0 ? entry.a.cost_milli : null;
      await moveLine(client, {
        storeId: from.id,
        documentId: out.id,
        variantId: entry.a.id,
        delta: -entry.result.quantity,
        costMilli: cost,
        staffId: from.staffId,
        note: outNote,
      });
      await moveLine(client, {
        storeId: to.id,
        documentId: into.id,
        variantId: entry.b!,
        delta: entry.result.quantity,
        costMilli: cost,
        staffId: to.staffId,
        note: inNote,
      });
      // The receiver's purchase price, as after a receipt (Д16) — only a known one.
      if (cost != null) {
        await client.query(`UPDATE pos_variants SET cost_milli = $1, updated_at = NOW() WHERE id = $2 AND store_id = $3`, [
          cost,
          entry.b,
          to.id,
        ]);
      }
      await client.query(
        `INSERT INTO pos_stock_transfer_lines (transfer_id, line_no, from_variant_id, to_variant_id, quantity, unit_cost_milli)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [transferId, index + 1, entry.a.id, entry.b, entry.result.quantity, cost]
      );
    }
    await client.query(`UPDATE pos_stock_transfers SET out_document_id = $2, in_document_id = $3 WHERE id = $1`, [
      transferId,
      out.id,
      into.id,
    ]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  if (journal && journal.after.length > 0) {
    // B's menu journal names the cards made or given a size, under the
    // person's own row there; never fails the transfer.
    const asReceiver: PosAuthContext = { ...auth, storeId: to.id, staffId: to.staffId };
    await recordProductChanges(asReceiver, journal.before, journal.after);
    invalidatePublicMenu(to.id);
  }
  logger.info('Stock transferred between group stores', {
    transferId,
    fromStoreId: from.id,
    toStoreId: to.id,
    lines: parsed.lines.length,
  });
  return { transfer: (await getTransfer(auth, transferId))!, replay: false };
}

// ── the reversal ─────────────────────────────────────────────────────────────

/**
 * Undo the whole transfer: the goods back to the sender, two reversal
 * documents. Refused when the receiver no longer has them. A transfer already
 * reversed answers as it is (`already: true`) — a second tap changes nothing.
 */
export async function reverseTransfer(
  auth: PosAuthContext,
  transferId: number,
  input: { note?: unknown }
): Promise<{ transfer: TransferView; already: boolean }> {
  let note: string | null = null;
  if (input?.note !== undefined && input.note !== null) {
    if (typeof input.note !== 'string') throw new TransferError('Примітка — текст');
    note = input.note.trim() || null;
    if (note && note.length > NOTE_MAX) throw new TransferError(`Примітка — до ${NOTE_MAX} символів`);
  }
  const stores = await personStores(pool, auth);
  const client = await pool.connect();
  let already = false;
  try {
    await client.query('BEGIN');
    const row = (
      await client.query(
        `SELECT t.*, od.doc_number AS out_number, idoc.doc_number AS in_number
           FROM pos_stock_transfers t
           LEFT JOIN pos_stock_documents od ON od.id = t.out_document_id
           LEFT JOIN pos_stock_documents idoc ON idoc.id = t.in_document_id
          WHERE t.id = $1 AND (t.from_store_id = $2 OR t.to_store_id = $2)
          FOR UPDATE OF t`,
        [transferId, auth.storeId]
      )
    ).rows[0];
    const from = row ? stores.find((s) => s.id === Number(row.from_store_id)) : undefined;
    const to = row ? stores.find((s) => s.id === Number(row.to_store_id)) : undefined;
    // Outside the person's group now — the same «not found» as a stranger's id.
    if (!row || !from || !to || row.out_document_id == null || row.in_document_id == null) {
      throw new TransferError('Переміщення не знайдено', 404);
    }
    if (row.status === 'reversed') {
      already = true;
    } else {
      const lines = (
        await client.query(
          `SELECT line_no, from_variant_id, to_variant_id, quantity, unit_cost_milli
             FROM pos_stock_transfer_lines WHERE transfer_id = $1 ORDER BY line_no`,
          [transferId]
        )
      ).rows.map((l) => ({
        a: Number(l.from_variant_id),
        b: Number(l.to_variant_id),
        quantity: Number(l.quantity),
        cost: l.unit_cost_milli == null ? null : Number(l.unit_cost_milli),
      }));
      const shelf = await lockStock(
        client,
        lines.flatMap((l) => [
          { storeId: from.id, variantId: l.a },
          { storeId: to.id, variantId: l.b },
        ])
      );
      // The receiver must still hold what it got: sold or written off, it cannot go back.
      const needed = new Map<number, number>();
      for (const line of lines) needed.set(line.b, (needed.get(line.b) ?? 0) + line.quantity);
      const names = await readVariants(client, to.id, [...needed.keys()]);
      for (const [b, quantity] of needed) {
        const onHand = shelf.get(`${to.id}:${b}`) ?? 0;
        if (onHand < quantity) {
          const facts = names.get(b);
          throw new TransferError(
            `У «${to.name}» уже немає стільки «${facts ? goodsName(facts) : 'товару'}»: ` +
              `є ${unitWords(Math.max(onHand, 0), facts?.unit ?? '')}, а переміщено ${unitWords(quantity, facts?.unit ?? '')} — ` +
              'скасувати переміщення не можна',
            409,
            { code: 'receiver_short' }
          );
        }
      }
      const outNote = withNote(`Скасування ${row.out_number} — повернення з «${to.name}»`, note);
      const inNote = withNote(`Скасування ${row.in_number} — повернення в «${from.name}»`, note);
      const out = await insertDocument(client, {
        storeId: from.id,
        type: 'transfer_out',
        staffId: from.staffId,
        note: outNote,
        reversalOf: Number(row.out_document_id),
      });
      const into = await insertDocument(client, {
        storeId: to.id,
        type: 'transfer_in',
        staffId: to.staffId,
        note: inNote,
        reversalOf: Number(row.in_document_id),
      });
      for (const line of lines) {
        await moveLine(client, {
          storeId: to.id,
          documentId: into.id,
          variantId: line.b,
          delta: -line.quantity,
          costMilli: line.cost,
          staffId: to.staffId,
          note: inNote,
        });
        await moveLine(client, {
          storeId: from.id,
          documentId: out.id,
          variantId: line.a,
          delta: line.quantity,
          costMilli: line.cost,
          staffId: from.staffId,
          note: outNote,
        });
      }
      await client.query(
        `UPDATE pos_stock_documents SET status = 'reversed', reversed_at = NOW(), updated_at = NOW()
          WHERE id = ANY($1::bigint[])`,
        [[Number(row.out_document_id), Number(row.in_document_id)]]
      );
      await client.query(
        `UPDATE pos_stock_transfers
            SET status = 'reversed', reversal_out_id = $2, reversal_in_id = $3, reversed_at = NOW(),
                reversed_person_id = $4, reversed_person_name = $5
          WHERE id = $1`,
        [transferId, out.id, into.id, auth.personId, auth.displayName.slice(0, 80)]
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  if (!already) logger.info('Stock transfer reversed', { transferId, storeId: auth.storeId });
  return { transfer: (await getTransfer(auth, transferId))!, already };
}

// ── reads ────────────────────────────────────────────────────────────────────

const SUMMARY_SQL = `
  SELECT t.*, fs.name AS from_name, ts.name AS to_name,
         od.doc_number AS out_number, idoc.doc_number AS in_number,
         ro.doc_number AS reversal_out_number, ri.doc_number AS reversal_in_number
    FROM pos_stock_transfers t
    JOIN pos_stores fs ON fs.id = t.from_store_id
    JOIN pos_stores ts ON ts.id = t.to_store_id
    LEFT JOIN pos_stock_documents od ON od.id = t.out_document_id
    LEFT JOIN pos_stock_documents idoc ON idoc.id = t.in_document_id
    LEFT JOIN pos_stock_documents ro ON ro.id = t.reversal_out_id
    LEFT JOIN pos_stock_documents ri ON ri.id = t.reversal_in_id`;

function summaryOf(
  row: Record<string, unknown>,
  storeId: number,
  lines: Array<{ quantity: number; cost_milli: number | null }>
): TransferSummary {
  const out = Number(row.from_store_id) === storeId;
  const doc = (id: unknown, number: unknown) => ({
    id: id == null ? null : Number(id),
    doc_number: number == null ? null : String(number),
  });
  const reversed = row.status === 'reversed';
  return {
    id: Number(row.id),
    status: reversed ? 'reversed' : 'posted',
    direction: out ? 'out' : 'in',
    from: { id: Number(row.from_store_id), name: String(row.from_name) },
    to: { id: Number(row.to_store_id), name: String(row.to_name) },
    document: out ? doc(row.out_document_id, row.out_number) : doc(row.in_document_id, row.in_number),
    other_document: out ? doc(row.in_document_id, row.in_number) : doc(row.out_document_id, row.out_number),
    reversal: reversed
      ? out
        ? doc(row.reversal_out_id, row.reversal_out_number)
        : doc(row.reversal_in_id, row.reversal_in_number)
      : null,
    note: row.note == null ? null : String(row.note),
    person_name: String(row.person_name ?? ''),
    created_at: row.created_at as Date,
    reversed_at: (row.reversed_at as Date | null) ?? null,
    reversed_person_name: row.reversed_person_name == null ? null : String(row.reversed_person_name),
    lines: lines.length,
    ...costOf(lines),
  };
}

/** The transfers of the session's store, both ways, newest first — and where it may send. */
export async function listTransfers(
  auth: PosAuthContext,
  options: { limit?: number; offset?: number } = {}
): Promise<{ stores: TransferStore[]; items: TransferSummary[]; total: number }> {
  const stores = await personStores(pool, auth);
  const self = stores.find((s) => s.id === auth.storeId);
  // The group owner's alone (Д15): a co-owner of this store who is not the
  // group's person reads the other store's goods and prices nowhere.
  if (!self) throw new TransferError('Магазин не знайдено', 404);
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 30), 1), 100);
  const offset = Math.max(Math.trunc(options.offset ?? 0), 0);
  const rows = await pool.query(
    `${SUMMARY_SQL}
      WHERE t.from_store_id = $1 OR t.to_store_id = $1
      ORDER BY t.created_at DESC, t.id DESC
      LIMIT $2 OFFSET $3`,
    [auth.storeId, limit, offset]
  );
  const total = Number(
    (await pool.query(`SELECT count(*)::int AS n FROM pos_stock_transfers WHERE from_store_id = $1 OR to_store_id = $1`, [auth.storeId]))
      .rows[0].n
  );
  const ids = rows.rows.map((r) => Number(r.id));
  const lineRows = ids.length
    ? (
        await pool.query(
          `SELECT transfer_id, quantity, unit_cost_milli FROM pos_stock_transfer_lines WHERE transfer_id = ANY($1::bigint[])`,
          [ids]
        )
      ).rows
    : [];
  const byTransfer = new Map<number, Array<{ quantity: number; cost_milli: number | null }>>();
  for (const line of lineRows) {
    const list = byTransfer.get(Number(line.transfer_id)) ?? [];
    list.push({ quantity: Number(line.quantity), cost_milli: line.unit_cost_milli == null ? null : Number(line.unit_cost_milli) });
    byTransfer.set(Number(line.transfer_id), list);
  }
  return {
    stores: stores
      .filter((s) => s.id !== auth.storeId)
      .map((s) => ({ id: s.id, name: s.name, vertical: s.vertical, same_vertical: s.vertical === self.vertical })),
    items: rows.rows.map((row) => summaryOf(row, auth.storeId, byTransfer.get(Number(row.id)) ?? [])),
    total,
  };
}

/** One transfer the session's store is an end of, with its lines named in each store; null when none. */
export async function getTransfer(auth: PosAuthContext, transferId: number): Promise<TransferView | null> {
  // The group owner's alone, like the list: nobody else reads the other end's lines.
  if (!(await personStores(pool, auth)).some((s) => s.id === auth.storeId)) return null;
  const row = (
    await pool.query(`${SUMMARY_SQL} WHERE t.id = $1 AND (t.from_store_id = $2 OR t.to_store_id = $2)`, [transferId, auth.storeId])
  ).rows[0];
  if (!row) return null;
  const lines = (
    await pool.query(
      `SELECT l.line_no, l.quantity, l.unit_cost_milli,
              fv.id AS from_id, fp.name AS from_name, fv.label AS from_label, fv.unit AS from_unit, fv.price_per AS from_per,
              tv.id AS to_id, tp.name AS to_name, tv.label AS to_label, tv.unit AS to_unit, tv.price_per AS to_per
         FROM pos_stock_transfer_lines l
         JOIN pos_variants fv ON fv.id = l.from_variant_id
         JOIN pos_products fp ON fp.id = fv.product_id
         JOIN pos_variants tv ON tv.id = l.to_variant_id
         JOIN pos_products tp ON tp.id = tv.product_id
        WHERE l.transfer_id = $1
        ORDER BY l.line_no`,
      [transferId]
    )
  ).rows;
  const items: TransferLineView[] = lines.map((l) => {
    const cost = l.unit_cost_milli == null ? null : Number(l.unit_cost_milli);
    return {
      line_no: Number(l.line_no),
      from: {
        variant_id: Number(l.from_id),
        name: String(l.from_name),
        label: String(l.from_label ?? ''),
        unit: String(l.from_unit ?? ''),
        price_per: Number(l.from_per ?? 1),
      },
      to: {
        variant_id: Number(l.to_id),
        name: String(l.to_name),
        label: String(l.to_label ?? ''),
        unit: String(l.to_unit ?? ''),
        price_per: Number(l.to_per ?? 1),
      },
      quantity: Number(l.quantity),
      unit_cost_milli: cost,
      cost_cents: cost == null || cost <= 0 ? null : lineCostCents(Number(l.quantity), cost),
    };
  });
  return {
    ...summaryOf(
      row,
      auth.storeId,
      items.map((i) => ({ quantity: i.quantity, cost_milli: i.unit_cost_milli }))
    ),
    items,
  };
}

/** The words of a search box, every one of which must match the goods. */
function searchSql(q: string | undefined, params: unknown[]): string {
  const clauses: string[] = [];
  for (const token of searchTokens(q)) {
    params.push(`%${escapeLike(token.text)}%`);
    const like = `$${params.length}`;
    const text = `translate(lower(p.name || ' ' || v.label), '–—/', '---') LIKE ${like}`;
    if (token.shortNumber) {
      params.push(token.text);
      const exact = `$${params.length}`;
      clauses.push(`(${text} OR lower(COALESCE(v.sku, '')) = ${exact} OR COALESCE(v.barcode, '') = ${exact})`);
    } else {
      clauses.push(`(${text} OR lower(COALESCE(v.sku, '')) LIKE ${like} OR COALESCE(v.barcode, '') LIKE ${like})`);
    }
  }
  return clauses.length ? `AND ${clauses.join(' AND ')}` : '';
}

/**
 * The sender's goods a transfer can take — live, with a stock of their own,
 * not a remote kitchen's dish — those on the shelf first; with `to`, what each
 * already is in that store.
 */
export async function listTransferGoods(
  auth: PosAuthContext,
  options: { to?: number | null; q?: string; limit?: number; offset?: number }
): Promise<{ items: TransferGoodsRow[]; more: boolean }> {
  const stores = await personStores(pool, auth);
  if (!stores.some((s) => s.id === auth.storeId)) throw new TransferError('Магазин не знайдено', 404);
  const to = options.to != null ? stores.find((s) => s.id === options.to && s.id !== auth.storeId) : undefined;
  if (options.to != null && !to) throw new TransferError('Магазин не знайдено', 404);
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 50), 1), 100);
  const offset = Math.max(Math.trunc(options.offset ?? 0), 0);
  const params: unknown[] = [auth.storeId];
  const search = searchSql(options.q, params);
  params.push(limit + 1, offset);
  const rows = await pool.query(
    `SELECT v.id
       FROM pos_variants v
       JOIN pos_products p ON p.id = v.product_id
       LEFT JOIN pos_stock sk ON sk.variant_id = v.id
      WHERE v.store_id = $1 AND v.is_active AND p.is_active
        AND NOT ${DERIVED_SQL('p')} AND NOT ${REMOTE_SQL('v')}
        ${search}
      ORDER BY (COALESCE(sk.quantity, 0) > 0) DESC, lower(p.name), p.id, v.label, v.id
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  const ids = rows.rows.slice(0, limit).map((r) => Number(r.id));
  const facts = await readVariants(pool, auth.storeId, ids);
  const maps = to ? await readMaps(pool, auth.storeId, to.id, ids) : new Map<number, { b: number; how: 'map' | 'reverse' }>();
  const targets = to ? await readVariants(pool, to.id, [...maps.values()].map((m) => m.b)) : new Map<number, VariantFacts>();
  return {
    items: ids.map((id) => {
      const v = facts.get(id)!;
      const mapped = maps.get(id);
      const b = mapped ? targets.get(mapped.b) : undefined;
      return {
        variant_id: v.id,
        product_id: v.product_id,
        name: v.name,
        label: v.label,
        unit: v.unit,
        price_per: v.price_per,
        sku: v.sku,
        barcode: v.barcode,
        on_hand: v.on_hand,
        reserved: v.reserved,
        cost_milli: v.cost_milli > 0 ? v.cost_milli : null,
        target: b && b.live ? targetOf(b) : null,
      };
    }),
    more: rows.rows.length > limit,
  };
}

export interface ReceiverGoodsRow extends TransferTarget {
  sku: string | null;
  barcode: string | null;
  /** The sender's variant this one already stands for (the map, either way) — another line cannot take it. */
  linked_variant_id: number | null;
}

/** The receiver's goods to link a line with: live, with a stock of their own, not a remote kitchen's dish. */
export async function listReceiverGoods(
  auth: PosAuthContext,
  storeId: number,
  options: { q?: string; unit?: string; limit?: number }
): Promise<{ store: { id: number; name: string }; items: ReceiverGoodsRow[] }> {
  const stores = await personStores(pool, auth);
  const to = stores.find((s) => s.id === storeId && s.id !== auth.storeId);
  if (!to || !stores.some((s) => s.id === auth.storeId)) throw new TransferError('Магазин не знайдено', 404);
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? 50), 1), 100);
  const params: unknown[] = [to.id];
  const search = searchSql(options.q, params);
  let unit = '';
  if (options.unit) {
    params.push(options.unit);
    unit = `AND v.unit = $${params.length}`;
  }
  params.push(limit);
  const rows = await pool.query(
    `SELECT v.id
       FROM pos_variants v
       JOIN pos_products p ON p.id = v.product_id
      WHERE v.store_id = $1 AND v.is_active AND p.is_active AND NOT p.one_off
        AND NOT ${DERIVED_SQL('p')} AND NOT ${REMOTE_SQL('v')}
        ${search} ${unit}
      ORDER BY lower(p.name), p.id, v.label, v.id
      LIMIT $${params.length}`,
    params
  );
  const ids = rows.rows.map((r) => Number(r.id));
  const facts = await readVariants(pool, to.id, ids);
  const taken = await readTakenBy(pool, auth.storeId, to.id, ids);
  return {
    store: { id: to.id, name: to.name },
    items: ids.map((id) => {
      const v = facts.get(id)!;
      return { ...targetOf(v), sku: v.sku, barcode: v.barcode, linked_variant_id: taken.get(id) ?? null };
    }),
  };
}
