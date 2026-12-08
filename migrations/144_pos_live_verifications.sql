-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 144_pos_live_verifications.sql — path (а) of the broadcast desk (track ЕФ,
-- phase ЕФ6, TechDocs/POS_LIVE_DESK.md §6.4, §7, §16): «Мої резерви з ефіру».
-- A buyer opens `/<code>/live` from the link in the shop's TikTok profile,
-- types their nick and phone, gets a four-digit code and writes it in the
-- broadcast's chat. The comment comes with TikTok's permanent user id, so the
-- server knows which buyer wrote it and gives the page that buyer's cart link
-- (ЕФ5's `link_token`).
--
--   - One row per attempt. `secret` is what the page holds (random, 24
--     characters) and the only thing it asks by; `code` is what goes into the
--     chat, unique among a store's PENDING rows only (a partial index), so the
--     four digits are reused once an attempt is over.
--   - `pending` → `verified` (a comment with the code, from the nick typed) or
--     `expired` (its quarter of an hour passed, or the same nick and phone
--     asked again). A code written from another nick only marks `mismatch_at`;
--     the attempt stays pending until it lapses.
--   - The buyer is SET NULL: an attempt is history. Rows older than a week are
--     deleted by the desk's cron.

CREATE TABLE IF NOT EXISTS pos_live_verifications (
  id BIGSERIAL PRIMARY KEY,
  store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  secret TEXT NOT NULL UNIQUE,
  -- The nick as the buyer typed it, folded (lower case, no @, no spaces).
  handle TEXT NOT NULL,
  phone TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'verified', 'expired')),
  buyer_id BIGINT REFERENCES pos_live_buyers(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ,
  -- The code was written in the chat, but from another nick than the one typed.
  mismatch_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_live_verifications_pending_code
  ON pos_live_verifications (store_id, code) WHERE state = 'pending';
CREATE INDEX IF NOT EXISTS idx_pos_live_verifications_created
  ON pos_live_verifications (created_at);
