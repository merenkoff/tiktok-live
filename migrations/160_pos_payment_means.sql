-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 160: the means of payment a receipt names (track ОП, phase ОП3,
-- TechDocs/POS_ONLINE_PAYMENT.md §16).
--
--   pos_payments.means — row 19 of the fiscal receipt where `method` alone does
--     not say it: 'internet_acquiring' for a card the buyer paid with on the
--     store's website, whichever acquirer took it (plata by mono, LiqPay).
--     NULL — the means follows from `method`, as for every payment before.
--
-- `method` stays 'card', so takings by card, reports and refunds do not move.
-- A column and not a join to the attempt: a receipt says for ever what the tax
-- office was told, while an attempt may be detached from its sale. Only the
-- server writes it, beside the payment it puts on the sale itself.
-- Nothing to fill in: no real payment has been taken on a website yet.
-- Re-runnable.

ALTER TABLE pos_payments ADD COLUMN IF NOT EXISTS means TEXT;
ALTER TABLE pos_payments DROP CONSTRAINT IF EXISTS pos_payments_means_check;
ALTER TABLE pos_payments ADD CONSTRAINT pos_payments_means_check
  CHECK (means IS NULL OR (means = 'internet_acquiring' AND method = 'card'));

COMMENT ON COLUMN pos_payments.means IS 'Row 19 of the receipt when method does not say it: internet_acquiring = the buyer''s card on the website; NULL = follows from method';
