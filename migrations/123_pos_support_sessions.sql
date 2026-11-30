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
-- began and ended, so the journal's rows of one visit can be told together.
--
-- Re-applied on every boot: everything is IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS pos_support_sessions (
  id BIGSERIAL PRIMARY KEY,
  store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  staff_id BIGINT NOT NULL REFERENCES pos_staff(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  -- «Завершити» in the support tab; NULL for a visit that simply ran out.
  ended_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_pos_support_sessions_store ON pos_support_sessions (store_id, id DESC);

ALTER TABLE pos_sessions
  ADD COLUMN IF NOT EXISTS support_session_id BIGINT REFERENCES pos_support_sessions(id) ON DELETE CASCADE;
