-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 145: the broadcast's Telegram bot as the buyer's channel (track ЕФ, phase
-- ЕФ7, TechDocs/POS_LIVE_DESK.md §7 path (б), §17).
--
-- The buyer opens the shop's bot from the link in its TikTok profile, types
-- their TikTok nick and is given a four-digit code for the broadcast's chat —
-- ЕФ6's code (144), asked for by a Telegram chat instead of a phone. When the
-- code is written from that nick, the chat is tied to the buyer, and the bot
-- writes there by itself: the cart link, «тримаємо для вас», «річ
-- звільнилась», the summary when the broadcast ends and a reminder before the
-- hold runs out.
--
--   pos_live_verifications.telegram_chat_id — the chat that asked for the
--       code; a bot attempt has no phone (the site asks one with the order),
--       so `phone` may now be NULL, but never both.
--   pos_live_buyers.telegram_chat_id / telegram_linked_at — the chat the bot
--       writes to, one buyer per chat in a store; cleared when the buyer says
--       /stop or blocks the bot.
--   pos_live_claims.promoted_at — the claim waited and then held because the
--       goods came free (`promoteWaitlist`): the bot says «річ звільнилась».
--   pos_live_bot_notices — every message the bot is to send, keyed so it is
--       sent once: (store, kind, ref, chat). Written before the send, stamped
--       after it; a failed send is tried again a few times.
--
-- Additive; re-runnable like every migration here.

ALTER TABLE pos_live_verifications ADD COLUMN IF NOT EXISTS telegram_chat_id BIGINT;
ALTER TABLE pos_live_verifications ALTER COLUMN phone DROP NOT NULL;
ALTER TABLE pos_live_verifications DROP CONSTRAINT IF EXISTS pos_live_verifications_contact_check;
ALTER TABLE pos_live_verifications ADD CONSTRAINT pos_live_verifications_contact_check
  CHECK (phone IS NOT NULL OR telegram_chat_id IS NOT NULL);

ALTER TABLE pos_live_buyers ADD COLUMN IF NOT EXISTS telegram_chat_id BIGINT;
ALTER TABLE pos_live_buyers ADD COLUMN IF NOT EXISTS telegram_linked_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_live_buyers_telegram_chat
  ON pos_live_buyers (store_id, telegram_chat_id) WHERE telegram_chat_id IS NOT NULL;

ALTER TABLE pos_live_claims ADD COLUMN IF NOT EXISTS promoted_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS pos_live_bot_notices (
  id BIGSERIAL PRIMARY KEY,
  store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  buyer_id BIGINT REFERENCES pos_live_buyers(id) ON DELETE SET NULL,
  chat_id BIGINT NOT NULL,
  -- Words the code checks (src/pos/live-bot.service.ts): linked | mismatch |
  -- held | ended | reminder. `ref` is the verification, the claim or the
  -- broadcast the message is about.
  kind TEXT NOT NULL,
  ref BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 0,
  tried_at TIMESTAMPTZ,
  last_error TEXT,
  UNIQUE (store_id, kind, ref, chat_id)
);
CREATE INDEX IF NOT EXISTS idx_pos_live_bot_notices_unsent
  ON pos_live_bot_notices (created_at) WHERE sent_at IS NULL;
