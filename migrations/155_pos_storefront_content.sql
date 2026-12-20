-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- Separate from texts: older online-store clients replace that whole object.
ALTER TABLE pos_online_store
  ADD COLUMN IF NOT EXISTS storefront JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(storefront) = 'object'),
  ADD COLUMN IF NOT EXISTS storefront_version INTEGER NOT NULL DEFAULT 0
    CHECK (storefront_version >= 0);
