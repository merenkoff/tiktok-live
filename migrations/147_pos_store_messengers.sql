-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 147_pos_store_messengers.sql
-- Two more lines of the store's public profile (059, 082): where buyers and
-- guests find the place in a messenger.
--
--   public_telegram — `https://t.me/<name>`, `https://t.me/+<invite>` or
--                     `https://t.me/joinchat/<invite>`;
--   public_viber    — `https://invite.viber.com/?g2=<invite>` (a community),
--                     `https://invite.viber.com/?g=<invite>` (a group) or
--                     `https://vb.me/<code>`.
--
-- The widths are `TELEGRAM_MAX_LENGTH` / `VIBER_MAX_LENGTH` in `profile.ts`,
-- which refuses a longer address in words; a test holds the two equal.
--
-- Unlike the handles of 082 these are addresses, because a group's invite has
-- no handle — but never as typed: `public-menu/profile.ts` reads what the owner
-- pasted and stores an address it built itself on one of those hosts, and
-- checks it again on the way out. The guest menu prints them in its row of
-- links, the online store's storefront in its footer.
--
-- Re-runnable: the runner applies every file on every boot.

ALTER TABLE pos_stores
  ADD COLUMN IF NOT EXISTS public_telegram VARCHAR(120),
  ADD COLUMN IF NOT EXISTS public_viber VARCHAR(260);
