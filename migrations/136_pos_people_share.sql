-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 136: a store's guests go to the people base of the transport project
-- (TechDocs/POS_PEOPLE_SHARE.md).
--
--   pos_stores.people_share     — the super admin's switch, per store; off by
--                                 default. Only the super admin writes it
--                                 (`PUT /super/stores/:id/people`), never the
--                                 owner's `PATCH /store`. It is switched on for a
--                                 place whose house rules tell the guest they
--                                 take part in its promotions.
--   pos_stores.people_share_at  — when it was last switched on. Customers, sales
--                                 and website orders older than that are never
--                                 sent: a guest's phone goes only from the day
--                                 the rules said so.
--   pos_stores.people_city      — the town for the people base, in Latin
--                                 (`Malyn`), as the transport project names it.
--   pos_menu_opens.guest_id,
--   pos_guest_orders.guest_id,
--   pos_guest_feedback.guest_id — the guest's own cookie (`ls_guest`), written
--                                 only for a store that shares. Before this
--                                 the menu journal was deliberately of page
--                                 opens, not of people (099); for any other
--                                 store it still is.
--   pos_people_share_cursors    — how far the sender has read each source, so
--                                 every row goes once.
--
-- «Шабля» (`shablya`) — the owner's idea — is switched on ONCE, on the boot that
-- adds the columns, the 082 way: a super admin who later switches it off does
-- not find it back on after the next deploy.
--
-- Additive only; re-runnable like every migration here.

DO $people$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND table_name = 'pos_stores'
       AND column_name = 'people_share'
  ) THEN
    ALTER TABLE pos_stores
      ADD COLUMN people_share BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN people_share_at TIMESTAMPTZ,
      ADD COLUMN people_city VARCHAR(40);

    -- EXECUTE, so the statement is planned after the columns exist.
    EXECUTE $u$
      UPDATE pos_stores
         SET people_share = TRUE,
             people_share_at = NOW(),
             people_city = 'Malyn'
       WHERE slug = 'shablya'
    $u$;
  END IF;
END
$people$;

ALTER TABLE pos_stores ADD COLUMN IF NOT EXISTS people_share BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE pos_stores ADD COLUMN IF NOT EXISTS people_share_at TIMESTAMPTZ;
ALTER TABLE pos_stores ADD COLUMN IF NOT EXISTS people_city VARCHAR(40);

ALTER TABLE pos_menu_opens ADD COLUMN IF NOT EXISTS guest_id VARCHAR(64);
ALTER TABLE pos_guest_orders ADD COLUMN IF NOT EXISTS guest_id VARCHAR(64);
ALTER TABLE pos_guest_feedback ADD COLUMN IF NOT EXISTS guest_id VARCHAR(64);

CREATE INDEX IF NOT EXISTS idx_pos_menu_opens_guest
  ON pos_menu_opens (id) WHERE guest_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_pos_guest_orders_guest
  ON pos_guest_orders (id) WHERE guest_id IS NOT NULL;

-- The sender reads feedback by id from its cursor, guest or not: a review
-- without the cookie still goes (its phone and words are what the owner wants).

CREATE TABLE IF NOT EXISTS pos_people_share_cursors (
    source TEXT PRIMARY KEY,
    last_id BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
