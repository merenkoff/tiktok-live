-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 135: a store's own domains for its online storefront (track ІМ, phase ІМ6,
-- decisions Д6/Д7/Д14 in TechDocs/POS_ONLINE_STORE.md).
--
-- Every store's storefront lives at `shop.the-live.shop/<code>`; a store may
-- also have domains of its own, written ONLY by the super admin (never by the
-- owner: a host here makes the storefront service answer for that address).
-- A host is stored as `normalizeHost` (src/pos/store-domains.service.ts)
-- leaves it — lower case, ASCII (an IDN in its xn-- form), no scheme, port,
-- path or trailing dot — and belongs to one store. At most one domain of a
-- store is PRIMARY: while it is, every page of the store, on the shared address
-- or on another of its domains, is sent there; without one each domain answers
-- for itself with the shared address as canonical, which is how a domain is
-- tried before DNS and the switch.
-- Additive only; re-runnable like every migration here.

CREATE TABLE IF NOT EXISTS pos_store_domains (
  id BIGSERIAL PRIMARY KEY,
  store_id BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  host TEXT NOT NULL,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT pos_store_domains_host_lower CHECK (host = LOWER(host) AND host <> '')
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_store_domains_host ON pos_store_domains (host);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_store_domains_primary ON pos_store_domains (store_id) WHERE is_primary;
CREATE INDEX IF NOT EXISTS idx_pos_store_domains_store ON pos_store_domains (store_id);
