-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 148_pos_people_staff.sql — one person working in several stores of a group
-- (TechDocs/POS_STORE_GROUPS.md, СК5).
--
--   pos_people.pin_hash — the person's PIN, the ONE that opens every store
--     where they have a row. Since 128 the password lived on the person; the
--     PIN now does too, so a tied row keeps neither (`pos_staff_person_no_own_pin`)
--     and a reader that forgets the person reads NULL and lets nobody in.
--
--   pos_people.login / password_hash — now NULL for a person who is not the
--     group's owner: a seller or a marketer signs in by PIN alone, as before.
--     `pos_people_credentials` holds the two kinds apart: the owner has both,
--     everyone else neither.
--
-- The owner's PIN, which 128 left on the store rows, moves to the person once:
-- the PIN of the row in the store the person last entered, else of their oldest
-- row that has one; every other tied row's PIN stops working. Such a PIN now
-- reaches stores where nobody checked it is free — PIN login refuses a PIN two
-- people of one store share when one of them is a person's
-- (`attemptPinLogin`), so a clash is a refusal in words, never a login as the
-- wrong person.
--
-- Re-applied on every boot: the ALTERs are idempotent, the move finds nothing
-- the second time, and both CHECKs are dropped and added again — this is the
-- only file that defines them.

ALTER TABLE pos_people ALTER COLUMN login DROP NOT NULL;
ALTER TABLE pos_people ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE pos_people ADD COLUMN IF NOT EXISTS pin_hash TEXT;

-- A row that stopped being a person's («Відʼєднати», its store leaving the
-- group) takes a copy of the person's PIN — a hash nobody can check is free in
-- that store. Until that PIN has once logged in as the only match, or the row
-- is given a new one, PIN login guards it exactly like a person's row: a clash
-- is a refusal in words, never a login as the older row.
ALTER TABLE pos_staff ADD COLUMN IF NOT EXISTS pin_unchecked BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE pos_people DROP CONSTRAINT IF EXISTS pos_people_credentials;
ALTER TABLE pos_people ADD CONSTRAINT pos_people_credentials CHECK (
  (is_group_owner AND login IS NOT NULL AND password_hash IS NOT NULL)
  OR (NOT is_group_owner AND login IS NULL AND password_hash IS NULL)
);

UPDATE pos_people p
   SET pin_hash = pick.pin_hash
  FROM (
    SELECT DISTINCT ON (st.person_id) st.person_id, st.pin_hash
      FROM pos_staff st
      JOIN pos_people pp ON pp.id = st.person_id
     WHERE st.pin_hash IS NOT NULL
     ORDER BY st.person_id, (st.store_id IS NOT DISTINCT FROM pp.last_store_id) DESC, st.id
  ) pick
 WHERE p.id = pick.person_id AND p.pin_hash IS NULL;

UPDATE pos_staff SET pin_hash = NULL WHERE person_id IS NOT NULL AND pin_hash IS NOT NULL;

ALTER TABLE pos_staff DROP CONSTRAINT IF EXISTS pos_staff_person_no_own_pin;
ALTER TABLE pos_staff
  ADD CONSTRAINT pos_staff_person_no_own_pin CHECK (person_id IS NULL OR pin_hash IS NULL);
