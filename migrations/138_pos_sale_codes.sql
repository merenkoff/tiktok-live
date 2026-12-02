-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 138: «коди продажу» name a SET of a product's variants (track ЕФ, phase ЕФ1,
-- TechDocs/POS_LIVE_DESK.md §5.1 and the owner's П1 of 2026-12-02).
--
-- On a broadcast the seller shows one model in one colour and says one code;
-- the size comes in the buyer's comment. A code is therefore not a variant's
-- column (as ІМ1's `pos_variants.sale_code` was) but a row: the product and a
-- `filter` — the attributes a variant must carry to be in the set:
--   {}                                   — the whole model;
--   {"color": "біла"}                    — the model in one colour (П1's default);
--   {"color": "біла", "size": "98-104"}  — one variant.
-- A variant is in the set when `attributes @> filter`.
--
-- The code is stored as `normalizeSaleCode` (src/pos/sale-code.ts) leaves it
-- and is unique among the store's LIVE rows: archiving a product archives its
-- codes (`archived_at`) and gives them back, restoring it takes them again or
-- is refused in words naming the code.
--
-- ІМ1's variant codes move here once: each becomes a one-variant row, and the
-- old column is emptied in the same block, so a re-run moves nothing and a
-- code the owner deleted here never comes back. The column stays (134 adds it
-- on every boot) and nothing writes it any more.
-- Additive; re-runnable like every migration here.

CREATE TABLE IF NOT EXISTS pos_sale_codes (
  id BIGSERIAL PRIMARY KEY,
  store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  product_id BIGINT NOT NULL REFERENCES pos_products(id) ON DELETE CASCADE,
  code VARCHAR(16) NOT NULL,
  filter JSONB NOT NULL DEFAULT '{}'::jsonb,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT pos_sale_codes_filter_object CHECK (jsonb_typeof(filter) = 'object')
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_sale_codes_store_code
  ON pos_sale_codes (store_id, code) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_pos_sale_codes_product ON pos_sale_codes (product_id);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_name = 'pos_variants' AND column_name = 'sale_code'
  ) THEN
    INSERT INTO pos_sale_codes (store_id, product_id, code, filter, archived_at)
    SELECT v.store_id, v.product_id, v.sale_code, v.attributes,
           CASE WHEN v.is_active THEN NULL ELSE NOW() END
      FROM pos_variants v
     WHERE v.sale_code IS NOT NULL
    ON CONFLICT DO NOTHING;
    UPDATE pos_variants SET sale_code = NULL WHERE sale_code IS NOT NULL;
  END IF;
END
$$;
