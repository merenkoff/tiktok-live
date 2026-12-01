-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 126_pos_devices.sql
-- The tills a store really runs (TechDocs/POS_SUPER_ADMIN_V2.md, phase СА6):
-- one row per desktop till or tablet of a store, with the program's version,
-- the `@pos/platform` version it carries and when it was last seen.
--
-- A module release says which platform it needs (`min_host_platform`), and a
-- till below it does not load the module at all — the section just vanishes
-- from that till. Until this table the operator could only be warned in words
-- before a rollout; with it the rollout names the tills.
--
-- Two ways a row is written (`src/pos/devices.service.ts`):
--   * a till SAYS it (`POST /api/pos/devices/hello`) — `reported_at` and the
--     versions are set;
--   * a desktop built before that only sends its `X-POS-Device-ID` header, and
--     the server notes it was seen — the versions stay NULL, which the pages
--     read as «a program older than the one that reports».
--
-- `shell` and `os` are words the code checks, not CHECK constraints: a new
-- kind of till (a phone build) must not need a migration. The web cabinet is
-- not a device here — it is always the build the server hands out.
--
-- Nothing personal is kept: no address, no host name, no user agent — the
-- family of the operating system and who signed in last on that till.

CREATE TABLE IF NOT EXISTS pos_devices (
  id               BIGSERIAL PRIMARY KEY,
  store_id         BIGINT NOT NULL REFERENCES pos_stores(id) ON DELETE CASCADE,
  device_key       VARCHAR(64) NOT NULL,
  shell            VARCHAR(16) NOT NULL,
  app_version      VARCHAR(32),
  platform_version INTEGER,
  api_version      INTEGER,
  os               VARCHAR(16),
  -- When the till last SAID its versions; NULL while it was only seen.
  reported_at      TIMESTAMPTZ,
  first_seen_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_staff_id    BIGINT REFERENCES pos_staff(id) ON DELETE SET NULL,
  UNIQUE (store_id, device_key)
);

CREATE INDEX IF NOT EXISTS idx_pos_devices_last_seen ON pos_devices (last_seen_at);
