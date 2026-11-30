-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 121_pos_module_rollouts.sql
-- Rolling a module release out (TechDocs/POS_SUPER_ADMIN_V2.md, phase СА3-Б).
-- Migration 120 taught the server what a module is and which release is
-- current; moving the stores onto a release was still a form with an address,
-- and the server remembered nothing of it — so a bad bundle was undone store by
-- store, from the operator's memory of which version each one had.
--
--   pos_module_pins           «do not move this store's module»: a store kept
--                             on the version it runs, with the operator's
--                             reason. A table of its own, not a column of
--                             pos_stores — the reason is a note about a client
--                             and must never be one `SELECT s.*` away from that
--                             client's screen (the rule of 119).
--   pos_module_rollouts       one act of moving stores: a trial on a few, the
--                             release for everyone, or a rollback. The version
--                             and the address are a snapshot — a release may
--                             be deleted, the journal still says what was sent.
--   pos_module_rollout_stores each store an act touched, with the address it
--                             had before. That address is what «Відкотити»
--                             puts back, so a rollback is one button.
--
-- `pos_stores.module_remotes` stays what the tills read. Nothing is seeded:
-- every file is re-applied on every boot.

CREATE TABLE IF NOT EXISTS pos_module_pins (
  store_id   INTEGER NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  module_id  VARCHAR(41) NOT NULL,
  reason     TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (store_id, module_id)
);

CREATE TABLE IF NOT EXISTS pos_module_rollouts (
  id                  BIGSERIAL PRIMARY KEY,
  module_id           VARCHAR(41) NOT NULL,
  release_id          BIGINT REFERENCES pos_module_releases(id) ON DELETE SET NULL,
  version             VARCHAR(20) NOT NULL,
  url                 TEXT NOT NULL,
  kind                VARCHAR(10) NOT NULL,
  -- An «all» rollout makes its release the module's current one; the release
  -- that was current before is what a rollback makes current again.
  made_current        BOOLEAN NOT NULL DEFAULT FALSE,
  previous_release_id BIGINT REFERENCES pos_module_releases(id) ON DELETE SET NULL,
  reverted_at         TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE pos_module_rollouts DROP CONSTRAINT IF EXISTS pos_module_rollouts_kind_check;
ALTER TABLE pos_module_rollouts ADD CONSTRAINT pos_module_rollouts_kind_check
  CHECK (kind IN ('trial', 'all', 'rollback'));

CREATE INDEX IF NOT EXISTS idx_pos_module_rollouts_module ON pos_module_rollouts (module_id, id DESC);

CREATE TABLE IF NOT EXISTS pos_module_rollout_stores (
  rollout_id BIGINT NOT NULL REFERENCES pos_module_rollouts(id) ON DELETE CASCADE,
  store_id   INTEGER NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  from_url   TEXT,
  to_url     TEXT NOT NULL,
  outcome    VARCHAR(10) NOT NULL DEFAULT 'updated',
  error      TEXT,
  -- Settled by a rollback: put back, or found re-pointed or disconnected since.
  -- A store the rollback could not put back (a pin, a refusal) stays NULL, and
  -- so does its act's `reverted_at` — the next «Відкотити» tries it again.
  reverted_at TIMESTAMPTZ,
  PRIMARY KEY (rollout_id, store_id)
);
-- A database that ran an earlier draft of this file.
ALTER TABLE pos_module_rollout_stores ADD COLUMN IF NOT EXISTS reverted_at TIMESTAMPTZ;

ALTER TABLE pos_module_rollout_stores DROP CONSTRAINT IF EXISTS pos_module_rollout_stores_outcome_check;
ALTER TABLE pos_module_rollout_stores ADD CONSTRAINT pos_module_rollout_stores_outcome_check
  CHECK (outcome IN ('updated', 'failed'));
