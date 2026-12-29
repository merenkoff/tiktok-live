// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/stock-documents.service.ts

import { pool } from '../db.js';
import { createProductInTx, insertVariantsTx } from './products.service.js';
import { loadStoreVertical, normalizeVariant } from './verticals/index.js';
import type { AttributeValues } from './verticals/types.js';
import { applyStockDelta } from './stock.service.js';
import { assertProducible, assertStockable, produceComposite } from './composites.service.js';
import type { StockDocumentStatus, StockDocumentType, StockReason } from './types.js';

export interface StockDocumentLine {
  id: number;
  document_id: number;
  store_id: number;
  variant_id: number | null;
  quantity: number;
  /** Rounded copy of `unit_cost_milli`, whole kopecks per base unit — for older clients. */
  unit_cost_cents: number | null;
  /** The line's price in thousandths of a kopeck per base unit (migration 103). */
  unit_cost_milli: number | null;
  system_qty: number | null;
  counted_qty: number | null;
  line_note: string | null;
  is_placeholder: boolean;
  placeholder_name: string | null;
  /** Vertical-defined attributes of a not-yet-created product. */
  placeholder_attributes: AttributeValues;
  placeholder_label: string;
  placeholder_unit: string;
  placeholder_sku: string | null;
  placeholder_barcode: string | null;
  placeholder_price_cents: number | null;
  /**
   * The card a stub becomes a variant of when the receipt is posted (clothing
   * S1 — a new size on a card the shop already has); null → a new product
   * named `placeholder_name`, shared with every other stub of that name in
   * the document.
   */
  placeholder_product_id: number | null;
  product_name?: string;
  /** Resolved caption: the variant's when there is one, else the placeholder's. */
  label?: string;
  unit?: string;
  product_id?: number;
  /**
   * The variant's CURRENT sale price, old price, article and barcode — what a
   * price tag printed from this document says (clothing L4, `getDocument`
   * only). Read live from `pos_variants` at every load and never snapshotted:
   * a tag printed next month must carry next month's price. Null on a stub
   * line, which has no variant yet.
   */
  price_cents?: number | null;
  compare_at_cents?: number | null;
  /** 1000: the price is per kg/l — a weighed variant's tag says so (migration 075). */
  price_per?: number | null;
  sku?: string | null;
  barcode?: string | null;
  is_active?: boolean | null;
  /**
   * What the document did to this variant's shelf (`getDocument` only); null
   * while it is a draft, and on a line that changed nothing. Per VARIANT, not
   * per line: a movement does not say which line it came from.
   */
  movement?: StockLineMovement | null;
}

export interface StockLineMovement {
  delta: number;
  before: number;
  after: number;
  /** The shelf today — later sales and documents included. */
  now: number;
}

export interface StockDocument {
  id: number;
  store_id: number;
  type: StockDocumentType;
  status: StockDocumentStatus;
  doc_number: string;
  occurred_at: Date;
  supplier_id: number | null;
  reason_code: string | null;
  note: string | null;
  created_by: number;
  posted_by: number | null;
  posted_at: Date | null;
  reversed_at: Date | null;
  reversal_of_id: number | null;
  /** Set on documents submitted idempotently from the till (roadmap #12 track 3). */
  client_uuid?: string | null;
  created_at: Date;
  updated_at: Date;
  lines?: StockDocumentLine[];
}

const DOC_PREFIX: Record<StockDocumentType, string> = {
  receipt: 'ПР',
  writeoff: 'СП',
  adjustment: 'КР',
  inventory: 'ІН',
  production: 'ВР',
  // A store group's transfer (СК6, Д17): «ПМ» in both stores, one counter per
  // store for both halves — two counters under one prefix would number two
  // documents of one store alike.
  transfer_out: 'ПМ',
  transfer_in: 'ПМ',
};

/** The two halves of a store group's transfer — made and reversed only by `stock-transfers.service.ts`. */
export const TRANSFER_TYPES: ReadonlySet<StockDocumentType> = new Set(['transfer_out', 'transfer_in']);

/** What the generic reverse and the generic create say to a transfer's half. */
export const TRANSFER_WHOLE = 'Скасуйте переміщення цілком — у розділі «Переміщення»';

// `production` is absent on purpose: it is the one type that moves two sets of
// variants at once (components out, the assembled composite in), so it carries
// its own reasons and never goes through `reasonForType`.
const TYPE_TO_REASON: Record<
  Exclude<StockDocumentType, 'adjustment' | 'production'>,
  StockReason
> = {
  receipt: 'receipt',
  writeoff: 'writeoff',
  inventory: 'inventory',
  transfer_out: 'transfer',
  transfer_in: 'transfer',
};

type DbClient = { query: typeof pool.query };

function mapDoc(row: Record<string, unknown>): StockDocument {
  return {
    id: Number(row.id),
    store_id: Number(row.store_id),
    type: row.type as StockDocumentType,
    status: row.status as StockDocumentStatus,
    doc_number: String(row.doc_number),
    occurred_at: row.occurred_at as Date,
    supplier_id: row.supplier_id == null ? null : Number(row.supplier_id),
    reason_code: row.reason_code == null ? null : String(row.reason_code),
    note: row.note == null ? null : String(row.note),
    created_by: Number(row.created_by),
    posted_by: row.posted_by == null ? null : Number(row.posted_by),
    posted_at: (row.posted_at as Date | null) ?? null,
    reversed_at: (row.reversed_at as Date | null) ?? null,
    reversal_of_id: row.reversal_of_id == null ? null : Number(row.reversal_of_id),
    client_uuid: row.client_uuid == null ? null : String(row.client_uuid),
    created_at: row.created_at as Date,
    updated_at: row.updated_at as Date,
  };
}

function mapMovement(row: Record<string, unknown>): StockLineMovement | null {
  if (row.moved_delta == null || row.stock_now == null) return null;
  const delta = Number(row.moved_delta);
  const now = Number(row.stock_now);
  const after = now - Number(row.moved_later);
  return { delta, before: after - delta, after, now };
}

function mapLine(row: Record<string, unknown>): StockDocumentLine {
  return {
    id: Number(row.id),
    document_id: Number(row.document_id),
    store_id: Number(row.store_id),
    variant_id: row.variant_id == null ? null : Number(row.variant_id),
    quantity: Number(row.quantity),
    unit_cost_cents: row.unit_cost_cents == null ? null : Number(row.unit_cost_cents),
    unit_cost_milli: row.unit_cost_milli == null ? null : Number(row.unit_cost_milli),
    system_qty: row.system_qty == null ? null : Number(row.system_qty),
    counted_qty: row.counted_qty == null ? null : Number(row.counted_qty),
    line_note: row.line_note == null ? null : String(row.line_note),
    is_placeholder: Boolean(row.is_placeholder),
    placeholder_name: row.placeholder_name == null ? null : String(row.placeholder_name),
    placeholder_attributes: (row.placeholder_attributes as AttributeValues | null) ?? {},
    placeholder_label: row.placeholder_label == null ? '' : String(row.placeholder_label),
    placeholder_unit: row.placeholder_unit == null ? '' : String(row.placeholder_unit),
    placeholder_sku: row.placeholder_sku == null ? null : String(row.placeholder_sku),
    placeholder_barcode: row.placeholder_barcode == null ? null : String(row.placeholder_barcode),
    placeholder_price_cents:
      row.placeholder_price_cents == null ? null : Number(row.placeholder_price_cents),
    placeholder_product_id:
      row.placeholder_product_id == null ? null : Number(row.placeholder_product_id),
    product_name: row.product_name == null ? undefined : String(row.product_name),
    label: row.label == null ? undefined : String(row.label),
    unit: row.unit == null ? undefined : String(row.unit),
    product_id: row.product_id == null ? undefined : Number(row.product_id),
    // Only `loadLines` joins the variant; a line echoed back from an insert or
    // an update has no say about the price, so it leaves the fields out.
    ...('price_cents' in row && {
      price_cents: row.price_cents == null ? null : Number(row.price_cents),
      compare_at_cents: row.compare_at_cents == null ? null : Number(row.compare_at_cents),
      price_per: row.price_per == null ? null : Number(row.price_per),
      sku: row.sku == null ? null : String(row.sku),
      barcode: row.barcode == null ? null : String(row.barcode),
      is_active: row.is_active == null ? null : Boolean(row.is_active),
      movement: mapMovement(row),
    }),
  };
}

export async function nextDocNumber(
  client: DbClient,
  storeId: number,
  type: StockDocumentType
): Promise<string> {
  const year = new Date().getFullYear();
  const counterKey = `${TRANSFER_TYPES.has(type) ? 'transfer' : type}_${year}`;
  await client.query(
    `INSERT INTO pos_store_counters (store_id, counter_key, next_value)
     VALUES ($1, $2, 1)
     ON CONFLICT (store_id, counter_key) DO NOTHING`,
    [storeId, counterKey]
  );
  const result = await client.query(
    `UPDATE pos_store_counters
     SET next_value = next_value + 1
     WHERE store_id = $1 AND counter_key = $2
     RETURNING next_value - 1 AS seq`,
    [storeId, counterKey]
  );
  const seq = Number(result.rows[0].seq);
  return `${DOC_PREFIX[type]}-${year}-${String(seq).padStart(5, '0')}`;
}

async function assertVariantInStore(
  client: DbClient,
  storeId: number,
  variantId: number
): Promise<void> {
  const result = await client.query(
    `SELECT id FROM pos_variants WHERE id = $1 AND store_id = $2 AND is_active = TRUE`,
    [variantId, storeId]
  );
  if (result.rows.length === 0) throw new Error(`Variant ${variantId} not found`);
}

async function loadLines(client: DbClient, documentId: number): Promise<StockDocumentLine[]> {
  const result = await client.query(
    `SELECT l.*,
            COALESCE(p.name, l.placeholder_name) AS product_name,
            COALESCE(v.label, l.placeholder_label) AS label,
            COALESCE(v.unit, l.placeholder_unit) AS unit,
            p.id AS product_id,
            v.price_cents, v.compare_at_cents, v.price_per, v.sku, v.barcode, v.is_active,
            m.delta AS moved_delta, k.quantity AS stock_now, later.delta AS moved_later
     FROM pos_stock_document_lines l
     LEFT JOIN pos_variants v ON v.id = l.variant_id
     LEFT JOIN pos_products p ON p.id = v.product_id
     LEFT JOIN pos_stock k ON k.variant_id = l.variant_id AND k.store_id = l.store_id
     LEFT JOIN LATERAL (
       SELECT SUM(x.delta) AS delta, MAX(x.id) AS last_id
       FROM pos_stock_movements x
       WHERE x.reference_type = 'stock_document' AND x.reference_id = l.document_id
         AND x.variant_id = l.variant_id
     ) m ON TRUE
     -- Counted back from today's shelf. Ids, not dates: every movement of a
     -- variant is written under its pos_stock row lock, so ids are their real
     -- order, while occurred_at may be typed or come from an offline till.
     LEFT JOIN LATERAL (
       SELECT COALESCE(SUM(x.delta), 0) AS delta
       FROM pos_stock_movements x
       WHERE x.variant_id = l.variant_id AND x.id > m.last_id
     ) later ON TRUE
     WHERE l.document_id = $1
     ORDER BY l.id ASC`,
    [documentId]
  );
  return result.rows.map(mapLine);
}

export async function getDocument(
  storeId: number,
  documentId: number
): Promise<StockDocument | null> {
  const result = await pool.query(
    `SELECT * FROM pos_stock_documents WHERE id = $1 AND store_id = $2`,
    [documentId, storeId]
  );
  if (result.rows.length === 0) return null;
  const doc = mapDoc(result.rows[0]);
  doc.lines = await loadLines(pool, documentId);
  return doc;
}

export async function listDocuments(
  storeId: number,
  filters: {
    type?: StockDocumentType;
    status?: StockDocumentStatus;
    from?: string;
    to?: string;
    limit?: number;
  } = {}
): Promise<StockDocument[]> {
  const clauses = ['store_id = $1'];
  const params: unknown[] = [storeId];
  let i = 2;
  if (filters.type) {
    clauses.push(`type = $${i++}`);
    params.push(filters.type);
  }
  if (filters.status) {
    clauses.push(`status = $${i++}`);
    params.push(filters.status);
  }
  if (filters.from) {
    clauses.push(`occurred_at >= $${i++}`);
    params.push(filters.from);
  }
  if (filters.to) {
    clauses.push(`occurred_at <= $${i++}`);
    params.push(filters.to);
  }
  const limit = Math.min(filters.limit ?? 100, 500);
  params.push(limit);
  const result = await pool.query(
    `SELECT * FROM pos_stock_documents
     WHERE ${clauses.join(' AND ')}
     ORDER BY occurred_at DESC, id DESC
     LIMIT $${i}`,
    params
  );
  return result.rows.map(mapDoc);
}

export async function createDocument(params: {
  storeId: number;
  staffId: number;
  type: StockDocumentType;
  occurredAt?: string | Date;
  supplierId?: number | null;
  reasonCode?: string | null;
  note?: string | null;
}): Promise<StockDocument> {
  // A transfer is born posted, in two stores at once, by its own service.
  if (TRANSFER_TYPES.has(params.type)) throw new Error('Переміщення робиться в розділі «Переміщення»');
  if (params.type === 'writeoff' || params.type === 'adjustment') {
    if (!params.reasonCode) throw new Error('reason_code required');
    if (params.reasonCode === 'other' && !params.note?.trim()) {
      throw new Error('note required when reason_code is other');
    }
  }
  if (params.type === 'writeoff') {
    // WHY the vertical and not a constant: a kitchen throws food away for
    // reasons a boutique has no word for, and each is a separate line in the
    // expense report. Checked rather than merely offered — a list nothing
    // enforces is not a list, and a code typed by a client this backend does
    // not know would sit in the report as a category of one.
    //
    // A correction (`adjustment`) is deliberately NOT checked here: its
    // reasons are about COUNTING — found / short / typo — which is the same
    // everywhere and says nothing about what happened to the goods.
    const vertical = await loadStoreVertical(pool, params.storeId);
    const allowed = vertical.writeoffReasons.map((r) => r.code);
    if (!allowed.includes(params.reasonCode as string)) {
      throw new Error(
        `Причина списання «${params.reasonCode}» не підходить для «${vertical.title}». ` +
          `Доступні: ${vertical.writeoffReasons.map((r) => r.label).join(', ')}`
      );
    }
  }
  if (params.type !== 'receipt' && params.supplierId) {
    throw new Error('supplier_id only allowed on receipt');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const docNumber = await nextDocNumber(client, params.storeId, params.type);
    const result = await client.query(
      `INSERT INTO pos_stock_documents
         (store_id, type, status, doc_number, occurred_at, supplier_id, reason_code, note, created_by)
       VALUES ($1, $2, 'draft', $3, COALESCE($4::timestamptz, NOW()), $5, $6, $7, $8)
       RETURNING *`,
      [
        params.storeId,
        params.type,
        docNumber,
        params.occurredAt ?? null,
        params.supplierId ?? null,
        params.reasonCode ?? null,
        params.note ?? null,
        params.staffId,
      ]
    );
    await client.query('COMMIT');
    const doc = mapDoc(result.rows[0]);
    doc.lines = [];
    return doc;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function updateDocumentMeta(
  storeId: number,
  documentId: number,
  input: {
    occurredAt?: string | Date;
    supplierId?: number | null;
    reasonCode?: string | null;
    note?: string | null;
  }
): Promise<StockDocument> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query(
      `SELECT * FROM pos_stock_documents WHERE id = $1 AND store_id = $2 FOR UPDATE`,
      [documentId, storeId]
    );
    if (locked.rows.length === 0) throw new Error('Document not found');
    const doc = locked.rows[0];
    if (doc.status !== 'draft') throw new Error('Only draft documents can be edited');

    await client.query(
      `UPDATE pos_stock_documents
       SET supplier_id = $1,
           reason_code = $2,
           note = $3,
           occurred_at = COALESCE($4::timestamptz, occurred_at),
           updated_at = NOW()
       WHERE id = $5`,
      [
        input.supplierId !== undefined ? input.supplierId : doc.supplier_id,
        input.reasonCode !== undefined ? input.reasonCode : doc.reason_code,
        input.note !== undefined ? input.note : doc.note,
        input.occurredAt ?? null,
        documentId,
      ]
    );
    await client.query('COMMIT');
    const updated = await getDocument(storeId, documentId);
    if (!updated) throw new Error('Document not found');
    return updated;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function addLine(params: {
  storeId: number;
  documentId: number;
  variantId: number;
  quantity?: number;
  unitCostMilli?: number | null;
  countedQty?: number | null;
  lineNote?: string | null;
}): Promise<StockDocumentLine> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query(
      `SELECT * FROM pos_stock_documents WHERE id = $1 AND store_id = $2 FOR UPDATE`,
      [params.documentId, params.storeId]
    );
    if (locked.rows.length === 0) throw new Error('Document not found');
    const doc = locked.rows[0] as { type: StockDocumentType; status: string };
    if (doc.status !== 'draft') throw new Error('Only draft documents can be edited');
    await assertVariantInStore(client, params.storeId, params.variantId);

    let quantity = params.quantity ?? 0;
    let systemQty: number | null = null;
    let countedQty: number | null = params.countedQty ?? null;
    let unitCost: number | null = params.unitCostMilli ?? null;

    if (doc.type === 'receipt' || doc.type === 'writeoff' || doc.type === 'production') {
      if (!params.quantity || params.quantity <= 0) {
        throw new Error('quantity must be positive');
      }
      quantity = params.quantity;
      if (doc.type === 'production') {
        // Caught here rather than at post time: the owner picking the wrong
        // product should learn it while the draft is still on screen.
        await assertProducible(client, params.storeId, params.variantId);
        // The cost is summed from the components at post time; a typed-in one
        // would only be overwritten.
        unitCost = null;
      }
    } else if (doc.type === 'adjustment') {
      if (typeof params.quantity !== 'number' || params.quantity === 0) {
        throw new Error('adjustment quantity (delta) cannot be zero');
      }
      quantity = params.quantity;
    } else if (doc.type === 'inventory') {
      if (params.countedQty == null || params.countedQty < 0) {
        throw new Error('counted_qty required for inventory');
      }
      countedQty = params.countedQty;
      const stock = await client.query(
        `SELECT quantity FROM pos_stock WHERE variant_id = $1 AND store_id = $2`,
        [params.variantId, params.storeId]
      );
      if (stock.rows.length === 0) throw new Error('Stock row not found');
      systemQty = Number(stock.rows[0].quantity);
      quantity = 0;
      unitCost = null;
    }

    const result = await client.query(
      `INSERT INTO pos_stock_document_lines
         (document_id, store_id, variant_id, quantity, unit_cost_milli, system_qty, counted_qty, line_note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        params.documentId,
        params.storeId,
        params.variantId,
        quantity,
        doc.type === 'receipt' ? unitCost : null,
        systemQty,
        countedQty,
        params.lineNote ?? null,
      ]
    );
    await client.query(
      `UPDATE pos_stock_documents SET updated_at = NOW() WHERE id = $1`,
      [params.documentId]
    );
    await client.query('COMMIT');
    return mapLine(result.rows[0]);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function addPlaceholderLine(params: {
  storeId: number;
  documentId: number;
  name: string;
  quantity: number;
  priceCents: number;
  unitCostMilli?: number | null;
  /** Vertical-defined attributes, validated against the store's schema. */
  attributes?: unknown;
  unit?: string;
  sku?: string | null;
  barcode?: string | null;
  lineNote?: string | null;
  /** An existing card this stub joins when posted (clothing S1); its name wins over `name`. */
  productId?: number | null;
}): Promise<StockDocumentLine> {
  let name = params.name.trim();
  if (!name && params.productId == null) throw new Error('placeholder name required');
  if (!params.quantity || params.quantity <= 0) throw new Error('quantity must be positive');
  if (params.priceCents == null || params.priceCents < 0) {
    throw new Error('price_cents must be >= 0');
  }

  const barcode = params.barcode?.trim() || null;
  const sku = params.sku?.trim() || null;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const derived = normalizeVariant(await loadStoreVertical(client, params.storeId), params);
    const locked = await client.query(
      `SELECT * FROM pos_stock_documents WHERE id = $1 AND store_id = $2 FOR UPDATE`,
      [params.documentId, params.storeId]
    );
    if (locked.rows.length === 0) throw new Error('Document not found');
    const doc = locked.rows[0];
    if (doc.status !== 'draft') throw new Error('Only draft documents can be edited');
    if (doc.type !== 'receipt') throw new Error('Placeholders only allowed on receipt documents');

    // A stub on an existing card (clothing S1): the card's own name is what
    // the line carries, whatever the client typed, so the dedup key below and
    // the grouping at posting time agree. A composite is refused — its
    // variants carry a recipe no receipt line can describe.
    let productId: number | null = null;
    if (params.productId != null) {
      const card = await client.query(
        `SELECT id, name, kind FROM pos_products WHERE id = $1 AND store_id = $2`,
        [params.productId, params.storeId]
      );
      if (card.rows.length === 0) throw new Error('Товар не знайдено');
      if (card.rows[0].kind !== 'simple') {
        throw new Error(
          `«${String(card.rows[0].name)}» — складений товар, варіант з приходу до нього не додати`
        );
      }
      productId = Number(card.rows[0].id);
      name = String(card.rows[0].name);
    }

    // Same key as `idx_pos_stock_doc_lines_placeholder_key_uniq`: the
    // normalised bag is canonical, so jsonb equality is the whole comparison;
    // the card is part of the key because cards share names.
    const dup = await client.query(
      `SELECT id FROM pos_stock_document_lines
       WHERE document_id = $1 AND is_placeholder = TRUE
         AND lower(placeholder_name) = lower($2)
         AND placeholder_attributes = $3::jsonb
         AND placeholder_product_id IS NOT DISTINCT FROM $4`,
      [params.documentId, name, JSON.stringify(derived.attributes), productId]
    );
    if (dup.rows.length > 0) {
      throw new Error('Duplicate placeholder in this document');
    }

    const result = await client.query(
      `INSERT INTO pos_stock_document_lines
         (document_id, store_id, variant_id, quantity, unit_cost_milli, line_note,
          is_placeholder, placeholder_name, placeholder_attributes, placeholder_label,
          placeholder_unit, placeholder_sku, placeholder_barcode, placeholder_price_cents,
          placeholder_product_id)
       VALUES ($1, $2, NULL, $3, $4, $5, TRUE, $6, $7::jsonb, $8, $9, $10, $11, $12, $13)
       RETURNING *`,
      [
        params.documentId,
        params.storeId,
        params.quantity,
        params.unitCostMilli ?? null,
        params.lineNote ?? null,
        name,
        JSON.stringify(derived.attributes),
        derived.label,
        derived.unit,
        sku,
        barcode,
        params.priceCents,
        productId,
      ]
    );
    await client.query(`UPDATE pos_stock_documents SET updated_at = NOW() WHERE id = $1`, [
      params.documentId,
    ]);
    await client.query('COMMIT');
    const row = result.rows[0];
    if (barcode) {
      try {
        const { learnFromManual } = await import('./gtin/gtin-cache.service.js');
        await learnFromManual({
          code: barcode,
          name,
          storeId: params.storeId,
        });
      } catch {
        // learning must not fail placeholder add
      }
    }
    return mapLine({
      ...row,
      product_name: row.placeholder_name,
      label: row.placeholder_label,
      unit: row.placeholder_unit,
    });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Soft suggestions: existing products with similar name (does not block). */
export async function suggestSimilarProducts(
  storeId: number,
  name: string,
  limit = 5
): Promise<{ id: number; name: string }[]> {
  const needle = name.trim();
  if (!needle) return [];
  const result = await pool.query(
    `SELECT id, name FROM pos_products
     WHERE store_id = $1 AND is_active = TRUE
       AND lower(name) LIKE lower($2)
     ORDER BY name ASC
     LIMIT $3`,
    [storeId, `%${needle}%`, limit]
  );
  return result.rows.map((r) => ({ id: Number(r.id), name: String(r.name) }));
}

/** Set adjustment line so resulting stock becomes targetQty */
export async function addAdjustmentToTarget(params: {
  storeId: number;
  documentId: number;
  variantId: number;
  targetQty: number;
  lineNote?: string | null;
}): Promise<StockDocumentLine> {
  if (params.targetQty < 0) throw new Error('targetQty cannot be negative');
  const stock = await pool.query(
    `SELECT quantity FROM pos_stock WHERE variant_id = $1 AND store_id = $2`,
    [params.variantId, params.storeId]
  );
  if (stock.rows.length === 0) throw new Error('Stock row not found');
  const current = Number(stock.rows[0].quantity);
  const delta = params.targetQty - current;
  if (delta === 0) throw new Error('Target quantity equals current stock');
  return addLine({
    storeId: params.storeId,
    documentId: params.documentId,
    variantId: params.variantId,
    quantity: delta,
    lineNote: params.lineNote,
  });
}

export async function updateLine(params: {
  storeId: number;
  documentId: number;
  lineId: number;
  quantity?: number;
  unitCostMilli?: number | null;
  countedQty?: number | null;
  lineNote?: string | null;
  placeholderName?: string;
  placeholderAttributes?: unknown;
  placeholderUnit?: string;
  placeholderSku?: string | null;
  placeholderBarcode?: string | null;
  placeholderPriceCents?: number;
}): Promise<StockDocumentLine> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query(
      `SELECT d.type, d.status, l.*
       FROM pos_stock_documents d
       JOIN pos_stock_document_lines l ON l.document_id = d.id
       WHERE d.id = $1 AND d.store_id = $2 AND l.id = $3
       FOR UPDATE OF d, l`,
      [params.documentId, params.storeId, params.lineId]
    );
    if (locked.rows.length === 0) throw new Error('Line not found');
    const row = locked.rows[0];
    if (row.status !== 'draft') throw new Error('Only draft documents can be edited');

    let quantity = Number(row.quantity);
    let unitCost = row.unit_cost_milli == null ? null : Number(row.unit_cost_milli);
    let systemQty = row.system_qty == null ? null : Number(row.system_qty);
    let countedQty = row.counted_qty == null ? null : Number(row.counted_qty);
    let placeholderName = row.placeholder_name == null ? null : String(row.placeholder_name);
    let placeholderAttributes = (row.placeholder_attributes as AttributeValues | null) ?? {};
    let placeholderLabel = row.placeholder_label == null ? '' : String(row.placeholder_label);
    let placeholderUnit = row.placeholder_unit == null ? '' : String(row.placeholder_unit);
    let placeholderSku = row.placeholder_sku == null ? null : String(row.placeholder_sku);
    let placeholderBarcode =
      row.placeholder_barcode == null ? null : String(row.placeholder_barcode);
    let placeholderPrice =
      row.placeholder_price_cents == null ? null : Number(row.placeholder_price_cents);

    if (row.is_placeholder) {
      if (params.quantity !== undefined) {
        if (params.quantity <= 0) throw new Error('quantity must be positive');
        quantity = params.quantity;
      }
      if (params.unitCostMilli !== undefined) unitCost = params.unitCostMilli;
      if (params.placeholderName !== undefined) {
        const n = params.placeholderName.trim();
        if (!n) throw new Error('placeholder name required');
        placeholderName = n;
      }
      if (params.placeholderAttributes !== undefined || params.placeholderUnit !== undefined) {
        // The bag replaces the row's, and the caption is recomputed from it —
        // never sent by the client, same rule as a real variant.
        const derived = normalizeVariant(await loadStoreVertical(client, params.storeId), {
          attributes:
            params.placeholderAttributes === undefined
              ? placeholderAttributes
              : params.placeholderAttributes,
          unit: params.placeholderUnit === undefined ? placeholderUnit : params.placeholderUnit,
        });
        placeholderAttributes = derived.attributes;
        placeholderLabel = derived.label;
        placeholderUnit = derived.unit;
      }
      if (params.placeholderSku !== undefined) {
        placeholderSku = params.placeholderSku?.trim() || null;
      }
      if (params.placeholderBarcode !== undefined) {
        placeholderBarcode = params.placeholderBarcode?.trim() || null;
      }
      if (params.placeholderPriceCents !== undefined) {
        if (params.placeholderPriceCents < 0) throw new Error('price_cents must be >= 0');
        placeholderPrice = params.placeholderPriceCents;
      }
    } else if (row.type === 'receipt' || row.type === 'writeoff') {
      if (params.quantity !== undefined) {
        if (params.quantity <= 0) throw new Error('quantity must be positive');
        quantity = params.quantity;
      }
      if (row.type === 'receipt' && params.unitCostMilli !== undefined) {
        unitCost = params.unitCostMilli;
      }
    } else if (row.type === 'adjustment') {
      if (params.quantity !== undefined) {
        if (params.quantity === 0) throw new Error('adjustment quantity cannot be zero');
        quantity = params.quantity;
      }
    } else if (row.type === 'inventory') {
      if (params.countedQty !== undefined && params.countedQty !== null) {
        if (params.countedQty < 0) throw new Error('counted_qty cannot be negative');
        countedQty = params.countedQty;
      }
      const stock = await client.query(
        `SELECT quantity FROM pos_stock WHERE variant_id = $1 AND store_id = $2`,
        [row.variant_id, params.storeId]
      );
      systemQty = Number(stock.rows[0].quantity);
    }

    await client.query(
      `UPDATE pos_stock_document_lines
       SET quantity = $1,
           unit_cost_milli = $2,
           system_qty = $3,
           counted_qty = $4,
           line_note = COALESCE($5, line_note),
           placeholder_name = $6,
           placeholder_attributes = $7::jsonb,
           placeholder_label = $8,
           placeholder_unit = $13,
           placeholder_sku = $9,
           placeholder_barcode = $10,
           placeholder_price_cents = $11
       WHERE id = $12`,
      [
        quantity,
        unitCost,
        systemQty,
        countedQty,
        params.lineNote === undefined ? null : params.lineNote,
        placeholderName,
        JSON.stringify(placeholderAttributes),
        placeholderLabel,
        placeholderSku,
        placeholderBarcode,
        placeholderPrice,
        params.lineId,
        placeholderUnit,
      ]
    );
    if (params.lineNote !== undefined) {
      await client.query(`UPDATE pos_stock_document_lines SET line_note = $1 WHERE id = $2`, [
        params.lineNote,
        params.lineId,
      ]);
    }
    await client.query('COMMIT');
    const lines = await loadLines(pool, params.documentId);
    const updated = lines.find((l) => l.id === params.lineId);
    if (!updated) throw new Error('Line not found');
    return updated;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function removeLine(
  storeId: number,
  documentId: number,
  lineId: number
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query(
      `SELECT status FROM pos_stock_documents WHERE id = $1 AND store_id = $2 FOR UPDATE`,
      [documentId, storeId]
    );
    if (locked.rows.length === 0) throw new Error('Document not found');
    if (locked.rows[0].status !== 'draft') throw new Error('Only draft documents can be edited');
    const del = await client.query(
      `DELETE FROM pos_stock_document_lines WHERE id = $1 AND document_id = $2 AND store_id = $3`,
      [lineId, documentId, storeId]
    );
    if (del.rowCount === 0) throw new Error('Line not found');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function addBulkInventoryLines(params: {
  storeId: number;
  documentId: number;
  tagIds?: number[];
  productIds?: number[];
  variantIds?: number[];
}): Promise<StockDocumentLine[]> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query(
      `SELECT * FROM pos_stock_documents WHERE id = $1 AND store_id = $2 FOR UPDATE`,
      [params.documentId, params.storeId]
    );
    if (locked.rows.length === 0) throw new Error('Document not found');
    if (locked.rows[0].type !== 'inventory') throw new Error('bulk lines only for inventory');
    if (locked.rows[0].status !== 'draft') throw new Error('Only draft documents can be edited');

    let sql = `
      SELECT v.id AS variant_id, s.quantity
      FROM pos_variants v
      JOIN pos_stock s ON s.variant_id = v.id
      WHERE v.store_id = $1 AND v.is_active = TRUE AND s.store_id = $1`;
    const qparams: unknown[] = [params.storeId];
    let i = 2;

    if (params.variantIds?.length) {
      sql += ` AND v.id = ANY($${i++})`;
      qparams.push(params.variantIds);
    } else if (params.productIds?.length) {
      sql += ` AND v.product_id = ANY($${i++})`;
      qparams.push(params.productIds);
    } else if (params.tagIds?.length) {
      sql += ` AND v.product_id IN (
        SELECT product_id FROM pos_product_tags WHERE tag_id = ANY($${i++})
      )`;
      qparams.push(params.tagIds);
    }

    sql += ` ORDER BY v.id ASC`;
    const variants = await client.query(sql, qparams);
    const lines: StockDocumentLine[] = [];

    for (const row of variants.rows) {
      const inserted = await client.query(
        `INSERT INTO pos_stock_document_lines
           (document_id, store_id, variant_id, quantity, system_qty, counted_qty)
         VALUES ($1, $2, $3, 0, $4, $4)
         ON CONFLICT (document_id, variant_id) DO UPDATE
           SET system_qty = EXCLUDED.system_qty
         RETURNING *`,
        [params.documentId, params.storeId, row.variant_id, Number(row.quantity)]
      );
      lines.push(mapLine(inserted.rows[0]));
    }

    await client.query('COMMIT');
    return lines;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function refreshSystemQty(
  storeId: number,
  documentId: number
): Promise<StockDocumentLine[]> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query(
      `SELECT * FROM pos_stock_documents WHERE id = $1 AND store_id = $2 FOR UPDATE`,
      [documentId, storeId]
    );
    if (locked.rows.length === 0) throw new Error('Document not found');
    if (locked.rows[0].type !== 'inventory') throw new Error('refresh only for inventory');
    if (locked.rows[0].status !== 'draft') throw new Error('Only draft documents can be edited');

    await client.query(
      `UPDATE pos_stock_document_lines l
       SET system_qty = s.quantity
       FROM pos_stock s
       WHERE l.document_id = $1 AND l.store_id = $2
         AND s.variant_id = l.variant_id AND s.store_id = $2`,
      [documentId, storeId]
    );
    await client.query('COMMIT');
    return loadLines(pool, documentId);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function computeDelta(
  type: StockDocumentType,
  line: { quantity: number; counted_qty: number | null },
  currentQty: number
): number {
  if (type === 'receipt') return line.quantity;
  if (type === 'writeoff') return -line.quantity;
  if (type === 'adjustment') return line.quantity;
  // inventory: from actual stock at post time
  if (line.counted_qty == null) throw new Error('counted_qty required');
  return line.counted_qty - currentQty;
}

function reasonForType(type: Exclude<StockDocumentType, 'production'>): StockReason {
  if (type === 'adjustment') return 'adjust';
  return TYPE_TO_REASON[type];
}

/**
 * A receipt's stub lines turned into real variants at posting time (clothing
 * S1, TechDocs/POS_CLOTHING.md). Grouped, not one by one: the stubs that share
 * a NAME are one new product with N variants — five sizes of «Боді» are one
 * card, not five — and a stub carrying `placeholder_product_id` becomes a
 * variant of that existing card. A cell the card has grown meanwhile (same
 * attribute bag, active) is reused rather than twinned: the draft may have
 * waited a week. Every line is pointed at its variant here; the caller moves
 * the stock. Returns line id → variant id.
 */
async function materializePlaceholders(
  client: DbClient,
  params: {
    storeId: number;
    documentId: number;
    docNumber: string;
    type: StockDocumentType;
    rows: Array<Record<string, unknown>>;
  }
): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (params.rows.length === 0) return out;
  if (params.type !== 'receipt') {
    throw new Error('Placeholders only allowed on receipt documents');
  }

  const stubs = params.rows.map((line) => {
    const name = String(line.placeholder_name ?? '').trim();
    const priceCents =
      line.placeholder_price_cents == null ? null : Number(line.placeholder_price_cents);
    if (!name) throw new Error('Placeholder line missing name');
    if (priceCents == null || priceCents < 0) {
      throw new Error('Placeholder line missing price_cents');
    }
    return {
      lineId: Number(line.id),
      name,
      productId:
        line.placeholder_product_id == null ? null : Number(line.placeholder_product_id),
      input: {
        attributes: line.placeholder_attributes,
        unit: line.placeholder_unit ? String(line.placeholder_unit) : undefined,
        sku: line.placeholder_sku ? String(line.placeholder_sku).trim() : null,
        barcode: line.placeholder_barcode ? String(line.placeholder_barcode).trim() : null,
        price_cents: priceCents,
        cost_milli: line.unit_cost_milli == null ? 0 : Number(line.unit_cost_milli),
        quantity: 0,
      },
    };
  });

  for (const stub of stubs) {
    if (!stub.input.barcode) continue;
    const collision = await client.query(
      `SELECT id FROM pos_variants WHERE store_id = $1 AND barcode = $2 LIMIT 1`,
      [params.storeId, stub.input.barcode]
    );
    if (collision.rows.length > 0) {
      throw new Error(`Штрихкод ${stub.input.barcode} вже існує в каталозі`);
    }
  }

  const groups = new Map<string, typeof stubs>();
  for (const stub of stubs) {
    const key = stub.productId != null ? `card:${stub.productId}` : `new:${stub.name.toLowerCase()}`;
    const group = groups.get(key);
    if (group) group.push(stub);
    else groups.set(key, [stub]);
  }

  for (const group of groups.values()) {
    const ids: number[] = [];
    try {
      const productId = group[0].productId;
      if (productId != null) {
        const card = await client.query(
          `SELECT id FROM pos_products WHERE id = $1 AND store_id = $2`,
          [productId, params.storeId]
        );
        if (card.rows.length === 0) {
          throw new Error(
            `Картки «${group[0].name}» більше немає — приберіть рядок або зробіть його новим товаром`
          );
        }
        const missing: number[] = [];
        for (const [i, stub] of group.entries()) {
          const twin = await client.query(
            `SELECT id FROM pos_variants
             WHERE product_id = $1 AND store_id = $2 AND is_active = TRUE
               AND attributes = $3::jsonb
             ORDER BY id ASC LIMIT 1`,
            [productId, params.storeId, JSON.stringify(stub.input.attributes ?? {})]
          );
          if (twin.rows.length > 0) ids[i] = Number(twin.rows[0].id);
          else missing.push(i);
        }
        if (missing.length > 0) {
          const inserted = await insertVariantsTx(
            client,
            params.storeId,
            productId,
            missing.map((i) => group[i].input)
          );
          missing.forEach((i, k) => {
            ids[i] = inserted[k];
          });
        }
      } else {
        const created = await createProductInTx(client, params.storeId, {
          name: group[0].name,
          description: `Створено з приходу ${params.docNumber}`,
          needs_review: true,
          created_from_document_id: params.documentId,
          variants: group.map((stub) => stub.input),
        });
        ids.push(...created.variantIds);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/unique|duplicate|idx_pos_variants_store_barcode/i.test(msg)) {
        const barcode = group.find((stub) => stub.input.barcode)?.input.barcode;
        throw new Error(
          barcode
            ? `Штрихкод ${barcode} вже існує в каталозі`
            : 'Не вдалося створити товар (дублікат штрихкоду/SKU)'
        );
      }
      throw err;
    }
    for (const [i, stub] of group.entries()) {
      await client.query(
        `UPDATE pos_stock_document_lines
         SET variant_id = $1, is_placeholder = FALSE
         WHERE id = $2`,
        [ids[i], stub.lineId]
      );
      out.set(stub.lineId, ids[i]);
    }
  }
  return out;
}

export async function postDocument(params: {
  storeId: number;
  documentId: number;
  staffId: number;
  idempotencyKey?: string;
}): Promise<StockDocument> {
  if (params.idempotencyKey) {
    const existing = await pool.query(
      `SELECT response_json FROM pos_idempotency_keys WHERE store_id = $1 AND key = $2`,
      [params.storeId, params.idempotencyKey]
    );
    if (existing.rows.length > 0) {
      const cachedId = Number((existing.rows[0].response_json as { id: number }).id);
      const doc = await getDocument(params.storeId, cachedId);
      if (doc) return doc;
    }
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query(
      `SELECT * FROM pos_stock_documents WHERE id = $1 AND store_id = $2 FOR UPDATE`,
      [params.documentId, params.storeId]
    );
    if (locked.rows.length === 0) throw new Error('Document not found');
    const docRow = locked.rows[0];
    if (docRow.status === 'posted') {
      await client.query('COMMIT');
      const already = await getDocument(params.storeId, params.documentId);
      if (!already) throw new Error('Document not found');
      return already;
    }
    if (docRow.status !== 'draft') throw new Error('Only draft documents can be posted');

    const linesResult = await client.query(
      `SELECT * FROM pos_stock_document_lines
       WHERE document_id = $1
       ORDER BY id ASC
       FOR UPDATE`,
      [params.documentId]
    );
    if (linesResult.rows.length === 0) throw new Error('Document has no lines');

    const type = docRow.type as StockDocumentType;
    const occurredAt = docRow.occurred_at as Date;
    const docNumber = String(docRow.doc_number);

    // Stubs first (clothing S1): the stubs of one new product become ONE card
    // with N variants, and a stub that names an existing card becomes a
    // variant of it. Each stub then enters the loop below with a variant id,
    // exactly like a line picked from the catalogue.
    const stubVariantIds = await materializePlaceholders(client, {
      storeId: params.storeId,
      documentId: params.documentId,
      docNumber,
      type,
      rows: linesResult.rows.filter((l) => l.is_placeholder),
    });

    for (const line of linesResult.rows) {
      const variantId: number | null = line.is_placeholder
        ? stubVariantIds.get(Number(line.id)) ?? null
        : line.variant_id == null
          ? null
          : Number(line.variant_id);

      if (variantId == null) throw new Error('Line missing variant_id');

      if (type === 'production') {
        // The one type that moves two sets of variants: the components leave
        // the shelf and an assembled composite lands on it. `produceComposite`
        // owns both halves so the arithmetic stays in one place.
        const { unitCostMilli } = await produceComposite(client, {
          storeId: params.storeId,
          variantId,
          quantity: Number(line.quantity),
          staffId: params.staffId,
          referenceType: 'stock_document',
          referenceId: params.documentId,
          note: docRow.note ?? line.line_note ?? `Виробництво ${docNumber}`,
          occurredAt,
        });
        // Cost is the components', summed — nobody types a bouquet's cost in.
        await client.query(
          `UPDATE pos_stock_document_lines SET unit_cost_milli = $1 WHERE id = $2`,
          [unitCostMilli, line.id]
        );
        await client.query(
          `UPDATE pos_variants SET cost_milli = $1, updated_at = NOW()
           WHERE id = $2 AND store_id = $3`,
          [unitCostMilli, variantId, params.storeId]
        );
        continue;
      }

      // A derived composite is not a thing you receive, write off or count —
      // its stems are. Refused here, at the one place stock actually moves.
      await assertStockable(client, params.storeId, variantId);

      const stock = await client.query(
        `SELECT quantity FROM pos_stock
         WHERE variant_id = $1 AND store_id = $2
         FOR UPDATE`,
        [variantId, params.storeId]
      );
      if (stock.rows.length === 0) throw new Error(`Stock not found for variant ${variantId}`);
      const currentQty = Number(stock.rows[0].quantity);
      const countedQty = line.counted_qty == null ? null : Number(line.counted_qty);
      const delta = computeDelta(
        type,
        { quantity: Number(line.quantity), counted_qty: countedQty },
        currentQty
      );

      if (type === 'inventory') {
        await client.query(
          `UPDATE pos_stock_document_lines
           SET system_qty = $1, quantity = $2
           WHERE id = $3`,
          [currentQty, delta, line.id]
        );
      }

      if (delta === 0) continue;

      await applyStockDelta(client, {
        storeId: params.storeId,
        variantId,
        delta,
        reason: reasonForType(type),
        staffId: params.staffId,
        referenceType: 'stock_document',
        referenceId: params.documentId,
        note: docRow.note ?? line.line_note ?? null,
        unitCostMilli: line.unit_cost_milli == null ? null : Number(line.unit_cost_milli),
        occurredAt,
      });

      if (type === 'receipt' && line.unit_cost_milli != null) {
        await client.query(
          `UPDATE pos_variants SET cost_milli = $1, updated_at = NOW()
           WHERE id = $2 AND store_id = $3`,
          [Number(line.unit_cost_milli), variantId, params.storeId]
        );
      }
    }

    await client.query(
      `UPDATE pos_stock_documents
       SET status = 'posted', posted_at = NOW(), posted_by = $1, updated_at = NOW()
       WHERE id = $2`,
      [params.staffId, params.documentId]
    );

    if (params.idempotencyKey) {
      await client.query(
        `INSERT INTO pos_idempotency_keys (store_id, key, response_json)
         VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (store_id, key) DO NOTHING`,
        [params.storeId, params.idempotencyKey, JSON.stringify({ id: params.documentId })]
      );
    }

    await client.query('COMMIT');
    const posted = await getDocument(params.storeId, params.documentId);
    if (!posted) throw new Error('Document not found after post');
    return posted;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function reverseDocument(params: {
  storeId: number;
  documentId: number;
  staffId: number;
  note?: string;
}): Promise<StockDocument> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query(
      `SELECT * FROM pos_stock_documents WHERE id = $1 AND store_id = $2 FOR UPDATE`,
      [params.documentId, params.storeId]
    );
    if (locked.rows.length === 0) throw new Error('Document not found');
    const original = locked.rows[0];
    if (original.status !== 'posted') throw new Error('Only posted documents can be reversed');
    if (original.type === 'inventory') {
      throw new Error('Inventory cannot be reversed; create a new inventory count');
    }
    // One half of a transfer reversed alone would leave the goods in neither
    // store — or in both.
    if (TRANSFER_TYPES.has(original.type as StockDocumentType)) throw new Error(TRANSFER_WHOLE);

    const lines = await client.query(
      `SELECT * FROM pos_stock_document_lines WHERE document_id = $1 ORDER BY variant_id ASC`,
      [params.documentId]
    );

    const reverseType = original.type as StockDocumentType;
    const docNumber = await nextDocNumber(client, params.storeId, reverseType);
    const reverseDoc = await client.query(
      `INSERT INTO pos_stock_documents
         (store_id, type, status, doc_number, occurred_at, reason_code, note, created_by,
          posted_by, posted_at, reversal_of_id)
       VALUES ($1, $2, 'posted', $3, NOW(), $4, $5, $6, $6, NOW(), $7)
       RETURNING *`,
      [
        params.storeId,
        reverseType,
        docNumber,
        original.reason_code,
        params.note ?? `Скасування ${original.doc_number}`,
        params.staffId,
        params.documentId,
      ]
    );
    const reverseId = Number(reverseDoc.rows[0].id);

    if (reverseType === 'production') {
      // Un-assembling is driven by the movements this document actually wrote,
      // not by re-reading the composition: the recipe is editable, and a
      // reversal that credited today's recipe would invent stems the bouquets
      // never contained. The lines are copied for the human reading the doc.
      for (const line of lines.rows) {
        await client.query(
          `INSERT INTO pos_stock_document_lines
             (document_id, store_id, variant_id, quantity, unit_cost_milli, line_note)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            reverseId,
            params.storeId,
            line.variant_id,
            Number(line.quantity),
            line.unit_cost_milli,
            line.line_note,
          ]
        );
      }

      const moved = await client.query(
        `SELECT variant_id, delta, reason
         FROM pos_stock_movements
         WHERE store_id = $1 AND reference_type = 'stock_document' AND reference_id = $2
         ORDER BY id ASC`,
        [params.storeId, params.documentId]
      );
      if (moved.rows.length === 0) throw new Error('Production document moved no stock');
      for (const move of moved.rows) {
        await applyStockDelta(client, {
          storeId: params.storeId,
          variantId: Number(move.variant_id),
          delta: -Number(move.delta),
          // The stems come back as a receipt and the bouquets leave as a
          // writeoff — the mirror image of what production recorded, so the
          // movement report still balances per reason.
          reason: move.reason === 'receipt' ? 'writeoff' : 'receipt',
          staffId: params.staffId,
          referenceType: 'stock_document',
          referenceId: reverseId,
          note: `Reverse of ${original.doc_number}`,
        });
      }
    } else {
      for (const line of lines.rows) {
        let delta: number;
        if (original.type === 'receipt') delta = -Number(line.quantity);
        else if (original.type === 'writeoff') delta = Number(line.quantity);
        else delta = -Number(line.quantity); // adjustment

        await client.query(
          `INSERT INTO pos_stock_document_lines
             (document_id, store_id, variant_id, quantity, unit_cost_milli, line_note)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            reverseId,
            params.storeId,
            line.variant_id,
            original.type === 'adjustment' ? -Number(line.quantity) : Number(line.quantity),
            line.unit_cost_milli,
            line.line_note,
          ]
        );

        if (delta !== 0) {
          await applyStockDelta(client, {
            storeId: params.storeId,
            variantId: Number(line.variant_id),
            delta,
            reason: reasonForType(reverseType),
            staffId: params.staffId,
            referenceType: 'stock_document',
            referenceId: reverseId,
            note: `Reverse of ${original.doc_number}`,
          });
        }
      }
    }

    await client.query(
      `UPDATE pos_stock_documents
       SET status = 'reversed', reversed_at = NOW(), updated_at = NOW()
       WHERE id = $1`,
      [params.documentId]
    );

    await client.query('COMMIT');
    const result = await getDocument(params.storeId, reverseId);
    if (!result) throw new Error('Reverse document not found');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function voidDraft(storeId: number, documentId: number): Promise<void> {
  const result = await pool.query(
    `UPDATE pos_stock_documents
     SET status = 'voided', updated_at = NOW()
     WHERE id = $1 AND store_id = $2 AND status = 'draft'`,
    [documentId, storeId]
  );
  if (result.rowCount === 0) throw new Error('Draft document not found');
}

export async function sumMovements(storeId: number, variantId: number): Promise<number> {
  const result = await pool.query(
    `SELECT COALESCE(SUM(delta), 0) AS total
     FROM pos_stock_movements
     WHERE store_id = $1 AND variant_id = $2`,
    [storeId, variantId]
  );
  return Number(result.rows[0].total);
}

/** One counted line of a till count sheet (roadmap #12 track 3). */
export interface CountLineInput {
  variantId: number;
  countedQty: number;
}

export const MAX_COUNT_LINES = 2000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Submit a count sheet rung up on the till as a **draft** `inventory` document
 * (roadmap #12 track 3, TechDocs/POS_MODULE_OFFLINE_DATA.md).
 *
 * One request, idempotent on `clientUuid`: a retried submission (the till lost
 * the response, or restarted before recording it) returns the document the
 * first attempt created — `created: false` — never a second one. `system_qty`
 * is captured at submission time, like `addBulkInventoryLines`; the owner can
 * refresh it before posting. Nothing here touches stock: posting stays an
 * owner action on the web (`postDocument`).
 */
export async function submitCount(params: {
  storeId: number;
  staffId: number;
  clientUuid: string;
  note?: string | null;
  lines: CountLineInput[];
}): Promise<{ document: StockDocument; created: boolean }> {
  const clientUuid = params.clientUuid.trim().toLowerCase();
  if (!UUID_RE.test(clientUuid)) throw new Error('client_uuid must be a UUID');
  if (params.lines.length === 0) throw new Error('lines required');
  if (params.lines.length > MAX_COUNT_LINES) {
    throw new Error(`too many lines (max ${MAX_COUNT_LINES})`);
  }
  const byVariant = new Map<number, number>();
  for (const line of params.lines) {
    if (!Number.isInteger(line.variantId) || line.variantId <= 0) {
      throw new Error('variant_id must be a positive integer');
    }
    if (!Number.isInteger(line.countedQty) || line.countedQty < 0) {
      throw new Error('counted_qty must be a non-negative integer');
    }
    if (byVariant.has(line.variantId)) throw new Error(`duplicate variant_id ${line.variantId}`);
    byVariant.set(line.variantId, line.countedQty);
  }

  const findExisting = async (client: DbClient): Promise<StockDocument | null> => {
    const existing = await client.query(
      `SELECT * FROM pos_stock_documents WHERE store_id = $1 AND client_uuid = $2`,
      [params.storeId, clientUuid]
    );
    if (existing.rows.length === 0) return null;
    const doc = mapDoc(existing.rows[0]);
    doc.lines = await loadLines(client, doc.id);
    return doc;
  };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const already = await findExisting(client);
    if (already) {
      await client.query('COMMIT');
      return { document: already, created: false };
    }

    const variantIds = [...byVariant.keys()];
    const variants = await client.query(
      `SELECT v.id AS variant_id, s.quantity
       FROM pos_variants v
       JOIN pos_stock s ON s.variant_id = v.id AND s.store_id = v.store_id
       WHERE v.store_id = $1 AND v.is_active = TRUE AND v.id = ANY($2)`,
      [params.storeId, variantIds]
    );
    if (variants.rows.length !== variantIds.length) {
      const known = new Set(variants.rows.map((r) => Number(r.variant_id)));
      const missing = variantIds.filter((id) => !known.has(id));
      throw new Error(`unknown variant_id: ${missing.join(', ')}`);
    }

    const docNumber = await nextDocNumber(client, params.storeId, 'inventory');
    const inserted = await client.query(
      `INSERT INTO pos_stock_documents
         (store_id, type, status, doc_number, occurred_at, note, created_by, client_uuid)
       VALUES ($1, 'inventory', 'draft', $2, NOW(), $3, $4, $5)
       RETURNING *`,
      [params.storeId, docNumber, params.note?.trim() || null, params.staffId, clientUuid]
    );
    const doc = mapDoc(inserted.rows[0]);

    for (const row of variants.rows) {
      const variantId = Number(row.variant_id);
      await client.query(
        `INSERT INTO pos_stock_document_lines
           (document_id, store_id, variant_id, quantity, system_qty, counted_qty)
         VALUES ($1, $2, $3, 0, $4, $5)`,
        [doc.id, params.storeId, variantId, Number(row.quantity), byVariant.get(variantId)]
      );
    }
    await client.query('COMMIT');
    doc.lines = await loadLines(pool, doc.id);
    return { document: doc, created: true };
  } catch (error) {
    await client.query('ROLLBACK');
    // Two retries of the same sheet racing each other: the loser hits the
    // partial unique index on (store_id, client_uuid) — hand it the winner's document.
    if (typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505') {
      const winner = await findExisting(pool);
      if (winner) return { document: winner, created: false };
    }
    throw error;
  } finally {
    client.release();
  }
}
