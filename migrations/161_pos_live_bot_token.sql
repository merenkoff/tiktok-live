-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 161_pos_live_bot_token.sql — the shop's Telegram bot on the store (track ЕФ,
-- phase ЕФ9-Б, TechDocs/POS_LIVE_DESK.md §20, the owner's Е4 and Е9).
--
-- The bot's token lived in plain text in the LIVE side's `user_settings`, one
-- row per TikTok account, and the bot itself polled only while a broadcast's
-- session ran. Now the store keeps its own copy, encrypted, and the API keeps
-- the bot online between broadcasts (src/telegram/live-bots.ts).
--
-- One row per store:
--   secrets_encrypted — the AES-256-GCM envelope `src/pos/core/secrets.ts`
--     writes (AAD "<store>:live:bot", payload { token }); never leaves the
--     server, the wire carries only whether it is set.
--
-- No copy from `user_settings` here: only Node holds `POS_SECRETS_KEY`, so the
-- one-time move is `copyLiveBotTokens()` at boot (src/pos/live-bot-token.ts),
-- the way 130 moved the Nova Poshta key. `user_settings` is left as it is: a
-- store with no row of its own falls back to it.

CREATE TABLE IF NOT EXISTS pos_live_bot_tokens (
    store_id BIGINT PRIMARY KEY REFERENCES pos_stores(id) ON DELETE CASCADE,
    secrets_encrypted BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE pos_live_bot_tokens IS
  'A store''s own Telegram bot token for the broadcast desk (ЕФ9-Б). An AES-256-GCM envelope, AAD = "<store>:live:bot".';
