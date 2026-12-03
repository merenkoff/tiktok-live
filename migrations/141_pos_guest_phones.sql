-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 141_pos_guest_phones.sql
-- A guest at a table leaves their phone in the QR menu so the waiter can put
-- their customer card on the bill (TechDocs/POS_QR_MENU.md, phase Q11;
-- TechDocs/POS_TABLES.md §3.2). The phone is an OFFER, not a link: nothing
-- reaches the bill, the sale or the customer list until a waiter taps
-- «Привʼязати» on their screen. A guest could type anybody's number; the
-- waiter sees whose card it is and decides.
--
-- Like a waiter call (068), an offer is a note about a moment: one live offer
-- per table, a time-to-live, cascading with its table and store. It belongs to
-- one VISIT: the table's bill closing ends it, so the next party at that table
-- neither sees it nor is offered on their bill (`settlePhones` in
-- guest-phones.service.ts works that out from `pos_bills.closed_at`). The
-- phone is personal data the guest gave for this visit only: `wipeGuestPhones`
-- DELETES the rows, phone and all, once they are two days old — nothing here
-- is a record to report on.
--
-- Re-runnable: the migration runner applies every file on every boot.

ALTER TABLE pos_stores
  -- Off until the owner switches it on — and says in the venue's rules that a
  -- guest's phone is used to find their customer card.
  ADD COLUMN IF NOT EXISTS public_menu_phone BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS pos_guest_phones (
    id BIGSERIAL PRIMARY KEY,
    store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
    table_id BIGINT NOT NULL REFERENCES pos_tables(id) ON DELETE CASCADE,
    -- Digits only, a Ukrainian local number widened to 380… (the form
    -- `pos_customers.phone` is matched against). Never empty: an old offer is
    -- deleted, not blanked.
    phone TEXT NOT NULL,
    -- 'pending' — waiting for a waiter; 'linked' — a waiter put a customer on
    -- the table's bill; 'dismissed' — «Не зараз»; 'expired' — nobody looked in
    -- time; 'cancelled' — the guest took it back.
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    handled_at TIMESTAMPTZ,
    handled_by BIGINT REFERENCES pos_staff(id) ON DELETE SET NULL,
    -- The card the waiter put on the bill — for as long as the row lives.
    customer_id BIGINT REFERENCES pos_customers(id) ON DELETE SET NULL
);

-- A database that made the table while `phone` was still nullable.
DELETE FROM pos_guest_phones WHERE phone IS NULL;
ALTER TABLE pos_guest_phones ALTER COLUMN phone SET NOT NULL;

ALTER TABLE pos_guest_phones DROP CONSTRAINT IF EXISTS pos_guest_phones_status_check;
ALTER TABLE pos_guest_phones ADD CONSTRAINT pos_guest_phones_status_check
  CHECK (status IN ('pending', 'linked', 'dismissed', 'expired', 'cancelled'));

-- One live offer per table: a second number from the same table replaces the
-- first (the guest corrected a digit, or a friend has the card), and two
-- phones sending at once make one row, without a lock.
CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_guest_phones_live
  ON pos_guest_phones (store_id, table_id)
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_pos_guest_phones_store
  ON pos_guest_phones (store_id, created_at DESC);

-- «Did a bill of this table close after the number was left?» is asked for
-- every live offer on every read; a table collects thousands of closed bills.
CREATE INDEX IF NOT EXISTS idx_pos_bills_table_closed
  ON pos_bills (store_id, table_id, closed_at)
  WHERE status <> 'open';

COMMENT ON COLUMN pos_stores.public_menu_phone IS
  'Guests at a table may leave their phone in the QR menu for the waiter to find their customer card. Off until the owner switches it on.';
COMMENT ON TABLE pos_guest_phones IS
  'A phone a guest left in the QR menu for the waiter to put their customer card on the bill (phase Q11). An offer, never a link by itself.';
