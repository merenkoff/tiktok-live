// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Версії за магазинами»: which store runs which version of which module —
// read off the release addresses the stores already carry
// (TechDocs/POS_SUPER_ADMIN_V2.md, СА1).
//
// «Behind» is measured against the module's CURRENT release in the catalog
// (СА3-А) — the one the operator chose. For a module the catalog does not
// know, or on a server without a catalog, it falls back to the newest version
// ANY store runs: after a Module Release the operator moves one store, and
// every other one lights up as lagging.

import type { SuperStoreRow } from '../superApi';
import { remoteVersions } from './storeList';

/** Numeric compare of `1.10.0` against `1.9.3`; a pre-release sorts before its release. */
export function compareVersions(a: string, b: string): number {
  const split = (v: string) => {
    const [core, pre = ''] = v.split(/[-+]/, 2);
    return { nums: core.split('.').map((n) => Number.parseInt(n, 10) || 0), pre };
  };
  const x = split(a);
  const y = split(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i += 1) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d !== 0) return d;
  }
  if (x.pre === y.pre) return 0;
  if (x.pre === '') return 1;
  if (y.pre === '') return -1;
  return x.pre.localeCompare(y.pre);
}

export interface MatrixCell {
  version: string | null;
  url: string;
  /** A bare-URL entry: the store's own build of a bundled module. */
  own: boolean;
  /** Older than the newest version some other store already runs. */
  behind: boolean;
  /** The operator keeps the store on this version (СА3-Б) — kept back on purpose, so never `behind`. */
  pinned: boolean;
  pinReason: string | null;
}

export interface MatrixModule {
  id: string;
  title: string | null;
  /** The catalog's current release, else the newest version any store runs; null when neither is known. */
  latest: string | null;
  /** `latest` is the catalog's current release, not a guess from the stores. */
  fromCatalog: boolean;
  stores: number;
  behind: number;
  /** Stores pinned to their version — on an older release they are not counted in `behind`. */
  pinned: number;
}

export interface ModuleMatrix {
  modules: MatrixModule[];
  rows: Array<{ store: SuperStoreRow; cells: Record<string, MatrixCell | undefined> }>;
}

export function buildModuleMatrix(
  stores: readonly SuperStoreRow[],
  /** module id → the catalog's title and current version, where the catalog has them. */
  catalog: ReadonlyMap<string, { title: string; current: string | null }> = new Map()
): ModuleMatrix {
  const byModule = new Map<string, MatrixModule>();
  const rows = stores.map((store) => {
    const cells: Record<string, MatrixCell | undefined> = {};
    for (const r of remoteVersions(store)) {
      const pin = store.module_pins?.[r.id];
      cells[r.id] = { version: r.version, url: r.url, own: r.own, behind: false, pinned: Boolean(pin), pinReason: pin?.reason ?? null };
      const known = catalog.get(r.id);
      const mod =
        byModule.get(r.id) ??
        ({
          id: r.id,
          title: known?.title ?? null,
          latest: known?.current ?? null,
          fromCatalog: Boolean(known?.current),
          stores: 0,
          behind: 0,
          pinned: 0,
        } satisfies MatrixModule);
      mod.stores += 1;
      if (pin) mod.pinned += 1;
      if (!mod.title && r.title) mod.title = r.title;
      if (!mod.fromCatalog && r.version && (mod.latest === null || compareVersions(r.version, mod.latest) > 0)) mod.latest = r.version;
      byModule.set(r.id, mod);
    }
    return { store, cells };
  });

  for (const row of rows) {
    for (const [id, cell] of Object.entries(row.cells)) {
      const mod = byModule.get(id);
      if (!cell || !mod?.latest || !cell.version || cell.pinned) continue;
      if (compareVersions(cell.version, mod.latest) < 0) {
        cell.behind = true;
        mod.behind += 1;
      }
    }
  }

  const modules = [...byModule.values()].sort((a, b) => b.stores - a.stores || a.id.localeCompare(b.id));
  // Stores with no module sources at all add nothing to this table.
  return { modules, rows: rows.filter((r) => Object.keys(r.cells).length > 0) };
}
