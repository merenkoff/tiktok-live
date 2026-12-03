// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/sale-codes.service.ts — a product's «коди продажу» (track ЕФ, phase
// ЕФ1, migration 138, TechDocs/POS_LIVE_DESK.md §5.1).
//
// A code names a SET of one product's variants: `filter` is the attributes a
// variant must carry (`attributes @> filter`) — `{}` the whole model,
// `{"color": …}` one colour (П1's default), every attribute one variant.
//
// The rules that are easy to get backwards:
//   - a product's codes are written WHOLE (`replaceProductSaleCodes`): the list
//     the card sends is the list there is, in one transaction under the
//     product's row lock; a code another product holds is a 409 naming it;
//   - a filter may only name attributes the product's own variants carry, with
//     values one of its ACTIVE variants has — a code that names no variant is a
//     400, never a dead code a buyer could type;
//   - archiving a product archives its codes and gives them back; restoring it
//     takes them again or is refused naming the code (`products.service`);
//   - the till's catalogue answers a variant with every code that covers it,
//     the most specific first (`SALE_CODES_SQL`).

import type { PoolClient } from 'pg';
import { pool } from '../db.js';
import { FREE_QTY_SQL } from './online-store/sql.js';
import { normalizeSaleCode, SaleCodeError } from './sale-code.js';
import { skuSeries, type SkuSeries } from './sku-series.js';
import { parseClaimComment, resolveClaim, type ClaimParse, type ClaimResolution, type ClaimVariant } from './live-claims.js';
import { invalidateLiveCodes } from './live-desk.service.js';

type DbClient = Pick<PoolClient, 'query'>;

/** Codes one product may have: a colour each, a few spare. */
export const MAX_CODES_PER_PRODUCT = 50;

export class SaleCodesError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400
  ) {
    super(message);
    this.name = 'SaleCodesError';
  }
}

/**
 * Every live code covering the variant aliased `v`, most specific first (the
 * filter with most attributes), as a `text[]`; empty when none.
 */
export function saleCodesSql(variant = 'v'): string {
  return `COALESCE((
    SELECT array_agg(sc.code ORDER BY (SELECT count(*) FROM jsonb_object_keys(sc.filter)) DESC, sc.code)
      FROM pos_sale_codes sc
     WHERE sc.store_id = ${variant}.store_id AND sc.product_id = ${variant}.product_id
       AND sc.archived_at IS NULL AND ${variant}.attributes @> sc.filter
  ), '{}'::text[])`;
}

/** True when the variant aliased `v` is in the set of the code in parameter `$n`. */
export function saleCodeMatchSql(param: number, variant = 'v'): string {
  return `EXISTS (
    SELECT 1 FROM pos_sale_codes sc
     WHERE sc.store_id = ${variant}.store_id AND sc.product_id = ${variant}.product_id
       AND sc.archived_at IS NULL AND sc.code = $${param} AND ${variant}.attributes @> sc.filter
  )`;
}

export interface SaleCode {
  id: number;
  code: string;
  /** The attributes a variant must carry to be in the set; `{}` — the whole model. */
  filter: Record<string, string>;
  /** The product's active variants in the set. */
  variant_ids: number[];
}

/** A product's live codes, each with the active variants it covers. */
export async function listProductSaleCodes(
  storeId: number,
  productId: number,
  db: DbClient = pool
): Promise<SaleCode[]> {
  const { rows } = await db.query(
    `SELECT sc.id, sc.code, sc.filter,
            COALESCE(array_agg(v.id ORDER BY v.id) FILTER (WHERE v.id IS NOT NULL), '{}') AS variant_ids
       FROM pos_sale_codes sc
       LEFT JOIN pos_variants v
         ON v.product_id = sc.product_id AND v.is_active AND v.attributes @> sc.filter
      WHERE sc.store_id = $1 AND sc.product_id = $2 AND sc.archived_at IS NULL
      GROUP BY sc.id
      ORDER BY (SELECT count(*) FROM jsonb_object_keys(sc.filter)), sc.code`,
    [storeId, productId]
  );
  return rows.map((row) => ({
    id: Number(row.id),
    code: String(row.code),
    filter: (row.filter ?? {}) as Record<string, string>,
    variant_ids: (row.variant_ids as Array<string | number>).map(Number),
  }));
}

/** The codes of many products at once — the product list and the card read them so. */
export async function saleCodesByProduct(
  storeId: number,
  productIds: readonly number[] | null,
  db: DbClient = pool
): Promise<Map<number, Array<{ code: string; filter: Record<string, string> }>>> {
  const { rows } = await db.query(
    `SELECT product_id, code, filter FROM pos_sale_codes
      WHERE store_id = $1 AND archived_at IS NULL AND ($2::bigint[] IS NULL OR product_id = ANY($2::bigint[]))
      ORDER BY product_id, (SELECT count(*) FROM jsonb_object_keys(filter)), code`,
    [storeId, productIds ? [...productIds] : null]
  );
  const out = new Map<number, Array<{ code: string; filter: Record<string, string> }>>();
  for (const row of rows) {
    const list = out.get(Number(row.product_id)) ?? [];
    list.push({ code: String(row.code), filter: (row.filter ?? {}) as Record<string, string> });
    out.set(Number(row.product_id), list);
  }
  return out;
}

function filterOf(raw: unknown): Record<string, string> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new SaleCodesError('Фільтр коду — набір атрибутів.');
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^[a-z_]{1,32}$/.test(key) || typeof value !== 'string' || value.trim() === '') {
      throw new SaleCodesError('Фільтр коду — атрибути варіанта з їхніми значеннями.');
    }
    out[key] = value.trim();
  }
  return out;
}

function describe(filter: Record<string, string>): string {
  const values = Object.values(filter);
  return values.length === 0 ? 'уся модель' : values.join(' · ');
}

/**
 * Writes a product's codes whole: what `codes` lists is what there is. Each
 * entry is `{ code, filter }`; the answer is the product's codes as stored.
 */
export async function replaceProductSaleCodes(
  storeId: number,
  productId: number,
  rawCodes: unknown
): Promise<SaleCode[]> {
  if (!Array.isArray(rawCodes)) throw new SaleCodesError('codes — список кодів.');
  if (rawCodes.length > MAX_CODES_PER_PRODUCT) {
    throw new SaleCodesError(`Не більше ${MAX_CODES_PER_PRODUCT} кодів на товар.`);
  }
  const wanted: Array<{ code: string; filter: Record<string, string> }> = [];
  for (const entry of rawCodes) {
    const e = (entry ?? {}) as { code?: unknown; filter?: unknown };
    let code: string | null;
    try {
      code = normalizeSaleCode(e.code);
    } catch (error) {
      if (error instanceof SaleCodeError) throw new SaleCodesError(error.message);
      throw error;
    }
    if (!code) throw new SaleCodesError('Порожній код продажу — приберіть рядок або впишіть код.');
    if (wanted.some((w) => w.code === code)) throw new SaleCodesError(`Код «${code}» двічі в одному товарі.`);
    wanted.push({ code, filter: filterOf(e.filter) });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const product = await client.query(
      `SELECT id FROM pos_products WHERE id = $1 AND store_id = $2 AND is_active FOR UPDATE`,
      [productId, storeId]
    );
    if (product.rowCount === 0) throw new SaleCodesError('Товар не знайдено', 404);
    for (const w of wanted) {
      const covered = await client.query(
        `SELECT 1 FROM pos_variants WHERE product_id = $1 AND is_active AND attributes @> $2::jsonb LIMIT 1`,
        [productId, JSON.stringify(w.filter)]
      );
      if (covered.rowCount === 0) {
        throw new SaleCodesError(`Код «${w.code}» (${describe(w.filter)}) не підходить жодному варіанту товару.`);
      }
      const taken = await client.query(
        `SELECT p.name FROM pos_sale_codes sc JOIN pos_products p ON p.id = sc.product_id
          WHERE sc.store_id = $1 AND sc.code = $2 AND sc.archived_at IS NULL AND sc.product_id <> $3`,
        [storeId, w.code, productId]
      );
      if (taken.rows[0]) {
        throw new SaleCodesError(`Код продажу «${w.code}» вже має товар «${taken.rows[0].name}».`, 409);
      }
    }
    await client.query(`DELETE FROM pos_sale_codes WHERE product_id = $1 AND store_id = $2 AND archived_at IS NULL`, [
      productId,
      storeId,
    ]);
    for (const w of wanted) {
      await client.query(
        `INSERT INTO pos_sale_codes (store_id, product_id, code, filter) VALUES ($1, $2, $3, $4::jsonb)`,
        [storeId, productId, w.code, JSON.stringify(w.filter)]
      );
    }
    await client.query('COMMIT');
    invalidateLiveCodes(storeId);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    // The unique index decides a race the read above could not see.
    if ((error as { code?: string })?.code === '23505') {
      throw new SaleCodesError('Цей код продажу щойно зайняв інший товар — оновіть картку.', 409);
    }
    throw error;
  } finally {
    client.release();
  }
  return listProductSaleCodes(storeId, productId);
}

/** Archiving a product gives its codes back (inside the archive's own write). */
export async function archiveProductSaleCodes(db: DbClient, storeId: number, productId: number): Promise<void> {
  await db.query(
    `UPDATE pos_sale_codes SET archived_at = NOW() WHERE product_id = $1 AND store_id = $2 AND archived_at IS NULL`,
    [productId, storeId]
  );
  invalidateLiveCodes(storeId);
}

/**
 * Restoring a product takes its codes again — the most recently archived set
 * only, so codes the card replaced long ago stay history. A code another
 * product holds meanwhile throws the unique violation, which the caller says
 * in words.
 */
export async function restoreProductSaleCodes(db: DbClient, storeId: number, productId: number): Promise<void> {
  await db.query(
    `UPDATE pos_sale_codes SET archived_at = NULL
      WHERE product_id = $1 AND store_id = $2
        AND archived_at = (SELECT MAX(archived_at) FROM pos_sale_codes WHERE product_id = $1 AND store_id = $2)`,
    [productId, storeId]
  );
  invalidateLiveCodes(storeId);
}

/**
 * The shop's numbering (Д19): the series read back out of the live codes,
 * those under the card's own tags first — the article's rule (`sku-series.ts`).
 */
export async function listSaleCodeSeries(
  storeId: number,
  tagIds: number[] = [],
  db: DbClient = pool
): Promise<SkuSeries[]> {
  const inTag =
    tagIds.length === 0
      ? 'FALSE'
      : 'EXISTS (SELECT 1 FROM pos_product_tags pt WHERE pt.product_id = p.id AND pt.tag_id = ANY($2))';
  const result = await db.query<{ code: string; name: string; in_tag: boolean }>(
    `SELECT sc.code, p.name, ${inTag} AS in_tag
       FROM pos_sale_codes sc
       JOIN pos_products p ON p.id = sc.product_id
      WHERE sc.store_id = $1 AND sc.archived_at IS NULL AND sc.code ~ '^[^0-9]*[0-9]+$'`,
    tagIds.length === 0 ? [storeId] : [storeId, tagIds]
  );
  return skuSeries(result.rows.map((row) => ({ sku: row.code, productName: row.name, inTag: row.in_tag })));
}

export interface CommentResolution {
  parse: ClaimParse;
  /** The product the code names, or null. */
  product: { id: number; name: string } | null;
  resolution: ClaimResolution;
}

/**
 * A buyer's comment read against the store's codes and its shelf: the code's
 * set with what is free to sell now (shelf less every reserve), resolved by
 * `resolveClaim`. Reads only — nothing is held here (ЕФ2 writes the claims).
 */
export async function resolveComment(storeId: number, comment: unknown): Promise<CommentResolution> {
  const text = typeof comment === 'string' ? comment : '';
  const codes = await pool.query<{ code: string }>(
    `SELECT code FROM pos_sale_codes WHERE store_id = $1 AND archived_at IS NULL`,
    [storeId]
  );
  const parse = parseClaimComment(text, new Set(codes.rows.map((r) => r.code)));
  if (parse.code === null) return { parse, product: null, resolution: resolveClaim(parse, null) };

  const { rows } = await pool.query(
    `SELECT p.id AS product_id, p.name AS product_name, v.id, v.label, v.attributes,
            ${FREE_QTY_SQL}::int AS free
       FROM pos_sale_codes sc
       JOIN pos_products p ON p.id = sc.product_id AND p.is_active
       LEFT JOIN pos_variants v ON v.product_id = p.id AND v.is_active AND v.attributes @> sc.filter
       LEFT JOIN pos_stock s ON s.variant_id = v.id
       LEFT JOIN pos_stock_reserved res ON res.variant_id = v.id AND res.store_id = p.store_id
      WHERE sc.store_id = $1 AND sc.code = $2 AND sc.archived_at IS NULL
      ORDER BY v.label, v.id`,
    [storeId, parse.code]
  );
  if (rows.length === 0) return { parse, product: null, resolution: resolveClaim(parse, null) };
  const variants: ClaimVariant[] = rows
    .filter((row) => row.id != null)
    .map((row) => ({
      id: Number(row.id),
      label: String(row.label ?? ''),
      attributes: (row.attributes ?? {}) as Record<string, unknown>,
      free: Number(row.free),
    }));
  return {
    parse,
    product: { id: Number(rows[0].product_id), name: String(rows[0].product_name) },
    resolution: resolveClaim(parse, variants),
  };
}
