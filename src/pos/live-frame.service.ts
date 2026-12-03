// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com



// src/pos/live-frame.service.ts — «Зараз у кадрі» of the broadcast desk (track
// ЕФ, phase ЕФ3, TechDocs/POS_LIVE_DESK.md §6.1). Two reads and no writes:
//
//   - `findLiveProducts` — what the host types, scans or says: a sale code
//     first (the code the buyers will write), then a barcode or an article
//     that IS what was typed, then words of the name or of a size;
//   - `liveFrame` — one product (or one code's set of it) as the desk draws
//     it: every size with what is free right now (the shelf less every reserve
//     — carts, the site's orders and the broadcast's holds, `pos_stock_reserved`),
//     how many the broadcast holds and how long its queue is.
//
// The desk is run by a seller (П4), and the catalogue's own routes for codes
// (`/sale-codes/resolve`, the product card) are the owner's — so the desk gets
// its own staff reads here, which name nothing a seller does not already see at
// the till: no purchase price, no supplier.

import { pool } from '../db.js';
import { normalizeSaleCode } from './sale-code.js';
import { saleCodesByProduct, listProductSaleCodes } from './sale-codes.service.js';
import { escapeLike, searchTokens } from './searchTokens.js';
import { thumbUrlOf } from './uploads.service.js';
import { compareVariantLabels } from './verticals/variantOrder.js';
import { LiveDeskError } from './live-desk.service.js';

/** How many products one search answers. */
export const FIND_LIMIT = 12;

export interface LiveFindItem {
  product_id: number;
  name: string;
  image_url: string | null;
  thumb_url: string | null;
  /** The product's live codes, the most specific first. */
  codes: string[];
  /** How it was found: by a code, a barcode/article, or words of the name. */
  match: 'code' | 'barcode' | 'name';
  /** The code that found it — opens the frame on that code's set. */
  code: string | null;
}

function codeOf(raw: string): string | null {
  try {
    return normalizeSaleCode(raw);
  } catch {
    return null;
  }
}

/** What the desk typed or scanned → up to {@link FIND_LIMIT} products, the surest first. */
export async function findLiveProducts(storeId: number, rawQuery: unknown): Promise<LiveFindItem[]> {
  const query = typeof rawQuery === 'string' ? rawQuery.trim() : '';
  if (query === '' || query.length > 100) {
    throw new LiveDeskError(400, 'Введіть код, штрихкод або назву товару.', 'bad_query');
  }
  const found = new Map<number, { match: LiveFindItem['match']; code: string | null }>();
  const add = (ids: number[], match: LiveFindItem['match'], code: string | null = null) => {
    for (const id of ids) if (!found.has(id) && found.size < FIND_LIMIT) found.set(id, { match, code });
  };

  const code = codeOf(query);
  if (code) {
    const { rows } = await pool.query(
      `SELECT sc.product_id FROM pos_sale_codes sc
         JOIN pos_products p ON p.id = sc.product_id AND p.is_active
        WHERE sc.store_id = $1 AND sc.code = $2 AND sc.archived_at IS NULL`,
      [storeId, code]
    );
    add(rows.map((r) => Number(r.product_id)), 'code', code);
  }

  {
    const { rows } = await pool.query(
      `SELECT p.id, MIN(p.name) AS name FROM pos_variants v
         JOIN pos_products p ON p.id = v.product_id AND p.is_active
        WHERE v.store_id = $1 AND v.is_active
          AND (v.barcode = $2 OR lower(v.sku) = lower($2))
        GROUP BY p.id
        ORDER BY 2, p.id`,
      [storeId, query]
    );
    add(rows.map((r) => Number(r.id)), 'barcode');
  }

  const tokens = searchTokens(query);
  if (tokens.length > 0 && found.size < FIND_LIMIT) {
    const params: unknown[] = [storeId];
    const clauses = tokens.map((token) => {
      params.push(`%${escapeLike(token.text)}%`);
      const n = params.length;
      return `(translate(lower(p.name), '–—/', '---') LIKE $${n}
               OR EXISTS (SELECT 1 FROM pos_variants v2 WHERE v2.product_id = p.id AND v2.is_active
                            AND translate(lower(v2.label), '–—/', '---') LIKE $${n}))`;
    });
    params.push(FIND_LIMIT);
    const { rows } = await pool.query(
      `SELECT p.id FROM pos_products p
        WHERE p.store_id = $1 AND p.is_active
          AND EXISTS (SELECT 1 FROM pos_variants v WHERE v.product_id = p.id AND v.is_active)
          AND ${clauses.join(' AND ')}
        ORDER BY p.name, p.id
        LIMIT $${params.length}`,
      params
    );
    add(rows.map((r) => Number(r.id)), 'name');
  }

  const ids = [...found.keys()];
  if (ids.length === 0) return [];
  const [{ rows }, codes] = await Promise.all([
    pool.query(`SELECT id, name, image_url FROM pos_products WHERE store_id = $1 AND id = ANY($2::bigint[])`, [
      storeId,
      ids,
    ]),
    saleCodesByProduct(storeId, ids),
  ]);
  const byId = new Map(rows.map((r) => [Number(r.id), r]));
  return ids
    .filter((id) => byId.has(id))
    .map((id) => {
      const row = byId.get(id)!;
      const hit = found.get(id)!;
      const image = (row.image_url as string | null) ?? null;
      return {
        product_id: id,
        name: String(row.name),
        image_url: image,
        thumb_url: thumbUrlOf(image),
        // saleCodesByProduct gives the least specific first; the desk names the most specific first.
        codes: [...(codes.get(id) ?? [])].reverse().map((c) => c.code),
        match: hit.match,
        code: hit.code,
      };
    });
}

export interface LiveFrameVariant {
  id: number;
  label: string;
  attributes: Record<string, unknown>;
  price_cents: number;
  compare_at_cents: number | null;
  /** On the shelf. */
  stock: number;
  /** The shelf less every reserve — what a buyer can still take. */
  free: number;
  /** How many the broadcast's live holds keep. */
  held: number;
  /** How many claims wait in its queue. */
  waitlist: number;
}

export interface LiveFrame {
  product: { id: number; name: string; image_url: string | null; thumb_url: string | null };
  /** The code the frame was opened on, or null for the whole model. */
  code: string | null;
  /** That code's filter — the attributes every variant shown carries. */
  filter: Record<string, string>;
  codes: Array<{ code: string; filter: Record<string, string> }>;
  variants: LiveFrameVariant[];
}

/** One product as the desk's frame draws it; `code` narrows it to that code's set. */
export async function liveFrame(storeId: number, productId: number, rawCode?: unknown): Promise<LiveFrame> {
  const { rows: products } = await pool.query(
    `SELECT id, name, image_url FROM pos_products WHERE id = $1 AND store_id = $2 AND is_active`,
    [productId, storeId]
  );
  const product = products[0];
  if (!product) throw new LiveDeskError(404, 'Такого товару немає або його прибрали з продажу.', 'product_not_found');

  const codes = await listProductSaleCodes(storeId, productId);
  const wanted = typeof rawCode === 'string' && rawCode.trim() !== '' ? codeOf(rawCode) : null;
  const chosen = wanted ? (codes.find((c) => c.code === wanted) ?? null) : null;
  const filter = chosen?.filter ?? {};

  const { rows } = await pool.query(
    `SELECT v.id, v.label, v.attributes, v.price_cents, v.compare_at_cents,
            COALESCE(s.quantity, 0)::int AS stock,
            GREATEST(COALESCE(s.quantity, 0) - COALESCE(res.reserved, 0), 0)::int AS free,
            COALESCE((SELECT SUM(c.quantity) FROM pos_live_claims c
                       WHERE c.variant_id = v.id AND c.status = 'held'
                         AND (c.expires_at IS NULL OR c.expires_at > NOW())), 0)::int AS held,
            (SELECT COUNT(*) FROM pos_live_claims c
              WHERE c.variant_id = v.id AND c.status = 'waitlist')::int AS waitlist
       FROM pos_variants v
       LEFT JOIN pos_stock s ON s.variant_id = v.id
       LEFT JOIN pos_stock_reserved res ON res.variant_id = v.id AND res.store_id = v.store_id
      WHERE v.product_id = $1 AND v.store_id = $2 AND v.is_active AND v.attributes @> $3::jsonb
      ORDER BY v.id`,
    [productId, storeId, JSON.stringify(filter)]
  );
  const variants: LiveFrameVariant[] = rows
    .map((r) => ({
      id: Number(r.id),
      label: String(r.label ?? ''),
      attributes: (r.attributes ?? {}) as Record<string, unknown>,
      price_cents: Number(r.price_cents),
      compare_at_cents: r.compare_at_cents == null ? null : Number(r.compare_at_cents),
      stock: Number(r.stock),
      free: Number(r.free),
      held: Number(r.held),
      waitlist: Number(r.waitlist),
    }))
    // Array.prototype.sort is stable: equal labels keep the id order.
    .sort((a, b) => compareVariantLabels(a.label, b.label));

  const image = (product.image_url as string | null) ?? null;
  return {
    product: { id: Number(product.id), name: String(product.name), image_url: image, thumb_url: thumbUrlOf(image) },
    code: chosen?.code ?? null,
    filter,
    codes: codes.map((c) => ({ code: c.code, filter: c.filter })),
    variants,
  };
}
