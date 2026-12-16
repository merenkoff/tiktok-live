-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 153_pos_online_name.sql — a product's own name for the website (track ІМ).
--
-- The till's name is the sellers' word for the thing on the shelf: it is on the
-- tiles, the receipts, the price tags and the broadcast desk. A buyer on the
-- website may read another one — longer, written from the photo.
--
--   pos_products.online_name           — NULL: the website shows `name`.
--   pos_online_order_items.online_name — the name the buyer read when ordering,
--                                        a snapshot beside `product_name`, which
--                                        stays the till's: the shop packs the
--                                        parcel by the name on the shelf.
--                                        NULL: the two are one.
--
-- The description needs no second column: a shop's «Опис» is read by its
-- website alone (a café's by its QR menu), never by the till, a receipt or a
-- price tag. Nothing is filled in, so no website changes until an owner writes
-- a name here.

ALTER TABLE pos_products ADD COLUMN IF NOT EXISTS online_name TEXT;
ALTER TABLE pos_online_order_items ADD COLUMN IF NOT EXISTS online_name TEXT;
