-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 129_pos_delivery_settings.sql — a store's own delivery accounts (track ДС, phase ДС1).
--
-- Until now the Nova Poshta key and the sender's name lived in plain text in the
-- LIVE side's `user_settings`, one row per TikTok account, reached from a store
-- only through `pos_stores.live_tiktok_username`. A store that sells online
-- without a broadcast had nowhere to keep one, and a broadcast and a website of
-- the same shop would have needed the same key typed twice.
--
-- One row per store and carrier:
--   secrets_encrypted — the AES-256-GCM envelope `src/pos/core/secrets.ts`
--     writes (AAD "<store>:delivery:<carrier>"); never leaves the server, the
--     wire carries only `secrets_set`.
--   sender — who sends the parcels, as the carrier's own references (for Nova
--     Poshta: the sender counterparty, the contact person, the city and the
--     warehouse it ships from) plus the words shown to the owner. Not secret.
--
-- No copy from `user_settings` here: only Node holds `POS_SECRETS_KEY`, so the
-- one-time move of an existing key is `copyLiveNovaPoshtaKeys()` at boot
-- (src/pos/delivery/settings.service.ts). `user_settings` is left as it is: the
-- broadcast falls back to it for a store with no row of its own.
--
-- `carrier` is checked in code (`DELIVERY_CARRIERS`), not by a CHECK, so the
-- next carrier needs no migration — the rule of `pos_stores.vertical`.

CREATE TABLE IF NOT EXISTS pos_delivery_settings (
    store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
    carrier TEXT NOT NULL,
    secrets_encrypted BYTEA,
    sender JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (store_id, carrier)
);

COMMENT ON TABLE pos_delivery_settings IS
  'A store''s delivery accounts (track ДС). Secrets are an AES-256-GCM envelope, AAD = "<store>:delivery:<carrier>".';
