// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/online-store/sql.ts — the two SQL fragments the storefront and the
// order intake must agree on. No imports, so the sale (which imports the
// orders service) never pulls the storefront's own imports in.

/** The products a storefront may show, as SQL over `p` (product) and `v` (variant). */
export const SHOP_VISIBLE_SQL = `
  p.is_active AND v.is_active AND p.sellable AND NOT p.online_hidden
  AND p.kind = 'simple' AND NOT p.one_off AND NOT p.fiscal_excise
  AND v.unit = 'шт' AND v.price_per = 1 AND v.price_cents > 0
  AND NOT EXISTS (
    SELECT 1 FROM pos_product_modifier_groups pg
    JOIN pos_modifier_groups g ON g.id = pg.group_id
    WHERE pg.product_id = p.id AND g.is_active AND g.min_select > 0
  )`;

/** Free to sell right now: the shelf less every reserve, never below zero. */
export const FREE_QTY_SQL = `GREATEST(COALESCE(s.quantity, 0) - COALESCE(res.reserved, 0), 0)`;
