-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 129_pos_store_billing_launch.sql
-- The free launch as a flag on the account, not a tariff
-- (TechDocs/POS_SUPER_ADMIN_V2.md, decisions Д21–Д22 of 2026-12-01).
--
-- Until now «Період запуску» was a tariff of 0 ₴, so an account on it could
-- not say what the store pays once the launch is over, and its extras were
-- charged from the first day. Now the account carries the tariff the store
-- goes on to, and:
--   * `launch_free`  — it began with a free launch: while the launch runs
--                      nothing is charged, the extras included (Д22);
--   * `launch_until` — the launch's last free day; NULL — its end is not
--                      known yet. Once it passes, the paid time counts as
--                      having run to it;
--   * on an extra, `settled` / `settled_at` — a one-time extra taken during the
--     launch waits for the owner's decision on the paid tariff's day whether
--     to pay for it once (Д22): 'paid' or 'waived', written down by the
--     operator. NULL — not decided.
--
-- Re-runnable like every file here. The one-time change below runs only on
-- the boot that adds `launch_free` (the 080 pattern), so an account the
-- operator edits afterwards is never rewritten.

DO $launch$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_name = 'pos_store_billing' AND column_name = 'launch_free'
  ) THEN
    ALTER TABLE pos_store_billing ADD COLUMN launch_free BOOLEAN NOT NULL DEFAULT FALSE;

    -- An account on the old «Період запуску» becomes a free launch with no
    -- end date, on the tariff the site prints for after it: «Каса +
    -- Cashalot» where the store fiscalises through Cashalot, «Каса +
    -- Checkbox» otherwise — both 200 ₴ (`BILLING_PLANS`, pinned to the site
    -- by a test). A price the operator had typed on it stays.
    UPDATE pos_store_billing b
       SET launch_free = TRUE,
           plan = CASE
                    WHEN EXISTS (SELECT 1 FROM pos_fiscal_settings f WHERE f.store_id = b.store_id AND f.provider = 'cashalot')
                    THEN 'cashalot-prro'
                    ELSE 'external-prro'
                  END,
           price_cents = CASE WHEN b.price_cents > 0 THEN b.price_cents ELSE 20000 END,
           updated_at = NOW()
     WHERE b.plan = 'launch';
  END IF;
END
$launch$;

ALTER TABLE pos_store_billing ADD COLUMN IF NOT EXISTS launch_until DATE;
ALTER TABLE pos_store_billing ALTER COLUMN plan SET DEFAULT 'external-prro';

ALTER TABLE pos_store_billing_addons ADD COLUMN IF NOT EXISTS settled VARCHAR(8);
ALTER TABLE pos_store_billing_addons ADD COLUMN IF NOT EXISTS settled_at TIMESTAMPTZ;
