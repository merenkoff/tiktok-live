// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/module-rollout.service.ts — rolling a module release out to the
// stores (TechDocs/POS_SUPER_ADMIN_V2.md, СА3-Б; migration 121).
//
// The catalog (СА3-А) knows which release is current; moving the stores onto a
// release was a form with an address, and the server kept no record of it. Here
// a rollout is an ACT with a journal:
//
//   trial     the release goes to the stores the operator names — a few, to see
//             it work on real tills. The module's current release stays.
//   all       every store that runs the module, except the pinned ones, the
//             ones on an address of their own and the ones already there; the
//             release becomes current, so a tick connects it from now on.
//   rollback  every store a rollout of that release moved gets back the address
//             it had before — which the journal kept — and the release that
//             was current before becomes current again.
//
// Nothing here ever runs by itself: a new release only registers (the owner's
// decision of 2026-11-29), and a rollout is always the operator's own step.
//
// `pos_stores.module_remotes` stays what the tills read, written one store at
// a time by the same function the bulk form uses (`setStoreModuleUrl`), so a
// rollout can store nothing that form could not. Two stores are two rows with
// no transaction over them — the report says which store moved and which did
// not, and the journal records exactly that.
//
// A PIN keeps a store's module on the version it runs: «everyone» passes it by,
// a trial that names it is told so, a rollback leaves it alone. The reason is
// the operator's note and lives in its own table (the rule of migration 119).

import { pool } from '../db.js';
import {
  compareVersions,
  getCatalogModule,
  ModuleCatalogError,
  setCurrentRelease,
  versionFromUrl,
  type CatalogModule,
  type ModuleRelease,
} from './module-catalog.service.js';
import { getStore, listStores, PINNED_REFUSAL, setStoreModuleUrl, type SuperStoreRow } from './super.service.js';

export type RolloutKind = 'trial' | 'all' | 'rollback';

/** Why a store was passed by. The words are the report's; the code is for the page. */
export type SkipReason = 'pinned' | 'own' | 'already' | 'absent' | 'changed';

export interface RolloutReport {
  updated: Array<{ id: number; slug: string; name: string; from_version: string | null; to_version: string | null }>;
  skipped: Array<{ id: number; slug: string; name: string; reason: SkipReason; text: string }>;
  failed: Array<{ id: number; slug: string; name: string; error: string }>;
}

export interface RolloutStore {
  store_id: number;
  name: string;
  slug: string;
  from_version: string | null;
  to_version: string | null;
  outcome: 'updated' | 'failed';
  error: string | null;
}

export interface Rollout {
  id: number;
  module_id: string;
  release_id: number | null;
  version: string;
  kind: RolloutKind;
  /** This act made its release the module's current one. */
  made_current: boolean;
  /** The release that was current before it, where it is still registered. */
  previous_version: string | null;
  reverted_at: string | null;
  created_at: string;
  stores: RolloutStore[];
}

const SKIP_TEXT: Record<SkipReason, string> = {
  pinned: PINNED_REFUSAL,
  own: 'своя адреса модуля — оновлюється вручну',
  already: 'уже на цій версії',
  absent: 'модуль не підключено',
  changed: 'адресу змінено після розкочування — лишається як є',
};

const TRIAL_MAX_STORES = 200;
const JOURNAL_LIMIT = 20;
const REASON_MAX = 300;

const urlOf = (entry: SuperStoreRow['module_remotes'][string] | undefined): string | null =>
  entry === undefined ? null : typeof entry === 'string' ? entry : entry.url;

const brief = (store: SuperStoreRow): { id: number; slug: string; name: string } => ({
  id: store.id,
  slug: store.slug,
  name: store.name,
});

async function moduleAndRelease(moduleId: string, releaseId: unknown): Promise<{ module: CatalogModule; release: ModuleRelease }> {
  const module = await getCatalogModule(moduleId);
  if (!module) throw new ModuleCatalogError('Модуля немає в каталозі', 404);
  if (typeof releaseId !== 'number' || !Number.isInteger(releaseId) || releaseId <= 0) {
    throw new ModuleCatalogError('release_id — номер релізу');
  }
  const release = module.releases.find((r) => r.id === releaseId);
  if (!release) throw new ModuleCatalogError('Такого релізу в цього модуля немає', 404);
  return { module, release };
}

interface Moved {
  store: SuperStoreRow;
  from: string | null;
  to: string;
  error: string | null;
}

/** Write one store and say how it went — a refusal is the store's own, never the whole act's. */
async function move(store: SuperStoreRow, moduleId: string, to: string): Promise<Moved> {
  const from = urlOf(store.module_remotes[moduleId]);
  try {
    await setStoreModuleUrl(store, moduleId, to);
    return { store, from, to, error: null };
  } catch (error) {
    return { store, from, to, error: error instanceof Error ? error.message : String(error) };
  }
}

function reportOf(moduleId: string, moved: readonly Moved[], skipped: RolloutReport['skipped']): RolloutReport {
  const report: RolloutReport = { updated: [], skipped, failed: [] };
  for (const m of moved) {
    if (m.error === null) {
      report.updated.push({
        ...brief(m.store),
        from_version: m.from ? versionFromUrl(moduleId, m.from) : null,
        to_version: versionFromUrl(moduleId, m.to),
      });
    } else {
      report.failed.push({ ...brief(m.store), error: m.error });
    }
  }
  return report;
}

async function writeRollout(params: {
  moduleId: string;
  release: Pick<ModuleRelease, 'id' | 'version' | 'url'>;
  kind: RolloutKind;
  madeCurrent: boolean;
  previousReleaseId: number | null;
  moved: readonly Moved[];
  /** Rollouts this act undoes — marked in the same transaction. */
  reverts?: readonly number[];
}): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const inserted = await client.query(
      `INSERT INTO pos_module_rollouts (module_id, release_id, version, url, kind, made_current, previous_release_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [
        params.moduleId,
        params.release.id,
        params.release.version,
        params.release.url,
        params.kind,
        params.madeCurrent,
        params.previousReleaseId,
      ]
    );
    const id = Number(inserted.rows[0].id);
    for (const m of params.moved) {
      await client.query(
        `INSERT INTO pos_module_rollout_stores (rollout_id, store_id, from_url, to_url, outcome, error)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (rollout_id, store_id) DO NOTHING`,
        [id, m.store.id, m.from, m.to, m.error === null ? 'updated' : 'failed', m.error]
      );
    }
    if (params.reverts?.length) {
      await client.query(`UPDATE pos_module_rollouts SET reverted_at = NOW() WHERE id = ANY($1::bigint[])`, [params.reverts]);
    }
    await client.query('COMMIT');
    return id;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export interface RollOutInput {
  release_id?: unknown;
  /** `stores` — a trial on the stores named; `all` — everyone who runs the module. */
  scope?: unknown;
  store_ids?: unknown;
  /** For `all`: the module's name, typed — one click must not move every till. */
  confirm?: unknown;
}

export interface RollOutResult {
  /** Null when nothing was attempted — a trial whose every store was passed by. */
  rollout: Rollout | null;
  report: RolloutReport;
  module: CatalogModule;
}

export async function rollOut(moduleId: string, input: RollOutInput): Promise<RollOutResult> {
  const { module, release } = await moduleAndRelease(moduleId, input.release_id);
  if (input.scope !== 'stores' && input.scope !== 'all') {
    throw new ModuleCatalogError('scope — «stores» (на пробу) або «all» (на всіх)');
  }
  const all = await listStores();
  const skipped: RolloutReport['skipped'] = [];
  const skip = (store: SuperStoreRow, reason: SkipReason) => skipped.push({ ...brief(store), reason, text: SKIP_TEXT[reason] });
  const targets: SuperStoreRow[] = [];

  if (input.scope === 'stores') {
    const ids = input.store_ids;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > TRIAL_MAX_STORES || !ids.every((id) => Number.isInteger(id) && id > 0)) {
      throw new ModuleCatalogError('Назвіть магазини для проби');
    }
    const wanted = new Set(ids as number[]);
    for (const store of all.filter((s) => wanted.has(s.id))) {
      const current = urlOf(store.module_remotes[moduleId]);
      if (current === null) skip(store, 'absent');
      else if (store.module_pins[moduleId]) skip(store, 'pinned');
      else if (current === release.url) skip(store, 'already');
      else targets.push(store);
    }
  } else {
    const typed = typeof input.confirm === 'string' ? input.confirm.trim().toLowerCase() : '';
    if (typed !== module.title.trim().toLowerCase()) {
      throw new ModuleCatalogError(`Щоб розкотити на всіх, введіть назву модуля: «${module.title}»`);
    }
    for (const store of all) {
      const current = urlOf(store.module_remotes[moduleId]);
      if (current === null) continue;
      const version = versionFromUrl(moduleId, current);
      if (store.module_pins[moduleId]) skip(store, 'pinned');
      else if (current === release.url || (version !== null && compareVersions(version, release.version) === 0)) skip(store, 'already');
      // An address that names no version of this module is somebody's own
      // build — a developer's localhost, a bare-URL override. «Everyone» is
      // the stores that follow releases.
      else if (version === null) skip(store, 'own');
      else targets.push(store);
    }
  }

  const moved: Moved[] = [];
  for (const store of targets) moved.push(await move(store, moduleId, release.url));
  const report = reportOf(moduleId, moved, skipped);

  if (input.scope === 'stores' && moved.length === 0) {
    return { rollout: null, report, module };
  }

  // «For everyone» also decides what a tick connects from now on — unless not
  // one store took the release, when making it current would only spread it.
  const nobodyTookIt = report.updated.length === 0 && report.failed.length > 0;
  const makeCurrent = input.scope === 'all' && !nobodyTookIt && module.current?.id !== release.id;
  if (makeCurrent) await setCurrentRelease(moduleId, release.id);

  const id = await writeRollout({
    moduleId,
    release,
    kind: input.scope === 'all' ? 'all' : 'trial',
    madeCurrent: makeCurrent,
    previousReleaseId: makeCurrent ? (module.current?.id ?? null) : null,
    moved,
  });
  return { rollout: await rolloutById(id), report, module: await freshModule(moduleId) };
}

export interface RevertResult {
  /** The journal row of the rollback; null when there was nothing to undo. */
  rollout: Rollout | null;
  report: RolloutReport;
  /** The version that is current again, when the rollback moved it back. */
  current_restored: string | null;
  module: CatalogModule;
}

/**
 * «Відкотити»: undo every rollout of one release that has not been undone.
 *
 * A store gets back the address it had before ONLY while it still carries the
 * address the rollout gave it — one an operator has re-pointed since is left
 * and named, as a markdown campaign leaves a price somebody retyped. That is
 * also what makes a second call do nothing.
 */
export async function revertRelease(moduleId: string, input: { release_id?: unknown }): Promise<RevertResult> {
  const { module, release } = await moduleAndRelease(moduleId, input.release_id);
  const acts = await pool.query(
    `SELECT id, made_current, previous_release_id
       FROM pos_module_rollouts
      WHERE module_id = $1 AND release_id = $2 AND kind IN ('trial', 'all') AND reverted_at IS NULL
      ORDER BY id DESC`,
    [moduleId, release.id]
  );
  const empty: RolloutReport = { updated: [], skipped: [], failed: [] };
  if (acts.rows.length === 0) return { rollout: null, report: empty, current_restored: null, module };

  const actIds = acts.rows.map((r) => Number(r.id));
  const touched = await pool.query(
    `SELECT rs.store_id, rs.from_url, rs.to_url
       FROM pos_module_rollout_stores rs
      WHERE rs.rollout_id = ANY($1::bigint[]) AND rs.outcome = 'updated'
      ORDER BY rs.rollout_id DESC`,
    [actIds]
  );
  const stores = new Map((await listStores()).map((s) => [s.id, s]));
  const skipped: RolloutReport['skipped'] = [];
  const moved: Moved[] = [];
  // Newest act first: a store two acts moved is put back once, by the later.
  const seen = new Set<number>();
  for (const row of touched.rows) {
    const store = stores.get(Number(row.store_id));
    if (!store || seen.has(store.id)) continue;
    seen.add(store.id);
    const skip = (reason: SkipReason) => skipped.push({ ...brief(store), reason, text: SKIP_TEXT[reason] });
    const current = urlOf(store.module_remotes[moduleId]);
    const back = (row.from_url as string | null) ?? null;
    if (current === null) skip('absent');
    else if (store.module_pins[moduleId]) skip('pinned');
    else if (current !== String(row.to_url) || back === null) skip('changed');
    else moved.push(await move(store, moduleId, back));
  }

  // The release goes back to being a registered one — if an act of its made it
  // current and nobody has chosen another since.
  let restored: string | null = null;
  const made = acts.rows.find((r) => r.made_current === true);
  if (made && module.current?.id === release.id && made.previous_release_id != null) {
    const previous = module.releases.find((r) => r.id === Number(made.previous_release_id));
    if (previous) {
      await setCurrentRelease(moduleId, previous.id);
      restored = previous.version;
    }
  }

  const id = await writeRollout({
    moduleId,
    release,
    kind: 'rollback',
    madeCurrent: false,
    previousReleaseId: null,
    moved,
    reverts: actIds,
  });
  return {
    rollout: await rolloutById(id),
    report: reportOf(moduleId, moved, skipped),
    current_restored: restored,
    module: await freshModule(moduleId),
  };
}

async function freshModule(moduleId: string): Promise<CatalogModule> {
  const module = await getCatalogModule(moduleId);
  if (!module) throw new ModuleCatalogError('Модуля немає в каталозі', 404);
  return module;
}

// ── The journal ────────────────────────────────────────────────────────────

const iso = (value: unknown): string | null => (value ? new Date(value as string | Date).toISOString() : null);

async function readRollouts(where: string, params: unknown[]): Promise<Rollout[]> {
  const acts = await pool.query(
    `SELECT r.*, prev.version AS previous_version
       FROM pos_module_rollouts r
       LEFT JOIN pos_module_releases prev ON prev.id = r.previous_release_id
      WHERE ${where}
      ORDER BY r.id DESC
      LIMIT ${JOURNAL_LIMIT}`,
    params
  );
  if (acts.rows.length === 0) return [];
  const rows = await pool.query(
    `SELECT rs.rollout_id, rs.store_id, rs.from_url, rs.to_url, rs.outcome, rs.error, s.name, s.slug
       FROM pos_module_rollout_stores rs
       JOIN pos_stores s ON s.id = rs.store_id
      WHERE rs.rollout_id = ANY($1::bigint[])
      ORDER BY s.name, s.id`,
    [acts.rows.map((r) => Number(r.id))]
  );
  const byAct = new Map<number, RolloutStore[]>();
  for (const row of rows.rows) {
    const act = acts.rows.find((a) => Number(a.id) === Number(row.rollout_id));
    const moduleId = String(act?.module_id ?? '');
    const list = byAct.get(Number(row.rollout_id)) ?? [];
    list.push({
      store_id: Number(row.store_id),
      name: String(row.name),
      slug: String(row.slug),
      from_version: row.from_url ? versionFromUrl(moduleId, String(row.from_url)) : null,
      to_version: versionFromUrl(moduleId, String(row.to_url)),
      outcome: row.outcome === 'failed' ? 'failed' : 'updated',
      error: (row.error as string | null) ?? null,
    });
    byAct.set(Number(row.rollout_id), list);
  }
  return acts.rows.map((row) => ({
    id: Number(row.id),
    module_id: String(row.module_id),
    release_id: row.release_id == null ? null : Number(row.release_id),
    version: String(row.version),
    kind: row.kind as RolloutKind,
    made_current: row.made_current === true,
    previous_version: (row.previous_version as string | null) ?? null,
    reverted_at: iso(row.reverted_at),
    created_at: iso(row.created_at) ?? '',
    stores: byAct.get(Number(row.id)) ?? [],
  }));
}

async function rolloutById(id: number): Promise<Rollout | null> {
  return (await readRollouts('r.id = $1', [id]))[0] ?? null;
}

/** The module's last rollouts, newest first, each with the stores it touched. */
export async function listRollouts(moduleId: string): Promise<{ rollouts: Rollout[] }> {
  if (!(await getCatalogModule(moduleId))) throw new ModuleCatalogError('Модуля немає в каталозі', 404);
  return { rollouts: await readRollouts('r.module_id = $1', [moduleId]) };
}

// ── Pins ───────────────────────────────────────────────────────────────────

/** Keep a store's module on the version it runs. Null — no such store. */
export async function pinModule(storeId: number, moduleId: string, reason: unknown): Promise<SuperStoreRow | null> {
  const store = await getStore(storeId);
  if (!store) return null;
  if (!(moduleId in store.module_remotes)) {
    throw new ModuleCatalogError('Закріпити можна лише модуль, підключений у цьому магазині');
  }
  if (reason !== undefined && reason !== null && typeof reason !== 'string') {
    throw new ModuleCatalogError('Причина — текст');
  }
  const text = typeof reason === 'string' ? reason.trim() : '';
  if (text.length > REASON_MAX) throw new ModuleCatalogError(`Причина — до ${REASON_MAX} символів`);
  await pool.query(
    `INSERT INTO pos_module_pins (store_id, module_id, reason) VALUES ($1, $2, $3)
     ON CONFLICT (store_id, module_id) DO UPDATE SET reason = EXCLUDED.reason`,
    [storeId, moduleId, text || null]
  );
  return getStore(storeId);
}

/** Let the store follow releases again. Unpinning what is not pinned is fine. */
export async function unpinModule(storeId: number, moduleId: string): Promise<SuperStoreRow | null> {
  await pool.query(`DELETE FROM pos_module_pins WHERE store_id = $1 AND module_id = $2`, [storeId, moduleId]);
  return getStore(storeId);
}
