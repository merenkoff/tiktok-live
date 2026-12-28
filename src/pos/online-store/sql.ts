// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/online-store/sql.ts — the SQL fragments the storefront and the
// order intake must agree on. No imports, so the sale (which imports the
// orders service) never pulls the storefront's own imports in.

/**
 * What an online order may hold, as SQL over `p` (product) and `v` (variant):
 * goods the shop's order card can sell at the till as they are — live, simple,
 * by the piece, priced, no excise stamp, no question the till must ask. A
 * broadcast buyer's personal cart (ЕФ5) orders by this rule: what the seller
 * held for them in the broadcast, hidden from the site's catalogue or not.
 */
export const SHOP_ORDERABLE_SQL = `
  p.is_active AND v.is_active AND p.sellable
  AND p.kind = 'simple' AND NOT p.one_off AND NOT p.fiscal_excise
  AND v.unit = 'шт' AND v.price_per = 1 AND v.price_cents > 0
  AND NOT EXISTS (
    SELECT 1 FROM pos_product_modifier_groups pg
    JOIN pos_modifier_groups g ON g.id = pg.group_id
    WHERE pg.product_id = p.id AND g.is_active AND g.min_select > 0
  )`;

/**
 * The products a storefront may show: what it may order, unless the owner hid
 * it from the site — and, in a store that shows only finished cards
 * (`complete_only`, migration 158), only goods with a photo and a description.
 */
export const SHOP_VISIBLE_SQL = `${SHOP_ORDERABLE_SQL} AND NOT p.online_hidden
  AND ((COALESCE(btrim(p.image_url), '') <> '' AND COALESCE(btrim(p.description), '') <> '')
    OR NOT EXISTS (SELECT 1 FROM pos_online_store os WHERE os.store_id = p.store_id AND os.complete_only))`;

/**
 * What a BUYER reads as the product's name: the website's own (migration 153),
 * else the till's. Nothing the shop's side reads uses it — a parcel is packed
 * and a receipt rung by `p.name`, the name on the shelf.
 */
export const SHOP_NAME_SQL = `COALESCE(p.online_name, p.name)`;

/** Free to sell right now: the shelf less every reserve, never below zero. */
export const FREE_QTY_SQL = `GREATEST(COALESCE(s.quantity, 0) - COALESCE(res.reserved, 0), 0)`;
