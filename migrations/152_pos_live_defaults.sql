-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 152: the broadcast's new defaults (track ЕФ, phase ЕФ9-А,
-- TechDocs/POS_LIVE_DESK.md §20, the owner's Е2 and Е3 of 2026-12-12).
--
--   pos_live_settings.frame_claims   — a «беру» without a code takes the
--                                      goods in the frame: ON by default.
--   pos_live_settings.hoarder_lapses — after 3 lapsed holds a buyer is
--                                      «лише після оплати»: 3 by default.
--
-- The owner asked for both «одразу», so the stores that already have a row
-- (saved while the old defaults stood) get them too — ONCE: the block runs
-- only while the column's default is still the old one, and the new default
-- is what stops it, so an owner who turns «беру» off afterwards keeps it off
-- on every later boot. Re-runnable.

DO $once$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_name = 'pos_live_settings' AND column_name = 'frame_claims'
       AND column_default ILIKE 'false%'
  ) THEN
    UPDATE pos_live_settings SET frame_claims = TRUE, updated_at = NOW() WHERE NOT frame_claims;
    ALTER TABLE pos_live_settings ALTER COLUMN frame_claims SET DEFAULT TRUE;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_name = 'pos_live_settings' AND column_name = 'hoarder_lapses'
       AND column_default = '0'
  ) THEN
    UPDATE pos_live_settings SET hoarder_lapses = 3, updated_at = NOW() WHERE hoarder_lapses = 0;
    ALTER TABLE pos_live_settings ALTER COLUMN hoarder_lapses SET DEFAULT 3;
  END IF;
END
$once$;
