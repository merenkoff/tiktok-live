-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 139: claims and holds from a broadcast's comments (track ЕФ, phase ЕФ2,
-- TechDocs/POS_LIVE_DESK.md §5.2–5.4 and the owner's Ф13/П2/П6).
--
-- A store with a catalogue (live «коди продажу», 138) no longer keeps a
-- broadcast's reservations as free text in the LIVE schema: a comment that
-- names a code becomes a CLAIM against a variant, and a claim that holds
-- (`held`) takes the goods off sale through `pos_stock_reserved`, beside the
-- till's parked carts and the website's orders.
--
--   pos_live_settings   — the store's broadcast rules: how long a hold lasts
--                         after the broadcast ends (Ф13), the night pause
--                         (П6: 23:00–07:00 does not count), the queue's length.
--                         No row = the defaults.
--   pos_live_broadcasts — one row per broadcast of a store: when it began and
--                         ended. While `ended_at` is NULL a hold has no end;
--                         the end gives every hold of it `expires_at`.
--   pos_live_buyers     — a buyer as TikTok knows them: the permanent numeric
--                         user id (the handle may change), the last handle and
--                         name seen. Phone, customer and channel are filled by
--                         later phases (ЕФ5–ЕФ7).
--   pos_live_claims     — one comment, one thing (§4): held / waitlist /
--                         needs_size / unmatched / cancelled / expired / ordered.
--
-- Expiry is a predicate where it can be (042's rule): a hold stops holding the
-- minute `expires_at` passes, whether or not the cron that marks it `expired`
-- has run. A hold of a broadcast that is still live has no `expires_at`; the
-- 12-hour cap on a broadcast nobody ended is the cron's (it ends the broadcast
-- at its start + 12 h and dates the holds from there).
--
-- Every reference to a variant, a product, a buyer, an order or a staff member
-- is SET NULL — a claim is history and keeps the comment it came from — and no
-- CHECK names a reference, so a SET NULL mid-cascade cannot trip one. A
-- RESTRICT on `pos_variants` would also have to be cleared by every demo
-- migration that rebuilds its catalogue (pos.demo-rebuilds.test.ts).
--
-- `pos_stock_reserved` is re-created here AFTER 131, which re-creates it after
-- 042, on every boot: the three sources are summed.
-- Additive; re-runnable like every migration here.

CREATE TABLE IF NOT EXISTS pos_live_settings (
  store_id BIGINT PRIMARY KEY REFERENCES pos_stores(id) ON DELETE CASCADE,
  -- How long a hold lasts after the broadcast ends (Ф13; default 2 hours).
  hold_minutes INTEGER NOT NULL DEFAULT 120 CHECK (hold_minutes BETWEEN 15 AND 4320),
  -- П6: the night (23:00–07:00 on the store's clock) does not count.
  night_pause BOOLEAN NOT NULL DEFAULT TRUE,
  -- How many buyers may wait for one variant (§3.5).
  waitlist_limit INTEGER NOT NULL DEFAULT 10 CHECK (waitlist_limit BETWEEN 1 AND 50),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pos_live_broadcasts (
  id BIGSERIAL PRIMARY KEY,
  store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  -- The LIVE schema's `sessions.id`; no foreign key — that schema is outside
  -- the POS migrations.
  live_session_id BIGINT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ,
  -- Words the code checks: stream_end | stop | timeout.
  end_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_pos_live_broadcasts_store
  ON pos_live_broadcasts (store_id, started_at DESC);
-- One open broadcast per store at most.
CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_live_broadcasts_open
  ON pos_live_broadcasts (store_id) WHERE ended_at IS NULL;

CREATE TABLE IF NOT EXISTS pos_live_buyers (
  id BIGSERIAL PRIMARY KEY,
  store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  -- TikTok's permanent numeric user id, as text (it does not fit a JS number).
  tiktok_user_id TEXT NOT NULL,
  -- The handle (@…) and the display name, as last seen.
  handle TEXT,
  nickname TEXT,
  customer_id BIGINT REFERENCES pos_customers(id) ON DELETE SET NULL,
  phone TEXT,
  verified_at TIMESTAMPTZ,
  -- Hoarders (§3.7): a hold does not keep for this buyer — the first to pay takes it.
  first_paid BOOLEAN NOT NULL DEFAULT FALSE,
  -- A blocked buyer's comments hold nothing.
  blocked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (store_id, tiktok_user_id)
);

CREATE TABLE IF NOT EXISTS pos_live_claims (
  id BIGSERIAL PRIMARY KEY,
  store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  broadcast_id BIGINT REFERENCES pos_live_broadcasts(id) ON DELETE SET NULL,
  buyer_id BIGINT REFERENCES pos_live_buyers(id) ON DELETE SET NULL,
  -- The comment as it came (≤ 200 characters) and the code found in it.
  comment TEXT NOT NULL DEFAULT '',
  code TEXT,
  product_id BIGINT REFERENCES pos_products(id) ON DELETE SET NULL,
  variant_id BIGINT REFERENCES pos_variants(id) ON DELETE SET NULL,
  -- What is held (or waited for); `requested` what the comment asked.
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 10),
  requested INTEGER NOT NULL DEFAULT 1 CHECK (requested BETWEEN 1 AND 10),
  size_text TEXT,
  -- Words the code checks (src/pos/live-desk.service.ts), not a CHECK, so a
  -- new state needs no migration.
  status TEXT NOT NULL,
  -- Why: no_size | ambiguous | no_such_size | unknown_code | no_variants |
  -- waitlist_full | blocked | desk | expired …; `note` a mark (size_ignored).
  reason TEXT,
  note TEXT,
  -- comment | manual (the desk's «+»).
  source TEXT NOT NULL DEFAULT 'comment',
  expires_at TIMESTAMPTZ,
  online_order_id BIGINT REFERENCES pos_online_orders(id) ON DELETE SET NULL,
  created_by BIGINT REFERENCES pos_staff(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- When the claim last held (a waitlist claim promoted keeps its created_at).
  held_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_pos_live_claims_broadcast
  ON pos_live_claims (broadcast_id, id);
CREATE INDEX IF NOT EXISTS idx_pos_live_claims_live
  ON pos_live_claims (store_id, variant_id, status)
  WHERE status IN ('held', 'waitlist');
CREATE INDEX IF NOT EXISTS idx_pos_live_claims_expiry
  ON pos_live_claims (expires_at)
  WHERE status IN ('held', 'waitlist') AND expires_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_pos_live_claims_buyer
  ON pos_live_claims (buyer_id);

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
      AND l.variant_id IS NOT NULL
      AND (l.expires_at IS NULL OR l.expires_at > NOW())
  ) held
  GROUP BY held.store_id, held.variant_id;

COMMENT ON TABLE pos_live_claims IS
  'Claims from a broadcast''s comments (track ЕФ). A held claim holds stock through pos_stock_reserved until expires_at.';
