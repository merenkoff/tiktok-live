-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- Version zero keeps the original single-photo behaviour. No data backfill:
-- in particular, restarting the API cannot resurrect a cleared gallery.
ALTER TABLE pos_products ADD COLUMN IF NOT EXISTS images_version INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS pos_products_store_product ON pos_products(store_id, id);

CREATE TABLE IF NOT EXISTS pos_product_images (
  store_id BIGINT NOT NULL,
  product_id BIGINT NOT NULL,
  position SMALLINT NOT NULL CHECK (position BETWEEN 0 AND 7),
  url TEXT NOT NULL CHECK (url <> ''),
  color TEXT,
  PRIMARY KEY (store_id, product_id, position),
  UNIQUE (store_id, product_id, url),
  FOREIGN KEY (store_id, product_id) REFERENCES pos_products(store_id, id) ON DELETE CASCADE
);

-- The volume is shared. A public URL is not proof of upload ownership.
CREATE TABLE IF NOT EXISTS pos_product_uploads (
  url TEXT PRIMARY KEY,
  store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS pos_product_uploads_store ON pos_product_uploads(store_id);
