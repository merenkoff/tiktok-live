-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 159: plata by mono beside LiqPay (track ОП, TechDocs/POS_ONLINE_PAYMENT_MONO.md).
--
--   pos_online_payments.page_url — the page the acquirer opened for this
--     attempt, for one that opens pages (mono); NULL for one the buyer's form is
--     signed for here (LiqPay), and for an attempt whose page was never opened.
--
-- What the two tables of 151 hold for mono:
--   pos_acquiring_settings.secrets_encrypted — { token };
--   pos_acquiring_settings.testing           — the owner's word, not the key's;
--   pos_online_payments.provider_payment_id  — the invoice's id, from the start;
--   pos_online_payments.public_key           — a fingerprint of the token.
--
-- One store's public offer named LiqPay, which refused that store. The sentence
-- is changed — ONCE, on the boot that adds the column, and only where it still
-- stands word for word, so whatever the owner writes afterwards stays. The
-- edition's date moves with it: an order is under the edition of its day.
-- Re-runnable.

DO $once$
DECLARE
  v_was CONSTANT TEXT := 'платіж приймає сервіс LiqPay (АТ КБ «ПриватБанк») на своїй захищеній сторінці.';
  v_now CONSTANT TEXT := 'платіж приймає сервіс plata by mono (АТ «УНІВЕРСАЛ БАНК») на своїй захищеній сторінці.';
  v_day CONSTANT DATE := (NOW() AT TIME ZONE 'Europe/Kyiv')::date;
  v_months CONSTANT TEXT[] := ARRAY['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня',
                                    'вересня', 'жовтня', 'листопада', 'грудня'];
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_name = 'pos_online_payments' AND column_name = 'page_url'
  ) THEN
    RETURN;
  END IF;

  ALTER TABLE pos_online_payments ADD COLUMN page_url TEXT;

  UPDATE pos_online_store o
     SET offer = regexp_replace(
           replace(o.offer, v_was, v_now),
           '^Редакція від \d{1,2} [а-яіїєґ]+ \d{4} року\.',
           'Редакція від ' || EXTRACT(DAY FROM v_day)::int || ' ' || v_months[EXTRACT(MONTH FROM v_day)::int]
             || ' ' || EXTRACT(YEAR FROM v_day)::int || ' року.'),
         updated_at = NOW()
    FROM pos_stores s
   WHERE s.id = o.store_id AND s.slug = 'evelin' AND strpos(o.offer, v_was) > 0;
END
$once$;
