-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 149_pos_stock_transfers.sql
-- Stock that physically leaves one store of a group for another (track СК,
-- СК6, TechDocs/POS_STORE_GROUPS.md): the kitchen sends the point five
-- kilograms of dough. One act in one step (Д14) — no «on the way», no
-- receiving with discrepancies.
--
-- A transfer is TWO posted stock documents, each in its own store and on its
-- own counter, «ПМ» in both (Д17): `transfer_out` in the sender, `transfer_in`
-- in the receiver, with movements of the reason `transfer` (the direction is
-- the sign). The types and the reason are widened where their CHECKs are
-- defined — 038 and 006 — because every boot re-adds them there, and a list
-- added here would be narrowed back by them on the next start.
--
-- This table ties the two documents together, and their reversal pair: a
-- transfer is reversed whole (`POST /store-group/transfers/:id/reverse`),
-- never one half — the generic reverse refuses a `transfer_*` document. Its
-- lines say which variant of the sender became which variant of the receiver
-- (the documents' own lines each name only their store's variant).
--
-- Every reference into a store's own rows cascades with that store or its
-- document, so deleting a store (tests) or a demo rebuild that deletes its
-- documents takes the transfer with it; a line never RESTRICTs a variant
-- (a variant with a document line cannot be deleted anyway).

CREATE TABLE IF NOT EXISTS pos_stock_transfers (
  id                BIGSERIAL PRIMARY KEY,
  -- The group the two stores were in at the time; kept when the group goes.
  store_group_id    BIGINT REFERENCES pos_store_groups(id) ON DELETE SET NULL,
  from_store_id     BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  to_store_id       BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  status            VARCHAR(16) NOT NULL DEFAULT 'posted',
  out_document_id   BIGINT REFERENCES pos_stock_documents(id) ON DELETE CASCADE,
  in_document_id    BIGINT REFERENCES pos_stock_documents(id) ON DELETE CASCADE,
  reversal_out_id   BIGINT REFERENCES pos_stock_documents(id) ON DELETE SET NULL,
  reversal_in_id    BIGINT REFERENCES pos_stock_documents(id) ON DELETE SET NULL,
  -- The request's own key: a replay answers the same transfer.
  client_uuid       UUID NOT NULL,
  note              VARCHAR(500),
  -- Who: the person (one owner of the group, Д15) and the name as it was.
  person_id         BIGINT REFERENCES pos_people(id) ON DELETE SET NULL,
  person_name       VARCHAR(80) NOT NULL DEFAULT '',
  reversed_person_id   BIGINT REFERENCES pos_people(id) ON DELETE SET NULL,
  reversed_person_name VARCHAR(80),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reversed_at       TIMESTAMPTZ,
  CONSTRAINT pos_stock_transfers_status_check CHECK (status IN ('posted', 'reversed')),
  CONSTRAINT pos_stock_transfers_two_stores CHECK (from_store_id <> to_store_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_stock_transfers_client_uuid
  ON pos_stock_transfers (client_uuid);
CREATE INDEX IF NOT EXISTS idx_pos_stock_transfers_from
  ON pos_stock_transfers (from_store_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pos_stock_transfers_to
  ON pos_stock_transfers (to_store_id, created_at DESC);

CREATE TABLE IF NOT EXISTS pos_stock_transfer_lines (
  id                BIGSERIAL PRIMARY KEY,
  transfer_id       BIGINT NOT NULL REFERENCES pos_stock_transfers(id) ON DELETE CASCADE,
  line_no           INTEGER NOT NULL,
  from_variant_id   BIGINT NOT NULL REFERENCES pos_variants(id) ON DELETE CASCADE,
  to_variant_id     BIGINT NOT NULL REFERENCES pos_variants(id) ON DELETE CASCADE,
  -- Whole base units (grams, millilitres, pieces), as every stock quantity.
  quantity          INTEGER NOT NULL,
  -- The sender's purchase price per base unit at the time, thousandths of a
  -- kopeck (cost.ts); NULL = the sender did not know it.
  unit_cost_milli   BIGINT,
  CONSTRAINT pos_stock_transfer_lines_quantity CHECK (quantity > 0),
  CONSTRAINT pos_stock_transfer_lines_cost CHECK (unit_cost_milli IS NULL OR unit_cost_milli >= 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_stock_transfer_lines_no
  ON pos_stock_transfer_lines (transfer_id, line_no);

COMMENT ON TABLE pos_stock_transfers IS
  'Store group stock transfer (СК6): a posted transfer_out in from_store and transfer_in in to_store, reversed together.';
COMMENT ON TABLE pos_stock_transfer_lines IS
  'Store group stock transfer (СК6): the sender''s variant, the receiver''s variant, the quantity and the cost carried.';
