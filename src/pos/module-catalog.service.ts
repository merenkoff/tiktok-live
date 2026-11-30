// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/module-catalog.service.ts — the module catalog and the registry of
// releases (TechDocs/POS_SUPER_ADMIN_V2.md, СА3-А; migration 120).
//
// What it is for: the super admin connects an online module to a store with a
// tick. The catalog knows what the module is (its name, the page and the menu
// entry the desktop draws while the bundle downloads, which types of business
// it is for) and which release is CURRENT; `entriesForConnect` turns a list of
// module ids into the very `module_remotes` entries an operator used to type.
//
// What it is not: a second source of truth for what a store runs.
// `pos_stores.module_remotes` stays what every till reads, and the guards of
// `core/modules.ts` stay the rules a map must pass — a catalog row only
// composes an entry, it validates nothing by itself. `requires` here is shown
// to the operator; MODULE_REQUIRES is what the server enforces.
//
// A new release only REGISTERS. Nothing moves a store, or the module's current
// release, until the operator says so (the owner's decision of 2026-11-29).
//
// Since СА3-В a release may bring the module's CARD with it — `presentation`
// in the signed manifest (`module-presentation.ts`). A module the catalog did
// not list gets its card from its first such release, with NO current release
// (a tick still cannot connect it until the operator picks one); a card that
// exists takes a release's presentation when the operator makes that release
// current, so «what a tick connects» is always a release and its own card.
//
// Must not import `super.service.ts` — that one calls into here.

import type { PoolClient } from 'pg';
import { pool } from '../db.js';
import {
  isAllowedRemoteUrl,
  isOnlineOnlyModuleId,
  MODULE_REQUIRES,
  sanitizeModuleRemoteEntry,
  VERTICAL_MODULE_PREFIX,
  type ModuleRemoteEntry,
  type ModuleRemoteNavEntry,
} from './core/modules.js';
import { isFiscalProviderId } from './fiscal/types.js';
import { cardFactsOf, requiresForCard, sameCard, sanitizePresentation, type ModulePresentation } from './module-presentation.js';
import { getVertical, hasVertical } from './verticals/index.js';
import type { VerticalId } from './verticals/types.js';

export type ModuleKind = 'vertical' | 'feature' | 'fiscal';
export type ReleaseSource = 'upload' | 'manual' | 'stores';

export interface ModuleRelease {
  id: number;
  module_id: string;
  version: string;
  url: string;
  /** The `@pos/platform` version a host needs to load this build; null — unknown. */
  min_host_platform: number | null;
  key_id: string | null;
  built_at: string | null;
  source: ReleaseSource;
  created_at: string;
  /**
   * The module's card as this build declares it (СА3-В); null — the release
   * brought none. Its `requires` are what the CARD would take: the server's
   * rule where it has one, else the build's (`requiresForCard`).
   */
  presentation: ModulePresentation | null;
}

export interface CatalogModule {
  id: string;
  title: string;
  route_path: string;
  nav: ModuleRemoteNavEntry[];
  icon: string | null;
  kind: ModuleKind;
  /** Types of business the module is for; empty — any. */
  verticals: string[];
  requires: string[];
  description: string | null;
  sort_order: number;
  is_active: boolean;
  /**
   * The release the card was last taken from (СА3-В); null — typed or edited
   * by hand, or from the first seed.
   */
  card_release_id: number | null;
  /**
   * The catalog listed this module from a release's card by itself, and no
   * release has been made current since (СА3-В).
   */
  listed_by_release: boolean;
  /** The release a tick connects. */
  current: ModuleRelease | null;
  /** Every registered release, newest first. */
  releases: ModuleRelease[];
  /**
   * How many stores have the module connected, and how many of them run a
   * release older than the current one. A pinned store is kept back on purpose
   * and is counted in `pinned`, never in `behind`.
   */
  stores: number;
  behind: number;
  pinned: number;
  /**
   * A release that is being tried on a few stores and is not the current one
   * yet (СА3-Б): the newest trial nobody has rolled back or rolled out to all.
   */
  trial: ModuleTrial | null;
}

export interface ModuleTrial {
  release_id: number;
  version: string;
  /** Stores the trial moved. */
  stores: number;
  since: string;
}

export interface CatalogList {
  modules: CatalogModule[];
  /** Releases of modules the catalog does not list yet — an upload came before its card. */
  unlisted: Array<{ module_id: string; releases: ModuleRelease[] }>;
}

/** A request the catalog refuses, in the operator's words. */
export class ModuleCatalogError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400
  ) {
    super(message);
    this.name = 'ModuleCatalogError';
  }
}

const FISCAL_PREFIX = 'fiscal-';
const VERSION_RE = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;
const DESCRIPTION_MAX = 500;

/** What a module is follows from its id — the guards of `core/modules.ts` key off the same prefixes. */
export function kindOfModule(id: string): ModuleKind {
  if (id.startsWith(VERTICAL_MODULE_PREFIX)) return 'vertical';
  if (id.startsWith(FISCAL_PREFIX)) return 'fiscal';
  return 'feature';
}

/** `2.10.0` is newer than `2.9.3`: compared part by part, as numbers. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * The version a release address pins for THIS module: jsdelivr's
 * `…@module-<id>-v<X.Y.Z>/…` or the closed bundle store's
 * `…/api/modules/<id>/<X.Y.Z>/…` (with or without a delivery token). A plain
 * X.Y.Z only — a pre-release is nobody's release.
 */
export function versionFromUrl(moduleId: string, url: string): string | null {
  const m =
    new RegExp(`@module-${moduleId}-v(\\d+\\.\\d+\\.\\d+)/`).exec(url) ??
    new RegExp(`/api/modules/(?:t/[^/]+/)?${moduleId}/(\\d+\\.\\d+\\.\\d+)/`).exec(url);
  return m ? m[1] : null;
}

const iso = (value: unknown): string | null => (value ? new Date(value as string | Date).toISOString() : null);

/**
 * A stored presentation as the operator is shown it: checked again, and with
 * the dependencies the card would take — so «what will change» on the page is
 * what `writeCurrentRelease` writes, not what the build merely said.
 */
function presentationForCard(moduleId: string, stored: unknown): ModulePresentation | null {
  const presentation = sanitizePresentation(moduleId, stored);
  return presentation ? { ...presentation, requires: requiresForCard(moduleId, presentation) } : null;
}

function mapRelease(row: Record<string, unknown>): ModuleRelease {
  return {
    id: Number(row.id),
    module_id: String(row.module_id),
    version: String(row.version),
    url: String(row.url),
    min_host_platform: row.min_host_platform == null ? null : Number(row.min_host_platform),
    key_id: (row.key_id as string | null) ?? null,
    built_at: iso(row.built_at),
    source: row.source as ReleaseSource,
    created_at: iso(row.created_at) ?? '',
    // Checked again on the way out: the rules may have tightened since it was stored.
    presentation: presentationForCard(String(row.module_id), row.presentation),
  };
}

async function allReleases(): Promise<ModuleRelease[]> {
  const result = await pool.query(`SELECT * FROM pos_module_releases`);
  return result.rows.map(mapRelease).sort((a, b) => compareVersions(b.version, a.version) || b.id - a.id);
}

interface ConnectedUrl {
  url: string;
  /** The operator keeps this store on the version it runs. */
  pinned: boolean;
}

/** module id → the release addresses the stores run, one per store that has the module. */
async function connectedUrls(): Promise<Map<string, ConnectedUrl[]>> {
  const result = await pool.query(
    `SELECT e.key AS module_id,
            CASE WHEN jsonb_typeof(e.value) = 'object' THEN e.value->>'url' ELSE e.value #>> '{}' END AS url,
            EXISTS (SELECT 1 FROM pos_module_pins pin WHERE pin.store_id = s.id AND pin.module_id = e.key) AS pinned
       FROM pos_stores s
      CROSS JOIN LATERAL jsonb_each(
              CASE WHEN jsonb_typeof(s.module_remotes) = 'object' THEN s.module_remotes ELSE '{}'::jsonb END
            ) AS e`
  );
  const out = new Map<string, ConnectedUrl[]>();
  for (const row of result.rows) {
    const list = out.get(row.module_id) ?? [];
    list.push({ url: String(row.url ?? ''), pinned: row.pinned === true });
    out.set(row.module_id, list);
  }
  return out;
}

/**
 * module id → the release on trial. A trial ends when it is rolled back, when
 * its release goes out to everyone, or when the release becomes current.
 *
 * Its stores are the ones a trial moved that STILL run its address: a store
 * re-pointed since — by hand, or by a rollout of another release — is not on
 * trial any more. A trial nobody runs is no trial; of several live ones the
 * newest is the module's.
 */
async function trials(): Promise<Map<string, ModuleTrial>> {
  const result = await pool.query(
    `SELECT DISTINCT ON (r.module_id, r.release_id) r.module_id, r.release_id, r.version, r.id AS last_id,
            (SELECT count(DISTINCT rs.store_id)::int
               FROM pos_module_rollouts r2
               JOIN pos_module_rollout_stores rs ON rs.rollout_id = r2.id AND rs.outcome = 'updated'
               JOIN pos_stores st ON st.id = rs.store_id
              WHERE r2.module_id = r.module_id AND r2.release_id = r.release_id
                AND r2.kind = 'trial' AND r2.reverted_at IS NULL
                AND (CASE WHEN jsonb_typeof(st.module_remotes -> r2.module_id) = 'object'
                          THEN st.module_remotes -> r2.module_id ->> 'url'
                          ELSE st.module_remotes ->> r2.module_id END) = rs.to_url) AS stores,
            (SELECT min(r2.created_at)
               FROM pos_module_rollouts r2
              WHERE r2.module_id = r.module_id AND r2.release_id = r.release_id
                AND r2.kind = 'trial' AND r2.reverted_at IS NULL) AS since
       FROM pos_module_rollouts r
       LEFT JOIN pos_module_catalog c ON c.id = r.module_id
      WHERE r.kind = 'trial' AND r.reverted_at IS NULL AND r.release_id IS NOT NULL
        AND r.release_id IS DISTINCT FROM c.current_release_id
        AND NOT EXISTS (
              SELECT 1 FROM pos_module_rollouts a
               WHERE a.module_id = r.module_id AND a.release_id = r.release_id
                 AND a.kind = 'all' AND a.reverted_at IS NULL)
      ORDER BY r.module_id, r.release_id, r.id DESC`
  );
  const out = new Map<string, ModuleTrial>();
  const lastAct = new Map<string, number>();
  for (const row of result.rows) {
    const stores = Number(row.stores ?? 0);
    const moduleId = String(row.module_id);
    if (stores === 0 || Number(row.last_id) < (lastAct.get(moduleId) ?? 0)) continue;
    lastAct.set(moduleId, Number(row.last_id));
    out.set(moduleId, {
      release_id: Number(row.release_id),
      version: String(row.version),
      stores,
      since: iso(row.since) ?? '',
    });
  }
  return out;
}

function mapModule(
  row: Record<string, unknown>,
  releases: ModuleRelease[],
  urls: readonly ConnectedUrl[],
  trial: ModuleTrial | null
): CatalogModule {
  const id = String(row.id);
  const current = releases.find((r) => r.id === Number(row.current_release_id)) ?? null;
  const behind = current
    ? urls.filter(({ url, pinned }) => {
        const version = versionFromUrl(id, url);
        return !pinned && version !== null && compareVersions(version, current.version) < 0;
      }).length
    : 0;
  return {
    id,
    title: String(row.title),
    route_path: String(row.route_path),
    nav: (row.nav as ModuleRemoteNavEntry[] | null) ?? [],
    icon: (row.icon as string | null) ?? null,
    kind: row.kind as ModuleKind,
    verticals: (row.verticals as string[] | null) ?? [],
    requires: (row.requires as string[] | null) ?? [],
    description: (row.description as string | null) ?? null,
    sort_order: Number(row.sort_order),
    is_active: row.is_active === true,
    card_release_id: row.card_release_id == null ? null : Number(row.card_release_id),
    listed_by_release: row.listed_by_release === true,
    current,
    releases,
    stores: urls.length,
    behind,
    pinned: urls.filter((u) => u.pinned).length,
    trial,
  };
}

export async function listCatalog(): Promise<CatalogList> {
  const [rows, releases, urls, onTrial] = await Promise.all([
    pool.query(`SELECT * FROM pos_module_catalog ORDER BY sort_order, id`),
    allReleases(),
    connectedUrls(),
    trials(),
  ]);
  const byModule = new Map<string, ModuleRelease[]>();
  for (const release of releases) {
    const list = byModule.get(release.module_id) ?? [];
    list.push(release);
    byModule.set(release.module_id, list);
  }
  const modules = rows.rows.map((row) =>
    mapModule(row, byModule.get(String(row.id)) ?? [], urls.get(String(row.id)) ?? [], onTrial.get(String(row.id)) ?? null)
  );
  const listed = new Set(modules.map((m) => m.id));
  const unlisted = [...byModule.entries()]
    .filter(([id]) => !listed.has(id))
    .map(([module_id, list]) => ({ module_id, releases: list }))
    .sort((a, b) => a.module_id.localeCompare(b.module_id));
  return { modules, unlisted };
}

export async function getCatalogModule(id: string): Promise<CatalogModule | null> {
  const list = await listCatalog();
  return list.modules.find((m) => m.id === id) ?? null;
}

// ── Writing a catalog card ─────────────────────────────────────────────────

export interface CatalogModuleInput {
  id?: unknown;
  title?: unknown;
  route_path?: unknown;
  nav?: unknown;
  icon?: unknown;
  verticals?: unknown;
  description?: unknown;
  sort_order?: unknown;
  is_active?: unknown;
}

interface CardFields {
  title: string;
  route_path: string;
  nav: ModuleRemoteNavEntry[];
  icon: string | null;
  verticals: string[];
  description: string | null;
  sort_order: number;
  is_active: boolean;
}

/**
 * The card's presentation, checked by the very function that checks a
 * `module_remotes` entry — so whatever the catalog composes, the stores' map
 * accepts. The address is a stand-in: the release brings the real one.
 */
function checkedPresentation(fields: Pick<CardFields, 'title' | 'route_path' | 'nav' | 'icon'>): ModuleRemoteEntry {
  const entry = sanitizeModuleRemoteEntry({
    url: 'https://catalog.invalid/remote-entry.js',
    title: fields.title,
    routePath: fields.route_path,
    nav: fields.nav,
    ...(fields.icon ? { icon: fields.icon } : {}),
  });
  if (!entry) {
    throw new ModuleCatalogError(
      'Назва — до 80 символів; сторінка — як /tables (латинські малі літери, цифри, дефіс); у меню — від 1 до 8 пунктів з підписом до 40 символів і цілим порядком'
    );
  }
  if (fields.icon && !entry.icon) throw new ModuleCatalogError('Іконка — назва з латинських літер і цифр, до 40 символів');
  return entry;
}

function verticalsOf(id: string, input: unknown): string[] {
  // A sales vertical's module is for that vertical and no other: the sell
  // screen asks for `vertical-<the store's type>`.
  if (kindOfModule(id) === 'vertical') return [id.slice(VERTICAL_MODULE_PREFIX.length)];
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new ModuleCatalogError('Типи бізнесу — список');
  const out: string[] = [];
  for (const raw of input) {
    if (!hasVertical(raw)) throw new ModuleCatalogError(`Невідомий тип бізнесу «${String(raw)}»`);
    if (!out.includes(raw)) out.push(raw);
  }
  return out;
}

function descriptionOf(input: unknown): string | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'string') throw new ModuleCatalogError('Опис — текст');
  const clean = input.trim();
  if (clean.length > DESCRIPTION_MAX) throw new ModuleCatalogError(`Опис — до ${DESCRIPTION_MAX} символів`);
  return clean || null;
}

function sortOrderOf(input: unknown, fallback: number): number {
  if (input === undefined || input === null) return fallback;
  if (typeof input !== 'number' || !Number.isInteger(input) || input < -10000 || input > 10000) {
    throw new ModuleCatalogError('Порядок у каталозі — ціле число');
  }
  return input;
}

function activeOf(input: unknown, fallback: boolean): boolean {
  if (input === undefined) return fallback;
  if (typeof input !== 'boolean') throw new ModuleCatalogError('«Увімкнено» — так або ні');
  return input;
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** A new card: a module the catalog did not know — its releases may already be registered. */
export async function createCatalogModule(input: CatalogModuleInput): Promise<CatalogModule> {
  const id = text(input.id);
  if (!isOnlineOnlyModuleId(id)) {
    throw new ModuleCatalogError(
      'Id модуля — латинські малі літери, цифри й дефіс, від 2 до 41 символу; не id вбудованого модуля'
    );
  }
  const fields: CardFields = {
    title: text(input.title),
    route_path: text(input.route_path),
    nav: (input.nav as ModuleRemoteNavEntry[]) ?? [],
    icon: text(input.icon) || null,
    verticals: verticalsOf(id, input.verticals),
    description: descriptionOf(input.description),
    sort_order: sortOrderOf(input.sort_order, 100),
    is_active: activeOf(input.is_active, true),
  };
  const entry = checkedPresentation(fields);
  const taken = await pool.query(`SELECT 1 FROM pos_module_catalog WHERE id = $1`, [id]);
  if (taken.rows.length) throw new ModuleCatalogError(`Модуль «${id}» уже є в каталозі`, 409);

  // A card made after its first upload starts on the newest release there is.
  await pool.query(
    `INSERT INTO pos_module_catalog
       (id, title, route_path, nav, icon, kind, verticals, requires, description, sort_order, is_active, current_release_id)
     VALUES ($1::varchar, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, $11,
             (SELECT id FROM pos_module_releases WHERE module_id = $1::varchar
               ORDER BY string_to_array(version, '.')::int[] DESC LIMIT 1))`,
    [
      id,
      entry.title,
      entry.routePath,
      JSON.stringify(entry.nav),
      entry.icon ?? null,
      kindOfModule(id),
      fields.verticals,
      [...(MODULE_REQUIRES[id] ?? [])],
      fields.description,
      fields.sort_order,
      fields.is_active,
    ]
  );
  const created = await getCatalogModule(id);
  if (!created) throw new Error(`catalog module ${id} vanished after creation`);
  return created;
}

/** Edit a card. An absent field keeps what is stored; `requires` and the kind are not editable. */
export async function updateCatalogModule(id: string, input: CatalogModuleInput): Promise<CatalogModule> {
  const current = await getCatalogModule(id);
  if (!current) throw new ModuleCatalogError('Модуля немає в каталозі', 404);
  const fields: CardFields = {
    title: input.title === undefined ? current.title : text(input.title),
    route_path: input.route_path === undefined ? current.route_path : text(input.route_path),
    nav: input.nav === undefined ? current.nav : (input.nav as ModuleRemoteNavEntry[]),
    icon: input.icon === undefined ? current.icon : text(input.icon) || null,
    verticals: input.verticals === undefined ? current.verticals : verticalsOf(id, input.verticals),
    description: input.description === undefined ? current.description : descriptionOf(input.description),
    sort_order: sortOrderOf(input.sort_order, current.sort_order),
    is_active: activeOf(input.is_active, current.is_active),
  };
  const entry = checkedPresentation(fields);
  // The card's own facts changed by hand: it is no longer «from release X».
  // Its description, its place in the catalog and its switch are the
  // operator's anyway and say nothing about where the card came from.
  const sameFacts = sameCard(
    { title: current.title, route_path: current.route_path, nav: current.nav, icon: current.icon, verticals: current.verticals, requires: current.requires },
    { title: entry.title, route_path: entry.routePath, nav: entry.nav, icon: entry.icon ?? null, verticals: fields.verticals, requires: current.requires }
  );
  await pool.query(
    `UPDATE pos_module_catalog
        SET title = $2, route_path = $3, nav = $4::jsonb, icon = $5, verticals = $6,
            description = $7, sort_order = $8, is_active = $9,
            card_release_id = CASE WHEN $10 THEN card_release_id ELSE NULL END,
            updated_at = NOW()
      WHERE id = $1`,
    [
      id,
      entry.title,
      entry.routePath,
      JSON.stringify(entry.nav),
      entry.icon ?? null,
      fields.verticals,
      fields.description,
      fields.sort_order,
      fields.is_active,
      sameFacts,
    ]
  );
  const updated = await getCatalogModule(id);
  if (!updated) throw new ModuleCatalogError('Модуля немає в каталозі', 404);
  return updated;
}

// ── Releases ───────────────────────────────────────────────────────────────

export interface RegisterReleaseInput {
  moduleId: string;
  url: string;
  /** Needed only when the address does not name it. */
  version?: string | null;
  minHostPlatform?: number | null;
  keyId?: string | null;
  builtAt?: string | null;
  source: ReleaseSource;
  /** `presentation` of the build's manifest, as it came — checked here. */
  presentation?: unknown;
}

export interface RegisteredRelease {
  release: ModuleRelease;
  /** `already` — this version was registered before, at the same address. */
  status: 'registered' | 'already';
  /** The catalog did not list the module, and this release brought its card (СА3-В). */
  card_created: boolean;
}

/**
 * A module the catalog does not list gets its card from the release that has
 * just been registered — the build said what the module is. The card has NO
 * current release: registering never decides what a tick connects (Д12), so
 * the module is listed and waits for the operator's «Зробити поточним».
 *
 * Only for a release the Module Release workflow published (`upload`): an
 * address typed by hand is registered for a card that already exists.
 */
async function cardFromRelease(release: ModuleRelease): Promise<boolean> {
  const presentation = release.presentation;
  if (!presentation || !isOnlineOnlyModuleId(release.module_id)) return false;
  const facts = cardFactsOf(release.module_id, presentation);
  const kind = kindOfModule(release.module_id);
  const inserted = await pool.query(
    `INSERT INTO pos_module_catalog
       (id, title, route_path, nav, icon, kind, verticals, requires, description, sort_order, is_active, current_release_id,
        card_release_id, listed_by_release)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6::varchar, $7, $8, $9,
             COALESCE((SELECT MAX(sort_order) + 1 FROM pos_module_catalog WHERE kind = $6::varchar), 100),
             TRUE, NULL, $10, TRUE)
     ON CONFLICT (id) DO NOTHING
     RETURNING id`,
    [
      release.module_id,
      facts.title,
      facts.route_path,
      JSON.stringify(facts.nav),
      facts.icon,
      kind,
      facts.verticals,
      facts.requires,
      presentation.description,
      release.id,
    ]
  );
  return inserted.rows.length > 0;
}

const MODULE_ID_RE = /^[a-z][a-z0-9-]{1,40}$/;

/**
 * Put a release into the registry. It changes nothing a store runs and never
 * touches a module's current release.
 *
 * A version is one build: registering it again at the same address is a no-op
 * (a workflow re-run), and an upload into our own bundle store is the address
 * of record — it replaces one found in the stores or typed by hand. A second
 * address typed for a version already there is refused.
 */
export async function registerRelease(input: RegisterReleaseInput): Promise<RegisteredRelease> {
  const moduleId = input.moduleId.trim();
  const url = input.url.trim();
  if (!MODULE_ID_RE.test(moduleId)) throw new ModuleCatalogError('Id модуля — латинські малі літери, цифри й дефіс');
  if (!isAllowedRemoteUrl(url) || url.length > 2048) {
    throw new ModuleCatalogError('Адреса релізу — https://… (або http://localhost для розробки)');
  }
  const named = versionFromUrl(moduleId, url);
  const typed = typeof input.version === 'string' ? input.version.trim() : '';
  if (typed && !VERSION_RE.test(typed)) throw new ModuleCatalogError('Версія — три числа через крапку, як 2.9.3');
  if (named && typed && named !== typed) {
    throw new ModuleCatalogError(`Адреса називає версію ${named}, а вказано ${typed}`);
  }
  const version = named ?? typed;
  if (!version) {
    throw new ModuleCatalogError(
      `В адресі не видно версії модуля «${moduleId}» — це адреса іншого модуля або не релізу. Вкажіть версію окремо, якщо адреса правильна`
    );
  }
  const minHost =
    typeof input.minHostPlatform === 'number' && Number.isInteger(input.minHostPlatform) && input.minHostPlatform > 0
      ? input.minHostPlatform
      : null;
  const keyId = typeof input.keyId === 'string' && /^[0-9a-f]{8,64}$/i.test(input.keyId) ? input.keyId : null;
  const builtAtMs = typeof input.builtAt === 'string' ? Date.parse(input.builtAt) : NaN;
  const builtAt = Number.isFinite(builtAtMs) ? new Date(builtAtMs).toISOString() : null;
  // A presentation that does not pass is left out, and the release registers
  // without it: the bundle is published either way.
  const presentation = sanitizePresentation(moduleId, input.presentation);
  const presentationJson = presentation ? JSON.stringify(presentation) : null;

  const existing = await pool.query(`SELECT * FROM pos_module_releases WHERE module_id = $1 AND version = $2`, [
    moduleId,
    version,
  ]);
  if (existing.rows.length) {
    const row = mapRelease(existing.rows[0]);
    if (row.url !== url && input.source !== 'upload') {
      throw new ModuleCatalogError(`Версія ${version} модуля «${moduleId}» уже зареєстрована за іншою адресою`, 409);
    }
    // What a workflow registered stays as it registered it: the same version
    // registered again by hand (the operator's page) does not touch the card
    // of a release that came under the upload secret. And the workflow's word
    // replaces whatever came before it — a build with no card leaves none,
    // rather than keeping a card an operator's page sent and making it the
    // workflow's (which no later registration by hand could correct).
    const updated = await pool.query(
      `UPDATE pos_module_releases
          SET url = $2,
              min_host_platform = COALESCE($3, min_host_platform),
              key_id = COALESCE($4, key_id),
              built_at = COALESCE($5, built_at),
              source = CASE WHEN $6 = 'upload' THEN 'upload' ELSE source END,
              presentation = CASE
                WHEN $6 = 'upload' AND source <> 'upload' THEN $7::jsonb
                WHEN source = 'upload' AND $6 <> 'upload' THEN presentation
                ELSE COALESCE($7::jsonb, presentation)
              END
        WHERE id = $1
        RETURNING *`,
      [row.id, url, minHost, keyId, builtAt, input.source, presentationJson]
    );
    const release = mapRelease(updated.rows[0]);
    // A re-run of the workflow after the first one published and then failed here.
    const card_created = input.source === 'upload' ? await cardFromRelease(release) : false;
    return { release, status: 'already', card_created };
  }
  const inserted = await pool.query(
    `INSERT INTO pos_module_releases (module_id, version, url, min_host_platform, key_id, built_at, source, presentation)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
     ON CONFLICT (module_id, version) DO UPDATE SET url = pos_module_releases.url
     RETURNING *`,
    [moduleId, version, url, minHost, keyId, builtAt, input.source, presentationJson]
  );
  const release = mapRelease(inserted.rows[0]);
  const card_created = input.source === 'upload' ? await cardFromRelease(release) : false;
  return { release, status: 'registered', card_created };
}

/** Register a release for a module of the catalog — the operator's «Зареєструвати реліз». */
export async function registerCatalogRelease(
  moduleId: string,
  body: { url?: unknown; version?: unknown; min_host_platform?: unknown; key_id?: unknown; built_at?: unknown; presentation?: unknown }
): Promise<{ module: CatalogModule; release: ModuleRelease; status: RegisteredRelease['status'] }> {
  if (!(await getCatalogModule(moduleId))) throw new ModuleCatalogError('Модуля немає в каталозі', 404);
  if (typeof body.url !== 'string' || !body.url.trim()) throw new ModuleCatalogError('Вставте адресу релізу');
  const result = await registerRelease({
    moduleId,
    url: body.url,
    version: typeof body.version === 'string' ? body.version : null,
    minHostPlatform: typeof body.min_host_platform === 'number' ? body.min_host_platform : null,
    keyId: typeof body.key_id === 'string' ? body.key_id : null,
    builtAt: typeof body.built_at === 'string' ? body.built_at : null,
    source: 'manual',
    // What the page read off the release's signed manifest (it verified the
    // signature in the browser; the server does not fetch the address to check
    // again, so this is the operator's word — no more than the card form
    // already lets them type). Kept with the release and applied to the card
    // when the operator makes it current; it never lists a new module and
    // never replaces a card a workflow brought.
    presentation: body.presentation,
  });
  const module = await getCatalogModule(moduleId);
  if (!module) throw new ModuleCatalogError('Модуля немає в каталозі', 404);
  return { module, release: result.release, status: result.status };
}

/**
 * The card as it was before a release became current — what a rollout keeps so
 * that «Відкотити» can give it back (migration 125, `card_before`).
 */
export interface CardBefore {
  /** The release's presentation replaced the card; false — the card was left as it was. */
  taken: boolean;
  title: string;
  route_path: string;
  nav: ModuleRemoteNavEntry[];
  icon: string | null;
  verticals: string[];
  requires: string[];
  description: string | null;
  /**
   * The build's description written into an empty one: a rollback empties the
   * description again only while it is still this text.
   */
  description_filled: string | null;
  card_release_id: number | null;
  listed_by_release: boolean;
}

async function inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * The write behind «make current», on the caller's connection — run it in a
 * transaction (it is two statements): a rollout records it in the same
 * transaction as its own journal row. `null` leaves the module with no current
 * release (a rollback of the release that was the module's first). Throws when
 * the release is not one of this module's.
 *
 * The card follows the release (СА3-В): a release that declares the module's
 * presentation brings it to the card as it becomes current — the name, the
 * page, the menu row, the icon, the types of business and the dependencies —
 * so a tick always connects a release with its own card. The operator's
 * description stays (the build's only fills an empty one), and so do the
 * card's place in the catalog and its switch. A release with no presentation
 * (an older one) leaves the card as it is, and so does `takeCard: false` — a
 * rollback, which puts back the card it kept instead (`restoreCard`).
 *
 * Answers the card as it was before (null for `null`), for a rollout to keep.
 */
export async function writeCurrentRelease(
  db: Pick<PoolClient, 'query'>,
  moduleId: string,
  releaseId: number | null,
  options: { takeCard?: boolean } = {}
): Promise<CardBefore | null> {
  if (releaseId === null) {
    await db.query(`UPDATE pos_module_catalog SET current_release_id = NULL, updated_at = NOW() WHERE id = $1`, [moduleId]);
    return null;
  }
  const card = await db.query(
    `SELECT title, route_path, nav, icon, verticals, requires, description, card_release_id, listed_by_release
       FROM pos_module_catalog WHERE id = $1 FOR UPDATE`,
    [moduleId]
  );
  const updated = await db.query(
    `UPDATE pos_module_catalog c
        SET current_release_id = r.id, listed_by_release = FALSE, updated_at = NOW()
       FROM pos_module_releases r
      WHERE c.id = $1 AND r.id = $2 AND r.module_id = c.id
      RETURNING r.presentation`,
    [moduleId, releaseId]
  );
  if (!updated.rows.length || !card.rows.length) throw new ModuleCatalogError('Такого релізу в цього модуля немає', 404);
  const was = card.rows[0];
  const before: CardBefore = {
    taken: false,
    title: String(was.title),
    route_path: String(was.route_path),
    nav: (was.nav as ModuleRemoteNavEntry[] | null) ?? [],
    icon: (was.icon as string | null) ?? null,
    verticals: (was.verticals as string[] | null) ?? [],
    requires: (was.requires as string[] | null) ?? [],
    description: (was.description as string | null) ?? null,
    description_filled: null,
    card_release_id: was.card_release_id == null ? null : Number(was.card_release_id),
    listed_by_release: was.listed_by_release === true,
  };
  const presentation = options.takeCard === false ? null : sanitizePresentation(moduleId, updated.rows[0].presentation);
  if (!presentation) return before;
  const facts = cardFactsOf(moduleId, presentation);
  await db.query(
    `UPDATE pos_module_catalog
        SET title = $2, route_path = $3, nav = $4::jsonb, icon = $5, verticals = $6, requires = $7,
            description = COALESCE(description, $8), card_release_id = $9, updated_at = NOW()
      WHERE id = $1`,
    [moduleId, facts.title, facts.route_path, JSON.stringify(facts.nav), facts.icon, facts.verticals, facts.requires, presentation.description, releaseId]
  );
  return { ...before, taken: true, description_filled: before.description === null ? presentation.description : null };
}

/**
 * «Відкотити» gives the card back as it was before the rollout — only while it
 * is still the card the rollout gave it (`card_release_id` = that release): one
 * the operator has edited since, or that another release has replaced, is left
 * as it is and the answer says so. The description goes back to empty only
 * while it is still the build's text the rollout filled it with.
 */
export async function restoreCard(
  db: Pick<PoolClient, 'query'>,
  moduleId: string,
  before: CardBefore,
  fromReleaseId: number
): Promise<boolean> {
  const restored = await db.query(
    `UPDATE pos_module_catalog
        SET title = $2, route_path = $3, nav = $4::jsonb, icon = $5, verticals = $6, requires = $7,
            description = CASE WHEN $8::text IS NOT NULL AND description IS NOT DISTINCT FROM $8::text THEN NULL ELSE description END,
            card_release_id = $9, updated_at = NOW()
      WHERE id = $1 AND card_release_id = $10
      RETURNING id`,
    [
      moduleId,
      before.title,
      before.route_path,
      JSON.stringify(before.nav),
      before.icon,
      before.verticals,
      before.requires,
      before.description_filled,
      before.card_release_id,
      fromReleaseId,
    ]
  );
  return restored.rows.length > 0;
}

/** Make a registered release the one a tick connects. Moves no store. */
export async function setCurrentRelease(moduleId: string, releaseId: unknown): Promise<CatalogModule> {
  if (typeof releaseId !== 'number' || !Number.isInteger(releaseId) || releaseId <= 0) {
    throw new ModuleCatalogError('release_id — номер релізу');
  }
  // One transaction: the current release and the card it brings change together or not at all.
  await inTransaction((client) => writeCurrentRelease(client, moduleId, releaseId));
  const module = await getCatalogModule(moduleId);
  if (!module) throw new ModuleCatalogError('Модуля немає в каталозі', 404);
  return module;
}

// ── Connecting with a tick ─────────────────────────────────────────────────

/** The `module_remotes` entry a catalog card and one of its releases make. */
export function composeEntry(module: Pick<CatalogModule, 'title' | 'route_path' | 'nav' | 'icon'>, release: Pick<ModuleRelease, 'url'>): ModuleRemoteEntry {
  return {
    url: release.url,
    title: module.title,
    routePath: module.route_path,
    nav: module.nav,
    ...(module.icon ? { icon: module.icon } : {}),
  };
}

const verticalTitle = (id: string): string => (hasVertical(id) ? getVertical(id as VerticalId).title : id);

const PROVIDER_TITLE: Record<string, string> = { checkbox: 'Checkbox', cashalot: 'Cashalot', vchasno: 'Вчасно.Каса', echeck: 'єЧек' };
const providerTitle = (id: string): string => PROVIDER_TITLE[id] ?? id;

/**
 * The entries a list of ticks stands for, each from its card and its current
 * release — or the reason, in the operator's words, why one cannot be
 * connected to this store. The guards of `core/modules.ts` run afterwards on
 * the whole map and say the same things in English; these checks exist so the
 * operator reads Ukrainian and the name of the module, not its id.
 *
 * `remotes` is the map the store would have without the ticks.
 */
export async function entriesForConnect(
  ids: readonly string[],
  ctx: { vertical: string; fiscalProvider: string | null; remotes: Readonly<Record<string, unknown>> }
): Promise<Record<string, ModuleRemoteEntry>> {
  const catalog = (await listCatalog()).modules;
  const byId = new Map(catalog.map((m) => [m.id, m]));
  const titleOf = (id: string): string => byId.get(id)?.title ?? id;
  const out: Record<string, ModuleRemoteEntry> = {};

  for (const id of ids) {
    const module = byId.get(id);
    if (!module) throw new ModuleCatalogError(`Модуля «${id}» немає в каталозі`);
    if (!module.is_active) throw new ModuleCatalogError(`Модуль «${module.title}» вимкнено в каталозі`);
    if (!module.current) {
      throw new ModuleCatalogError(`У модуля «${module.title}» немає поточного релізу — зареєструйте реліз на сторінці модуля`);
    }
    if (module.verticals.length > 0 && !module.verticals.includes(ctx.vertical)) {
      throw new ModuleCatalogError(
        `Модуль «${module.title}» — для типу «${module.verticals.map(verticalTitle).join('», «')}», а магазин — «${verticalTitle(ctx.vertical)}»`
      );
    }
    if (module.kind === 'fiscal') {
      const provider = id.slice(FISCAL_PREFIX.length);
      if (ctx.fiscalProvider && isFiscalProviderId(ctx.fiscalProvider) && ctx.fiscalProvider !== provider) {
        throw new ModuleCatalogError(
          `У магазині налаштовано ПРРО ${providerTitle(ctx.fiscalProvider)}, а модуль «${module.title}» — для ${providerTitle(provider)}`
        );
      }
    }
    // One sell screen and one ПРРО per store: a second module of the same role
    // would sit there doing nothing, or win a route by the order of a list.
    if (module.kind !== 'feature') {
      const prefix = module.kind === 'fiscal' ? FISCAL_PREFIX : VERTICAL_MODULE_PREFIX;
      const other = [...Object.keys(ctx.remotes), ...ids].find((x) => x !== id && x.startsWith(prefix));
      if (other) {
        throw new ModuleCatalogError(`У магазині вже є «${titleOf(other)}» — спершу відключіть його, тоді підключайте «${module.title}»`);
      }
    }
    out[id] = composeEntry(module, module.current);
  }

  for (const id of ids) {
    const missing = (MODULE_REQUIRES[id] ?? []).filter((need) => !(need in ctx.remotes) && !(need in out));
    if (missing.length > 0) {
      throw new ModuleCatalogError(
        `Модулю «${titleOf(id)}» потрібен модуль «${missing.map(titleOf).join('», «')}» — підключіть і його`
      );
    }
  }
  return out;
}
