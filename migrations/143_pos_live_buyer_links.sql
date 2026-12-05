-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 143_pos_live_buyer_links.sql — path (в) of the broadcast desk (track ЕФ,
-- phase ЕФ5, TechDocs/POS_LIVE_DESK.md §15): a buyer's personal link to their
-- broadcast cart on the storefront, `/<code>/l/<token>`.
--
--   - `link_token` is made the first time the desk asks for the buyer's link
--     and never changes (the message the seller sent last week still works);
--     random, 24 characters, unique where set. It names the buyer and nothing
--     else: the cart behind it is the buyer's held claims of that store now.
--   - `link_given_at` — when the desk last copied or shared the link;
--     `link_opened_at` — when the buyer's page last said it was opened (the
--     page's own script, so a messenger's link preview does not count).
--   - `pos_online_orders.live_buyer_id` — an order placed from that page
--     (`source = 'live'`), so the shop's order card can say whose broadcast
--     cart it was. SET NULL like every reference of 131.
--
-- Only adds columns and an index, so it is re-run on every boot unchanged.

ALTER TABLE pos_live_buyers ADD COLUMN IF NOT EXISTS link_token TEXT;
ALTER TABLE pos_live_buyers ADD COLUMN IF NOT EXISTS link_given_at TIMESTAMPTZ;
ALTER TABLE pos_live_buyers ADD COLUMN IF NOT EXISTS link_opened_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_live_buyers_link_token
  ON pos_live_buyers (link_token) WHERE link_token IS NOT NULL;

ALTER TABLE pos_online_orders ADD COLUMN IF NOT EXISTS live_buyer_id BIGINT
  REFERENCES pos_live_buyers(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_pos_online_orders_live_buyer
  ON pos_online_orders (live_buyer_id) WHERE live_buyer_id IS NOT NULL;
