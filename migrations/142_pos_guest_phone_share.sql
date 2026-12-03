-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 142: the number a guest left at the table joins the guest's own record in
-- the people base (TechDocs/POS_PEOPLE_SHARE.md, «Номер гостя зі стола»;
-- src/pos/guest-phones.service.ts, src/pos/people-share/export.ts).
--
-- Until now the number reached the people base only as the till's customer
-- (`cust:<id>`, with the sale), a record of its own beside the anonymous
-- browser that opened the menu. Two columns tie them:
--
--   guest_id  — the `ls_guest` cookie of the browser that typed the number,
--               kept only for a store that shares its guests (migration 136).
--               A number typed over it by another phone takes that phone's
--               cookie, or none.
--   share_seq — the offer's place in the queue the export reads, given when a
--               waiter links the card (never for a number that was only
--               typed, put aside, taken back or left to lapse) and only to a
--               row with a `guest_id`. A row becomes «linked» long after it
--               was written, so the export cannot walk this table by `id`.
--
-- Rows still leave after two days (`wipeGuestPhones`); the export runs every
-- minute, so a linked number is sent long before that.

ALTER TABLE pos_guest_phones ADD COLUMN IF NOT EXISTS guest_id VARCHAR(64);
ALTER TABLE pos_guest_phones ADD COLUMN IF NOT EXISTS share_seq BIGINT;

CREATE SEQUENCE IF NOT EXISTS pos_guest_phone_share_seq;

CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_guest_phones_share_seq
    ON pos_guest_phones (share_seq) WHERE share_seq IS NOT NULL;
