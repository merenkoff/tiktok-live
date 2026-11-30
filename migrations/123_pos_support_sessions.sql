-- 123_pos_support_sessions.sql — «Увійти як власник» (TechDocs/POS_SUPER_ADMIN_V2.md, СА9).
--
-- A support session is an ordinary store session of the store's OWNER that the
-- super admin opened for itself: thirty minutes, with a reason, journalled.
-- `pos_sessions.support_session_id` is what tells it apart on every request
-- (`getAuthByToken`) — the session then writes only what `core/support.ts`
-- allows, and every write it makes is a row of `pos_super_audit`.
--
-- The reason is NOT here: it lives in the journal's row (`support.start`),
-- which a store's session can never read. This table holds only when a visit
-- began and ended, so the journal's rows of one visit can be told together,
-- and which super admin key gave it (`super_key_id`): a key derived from
-- `POS_SUPER_PASSWORD`, so rotating the password ends every visit at once.
--
-- Re-applied on every boot: everything is IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS pos_support_sessions (
  id BIGSERIAL PRIMARY KEY,
  store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  staff_id BIGINT NOT NULL REFERENCES pos_staff(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  -- «Завершити» in the support tab; NULL for a visit that simply ran out.
  ended_at TIMESTAMPTZ,
  -- `superKeyId()` when the visit began; a visit whose key is no longer the
  -- current one answers like an expired session. NULL = never valid.
  super_key_id TEXT
);

-- A database that ran this file before the key was added.
ALTER TABLE pos_support_sessions ADD COLUMN IF NOT EXISTS super_key_id TEXT;

CREATE INDEX IF NOT EXISTS idx_pos_support_sessions_store ON pos_support_sessions (store_id, id DESC);

ALTER TABLE pos_sessions
  ADD COLUMN IF NOT EXISTS support_session_id BIGINT REFERENCES pos_support_sessions(id) ON DELETE CASCADE;

-- The cascade above, and «Завершити», look sessions up by their visit.
CREATE INDEX IF NOT EXISTS idx_pos_sessions_support
  ON pos_sessions (support_session_id) WHERE support_session_id IS NOT NULL;

-- A PIN a visit gave (a new seller, a new PIN): logins with it are journalled
-- for a day after (`support.pin_login`), so a PIN set in a visit cannot become
-- an unrecorded way past what the visit itself may not do. A PIN the store's
-- own people set clears both.
ALTER TABLE pos_staff
  ADD COLUMN IF NOT EXISTS pin_support_session_id BIGINT REFERENCES pos_support_sessions(id) ON DELETE SET NULL;
ALTER TABLE pos_staff ADD COLUMN IF NOT EXISTS pin_support_set_at TIMESTAMPTZ;

-- Stock moved in a visit says so in the store's own history: the movement's
-- staff is the owner (the visit is the owner's session), so without this the
-- owner would read a receipt they never made under their own name.
ALTER TABLE pos_stock_movements
  ADD COLUMN IF NOT EXISTS support_session_id BIGINT REFERENCES pos_support_sessions(id) ON DELETE SET NULL;
