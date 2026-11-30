-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 124_crm_lead_stores.sql — a lead becomes a store (TechDocs/CRM_LEADS.md, L4;
-- TechDocs/POS_SUPER_ADMIN_V2.md, СА7).
--
--   crm_lead_stores — which store a lead turned into. Keyed by the STORE: a
--     store came from at most one person, while one person may open several
--     shops (the same e-mail already may own several). It is the operator's
--     knowledge about a client, so it lives here and not on `pos_stores`,
--     where one `SELECT s.*` would hand it to that store's own session — the
--     rule of 119.
--
--   crm_leads.*_at — WHEN a lead first reached each status. The funnel counts
--     «reached at least this stage», and a status alone forgets the stages a
--     lead passed on the way: a client was contacted once, a lost lead may
--     have seen a demo. Stamped once, the first time (`updateLead`).
--
-- Re-applied on every boot: the columns and the table are IF NOT EXISTS, and
-- the one-time backfill sits inside the block that adds the first column.

CREATE TABLE IF NOT EXISTS crm_lead_stores (
  store_id  BIGINT PRIMARY KEY REFERENCES pos_stores(id) ON DELETE CASCADE,
  lead_id   BIGINT NOT NULL REFERENCES crm_leads(id) ON DELETE CASCADE,
  linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_crm_lead_stores_lead ON crm_lead_stores (lead_id);

DO $stamps$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = 'crm_leads' AND column_name = 'contacted_at'
  ) THEN
    ALTER TABLE crm_leads
      ADD COLUMN contacted_at TIMESTAMPTZ,
      ADD COLUMN demo_at      TIMESTAMPTZ,
      ADD COLUMN client_at    TIMESTAMPTZ,
      ADD COLUMN lost_at      TIMESTAMPTZ;
    -- Once: a lead already past «new» gets the one date we know for the status
    -- it is in — when its row last changed. The stages it passed before that
    -- are read from the status itself (`reached` in `src/crm/funnel.ts`).
    UPDATE crm_leads SET contacted_at = updated_at WHERE status = 'contacted';
    UPDATE crm_leads SET demo_at      = updated_at WHERE status = 'demo';
    UPDATE crm_leads SET client_at    = updated_at WHERE status = 'client';
    UPDATE crm_leads SET lost_at      = updated_at WHERE status = 'lost';
  END IF;
END
$stamps$;
