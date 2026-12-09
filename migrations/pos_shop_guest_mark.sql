-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: see LICENSE for the contact.

-- pos_shop_guest_mark: a guest of the online store's storefront joins the
-- people base, the way a guest of the QR menu does (136, 137;
-- src/pos/people-share/shop-guest.ts).
--
-- The file has no number: its place is its entry in POS_MIGRATIONS
-- (src/pos/migrations.ts), after 142, which is the only thing that orders it.
-- It needs `pos_online_orders` (131) and nothing later.
--
--   pos_shop_opens             — one row per page a guest opened on the
--                                storefront (`shop/`): the home page, a
--                                category, a product, a search, the delivery
--                                and payment words. Written only for a store
--                                whose `people_share` the super admin switched
--                                on, and only for a browser that carries the
--                                guest's mark (`ls_guest` on the storefront's
--                                own address — it is not the menu's cookie).
--                                Like `pos_menu_opens`: page opens of a
--                                person's browser, no IP and no User-Agent.
--                                A deleted product leaves the open standing.
--   pos_online_orders.guest_id — the same mark on an order placed from the
--                                storefront by such a browser, so the order
--                                joins that guest's record instead of standing
--                                as a person of its own (`order:<id>`).
--
-- The pair «guest — the transport site's browser» is the one 137 made
-- (`pos_people_guest_web`); the storefront's trip through malin.kiev.ua writes
-- into it the way the menu's does.
--
-- Additive; every statement is IF NOT EXISTS, so a restart changes nothing.

CREATE TABLE IF NOT EXISTS pos_shop_opens (
    id BIGSERIAL PRIMARY KEY,
    store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
    guest_id VARCHAR(64) NOT NULL,
    -- The pages a guest browses; never the cart, the checkout or an order.
    page TEXT NOT NULL CHECK (page IN ('home', 'category', 'product', 'search', 'info')),
    product_id BIGINT NULL REFERENCES pos_products(id) ON DELETE SET NULL,
    -- A label from the link (`utm_campaign` or `c`), as the menu keeps it.
    tag TEXT NULL,
    opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pos_shop_opens_store_time
  ON pos_shop_opens (store_id, opened_at);

COMMENT ON TABLE pos_shop_opens IS
  'One row per storefront page a guest of a people-sharing store opened. Page opens of a browser with the guest mark: no IP, no UA. Read by the people export (src/pos/people-share/export.ts).';

ALTER TABLE pos_online_orders ADD COLUMN IF NOT EXISTS guest_id VARCHAR(64);
