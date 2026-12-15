-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 152_pos_site_seller.sql — the seller of a sale the website made (track ОП,
-- phase ОП2-Б, decision ОП-Д12; TechDocs/POS_ONLINE_PAYMENT.md §15).
--
-- A card payment on the store's website becomes a sale with nobody at the
-- till, and `pos_sales.staff_id` is required (the cashier's name is printed on
-- the receipt). So each store that takes card payment gets ONE service row,
-- «Сайт», made the first time it is needed (`acquiring/payments.service.ts`):
--
--   service = 'website' — a row that is not a person. The CHECK keeps it so
--     whatever writes to it: no login, no password, no PIN, no person of a
--     store group, never active — so no way in, no session, nobody counts it.
--     «Співробітники», the super admin's card and the group's people leave it
--     out (`service IS NULL` in their reads), so the owner never sees or
--     switches it; «Продажі» and «Чеки» show its name beside the site's sales.
--
-- The column is free text with a CHECK of the one value, widened here (and
-- only here) if another kind of service row is ever needed.

ALTER TABLE pos_staff ADD COLUMN IF NOT EXISTS service TEXT;

ALTER TABLE pos_staff DROP CONSTRAINT IF EXISTS pos_staff_service_check;
ALTER TABLE pos_staff ADD CONSTRAINT pos_staff_service_check CHECK (
    service IS NULL
    OR (service = 'website'
        AND login IS NULL AND password_hash IS NULL AND pin_hash IS NULL
        AND person_id IS NULL AND is_active = FALSE)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_staff_store_service
    ON pos_staff (store_id, service) WHERE service IS NOT NULL;

COMMENT ON COLUMN pos_staff.service IS
  'A row that is not a person: ''website'' sells what the store''s website was paid for (track ОП, ОП-Д12).';

-- Two facts about an attempt the review of ОП2-Б asked for (§15.11):
--
--   public_key       — the acquirer key the checkout was made with. A store
--     that replaces its keys while a buyer is on LiqPay's page gets that
--     payment's notification signed with the OLD key: it cannot be trusted,
--     but the attempt is put on «Потребує уваги» (`keys_changed`) instead of
--     the money vanishing without a word.
--   receipt_tried_at — when `fiscalizePaidSales` last tried the sale's
--     receipt. The cron takes the longest-untried first, so a receipt the
--     ПРРО keeps refusing goes to the back of the queue and never starves
--     the ones behind it.
ALTER TABLE pos_online_payments ADD COLUMN IF NOT EXISTS public_key TEXT;
ALTER TABLE pos_online_payments ADD COLUMN IF NOT EXISTS receipt_tried_at TIMESTAMPTZ;
