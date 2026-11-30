// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/super-devices.service.ts
//
// The operator's view of the tills (TechDocs/POS_SUPER_ADMIN_V2.md, СА6): every
// desktop till and tablet the stores run (`devices.service.ts` writes them),
// each with what it CANNOT load — a module connected to its store whose
// release needs a newer `@pos/platform` than that till carries. Such a module
// does not fail on the till, it is simply not there, and nobody at the shop
// knows why; this is where the operator learns it before the shop calls.
//
// Read-only, and facts only: versions, when a till was seen, who signed in on
// it last. The judging is pure (`judgeDevice`, `fleetOf`, `deviceAttention`)
// so the rules are pinned without a database.

import { pool } from '../db.js';
import { DEVICE_ACTIVE_DAYS, SILENT_TILL_MAX_PLATFORM, isDeviceShell, type DeviceShell } from './devices.service.js';
import { versionFromUrl } from './module-catalog.service.js';
import { entryUrl } from './super.service.js';
import { isStoreStatus, type StoreStatus } from './super-health.js';
import type { ModuleRemoteEntry } from './core/modules.js';

/** A module a store runs, as far as a till's platform is concerned. */
export interface StoreModuleNeed {
  module_id: string;
  title: string;
  version: string;
  /** The `minHostPlatform` of the release the store points at. */
  needs: number;
}

export interface DeviceFacts {
  id: number;
  store_id: number;
  shell: DeviceShell;
  os: string | null;
  app_version: string | null;
  platform_version: number | null;
  api_version: number | null;
  /** When the till last said its versions; null — it was only ever seen. */
  reported_at: string | null;
  first_seen_at: string;
  last_seen_at: string;
  /** Who signed in on it last, by name. */
  last_staff: string | null;
}

export interface SuperDevice extends DeviceFacts {
  /** Seen within `DEVICE_ACTIVE_DAYS`: a till the shop works on. */
  active: boolean;
  /**
   * `silent` — a desktop that has never said its versions (a program older
   * than the one that reports); `behind` — its program is older than the
   * newest one seen on a till of its kind; `current` otherwise.
   */
  state: 'current' | 'behind' | 'silent';
  /** The modules of its store this till does not load. */
  blocked: StoreModuleNeed[];
}

export interface FleetStore {
  id: number;
  name: string;
  slug: string;
  status: StoreStatus;
}

export interface DeviceFleet {
  devices: SuperDevice[];
  /** The stores the devices belong to. */
  stores: FleetStore[];
  /** The newest program a till of each kind has reported. */
  newest: Partial<Record<DeviceShell, { app_version: string; platform_version: number }>>;
  /** A till that never reported is on this platform at most. */
  silent_max_platform: number;
  active_days: number;
}

/** `2.10.1` against `2.9.3`, numerically; a pre-release tail does not count. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => v.split('-')[0].split('.').map((n) => Number(n) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i += 1) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * What a till does not load. A till that said its platform is judged by it. A
 * desktop that never did runs a build made before tills could say anything, so
 * its platform is `SILENT_TILL_MAX_PLATFORM` AT MOST: a module that needs more
 * is certainly not on it, and about one that needs less nothing is claimed.
 */
export function blockedModules(
  device: Pick<DeviceFacts, 'shell' | 'platform_version'>,
  modules: readonly StoreModuleNeed[]
): StoreModuleNeed[] {
  const ceiling = device.platform_version ?? (device.shell === 'cashier' ? SILENT_TILL_MAX_PLATFORM : null);
  if (ceiling === null) return [];
  return modules.filter((m) => m.needs > ceiling);
}

export function fleetOf(
  facts: readonly DeviceFacts[],
  modulesByStore: ReadonlyMap<number, readonly StoreModuleNeed[]>,
  now: number = Date.now()
): Pick<DeviceFleet, 'devices' | 'newest'> {
  const activeSince = now - DEVICE_ACTIVE_DAYS * 86_400_000;
  const newest: DeviceFleet['newest'] = {};
  for (const d of facts) {
    if (!d.app_version || d.platform_version === null) continue;
    const top = newest[d.shell];
    if (!top || compareVersions(d.app_version, top.app_version) > 0) {
      newest[d.shell] = { app_version: d.app_version, platform_version: d.platform_version };
    }
  }
  const devices = facts.map((d): SuperDevice => {
    const top = newest[d.shell];
    const state: SuperDevice['state'] = !d.app_version
      ? 'silent'
      : top && compareVersions(d.app_version, top.app_version) < 0
        ? 'behind'
        : 'current';
    return {
      ...d,
      active: new Date(d.last_seen_at).getTime() >= activeSince,
      state,
      blocked: blockedModules(d, modulesByStore.get(d.store_id) ?? []),
    };
  });
  return { devices, newest };
}

const tills = (n: number) => (n === 1 ? '1 каса' : n >= 2 && n <= 4 ? `${n} каси` : `${n} кас`);

/**
 * The sentence for «Огляд», per store: tills the shop works on that do not
 * load a module the store runs. Tills not seen for a month are left out — a
 * computer in a cupboard is not an alarm.
 */
export function deviceAttention(devices: readonly SuperDevice[]): Map<number, string> {
  const byStore = new Map<number, { tills: number; titles: Set<string> }>();
  for (const d of devices) {
    if (!d.active || d.blocked.length === 0) continue;
    const entry = byStore.get(d.store_id) ?? { tills: 0, titles: new Set<string>() };
    entry.tills += 1;
    for (const m of d.blocked) entry.titles.add(m.title);
    byStore.set(d.store_id, entry);
  }
  const out = new Map<number, string>();
  for (const [storeId, entry] of byStore) {
    const names = [...entry.titles].map((t) => `«${t}»`).join(', ');
    const verb = entry.tills === 1 ? 'не завантажує' : 'не завантажують';
    out.set(storeId, `${tills(entry.tills)} ${verb} ${names} — потрібно оновити програму на касі`);
  }
  return out;
}

const iso = (value: unknown): string => new Date(value as string | Date).toISOString();

function mapFacts(row: Record<string, unknown>): DeviceFacts {
  return {
    id: Number(row.id),
    store_id: Number(row.store_id),
    // A word this build does not know reads as a desktop: the row still shows.
    shell: isDeviceShell(row.shell) ? row.shell : 'cashier',
    os: row.os == null ? null : String(row.os),
    app_version: row.app_version == null ? null : String(row.app_version),
    platform_version: row.platform_version == null ? null : Number(row.platform_version),
    api_version: row.api_version == null ? null : Number(row.api_version),
    reported_at: row.reported_at == null ? null : iso(row.reported_at),
    first_seen_at: iso(row.first_seen_at),
    last_seen_at: iso(row.last_seen_at),
    last_staff: row.last_staff == null ? null : String(row.last_staff),
  };
}

const FACTS_SQL = `
  SELECT d.id, d.store_id, d.shell, d.os, d.app_version, d.platform_version, d.api_version,
         d.reported_at, d.first_seen_at, d.last_seen_at, st.display_name AS last_staff
    FROM pos_devices d
    LEFT JOIN pos_staff st ON st.id = d.last_staff_id`;

/** What each of these stores' modules need of a till. */
async function modulesOfStores(storeIds: readonly number[]): Promise<{
  stores: FleetStore[];
  needs: Map<number, StoreModuleNeed[]>;
}> {
  if (storeIds.length === 0) return { stores: [], needs: new Map() };
  const [stores, releases, catalog] = await Promise.all([
    pool.query(
      `SELECT s.id, s.name, s.slug, s.module_remotes, COALESCE(card.status, 'live') AS status
         FROM pos_stores s
         LEFT JOIN pos_super_store_cards card ON card.store_id = s.id
        WHERE s.id = ANY($1::bigint[])
        ORDER BY s.name, s.id`,
      [storeIds]
    ),
    pool.query(`SELECT module_id, version, min_host_platform FROM pos_module_releases WHERE min_host_platform IS NOT NULL`),
    pool.query(`SELECT id, title FROM pos_module_catalog`),
  ]);
  const needOf = new Map<string, number>();
  for (const r of releases.rows) needOf.set(`${r.module_id}@${r.version}`, Number(r.min_host_platform));
  const titleOf = new Map<string, string>(catalog.rows.map((r) => [String(r.id), String(r.title)]));

  const needs = new Map<number, StoreModuleNeed[]>();
  const out: FleetStore[] = [];
  for (const row of stores.rows) {
    const id = Number(row.id);
    out.push({ id, name: String(row.name), slug: String(row.slug), status: isStoreStatus(row.status) ? row.status : 'live' });
    const remotes = (row.module_remotes ?? {}) as Record<string, string | ModuleRemoteEntry>;
    const list: StoreModuleNeed[] = [];
    for (const moduleId of Object.keys(remotes)) {
      const entry = remotes[moduleId];
      const url = entryUrl(entry);
      const version = url ? versionFromUrl(moduleId, url) : null;
      const need = version ? needOf.get(`${moduleId}@${version}`) : undefined;
      if (!version || need === undefined) continue;
      const own = typeof entry === 'object' && entry && typeof entry.title === 'string' ? entry.title : null;
      list.push({ module_id: moduleId, title: titleOf.get(moduleId) ?? own ?? moduleId, version, needs: need });
    }
    needs.set(id, list);
  }
  return { stores: out, needs };
}

/** Every till of every store. */
export async function getDeviceFleet(): Promise<DeviceFleet> {
  const rows = await pool.query(`${FACTS_SQL} ORDER BY d.store_id, d.last_seen_at DESC, d.id DESC`);
  const facts = rows.rows.map(mapFacts);
  const { stores, needs } = await modulesOfStores([...new Set(facts.map((d) => d.store_id))]);
  return {
    ...fleetOf(facts, needs),
    stores,
    silent_max_platform: SILENT_TILL_MAX_PLATFORM,
    active_days: DEVICE_ACTIVE_DAYS,
  };
}

/**
 * One store's tills, for its card. «Behind» is measured against the newest
 * program ANY store's till has reported, so it reads the same here and on the
 * fleet's page.
 */
export async function getStoreDevices(storeId: number): Promise<SuperDevice[]> {
  const fleet = await getDeviceFleet();
  return fleet.devices.filter((d) => d.store_id === storeId);
}

/** For «Огляд»: the stores whose working tills miss a module, each with its sentence. */
export async function getDeviceAttention(): Promise<Map<number, string>> {
  return deviceAttention((await getDeviceFleet()).devices);
}
