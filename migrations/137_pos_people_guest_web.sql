-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 137: a menu guest and the transport site's browser are one person
-- (TechDocs/POS_PEOPLE_SHARE.md, «Склейка»; src/pos/people-share/hop.ts).
--
--   pos_people_guest_web — one row per guest cookie (`ls_guest`), written when
--                          the browser comes back from malin.kiev.ua/hop.html
--                          with the transport site's anonymous id. The trip is
--                          made again about once a month, and `web_id` follows
--                          the id the browser has now; `created_at` stays the
--                          first trip's. The export sends that id as `webId`
--                          with the guest's events.

CREATE TABLE IF NOT EXISTS pos_people_guest_web (
    guest_id VARCHAR(64) PRIMARY KEY,
    web_id VARCHAR(64) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
