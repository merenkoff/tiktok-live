-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 127_pos_store_billing.sql
-- The operator's ledger of what a store pays for, and the one thing the
-- operator may say to a store about it (TechDocs/POS_SUPER_ADMIN_V2.md, СА8).
--
-- A LEDGER, kept by hand: the tariff a store is on with its price as it was
-- agreed, how many tills that includes, till when it is paid, the paid extras
-- (modules) on its account and every payment the operator wrote down. Nothing
-- here is read by a sale, a login or a module: a store that is overdue or over
-- its tariff keeps working exactly as it did (decision Д2). What the server
-- does by itself is only COUNT — «paid until» passed, more tills at work than
-- the tariff includes, a paid module connected that is not on the account —
-- so the operator sees it.
--
-- Five tables, and only the last is ever read by a store's session:
--   * `pos_billing_addon_prices` — the price list: which modules are paid
--     extras and what one costs today;
--   * `pos_store_billing`        — a store's account. No row = «облік не
--     ведеться»: nothing is measured for that store;
--   * `pos_store_billing_addons` — the extras on a store's account, each with
--     the price it was agreed at (the price list may change later);
--   * `pos_store_payments`       — payments, written by hand;
--   * `pos_store_notices`        — the operator's «натяк»: one line of text a
--     store's own screens show as a strip that cannot be closed. Its own table
--     for the reason `pos_super_store_cards` has one: the ledger holds the
--     operator's note about a client, and the session must not be one
--     `SELECT *` away from it. The session reads this table and nothing else
--     of the five.
--
-- No CHECK on `plan`, `period`, `method` or `audience`: they are words the code
-- checks, and a new tariff must not need a migration.

DO $prices$
BEGIN
  IF to_regclass('pos_billing_addon_prices') IS NULL THEN
    CREATE TABLE pos_billing_addon_prices (
      module_id   VARCHAR(64) PRIMARY KEY,
      price_cents INTEGER NOT NULL,
      -- 'month' — billed like the tariff; 'once' — a single payment.
      period      VARCHAR(8) NOT NULL DEFAULT 'month',
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- The extras the site prices (`POS_ADDONS` in site/src/lib/productFacts.ts),
    -- seeded ONCE on the boot that creates the table: every file here is
    -- re-applied on every boot, and a price the operator changed must not come
    -- back. «Роздача» (`pass`) also adds four devices to the tariff while it
    -- is on an account — that number lives in code (`ADDON_EXTRA_DEVICES`).
    INSERT INTO pos_billing_addon_prices (module_id, price_cents, period)
    VALUES ('tables', 15000, 'month'), ('debts', 40000, 'once'), ('pass', 10000, 'month');
  END IF;
END
$prices$;

CREATE TABLE IF NOT EXISTS pos_store_billing (
  store_id       BIGINT PRIMARY KEY REFERENCES pos_stores(id) ON DELETE CASCADE,
  plan           VARCHAR(24) NOT NULL DEFAULT 'launch',
  -- A month of the tariff as agreed with THIS store, in kopecks.
  price_cents    INTEGER NOT NULL DEFAULT 0,
  -- Desktop tills the tariff includes.
  tills_included INTEGER NOT NULL DEFAULT 4,
  -- The last paid day; NULL — no date is kept (a free tariff).
  paid_until     DATE,
  note           TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pos_store_billing_addons (
  store_id    BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  module_id   VARCHAR(64) NOT NULL,
  price_cents INTEGER NOT NULL,
  period      VARCHAR(8) NOT NULL DEFAULT 'month',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (store_id, module_id)
);

CREATE TABLE IF NOT EXISTS pos_store_payments (
  id                BIGSERIAL PRIMARY KEY,
  store_id          BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  amount_cents      INTEGER NOT NULL,
  paid_on           DATE NOT NULL,
  -- «Paid until» as this payment set it, and what it was before: deleting a
  -- mistyped payment puts the old day back only while the account still shows
  -- the day this payment gave it.
  paid_until        DATE,
  paid_until_before DATE,
  method            VARCHAR(16),
  note              VARCHAR(300),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pos_store_payments_store ON pos_store_payments (store_id, paid_on DESC, id DESC);

CREATE TABLE IF NOT EXISTS pos_store_notices (
  store_id   BIGINT PRIMARY KEY REFERENCES pos_stores(id) ON DELETE CASCADE,
  text       VARCHAR(300) NOT NULL,
  -- 'owner' — only the owner's sessions; 'staff' — everybody who signs in.
  audience   VARCHAR(8) NOT NULL DEFAULT 'owner',
  -- What the store was over when the notice was sent (`overdue`, `tills`,
  -- `addon:<module>`): a write that leaves none of them takes it back by
  -- itself. Empty — the operator's own word, which stays until taken back.
  issue_keys TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- A database that booted an earlier draft of this file has the table without it.
ALTER TABLE pos_store_notices ADD COLUMN IF NOT EXISTS issue_keys TEXT[] NOT NULL DEFAULT '{}';

COMMENT ON TABLE pos_store_billing IS
  'The operator''s ledger of a store''s tariff (СА8). Never read by a store session; never blocks anything.';
COMMENT ON TABLE pos_store_notices IS
  'The operator''s notice to a store: a strip of text its screens show. The ONLY billing table a store session reads.';
