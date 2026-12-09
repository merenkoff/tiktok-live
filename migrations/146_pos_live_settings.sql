-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 146: the broadcast's settings (track ЕФ, phase ЕФ8,
-- TechDocs/POS_LIVE_DESK.md §18).
--
--   pos_live_settings  — beside the hold (139): which of the three ways to
--                        the cart the store offers (Ф16: the seller's link,
--                        «Мої резерви», the bot), whether a «беру» without a
--                        code takes the goods in the frame (П3, off by
--                        default), and after how many lapsed holds a buyer
--                        is marked «лише після оплати» by itself (0 = never).
--   pos_live_buyers    — when and how the mark was put (by the desk or by
--                        the rule) and when the desk last took it off;
--                        `first_paid` itself is 139's.
--   pos_live_claims    — `soft`: a claim of a buyer marked «лише після
--                        оплати». It is seen on the desk and in the cart but
--                        holds nothing — the goods go to whoever orders first.
--   pos_live_broadcasts — what the desk has in the frame, so the server can
--                        give a «беру» to it.
--
-- `pos_stock_reserved` is re-created AFTER 139 (which re-creates it on every
-- boot): a soft claim is left out. Additive; re-runnable.

ALTER TABLE pos_live_settings
  ADD COLUMN IF NOT EXISTS path_link BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS path_reserves BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS path_bot BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS frame_claims BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS hoarder_lapses INTEGER NOT NULL DEFAULT 0
    CHECK (hoarder_lapses BETWEEN 0 AND 10);

ALTER TABLE pos_live_buyers
  ADD COLUMN IF NOT EXISTS first_paid_at TIMESTAMPTZ,
  -- TRUE when the rule (`hoarder_lapses`) put the mark, not the desk.
  ADD COLUMN IF NOT EXISTS first_paid_auto BOOLEAN NOT NULL DEFAULT FALSE,
  -- When the desk last took the mark off («Знову тримати бронь»): the rule
  -- counts only holds that lapsed after it, so one more lapse does not undo
  -- the seller's decision.
  ADD COLUMN IF NOT EXISTS first_paid_cleared_at TIMESTAMPTZ;

ALTER TABLE pos_live_claims
  ADD COLUMN IF NOT EXISTS soft BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE pos_live_broadcasts
  ADD COLUMN IF NOT EXISTS frame_product_id BIGINT REFERENCES pos_products(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS frame_code TEXT,
  ADD COLUMN IF NOT EXISTS frame_at TIMESTAMPTZ;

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
    UNION ALL
    SELECT l.store_id, l.variant_id, l.quantity
    FROM pos_live_claims l
    WHERE l.status = 'held'
      AND NOT l.soft
      AND l.variant_id IS NOT NULL
      AND (l.expires_at IS NULL OR l.expires_at > NOW())
  ) held
  GROUP BY held.store_id, held.variant_id;
