-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 122_pos_super_audit.sql
-- The super admin's journal and the lock on its door
-- (TechDocs/POS_SUPER_ADMIN_V2.md, phase СА5).
--
-- The super admin changes any store's modules, opens stores, re-points
-- releases, links kitchens, edits the licence notice — and until now left a
-- line in the process log, which a deploy takes away. `pos_super_audit` is the
-- record that stays: one row per act that went through, with what it changed
-- (field, was, became), the reason where one was given, and where it came from.
--
--   store_ids  an act may touch many stores (a rollout); no foreign key — the
--              journal outlives a store that was removed.
--   changes    [{ field, from, to }], computed by the server from the state it
--              read before and after the write. Never a password, a key or a
--              guest's phone.
--   details    the request as it was sent, with every secret blotted out.
--   session    a fingerprint of the token the act was made with — which login
--              it belongs to. There is one password and no operator accounts
--              yet, so this and the address are all that says «who».
--
-- `pos_super_login_attempts` moves the wrong-password counter out of process
-- memory, where a deploy handed out fresh attempts, and keys it by the address
-- the request really came from rather than by the proxy's.
--
-- Nothing is seeded: every file is re-applied on every boot.

CREATE TABLE IF NOT EXISTS pos_super_audit (
  id         BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  action     VARCHAR(60) NOT NULL,
  store_ids  INTEGER[] NOT NULL DEFAULT '{}',
  module_id  VARCHAR(41),
  changes    JSONB NOT NULL DEFAULT '[]'::jsonb,
  details    JSONB,
  reason     TEXT,
  ip         VARCHAR(64),
  session    VARCHAR(16)
);

CREATE INDEX IF NOT EXISTS idx_pos_super_audit_created ON pos_super_audit (id DESC);
CREATE INDEX IF NOT EXISTS idx_pos_super_audit_stores ON pos_super_audit USING GIN (store_ids);
CREATE INDEX IF NOT EXISTS idx_pos_super_audit_module ON pos_super_audit (module_id, id DESC);

CREATE TABLE IF NOT EXISTS pos_super_login_attempts (
  ip             VARCHAR(64) PRIMARY KEY,
  failed_count   INTEGER NOT NULL DEFAULT 0,
  locked_until   TIMESTAMPTZ,
  last_failed_at TIMESTAMPTZ
);
