-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 150_pos_billing_group_prices.sql
-- The two paid extras the site prices since track СК (СК7,
-- TechDocs/POS_STORE_GROUPS.md §8а, decision Д24) join the operator's price
-- list: «Мережа магазинів» (`store-group`, a month per store of a group) and
-- «Віддалена кухня» (`remote-kitchen`, a month per point). The site's
-- `POS_ADDONS` (site/src/lib/productFacts.ts) prints the same figures — a test
-- holds the two equal.
--
-- Seeded ONCE, like 127's three: every file here is re-applied on every boot,
-- and a price the operator changed or a row the operator deleted must not come
-- back. `pos_billing_seeds` remembers which one-time seeds of the price list
-- have run; a row already there (the operator typed it before this file) is
-- left as it is.
--
-- The kitchen of a remote-kitchen pair runs the module too and pays nothing
-- for it: the ledger lists it as a connected paid module, and the operator puts
-- it on the kitchen's account at 0 ₴ («Інша ціна…»).

CREATE TABLE IF NOT EXISTS pos_billing_seeds (
  key        VARCHAR(64) PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $seed$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pos_billing_seeds WHERE key = '150_store_group_remote_kitchen') THEN
    INSERT INTO pos_billing_addon_prices (module_id, price_cents, period)
    VALUES ('store-group', 10000, 'month'), ('remote-kitchen', 30000, 'month')
    ON CONFLICT (module_id) DO NOTHING;
    INSERT INTO pos_billing_seeds (key) VALUES ('150_store_group_remote_kitchen');
  END IF;
END
$seed$;
