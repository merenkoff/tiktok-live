-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 131_pos_online_store.sql — the online store's server half (track ІМ, phase ІМ2).
--
-- A store's own website sells the till's own catalogue, prices and stock. The
-- website itself is a separate app; this is what it reads and writes through:
--
--   pos_online_store        — the owner's switch and words for the storefront:
--                             delivery and payment methods offered, the
--                             prepayment details shown after an order, how
--                             long an unpaid order holds its goods.
--   pos_products.online_hidden — «не показувати на сайті» (Д3); archived
--                             products never show anyway.
--   pos_online_orders / _items — an order a buyer placed, numbered «І-123»
--                             (Д18), its lines priced and named as they were
--                             when it was placed (Д8).
--   pos_online_order_events — what happened to it, and who did it: the owner
--                             sees why a reserve was lifted (Д16).
--
-- ── The reserve ─────────────────────────────────────────────────────────────
--
-- An order holds its goods the way a parked cart does (042): through the view
-- `pos_stock_reserved`, which the till's catalogue already subtracts. An order
-- holds while it is alive (`new`, `confirmed`, `packed`), not sold yet (the
-- sale moves the stock itself), not released by hand, and — for a `new` one —
-- not past `reserved_until`. Expiry is a predicate, not a job (042's rule): the
-- goods return to sale the minute the hold lapses, whether or not the cron
-- that marks the order `expired` has run.
--
-- 042 re-creates the view on EVERY boot (the runner keeps no tracking table),
-- so this file must come after it and define it again, the two sources summed.
--
-- Every reference to a variant, a customer, a sale or a staff member is
-- SET NULL: an order is history, and it keeps the names it was placed with.
-- A RESTRICT on `pos_variants` would also have to be cleared by every demo
-- migration that rebuilds its catalogue (pos.demo-rebuilds.test.ts).

CREATE TABLE IF NOT EXISTS pos_online_store (
    store_id BIGINT PRIMARY KEY REFERENCES pos_stores(id) ON DELETE CASCADE,
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    -- The storefront's name; NULL = the store's own name.
    title TEXT,
    -- { "delivery": "...", "payment": "...", "returns": "..." } — plain text the
    -- storefront shows on its info pages.
    texts JSONB NOT NULL DEFAULT '{}'::jsonb,
    -- Words the code checks (`DELIVERY_METHODS` / `PAYMENT_METHODS` in
    -- src/pos/online-store/settings.service.ts), not CHECKs, so a new method
    -- needs no migration.
    delivery_methods TEXT[] NOT NULL DEFAULT ARRAY['np_warehouse']::text[],
    payment_methods TEXT[] NOT NULL DEFAULT ARRAY['cod_np']::text[],
    -- The IBAN or card to transfer to, shown to the buyer after an order that
    -- is paid in advance. Not secret: it is printed for every buyer.
    prepay_details TEXT,
    -- How long a new, unpaid order holds its goods (Д16: 24 hours).
    hold_minutes INTEGER NOT NULL DEFAULT 1440 CHECK (hold_minutes BETWEEN 60 AND 10080),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE pos_products ADD COLUMN IF NOT EXISTS online_hidden BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS pos_online_orders (
    id BIGSERIAL PRIMARY KEY,
    store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
    -- «І-123»: a counter of its own per store (`pos_store_counters`,
    -- key `online_order`), never reset.
    number INTEGER NOT NULL,
    client_uuid UUID NOT NULL,
    customer_id BIGINT REFERENCES pos_customers(id) ON DELETE SET NULL,
    buyer_name TEXT NOT NULL,
    -- Digits only, as `pos_customers.phone`.
    buyer_phone TEXT NOT NULL,
    -- { method, city_ref, city_name, warehouse_ref, warehouse_name }.
    delivery JSONB NOT NULL DEFAULT '{}'::jsonb,
    payment TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new'
      CHECK (status IN ('new', 'confirmed', 'packed', 'shipped', 'done', 'cancelled', 'expired')),
    comment TEXT,
    total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
    -- A new order holds until then; NULL = until shipped or cancelled (a
    -- confirmed one, В2).
    reserved_until TIMESTAMPTZ,
    -- Set by «Зняти резерв»: the order stays, its goods are back on sale.
    reserve_released_at TIMESTAMPTZ,
    source TEXT NOT NULL DEFAULT 'web' CHECK (source IN ('web', 'live')),
    -- The sale that closed it. Its stock moved with the sale, so a sold order
    -- holds nothing.
    sale_id BIGINT REFERENCES pos_sales(id) ON DELETE SET NULL,
    paid_at TIMESTAMPTZ,
    ttn TEXT,
    confirmed_at TIMESTAMPTZ,
    confirmed_by BIGINT REFERENCES pos_staff(id) ON DELETE SET NULL,
    cancelled_at TIMESTAMPTZ,
    cancelled_by BIGINT REFERENCES pos_staff(id) ON DELETE SET NULL,
    cancel_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_online_orders_uuid
  ON pos_online_orders (store_id, client_uuid);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_online_orders_number
  ON pos_online_orders (store_id, number);
CREATE INDEX IF NOT EXISTS idx_pos_online_orders_status
  ON pos_online_orders (store_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pos_online_orders_sale
  ON pos_online_orders (sale_id) WHERE sale_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS pos_online_order_items (
    id BIGSERIAL PRIMARY KEY,
    store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
    order_id BIGINT NOT NULL REFERENCES pos_online_orders(id) ON DELETE CASCADE,
    variant_id BIGINT REFERENCES pos_variants(id) ON DELETE SET NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
    compare_at_cents INTEGER,
    product_name TEXT NOT NULL,
    variant_label TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_pos_online_order_items_order
  ON pos_online_order_items (order_id, sort_order, id);
CREATE INDEX IF NOT EXISTS idx_pos_online_order_items_variant
  ON pos_online_order_items (store_id, variant_id);

CREATE TABLE IF NOT EXISTS pos_online_order_events (
    id BIGSERIAL PRIMARY KEY,
    store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
    order_id BIGINT NOT NULL REFERENCES pos_online_orders(id) ON DELETE CASCADE,
    -- created | confirmed | packed | shipped | done | cancelled | expired |
    -- reserve_released | reserved | paid | sale_voided | ttn — checked in code.
    kind TEXT NOT NULL,
    staff_id BIGINT REFERENCES pos_staff(id) ON DELETE SET NULL,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pos_online_order_events_order
  ON pos_online_order_events (order_id, id);

-- What is held right now, per variant: parked carts (042) and live orders.
CREATE OR REPLACE VIEW pos_stock_reserved AS
  SELECT held.store_id,
         held.variant_id,
         SUM(held.quantity)::int AS reserved
  FROM (
    SELECT r.store_id, r.variant_id, r.quantity
    FROM pos_stock_reservations r
    JOIN pos_parked_carts c ON c.id = r.cart_id
    WHERE c.status = 'open' AND c.expires_at > NOW()
    UNION ALL
    SELECT i.store_id, i.variant_id, i.quantity
    FROM pos_online_order_items i
    JOIN pos_online_orders o ON o.id = i.order_id
    WHERE i.variant_id IS NOT NULL
      AND o.status IN ('new', 'confirmed', 'packed')
      AND o.sale_id IS NULL
      AND o.reserve_released_at IS NULL
      AND (o.reserved_until IS NULL OR o.reserved_until > NOW())
  ) held
  GROUP BY held.store_id, held.variant_id;

COMMENT ON TABLE pos_online_orders IS
  'Orders from a store''s website (track ІМ). Live, unsold, unreleased orders hold stock through pos_stock_reserved.';
