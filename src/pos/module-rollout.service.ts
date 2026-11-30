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
// not, and the journal records exactly that. That is why the act is written
// BEFORE the first store moves and each store right after its own move: a
// refusal or a crash half-way leaves a journal that names every store moved and
// the address it had, which is all «Відкотити» needs.
//
// A PIN keeps a store's module on the version it runs: «everyone» passes it by,
// a trial that names it is told so, a rollback leaves it alone — and comes back
// for it once the pin is taken off. The reason is the operator's note and lives
// in its own table (the rule of migration 119).

import type { PoolClient } from 'pg';
import { pool } from '../db.js';
import {
  compareVersions,
  getCatalogModule,
  ModuleCatalogError,
  restoreCard,
  versionFromUrl,
  writeCurrentRelease,
  type CardBefore,
  type CatalogModule,
  type ModuleRelease,
} from './module-catalog.service.js';
import { entryUrl, getStore, listStores, ownEntry, PINNED_REFUSAL, setStoreModuleUrl, type SuperStoreRow } from './super.service.js';

export type RolloutKind = 'trial' | 'all' | 'rollback';

/** Why a store was passed by. The words are the report's; the code is for the page. */
export type SkipReason = 'pinned' | 'own' | 'already' | 'ahead' | 'absent' | 'changed';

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
  /**
   * When a rollback settled this store — put it back, or found it re-pointed or
   * disconnected since. Null on a store still waiting for one (a pin, a refusal).
   */
  reverted_at: string | null;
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
  /**
   * Making the release current gave the module's card the release's own
   * presentation (СА3-В); «Відкотити» gives the card back as it was.
   */
  card_replaced: boolean;
  reverted_at: string | null;
  created_at: string;
  stores: RolloutStore[];
}

const SKIP_TEXT: Record<SkipReason, string> = {
  pinned: PINNED_REFUSAL,
  own: 'своя адреса модуля — оновлюється вручну',
  already: 'уже на цій версії',
  ahead: 'на новішій версії (проба чи оновлення вручну) — лишається',
  absent: 'модуль не підключено',
  changed: 'адресу змінено після розкочування — лишається як є',
};

const TRIAL_MAX_STORES = 200;
const JOURNAL_LIMIT = 20;
const REASON_MAX = 300;

/** The address the store runs for this module — its own key only. */
const urlOf = (store: SuperStoreRow, moduleId: string): string | null => entryUrl(ownEntry(store.module_remotes, moduleId));
const pinOf = (store: SuperStoreRow, moduleId: string) => ownEntry(store.module_pins, moduleId);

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

/**
 * Write one store and say how it went — a refusal is the store's own, never the
 * whole act's. The store is judged on the address the act read; if it has
 * changed since, `setStoreModuleUrl` refuses rather than move it on a stale reading.
 */
async function move(store: SuperStoreRow, moduleId: string, to: string): Promise<Moved> {
  const from = urlOf(store, moduleId);
  try {
    await setStoreModuleUrl(store.id, moduleId, to, from ?? undefined);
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

/** The act's own row — written before the first store moves. */
async function openAct(moduleId: string, release: Pick<ModuleRelease, 'id' | 'version' | 'url'>, kind: RolloutKind): Promise<number> {
  const inserted = await pool.query(
    `INSERT INTO pos_module_rollouts (module_id, release_id, version, url, kind) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [moduleId, release.id, release.version, release.url, kind]
  );
  return Number(inserted.rows[0].id);
}

/**
 * One store of an act, right after its move. If this write fails the act stops
 * there (the error goes up): a store moved with no row would be a store no
 * rollback can find.
 */
async function recordStore(actId: number, m: Moved): Promise<void> {
  await pool.query(
    `INSERT INTO pos_module_rollout_stores (rollout_id, store_id, from_url, to_url, outcome, error)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (rollout_id, store_id) DO NOTHING`,
    [actId, m.store.id, m.from, m.to, m.error === null ? 'updated' : 'failed', m.error]
  );
}

async function inTransaction(work: (client: PoolClient) => Promise<void>): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await work(client);
    await client.query('COMMIT');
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
      const current = urlOf(store, moduleId);
      if (current === null) skip(store, 'absent');
      else if (pinOf(store, moduleId)) skip(store, 'pinned');
      else if (current === release.url) skip(store, 'already');
      else targets.push(store);
    }
  } else {
    const typed = typeof input.confirm === 'string' ? input.confirm.trim().toLowerCase() : '';
    if (typed !== module.title.trim().toLowerCase()) {
      throw new ModuleCatalogError(`Щоб розкотити на всіх, введіть назву модуля: «${module.title}»`);
    }
    // The newest of this release and the current one. A store past it is on a
    // trial of a newer release (or was moved forward by hand): «everyone» is the
    // stores that follow releases, and taking a trial back is «Відкотити» on it.
    // Rolling an OLDER release out still moves the stores on the current one
    // back — that is what the operator asked for, and the dialog says so.
    const ceiling = module.current && compareVersions(module.current.version, release.version) > 0 ? module.current.version : release.version;
    for (const store of all) {
      const current = urlOf(store, moduleId);
      if (current === null) continue;
      const version = versionFromUrl(moduleId, current);
      if (pinOf(store, moduleId)) skip(store, 'pinned');
      else if (current === release.url || (version !== null && compareVersions(version, release.version) === 0)) skip(store, 'already');
      // An address that names no version of this module is somebody's own
      // build — a developer's localhost, a bare-URL override. «Everyone» is
      // the stores that follow releases.
      else if (version === null) skip(store, 'own');
      else if (compareVersions(version, ceiling) > 0) skip(store, 'ahead');
      else targets.push(store);
    }
  }

  if (input.scope === 'stores' && targets.length === 0) {
    return { rollout: null, report: reportOf(moduleId, [], skipped), module };
  }

  const id = await openAct(moduleId, release, input.scope === 'all' ? 'all' : 'trial');
  const moved: Moved[] = [];
  for (const store of targets) {
    const m = await move(store, moduleId, release.url);
    moved.push(m);
    await recordStore(id, m);
  }
  const report = reportOf(moduleId, moved, skipped);

  // «For everyone» also decides what a tick connects from now on — unless not
  // one store took the release, when making it current would only spread it.
  // The catalog and the act's row change together, so the journal never says
  // «став поточним» about a release that is not, nor the other way round.
  const nobodyTookIt = report.updated.length === 0 && report.failed.length > 0;
  const makeCurrent = input.scope === 'all' && !nobodyTookIt && module.current?.id !== release.id;
  if (makeCurrent) {
    await inTransaction(async (client) => {
      // The card as it was is kept with the act, as every store's address is.
      const before = await writeCurrentRelease(client, moduleId, release.id);
      await client.query(
        `UPDATE pos_module_rollouts SET made_current = TRUE, previous_release_id = $2, card_before = $3::jsonb WHERE id = $1`,
        [id, module.current?.id ?? null, before ? JSON.stringify(before) : null]
      );
    });
  }
  return { rollout: await rolloutById(id), report, module: await freshModule(moduleId) };
}

export interface RevertResult {
  /** The journal row of the rollback; null when there was nothing to undo. */
  rollout: Rollout | null;
  report: RolloutReport;
  /** The version that is current again, when the rollback moved it back. */
  current_restored: string | null;
  /**
   * The release was the module's FIRST current one (nothing was current before
   * the rollout), so the rollback left the module with none: a tick connects
   * nothing until the operator makes a release current.
   */
  current_cleared: boolean;
  /**
   * What happened to the module's card: `restored` — the rollout had replaced
   * it and it is back as it was; `kept` — it had, but it was edited since (or
   * another release replaced it), so it is left as it is; null — the rollout
   * did not change the card, or this rollback did not move the current release.
   */
  card: 'restored' | 'kept' | null;
  module: CatalogModule;
}

/**
 * «Відкотити»: undo every rollout of one release that has not been undone.
 *
 * A store gets back the address it had before ONLY while it still carries the
 * address the rollout gave it — one an operator has re-pointed since is left
 * and named, as a markdown campaign leaves a price somebody retyped.
 *
 * Each store is settled on its own: put back, or found re-pointed or
 * disconnected since. A store the rollback could NOT put back — pinned since,
 * or refused by the stores' rules — stays open, and so does its act, so the next
 * «Відкотити» (after the pin comes off) tries exactly those stores again. A
 * second call with nothing open does nothing.
 */
export async function revertRelease(moduleId: string, input: { release_id?: unknown }): Promise<RevertResult> {
  const { module, release } = await moduleAndRelease(moduleId, input.release_id);
  const acts = await pool.query(
    `SELECT id, made_current, previous_release_id, card_before
       FROM pos_module_rollouts
      WHERE module_id = $1 AND release_id = $2 AND kind IN ('trial', 'all') AND reverted_at IS NULL
      ORDER BY id DESC`,
    [moduleId, release.id]
  );
  const empty: RolloutReport = { updated: [], skipped: [], failed: [] };
  if (acts.rows.length === 0) return { rollout: null, report: empty, current_restored: null, current_cleared: false, card: null, module };

  const actIds = acts.rows.map((r) => Number(r.id));
  const touched = await pool.query(
    `SELECT rs.store_id, rs.from_url, rs.to_url
       FROM pos_module_rollout_stores rs
      WHERE rs.rollout_id = ANY($1::bigint[]) AND rs.outcome = 'updated' AND rs.reverted_at IS NULL
      ORDER BY rs.rollout_id DESC`,
    [actIds]
  );
  // Newest act first: a store two acts moved is put back once, to what the later one found.
  const steps = new Map<number, { from: string | null; to: string }>();
  for (const row of touched.rows) {
    const storeId = Number(row.store_id);
    if (!steps.has(storeId)) steps.set(storeId, { from: (row.from_url as string | null) ?? null, to: String(row.to_url) });
  }

  const stores = new Map((await listStores()).map((s) => [s.id, s]));
  const id = await openAct(moduleId, release, 'rollback');
  const skipped: RolloutReport['skipped'] = [];
  const moved: Moved[] = [];
  for (const [storeId, step] of steps) {
    const store = stores.get(storeId);
    let settled = true;
    if (store) {
      const skip = (reason: SkipReason) => skipped.push({ ...brief(store), reason, text: SKIP_TEXT[reason] });
      const current = urlOf(store, moduleId);
      if (current === null) skip('absent');
      else if (pinOf(store, moduleId)) {
        skip('pinned');
        settled = false;
      } else if (current !== step.to || step.from === null) skip('changed');
      else {
        const m = await move(store, moduleId, step.from);
        moved.push(m);
        await recordStore(id, m);
        settled = m.error === null;
      }
    }
    if (settled) {
      await pool.query(
        `UPDATE pos_module_rollout_stores SET reverted_at = NOW()
          WHERE rollout_id = ANY($1::bigint[]) AND store_id = $2 AND reverted_at IS NULL`,
        [actIds, storeId]
      );
    }
  }
  // An act is undone once none of its stores waits for a rollback any more.
  await pool.query(
    `UPDATE pos_module_rollouts r SET reverted_at = NOW()
      WHERE r.id = ANY($1::bigint[]) AND r.reverted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM pos_module_rollout_stores rs
                         WHERE rs.rollout_id = r.id AND rs.outcome = 'updated' AND rs.reverted_at IS NULL)`,
    [actIds]
  );

  // The release goes back to being a registered one — if an act of its made it
  // current and nobody has chosen another since. Current before it is what a
  // tick connects again; if nothing was current before, nothing is now — a bad
  // release must not stay the one a tick connects.
  // The card goes back with it: the current release does not bring ITS card
  // here — the card the rollout replaced is put back, while it is still the one
  // the rollout gave it.
  let restored: string | null = null;
  let cleared = false;
  let card: RevertResult['card'] = null;
  const made = acts.rows.find((r) => r.made_current === true);
  if (made && module.current?.id === release.id) {
    const previous =
      made.previous_release_id != null ? module.releases.find((r) => r.id === Number(made.previous_release_id)) : undefined;
    const before = (made.card_before as CardBefore | null) ?? null;
    await inTransaction(async (client) => {
      await writeCurrentRelease(client, moduleId, previous ? previous.id : null, { takeCard: false });
      if (!before) return;
      await client.query(`UPDATE pos_module_catalog SET listed_by_release = $2 WHERE id = $1`, [moduleId, before.listed_by_release]);
      if (before.taken) card = (await restoreCard(client, moduleId, before, release.id)) ? 'restored' : 'kept';
    });
    if (previous) restored = previous.version;
    else cleared = true;
  }

  return {
    rollout: await rolloutById(id),
    report: reportOf(moduleId, moved, skipped),
    current_restored: restored,
    current_cleared: cleared,
    card,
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
  const select = `SELECT r.*, prev.version AS previous_version
       FROM pos_module_rollouts r
       LEFT JOIN pos_module_releases prev ON prev.id = r.previous_release_id
      WHERE ${where}`;
  // The last acts, plus every act nobody has rolled back yet however old it is:
  // the page builds «Відкотити» from this journal, and the server undoes all of
  // them — a rollout must not drop out of reach because twenty acts came after it.
  const [latest, open] = await Promise.all([
    pool.query(`${select} ORDER BY r.id DESC LIMIT ${JOURNAL_LIMIT}`, params),
    pool.query(`${select} AND r.reverted_at IS NULL AND r.kind <> 'rollback' ORDER BY r.id DESC`, params),
  ]);
  const byId = new Map<number, Record<string, unknown>>();
  for (const row of [...latest.rows, ...open.rows]) byId.set(Number(row.id), row);
  const acts = { rows: [...byId.values()].sort((a, b) => Number(b.id) - Number(a.id)) };
  if (acts.rows.length === 0) return [];
  const rows = await pool.query(
    `SELECT rs.rollout_id, rs.store_id, rs.from_url, rs.to_url, rs.outcome, rs.error, rs.reverted_at, s.name, s.slug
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
      reverted_at: iso(row.reverted_at),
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
    card_replaced: (row.card_before as CardBefore | null)?.taken === true,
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
  if (ownEntry(store.module_remotes, moduleId) === undefined) {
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
