-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 134: a variant's «код продажу» (track ІМ, phase ІМ1, decisions Д4 and Д19 in
-- TechDocs/POS_ONLINE_STORE.md).
--
-- On a broadcast the seller shows a thing and says a short code; a buyer writes
-- it in a comment. The code names ONE variant (colour + size), so the size in
-- the comment becomes optional. It is the shop's own, typed by hand with a
-- «Наступний» suggestion read back from the codes already given out — never
-- minted.
--
-- Stored as `normalizeSaleCode` (src/pos/sale-code.ts) leaves it: upper case,
-- a Cyrillic letter that looks like a Latin one read as the Latin one (a buyer
-- types «а12» for the «A12» she heard), no spaces or dashes. Unique among a
-- store's ACTIVE variants only: an archived dress gives its code back for the
-- next season, and bringing it back while the code is taken is refused in words.
-- Additive only; re-runnable like every migration here.

ALTER TABLE pos_variants ADD COLUMN IF NOT EXISTS sale_code VARCHAR(16);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_variants_store_sale_code
  ON pos_variants (store_id, sale_code)
  WHERE sale_code IS NOT NULL AND is_active;
