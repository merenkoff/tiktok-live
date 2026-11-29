-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 119_pos_super_store_cards.sql
-- What the operator of this deployment keeps about a store, and the store
-- itself never sees (TechDocs/POS_SUPER_ADMIN_V2.md, phase СА2): where the
-- store stands — a demo, a client being connected, a client that works, one on
-- pause, one that left — and the support's own contact and note.
--
-- Its own table and not three columns on `pos_stores`: that row is read by the
-- login, by `/me` and by the owner's settings, and a note written about a
-- client must not be one careless `SELECT s.*` away from that client's screen.
-- No row means «live» with no note, so nothing has to be back-filled for the
-- stores that exist.
--
-- The demo stores are marked ONCE, on the boot that creates the table: every
-- file here is re-applied on every boot, and an operator who later calls
-- `demo-suncity` a client must not find it a demo again after the next deploy.

DO $cards$
BEGIN
  IF to_regclass('pos_super_store_cards') IS NULL THEN
    CREATE TABLE pos_super_store_cards (
      store_id   BIGINT PRIMARY KEY REFERENCES pos_stores(id) ON DELETE CASCADE,
      status     VARCHAR(16) NOT NULL DEFAULT 'live',
      contact    VARCHAR(300),
      note       TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    INSERT INTO pos_super_store_cards (store_id, status)
    SELECT id, 'demo' FROM pos_stores
     WHERE slug = 'demo' OR slug LIKE 'demo-%' OR slug LIKE 'cash-demo-%';
  END IF;
END
$cards$;

ALTER TABLE pos_super_store_cards DROP CONSTRAINT IF EXISTS pos_super_store_cards_status_check;
ALTER TABLE pos_super_store_cards ADD CONSTRAINT pos_super_store_cards_status_check
  CHECK (status IN ('demo', 'onboarding', 'live', 'paused', 'left'));

COMMENT ON TABLE pos_super_store_cards IS
  'The super admin''s own card of a store: status, contact, note. Never read by a store session.';
COMMENT ON COLUMN pos_super_store_cards.status IS
  'demo | onboarding (being connected) | live | paused | left. No row = live.';
