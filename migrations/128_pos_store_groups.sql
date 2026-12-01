-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 128_pos_store_groups.sql — several stores of one owner (TechDocs/POS_STORE_GROUPS.md, СК1).
--
--   pos_store_groups — stores the super admin joined because one owner runs
--     them. `plan` is only the operator's mark of the tariff (the owner's
--     decision Д4): nothing reads it to switch anything on or off, and it is
--     checked in code rather than by a CHECK, so a new mark needs no migration.
--
--   pos_people — a person of a group, the ONE holder of a password. In СК1
--     that is the group's owner (`is_group_owner`, at most one per group); the
--     staff of СК5 come later. The login is unique across every person, so a
--     login without a store code names one person.
--
--   pos_stores.store_group_id — membership as a column: a store is in at most
--     one group by construction, and a session's join reaches it at no cost.
--
--   pos_staff.person_id — a store's own row tied to its person. Every route,
--     journal and guard keeps working on that row's `staff_id`; only the
--     credentials move to the person. A tied row never keeps a password of its
--     own (`pos_staff_person_no_own_hash`): a reader that forgets the person
--     reads NULL and lets nobody in, instead of an old password that still
--     works. Taking a store out of the group copies the person's hash back.
--
-- No cascade reaches a person or a group: deleting one would leave a tied row
-- with no password at all, so every FK here is RESTRICT and the service unties
-- first.
--
-- Re-applied on every boot: tables, columns and indexes are IF NOT EXISTS, and
-- the CHECK is dropped and added again — this is the only file that defines it.

CREATE TABLE IF NOT EXISTS pos_store_groups (
  id         BIGSERIAL PRIMARY KEY,
  name       VARCHAR(120) NOT NULL,
  plan       VARCHAR(16),
  note       TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pos_people (
  id             BIGSERIAL PRIMARY KEY,
  store_group_id BIGINT NOT NULL REFERENCES pos_store_groups(id) ON DELETE RESTRICT,
  display_name   VARCHAR(80) NOT NULL,
  login          VARCHAR(120) NOT NULL,
  password_hash  TEXT NOT NULL,
  is_group_owner BOOLEAN NOT NULL DEFAULT FALSE,
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  -- Where a login without a store code lands: the store this person last
  -- entered, not the oldest of their rows.
  last_store_id  BIGINT REFERENCES pos_stores(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_people_login ON pos_people (lower(login));
CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_people_group_owner
  ON pos_people (store_group_id) WHERE is_group_owner;

ALTER TABLE pos_stores
  ADD COLUMN IF NOT EXISTS store_group_id BIGINT REFERENCES pos_store_groups(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_pos_stores_store_group
  ON pos_stores (store_group_id) WHERE store_group_id IS NOT NULL;

ALTER TABLE pos_staff
  ADD COLUMN IF NOT EXISTS person_id BIGINT REFERENCES pos_people(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_staff_store_person
  ON pos_staff (store_id, person_id) WHERE person_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_pos_staff_person
  ON pos_staff (person_id) WHERE person_id IS NOT NULL;

ALTER TABLE pos_staff DROP CONSTRAINT IF EXISTS pos_staff_person_no_own_hash;
ALTER TABLE pos_staff
  ADD CONSTRAINT pos_staff_person_no_own_hash CHECK (person_id IS NULL OR password_hash IS NULL);
