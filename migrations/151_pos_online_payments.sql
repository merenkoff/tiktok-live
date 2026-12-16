-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 151_pos_online_payments.sql — card payment on the store's website (track ОП,
-- phase ОП2). The buyer pays on the acquirer's own page (LiqPay); we keep the
-- store's keys, every attempt to pay an order, and every message the acquirer
-- sent about one.
--
-- pos_acquiring_settings — one row per store:
--   secrets_encrypted — the AES-256-GCM envelope `src/pos/core/secrets.ts`
--     writes (AAD "<store>:acquiring:<provider>"), holding `public_key` and
--     `private_key`; never leaves the server, the wire says `secrets_set` and a
--     masked public key.
--   testing — NOT a switch anyone sets: the server writes it from the keys
--     (both `sandbox_…`), so test keys can never pass for real ones.
--   checked_at — the last time the keys were proved against the acquirer;
--     cleared when the keys change, and `enabled` needs it.
--   programs — the owner's note that the MCC was checked for the state child
--     payment cards: { mcc, mcc_checked_on, note }.
--   receipt_at — where the receipt of a card payment is made (ОП-Д19):
--     'payment' (the server, right after the payment) or 'handover' (the till,
--     when the order is handed over or shipped — the one way card payment runs
--     beside the ПРРО's offline mode).
--   test_token — with a test pair only: the secret of the test link. The
--     storefront offers card payment on test keys to whoever opens it, to
--     nobody else (ОП-Д18); new test keys get a new one, real keys none.
--
-- pos_online_payments — one attempt to pay one order. `ref` is the acquirer's
-- `order_id` and is unique across EVERY store: the notification names only it,
-- so it is how the store is found. Money is the order's, in kopecks; the
-- state is ours (`src/pos/acquiring/types.ts`), the acquirer's word beside it.
-- Everything points at orders and sales with SET NULL: an attempt is history.
--
-- pos_online_payment_events — every notification and status answer as it
-- came, WITHOUT the payer's personal fields (`src/pos/acquiring/personal.ts`),
-- and what we did with it. A notification whose signature failed is kept too
-- (store_id NULL when no store was found) and nothing is done for it.
--
-- `provider` is checked in code, not by a CHECK — the next acquirer needs no
-- migration (the rule of `pos_delivery_settings.carrier`).

CREATE TABLE IF NOT EXISTS pos_acquiring_settings (
    store_id BIGINT PRIMARY KEY REFERENCES pos_stores(id) ON DELETE CASCADE,
    provider TEXT NOT NULL DEFAULT 'liqpay',
    enabled BOOLEAN NOT NULL DEFAULT false,
    secrets_encrypted BYTEA,
    secrets_key_version SMALLINT,
    testing BOOLEAN NOT NULL DEFAULT false,
    checked_at TIMESTAMPTZ,
    programs JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by BIGINT REFERENCES pos_staff(id) ON DELETE SET NULL
);

-- Added beside the table rather than in it: a database that ran an earlier
-- draft of this file has the table without them.
ALTER TABLE pos_acquiring_settings
    ADD COLUMN IF NOT EXISTS receipt_at TEXT NOT NULL DEFAULT 'payment'
      CHECK (receipt_at IN ('payment', 'handover'));
ALTER TABLE pos_acquiring_settings ADD COLUMN IF NOT EXISTS test_token TEXT;

COMMENT ON TABLE pos_acquiring_settings IS
  'A store''s card acquirer (track ОП). Secrets are an AES-256-GCM envelope, AAD = "<store>:acquiring:<provider>".';

CREATE TABLE IF NOT EXISTS pos_online_payments (
    id BIGSERIAL PRIMARY KEY,
    store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
    order_id BIGINT REFERENCES pos_online_orders(id) ON DELETE SET NULL,
    provider TEXT NOT NULL,
    ref TEXT NOT NULL UNIQUE,
    client_uuid UUID NOT NULL,
    amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
    currency TEXT NOT NULL DEFAULT 'UAH',
    testing BOOLEAN NOT NULL,
    state TEXT NOT NULL DEFAULT 'created'
      CHECK (state IN ('created', 'pending', 'paid', 'failed', 'expired', 'reversed')),
    provider_status TEXT,
    provider_payment_id TEXT,
    decline TEXT,
    error_code TEXT,
    card_mask TEXT,
    pay_type TEXT,
    rrn TEXT,
    auth_code TEXT,
    expires_at TIMESTAMPTZ NOT NULL,
    paid_at TIMESTAMPTZ,
    sale_id BIGINT REFERENCES pos_sales(id) ON DELETE SET NULL,
    attention TEXT,
    attention_seen_at TIMESTAMPTZ,
    checked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (order_id, client_uuid)
);

COMMENT ON TABLE pos_online_payments IS
  'One attempt to pay an online order by card (track ОП). ref = the acquirer''s order_id, unique across stores.';

CREATE INDEX IF NOT EXISTS idx_pos_online_payments_open
    ON pos_online_payments (expires_at) WHERE state IN ('created', 'pending');
CREATE INDEX IF NOT EXISTS idx_pos_online_payments_order ON pos_online_payments (order_id);
CREATE INDEX IF NOT EXISTS idx_pos_online_payments_sale ON pos_online_payments (sale_id) WHERE sale_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS pos_online_payment_events (
    id BIGSERIAL PRIMARY KEY,
    payment_id BIGINT REFERENCES pos_online_payments(id) ON DELETE SET NULL,
    store_id BIGINT REFERENCES pos_stores(id) ON DELETE CASCADE,
    ref TEXT,
    source TEXT NOT NULL CHECK (source IN ('notify', 'status', 'checkout')),
    signature TEXT NOT NULL CHECK (signature IN ('ok', 'bad', 'none')),
    provider_status TEXT,
    data JSONB NOT NULL DEFAULT '{}'::jsonb,
    outcome TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE pos_online_payment_events IS
  'What the acquirer said about an attempt, without the payer''s personal fields, and what we did (track ОП).';

CREATE INDEX IF NOT EXISTS idx_pos_online_payment_events_payment
    ON pos_online_payment_events (payment_id, created_at);
