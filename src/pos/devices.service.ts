// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/devices.service.ts
//
// The registry of a store's tills (migration 126, TechDocs/POS_SUPER_ADMIN_V2.md
// СА6): which desktop tills and tablets a store really runs and on which
// version of the program. The operator's pages read it
// (`super-devices.service.ts`); a store's own session only ever WRITES here.
//
// A row comes two ways:
//   * `helloDevice` — the till says its versions (`POST /devices/hello`);
//   * `noteDeviceSeen` — a desktop built before it could say anything still
//     sends `X-POS-Device-ID` with every request, so the server notes that
//     till exists. Its versions stay unknown, and that is information too:
//     the program on it is older than the one that reports.
//
// Neither may ever be the reason a request fails or waits.

import { pool } from '../db.js';
import { logger } from '../logger.js';

/** The shells that are a device of the shop. The web cabinet is not: it is always the build the server hands out. */
export const DEVICE_SHELLS = ['cashier', 'tablet'] as const;
export type DeviceShell = (typeof DEVICE_SHELLS)[number];

export const DEVICE_OS = ['windows', 'macos', 'linux', 'android', 'ios', 'other'] as const;
export type DeviceOs = (typeof DEVICE_OS)[number];

/**
 * The platform a till that has never said its versions can be on, at most.
 * The first build that says them is made after `pos-v2.10.0` (platform 25),
 * so a silent desktop runs 2.10.0 or older. NEVER raise this with the
 * platform: it is a fact about the builds that cannot report, and they do not
 * change.
 */
export const SILENT_TILL_MAX_PLATFORM = 25;

/** A till not seen for this long is not counted as one the shop works on. */
export const DEVICE_ACTIVE_DAYS = 30;
/** …and after this long its row is deleted (a replaced computer, a cleared tablet). */
export const DEVICE_KEEP_DAYS = 180;
/** No store has this many tills; the cap is what a staff token cannot fill the table past. */
export const MAX_DEVICES_PER_STORE = 200;

const DEVICE_KEY_RE = /^[A-Za-z0-9-]{8,64}$/;
// At most 32 characters — the width of `pos_devices.app_version` (4+1+4+1+6 and a dash with 15).
const APP_VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,6}(-[0-9A-Za-z.-]{1,15})?$/;

export class DeviceHelloError extends Error {}

export function isDeviceShell(value: unknown): value is DeviceShell {
  return typeof value === 'string' && (DEVICE_SHELLS as readonly string[]).includes(value);
}

/** A device key as the header or the body carries it, or null. */
export function deviceKeyOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return DEVICE_KEY_RE.test(trimmed) ? trimmed : null;
}

function smallInt(value: unknown, max: number): number | null {
  const n = typeof value === 'string' && /^\d{1,6}$/.test(value.trim()) ? Number(value) : value;
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= max ? n : null;
}

export interface DeviceHello {
  device_key: string;
  shell: DeviceShell;
  app_version: string;
  platform_version: number;
  api_version: number | null;
  os: DeviceOs;
}

/**
 * What a till said about itself, checked. A wrong field refuses the whole
 * hello in words: half a row («tablet», version unknown) would read on the
 * operator's page as an old program, which it is not.
 */
export function parseHello(body: unknown): DeviceHello {
  const b = (body ?? {}) as Record<string, unknown>;
  const device_key = deviceKeyOf(b.device_key);
  if (!device_key) throw new DeviceHelloError('Ключ пристрою — 8–64 латинські літери, цифри або дефіс');
  if (!isDeviceShell(b.shell)) throw new DeviceHelloError('Оболонка — «cashier» або «tablet»');
  const app_version = typeof b.app_version === 'string' ? b.app_version.trim() : '';
  if (!APP_VERSION_RE.test(app_version)) throw new DeviceHelloError('Версія програми — три числа через крапку, як 2.10.1');
  const platform_version = smallInt(b.platform_version, 100_000);
  if (platform_version === null) throw new DeviceHelloError('Версія платформи — ціле число від 1');
  const os = typeof b.os === 'string' && (DEVICE_OS as readonly string[]).includes(b.os) ? (b.os as DeviceOs) : 'other';
  return { device_key, shell: b.shell, app_version, platform_version, api_version: smallInt(b.api_version, 100_000), os };
}

/** Past the cap the tills seen longest ago go: the newest rows are the ones the shop works on. */
async function evictBeyondCap(storeId: number): Promise<void> {
  await pool.query(
    `DELETE FROM pos_devices
      WHERE id IN (SELECT id FROM pos_devices WHERE store_id = $1
                    ORDER BY last_seen_at DESC, id DESC OFFSET $2)`,
    [storeId, MAX_DEVICES_PER_STORE]
  );
}

/** A till said its versions. */
export async function helloDevice(storeId: number, staffId: number, hello: DeviceHello): Promise<void> {
  const res = await pool.query(
    `INSERT INTO pos_devices
       (store_id, device_key, shell, app_version, platform_version, api_version, os, reported_at, last_staff_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), $8)
     ON CONFLICT (store_id, device_key) DO UPDATE
       SET shell = EXCLUDED.shell,
           app_version = EXCLUDED.app_version,
           platform_version = EXCLUDED.platform_version,
           api_version = COALESCE(EXCLUDED.api_version, pos_devices.api_version),
           os = EXCLUDED.os,
           reported_at = NOW(),
           last_seen_at = NOW(),
           last_staff_id = EXCLUDED.last_staff_id
     RETURNING (xmax = 0) AS inserted`,
    [storeId, hello.device_key, hello.shell, hello.app_version, hello.platform_version, hello.api_version, hello.os, staffId]
  );
  // A till that has said its versions need not be noted again for a while.
  seenAt.set(seenKey(storeId, hello.device_key), Date.now());
  if (res.rows[0]?.inserted) await evictBeyondCap(storeId);
}

// ── A desktop that was only seen ───────────────────────────────────────────

/** How often one till's «seen» is written: it sends a request every few seconds. */
const SEEN_EVERY_MS = 10 * 60_000;
const SEEN_MAP_CAP = 20_000;
const seenAt = new Map<string, number>();
const seenKey = (storeId: number, deviceKey: string) => `${storeId}:${deviceKey}`;

// Under vitest nothing is noted unless a test asks: every test request would
// otherwise leave a write racing the store's own teardown.
let tracking = !process.env.VITEST;
export function setDeviceTrackingForTests(on: boolean): void {
  tracking = on;
  seenAt.clear();
}

/**
 * A request came from a desktop till (`X-POS-Device-ID`). Written at most once
 * in ten minutes per till, in the background; never the versions — a header
 * says none — and never over a shell the till has said itself.
 */
export function noteDeviceSeen(storeId: number, staffId: number, deviceHeader: unknown, apiVersionHeader: unknown): void {
  if (!tracking) return;
  const deviceKey = deviceKeyOf(Array.isArray(deviceHeader) ? deviceHeader[0] : deviceHeader);
  if (!deviceKey) return;
  const key = seenKey(storeId, deviceKey);
  const now = Date.now();
  const last = seenAt.get(key);
  if (last !== undefined && now - last < SEEN_EVERY_MS) return;
  if (seenAt.size >= SEEN_MAP_CAP) seenAt.clear();
  seenAt.set(key, now);
  const apiVersion = smallInt(Array.isArray(apiVersionHeader) ? apiVersionHeader[0] : apiVersionHeader, 100_000);
  void writeSeen(storeId, staffId, deviceKey, apiVersion).catch((error) => {
    seenAt.delete(key);
    logger.warn('pos devices: could not note a till', { storeId, error: (error as Error).message });
  });
}

async function writeSeen(storeId: number, staffId: number, deviceKey: string, apiVersion: number | null): Promise<void> {
  const res = await pool.query(
    `INSERT INTO pos_devices (store_id, device_key, shell, api_version, last_staff_id)
     VALUES ($1, $2, 'cashier', $3, $4)
     ON CONFLICT (store_id, device_key) DO UPDATE
       SET last_seen_at = NOW(),
           last_staff_id = EXCLUDED.last_staff_id,
           api_version = COALESCE(EXCLUDED.api_version, pos_devices.api_version)
     RETURNING (xmax = 0) AS inserted`,
    [storeId, deviceKey, apiVersion, staffId]
  );
  if (res.rows[0]?.inserted) await evictBeyondCap(storeId);
}

/** Tills nobody has seen for half a year. Returns how many rows went. */
export async function pruneDevices(): Promise<number> {
  const res = await pool.query(
    `DELETE FROM pos_devices WHERE last_seen_at < NOW() - make_interval(days => $1)`,
    [DEVICE_KEEP_DAYS]
  );
  return res.rowCount ?? 0;
}
