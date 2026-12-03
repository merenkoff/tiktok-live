-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 140: what a store group's menu copy remembers (TechDocs/POS_STORE_GROUPS.md,
-- СК4). The owner of several stores takes cards from store A into the store
-- they are in, B; each row says «A's thing X became B's thing Y», so the same
-- copy run again UPDATES Y instead of making a second one. Phase СК6 (stock
-- transfers between the stores) reads the same variant map.
--
-- Four maps, one shape: `(source_id, target_store_id) → target_id`. The
-- source is A's row and the target B's, both of the SAME table; each side
-- cascades — a card deleted on either side (a demo's rebuild deletes its
-- catalogue) takes its map rows with it, never stops the delete, so no demo
-- migration needs to clear these first (pos.demo-rebuilds.test.ts reads
-- RESTRICT holders only). A target is mapped from at most one source per
-- source store: two of A's cards never both become one card of B.
-- Additive; re-runnable like every migration here.

CREATE TABLE IF NOT EXISTS pos_copy_products (
  source_id BIGINT NOT NULL REFERENCES pos_products(id) ON DELETE CASCADE,
  source_store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  target_store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  target_id BIGINT NOT NULL REFERENCES pos_products(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (source_id, target_store_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_copy_products_target
  ON pos_copy_products (target_id, source_store_id);

CREATE TABLE IF NOT EXISTS pos_copy_variants (
  source_id BIGINT NOT NULL REFERENCES pos_variants(id) ON DELETE CASCADE,
  source_store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  target_store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  target_id BIGINT NOT NULL REFERENCES pos_variants(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (source_id, target_store_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_copy_variants_target
  ON pos_copy_variants (target_id, source_store_id);

CREATE TABLE IF NOT EXISTS pos_copy_modifier_groups (
  source_id BIGINT NOT NULL REFERENCES pos_modifier_groups(id) ON DELETE CASCADE,
  source_store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  target_store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  target_id BIGINT NOT NULL REFERENCES pos_modifier_groups(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (source_id, target_store_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_copy_modifier_groups_target
  ON pos_copy_modifier_groups (target_id, source_store_id);

CREATE TABLE IF NOT EXISTS pos_copy_modifiers (
  source_id BIGINT NOT NULL REFERENCES pos_modifiers(id) ON DELETE CASCADE,
  source_store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  target_store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  target_id BIGINT NOT NULL REFERENCES pos_modifiers(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (source_id, target_store_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_copy_modifiers_target
  ON pos_copy_modifiers (target_id, source_store_id);

COMMENT ON TABLE pos_copy_products IS
  'Store group menu copy (СК4): store A''s card source_id became target_id in target_store_id; a re-run updates it.';
COMMENT ON TABLE pos_copy_variants IS
  'Store group menu copy (СК4): A''s variant → B''s variant; stock transfers (СК6) read it too.';
COMMENT ON TABLE pos_copy_modifier_groups IS
  'Store group menu copy (СК4): A''s modifier question → B''s.';
COMMENT ON TABLE pos_copy_modifiers IS
  'Store group menu copy (СК4): A''s modifier answer → B''s.';
