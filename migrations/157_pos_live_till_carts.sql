-- 157: the cart made at the till (track ЕФ, phase ЕФ10-А,
-- TechDocs/POS_LIVE_DESK.md §21).
--
-- A buyer's cart is no longer only what their broadcast comments held: the
-- shop puts goods aside for a buyer at the till («Відкласти для покупця»),
-- by phone or by TikTok nick, with the price the shop agreed with them
-- (Е22 — the broadcast sells below the tag), and sends the cart's link
-- through Viber. The same cart, the same link, the same order on the site.
--
--   pos_live_buyers
--     tiktok_user_id  — NULL for a buyer the till made without a nick: such a
--                       buyer has no TikTok identity yet (the UNIQUE index
--                       lets any number of NULLs through).
--     source          — tiktok | till: who first knew the buyer. Words the
--                       code checks, no CHECK.
--     display_name    — what the shop calls them («Оля, Малин»).
--     claimed_handle  — a nick the BUYER typed on the cart page (Е20),
--                       never checked: the desk offers to join them with the
--                       broadcast's buyer of that nick, and only the shop does.
--     merged_into_id  — this buyer was joined into another one; every reader
--                       follows it, and its old link still opens the cart.
--   pos_live_settings
--     till_hold_minutes — how long a cart from the till holds (Е21: 3 days),
--                         the night pause as for a broadcast.
--     nick_cart         — «Кошик за ніком» (Е19): the buyer finds their cart
--                         by nick alone, without a code in the chat.
--   pos_live_claims
--     price_cents     — the price of ONE unit for this buyer (Е22), NULL =
--                       the card's at the time of the order.
--     price_set_by/at — who typed it and when.
--   pos_live_cart_requests — one row per «Відкласти» request (client_uuid),
--                       so a press that got no answer and is pressed again
--                       puts nothing aside twice.
--   pos_live_nick_keys — what «Кошик за ніком» hands out: a key to the cart
--                       for a day, never the buyer's permanent link_token (a
--                       nick is public, and the link shows every later order).
--                       `phone` is the one the key was opened or ordered with;
--                       a cart tied to another phone no longer opens by it.

ALTER TABLE pos_live_buyers ALTER COLUMN tiktok_user_id DROP NOT NULL;
ALTER TABLE pos_live_buyers ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'tiktok';
ALTER TABLE pos_live_buyers ADD COLUMN IF NOT EXISTS display_name TEXT;
ALTER TABLE pos_live_buyers ADD COLUMN IF NOT EXISTS claimed_handle TEXT;
ALTER TABLE pos_live_buyers ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ;
ALTER TABLE pos_live_buyers ADD COLUMN IF NOT EXISTS merged_into_id BIGINT
  REFERENCES pos_live_buyers(id) ON DELETE SET NULL;
ALTER TABLE pos_live_buyers ADD COLUMN IF NOT EXISTS merged_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_pos_live_buyers_phone
  ON pos_live_buyers (store_id, phone) WHERE phone IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_pos_live_buyers_handle
  ON pos_live_buyers (store_id, lower(handle)) WHERE handle IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_pos_live_buyers_claimed_handle
  ON pos_live_buyers (store_id, lower(claimed_handle)) WHERE claimed_handle IS NOT NULL AND merged_into_id IS NULL;

ALTER TABLE pos_live_settings ADD COLUMN IF NOT EXISTS till_hold_minutes INTEGER NOT NULL DEFAULT 4320;
ALTER TABLE pos_live_settings ADD COLUMN IF NOT EXISTS nick_cart BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE pos_live_settings DROP CONSTRAINT IF EXISTS pos_live_settings_till_hold_check;
ALTER TABLE pos_live_settings ADD CONSTRAINT pos_live_settings_till_hold_check
  CHECK (till_hold_minutes BETWEEN 60 AND 10080);

ALTER TABLE pos_live_claims ADD COLUMN IF NOT EXISTS price_cents INTEGER;
ALTER TABLE pos_live_claims ADD COLUMN IF NOT EXISTS price_set_by BIGINT
  REFERENCES pos_staff(id) ON DELETE SET NULL;
ALTER TABLE pos_live_claims ADD COLUMN IF NOT EXISTS price_set_at TIMESTAMPTZ;
ALTER TABLE pos_live_claims DROP CONSTRAINT IF EXISTS pos_live_claims_price_check;
ALTER TABLE pos_live_claims ADD CONSTRAINT pos_live_claims_price_check
  CHECK (price_cents IS NULL OR price_cents >= 0);

CREATE TABLE IF NOT EXISTS pos_live_cart_requests (
  store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  client_uuid UUID NOT NULL,
  buyer_id BIGINT REFERENCES pos_live_buyers(id) ON DELETE SET NULL,
  -- What the first press answered, so a repeated one answers the same.
  result JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by BIGINT REFERENCES pos_staff(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (store_id, client_uuid)
);

CREATE TABLE IF NOT EXISTS pos_live_nick_keys (
  token TEXT PRIMARY KEY,
  store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  buyer_id BIGINT NOT NULL REFERENCES pos_live_buyers(id) ON DELETE CASCADE,
  phone TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pos_live_nick_keys_store ON pos_live_nick_keys (store_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_pos_live_nick_keys_buyer ON pos_live_nick_keys (buyer_id);
