// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/super.service.ts — what the super admin can see and change across
// every store (TechDocs/POS_SUPER_ADMIN.md). Deliberately narrow: the two
// module-configuration columns, nothing else. Validation is the exact path the
// owner's `PATCH /store` takes, so the super admin cannot store anything an
// owner could not. Plus the one thing only it can do: open a store for a new
// client (`createStore`, TechDocs/POS_ONBOARDING.md).

import { pool } from '../db.js';
import { logger } from '../logger.js';
import { updateStore, type StorePatch } from './analytics.service.js';
import { createSupportSession, type AuthResponse } from './auth.service.js';
import { superKeyId, superTokenExpiry } from './core/superAuth.js';
import { sessionOf } from './super-audit.js';
import {
  assertSingleFiscalRemote,
  assertRequiredRemotes,
  assertSingleVerticalRemote,
  effectiveEnabledModules,
  isAllowedRemoteUrl,
  ModuleRemoteConflictError,
  sanitizeEnabledModules,
  sanitizeModuleRemotes,
  type ModuleRemoteEntry,
} from './core/modules.js';
import { hashPassword } from './core/crypto.js';
import { getFiscalSettings } from './fiscal/settings.service.js';
import { attentionDocSql } from './fiscal/ledger.js';
import { isFiscalProviderId } from './fiscal/types.js';
import { invalidatePublicMenu } from './public-menu/menu.service.js';
import { getVertical, hasVertical, verticalOrDefault } from './verticals/index.js';
import { WEIGHABLE_UNITS, WEIGHED_PRICE_PER } from './weighed.js';
import type { AttributeValues, VerticalDefinition, VerticalId } from './verticals/types.js';
import { isStoreStatus, storeHealth, type StoreHealth, type StoreStatus } from './super-health.js';
import { entriesForConnect, ModuleCatalogError } from './module-catalog.service.js';

export interface SuperStoreRow {
  id: number;
  name: string;
  slug: string;
  currency: string;
  created_at: string;
  /** What the store sells — the one column only the super admin may write. */
  vertical: VerticalId;
  /** Effective set (defaults applied), not the raw column. */
  enabled_modules: string[];
  module_remotes: Record<string, string | ModuleRemoteEntry>;
  /**
   * Modules the operator keeps on the version the store runs (СА3-Б,
   * `pos_module_pins`): a rollout for everyone and the bulk update pass them
   * by. The reason is the operator's note — it never reaches the store.
   */
  module_pins: Record<string, { reason: string | null; pinned_at: string }>;
  live_tiktok_username: string | null;
  /**
   * The Live Shop's attribution on the store's paper and guest menu — written
   * only here, never by the owner (migration 108).
   */
  attribution: boolean;
  fiscal: { enabled: boolean; provider: string | null };
  staff_count: number;
  last_sale_at: string | null;
  /**
   * Where the store stands for the operator — a demo, a client being
   * connected, a client that works, one on pause, one that left
   * (`pos_super_store_cards`, migration 119). No card → `live`.
   */
  status: StoreStatus;
  /** The support's own contact for the store («Олена, +380…»), and their note. */
  contact: string | null;
  note: string | null;
  /** What the store did lately — counts only, on its own calendar (СА2). */
  activity: {
    receipts_today: number;
    receipts_7d: number;
    receipts_prev_28d: number;
    /** Goods' value less refunds, last 7 days. */
    turnover_7d_cents: number;
    first_sale_at: string | null;
    /** Whole days since the last sale that was not voided; null — never sold. */
    days_silent: number | null;
    products: number;
    last_login_at: string | null;
  };
  /** ПРРО work that will not resolve itself: what the owner's worklist counts. */
  fiscal_attention: { docs: number; sessions: number; shifts: number };
  health: StoreHealth;
  /** The group of stores of one owner it is in (СК1, migration 128) — null for a store on its own. */
  store_group: { id: number; name: string } | null;
  /**
   * Other stores that name the same TikTok account (`live_tiktok_username`,
   * case-blind, without «@»): they share one broadcast and one Nova Poshta key.
   * `same_group` — the other store is in this store's group, i.e. one owner;
   * otherwise somebody may be using an account that is not theirs.
   */
  tiktok_shared_with: Array<{ id: number; name: string; same_group: boolean }>;
}

/** A request the super admin made that the validation rules reject → 400. */
export class SuperValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SuperValidationError';
  }
}

/** A request that collides with a row already there (a taken store code) → 409. */
export class SuperConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SuperConflictError';
  }
}

/**
 * A store with what the operator needs to tell at a glance whether to worry.
 *
 * Counts only, never a receipt: how many sales, not what was sold. «Today» and
 * «days silent» are on the STORE's calendar (`pos_stores.timezone`), as
 * analytics are — a café in Kyiv has not gone quiet because UTC's day turned.
 * The sales aggregate reads the last five weeks through the
 * `(store_id, created_at)` index; voided sales count nowhere. The fiscal
 * figures are the owner's own worklist (`listAttentionDocs`), counted.
 */
const STORE_SELECT = `
  SELECT s.id, s.name, s.slug, s.currency, s.created_at, s.vertical, s.timezone,
         s.enabled_modules, s.module_remotes, s.live_tiktok_username, s.attribution,
         fs.enabled AS fiscal_enabled, fs.provider AS fiscal_provider,
         s.store_group_id, sg.name AS store_group_name, tiktok.shared AS tiktok_shared,
         (SELECT count(*)::int FROM pos_staff st WHERE st.store_id = s.id AND st.is_active) AS staff_count,
         (SELECT max(sa.created_at) FROM pos_sales sa WHERE sa.store_id = s.id) AS last_sale_at,
         COALESCE(card.status, 'live') AS card_status, card.contact AS card_contact, card.note AS card_note,
         (SELECT COALESCE(jsonb_object_agg(pin.module_id,
                   jsonb_build_object('reason', pin.reason, 'pinned_at', pin.created_at)), '{}'::jsonb)
            FROM pos_module_pins pin WHERE pin.store_id = s.id) AS module_pins,
         COALESCE(agg.receipts_today, 0) AS receipts_today,
         COALESCE(agg.receipts_7d, 0) AS receipts_7d,
         COALESCE(agg.receipts_prev_28d, 0) AS receipts_prev_28d,
         COALESCE(agg.turnover_7d_cents, 0) AS turnover_7d_cents,
         life.first_sale_at,
         ((NOW() AT TIME ZONE s.timezone)::date - (life.last_live_sale_at AT TIME ZONE s.timezone)::date) AS days_silent,
         ((NOW() AT TIME ZONE s.timezone)::date - (s.created_at AT TIME ZONE s.timezone)::date) AS days_since_created,
         (SELECT count(*)::int FROM pos_products p WHERE p.store_id = s.id AND p.is_active) AS products,
         (SELECT max(se.created_at) FROM pos_sessions se
           WHERE se.store_id = s.id AND se.support_session_id IS NULL) AS last_login_at,
         (SELECT count(*)::int FROM pos_fiscal_receipts r
           WHERE r.store_id = s.id
             AND ${attentionDocSql('r')}) AS fiscal_docs,
         (SELECT count(*)::int FROM pos_fiscal_offline_sessions o
           WHERE o.store_id = s.id AND o.status = 'stuck') AS fiscal_sessions,
         (SELECT count(*)::int FROM pos_fiscal_shifts sh
           WHERE sh.store_id = s.id AND sh.status = 'error') AS fiscal_shifts
  FROM pos_stores s
  LEFT JOIN pos_fiscal_settings fs ON fs.store_id = s.id
  LEFT JOIN pos_super_store_cards card ON card.store_id = s.id
  LEFT JOIN pos_store_groups sg ON sg.id = s.store_group_id
  LEFT JOIN LATERAL (
    SELECT count(*) FILTER (
             WHERE (sa.created_at AT TIME ZONE s.timezone)::date = (NOW() AT TIME ZONE s.timezone)::date
           )::int AS receipts_today,
           count(*) FILTER (WHERE sa.created_at >= NOW() - INTERVAL '7 days')::int AS receipts_7d,
           count(*) FILTER (WHERE sa.created_at < NOW() - INTERVAL '7 days')::int AS receipts_prev_28d,
           COALESCE(sum(sa.total_cents - sa.refunded_cents)
             FILTER (WHERE sa.created_at >= NOW() - INTERVAL '7 days'), 0)::bigint AS turnover_7d_cents
      FROM pos_sales sa
     WHERE sa.store_id = s.id AND sa.status <> 'voided' AND sa.created_at >= NOW() - INTERVAL '35 days'
  ) agg ON TRUE
  LEFT JOIN LATERAL (
    SELECT min(sa.created_at) AS first_sale_at, max(sa.created_at) AS last_live_sale_at
      FROM pos_sales sa
     WHERE sa.store_id = s.id AND sa.status <> 'voided'
  ) life ON TRUE
  LEFT JOIN LATERAL (
    -- Other stores that name the same TikTok account: one broadcast, one LIVE
    -- user and, since track ДС, one Nova Poshta key between them. Compared as
    -- TikTok compares names — case-blind, without a leading «@».
    SELECT json_agg(json_build_object(
             'id', o.id,
             'name', o.name,
             'same_group', o.store_group_id IS NOT NULL AND o.store_group_id = s.store_group_id
           ) ORDER BY o.id) AS shared
      FROM pos_stores o
     WHERE o.id <> s.id
       AND NULLIF(lower(ltrim(btrim(s.live_tiktok_username), '@')), '') IS NOT NULL
       AND lower(ltrim(btrim(o.live_tiktok_username), '@')) = lower(ltrim(btrim(s.live_tiktok_username), '@'))
  ) tiktok ON TRUE`;

const iso = (value: unknown): string | null =>
  value == null ? null : value instanceof Date ? value.toISOString() : String(value);

function pinsOf(value: unknown): SuperStoreRow['module_pins'] {
  const out: SuperStoreRow['module_pins'] = {};
  if (!value || typeof value !== 'object') return out;
  for (const [id, raw] of Object.entries(value as Record<string, { reason?: unknown; pinned_at?: unknown }>)) {
    out[id] = {
      reason: typeof raw?.reason === 'string' && raw.reason ? raw.reason : null,
      pinned_at: raw?.pinned_at ? new Date(String(raw.pinned_at)).toISOString() : '',
    };
  }
  return out;
}

function mapRow(row: Record<string, unknown>): SuperStoreRow {
  const created = row.created_at as Date | string;
  const lastSale = row.last_sale_at as Date | string | null;
  const status: StoreStatus = isStoreStatus(row.card_status) ? row.card_status : 'live';
  const daysSilent = row.days_silent == null ? null : Math.max(0, Number(row.days_silent));
  const receipts7d = Number(row.receipts_7d ?? 0);
  const receiptsPrev28d = Number(row.receipts_prev_28d ?? 0);
  return {
    id: Number(row.id),
    name: String(row.name),
    slug: String(row.slug),
    currency: String(row.currency),
    created_at: created instanceof Date ? created.toISOString() : String(created),
    vertical: verticalOrDefault(row.vertical as string | null).id,
    enabled_modules: effectiveEnabledModules(row.enabled_modules as string[] | null),
    module_remotes: (row.module_remotes as SuperStoreRow['module_remotes'] | null) ?? {},
    module_pins: pinsOf(row.module_pins),
    live_tiktok_username: (row.live_tiktok_username as string | null) ?? null,
    attribution: row.attribution === true,
    fiscal: {
      enabled: Boolean(row.fiscal_enabled),
      provider: isFiscalProviderId(row.fiscal_provider) ? String(row.fiscal_provider) : null,
    },
    staff_count: Number(row.staff_count ?? 0),
    last_sale_at: lastSale == null ? null : lastSale instanceof Date ? lastSale.toISOString() : String(lastSale),
    status,
    contact: (row.card_contact as string | null) ?? null,
    note: (row.card_note as string | null) ?? null,
    activity: {
      receipts_today: Number(row.receipts_today ?? 0),
      receipts_7d: receipts7d,
      receipts_prev_28d: receiptsPrev28d,
      turnover_7d_cents: Number(row.turnover_7d_cents ?? 0),
      first_sale_at: iso(row.first_sale_at),
      days_silent: daysSilent,
      products: Number(row.products ?? 0),
      last_login_at: iso(row.last_login_at),
    },
    fiscal_attention: {
      docs: Number(row.fiscal_docs ?? 0),
      sessions: Number(row.fiscal_sessions ?? 0),
      shifts: Number(row.fiscal_shifts ?? 0),
    },
    health: storeHealth({
      status,
      daysSinceCreated: Number(row.days_since_created ?? 0),
      daysSilent,
      receipts7d,
      receiptsPrev28d,
    }),
    store_group:
      row.store_group_id == null ? null : { id: Number(row.store_group_id), name: String(row.store_group_name) },
    tiktok_shared_with: Array.isArray(row.tiktok_shared)
      ? (row.tiktok_shared as Array<{ id: unknown; name: unknown; same_group: unknown }>).map((o) => ({
          id: Number(o.id),
          name: String(o.name),
          same_group: o.same_group === true,
        }))
      : [],
  };
}

export async function listStores(): Promise<SuperStoreRow[]> {
  const result = await pool.query(`${STORE_SELECT} ORDER BY s.id ASC`);
  return result.rows.map(mapRow);
}

export async function getStore(storeId: number): Promise<SuperStoreRow | null> {
  const result = await pool.query(`${STORE_SELECT} WHERE s.id = $1`, [storeId]);
  return result.rows.length ? mapRow(result.rows[0]) : null;
}

/**
 * Same checks as the owner's `PATCH /store`: the fiscal-* guard needs the
 * store's configured provider, the vertical-* guard the vertical it will have
 * once this request lands — which is why `vertical` is a parameter rather than
 * another read. Throws `SuperValidationError` for either conflict;
 * `sanitizeModuleRemotes` silently drops malformed entries, exactly as it does
 * for the owner.
 */
async function validatedRemotes(
  storeId: number,
  input: unknown,
  vertical: VerticalId
): Promise<Record<string, string | ModuleRemoteEntry>> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new SuperValidationError('module_remotes must be an object');
  }
  const sanitized = sanitizeModuleRemotes(input);
  const fiscal = await getFiscalSettings(storeId);
  try {
    assertSingleFiscalRemote(sanitized, fiscal?.provider ?? null);
    assertSingleVerticalRemote(sanitized, vertical);
    assertRequiredRemotes(sanitized);
  } catch (error) {
    if (error instanceof ModuleRemoteConflictError) throw new SuperValidationError(error.message);
    throw error;
  }
  return sanitized;
}

/**
 * Write `pos_stores.vertical`.
 *
 * Its own statement rather than a `StorePatch` field: the column is not in
 * `STORE_PATCH_COLUMNS`, which is exactly what makes it unwritable through the
 * owner's `PATCH /store`. In a transaction because changing what a shop sells
 * also changes how every variant label reads — migration 035 adds that
 * recompute here, next to the write it belongs to.
 */
async function setStoreVertical(storeId: number, vertical: VerticalId): Promise<void> {
  const def = getVertical(vertical);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await assertPricesKeepMeaning(client, storeId, def);
    await client.query(`UPDATE pos_stores SET vertical = $1, updated_at = NOW() WHERE id = $2`, [
      vertical,
      storeId,
    ]);
    const relabelled = await relabelStoreVariants(client, storeId, def);
    await client.query('COMMIT');
    logger.info('pos super: store vertical changed', { storeId, vertical, relabelled });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

/**
 * Refuse a vertical under which some variant's price would mean something else
 * (migration 075). `price_per` is derived from the unit under the store's
 * vertical on every write, so a variant whose stored basis the new vertical
 * would derive differently — a weighed cheese in a store moved to the café,
 * a café's per-gram ingredient in one moved to groceries — would change its
 * price a thousandfold the first time anybody saved it. Among clothing,
 * flowers and the café this never fires: none of them sells by weight.
 */
async function assertPricesKeepMeaning(
  client: Queryable,
  storeId: number,
  def: VerticalDefinition
): Promise<void> {
  const weighable = def.weighedUnits.filter((unit) => WEIGHABLE_UNITS.includes(unit));
  const result = await client.query(
    `SELECT COUNT(*)::int AS n
       FROM pos_variants
      WHERE store_id = $1
        AND price_per <> CASE WHEN unit = ANY($2::text[]) THEN $3::int ELSE 1 END`,
    [storeId, weighable, WEIGHED_PRICE_PER]
  );
  const n = Number(result.rows[0]?.n ?? 0);
  if (n > 0) {
    throw new SuperValidationError(
      `Варіантів, чия ціна в типі «${def.title}» означала б інше (за 1 кг замість 1 г чи навпаки): ${n}. ` +
        'Ціна змінилася б у 1000 разів — спершу переведіть ці варіанти в іншу одиницю або залиште тип магазину.'
    );
  }
}

/**
 * Recompute every stored caption of a store under a new vertical.
 *
 * The attribute bags are left exactly as they are — a florist's `length_cm`
 * stays on the row even while the store is set to clothing, so moving back
 * restores the old captions verbatim. Keys the new vertical does not declare
 * simply do not appear in its label, which is why this reads `labelOf`
 * directly rather than going through `normalizeAttributes` (that one rejects
 * unknown keys, which is right on a write and wrong here).
 *
 * Returns how many rows it touched, for the log.
 */
async function relabelStoreVariants(
  client: Queryable,
  storeId: number,
  def: VerticalDefinition
): Promise<number> {
  const variants = await client.query(
    `SELECT id, attributes FROM pos_variants WHERE store_id = $1`,
    [storeId]
  );
  if (variants.rows.length > 0) {
    const ids = variants.rows.map((row) => Number(row.id));
    const labels = variants.rows.map((row) =>
      def.labelOf((row.attributes as AttributeValues | null) ?? {})
    );
    await client.query(
      `UPDATE pos_variants v
          SET label = x.label, updated_at = NOW()
         FROM unnest($1::bigint[], $2::text[]) AS x(id, label)
        WHERE v.id = x.id AND v.label IS DISTINCT FROM x.label`,
      [ids, labels]
    );
  }

  // Draft receipts carry captions of products that do not exist yet.
  const placeholders = await client.query(
    `SELECT l.id, l.placeholder_attributes
       FROM pos_stock_document_lines l
       JOIN pos_stock_documents d ON d.id = l.document_id
      WHERE l.store_id = $1 AND l.is_placeholder = TRUE AND d.status = 'draft'`,
    [storeId]
  );
  if (placeholders.rows.length > 0) {
    const ids = placeholders.rows.map((row) => Number(row.id));
    const labels = placeholders.rows.map((row) =>
      def.labelOf((row.placeholder_attributes as AttributeValues | null) ?? {})
    );
    await client.query(
      `UPDATE pos_stock_document_lines l
          SET placeholder_label = x.label
         FROM unnest($1::bigint[], $2::text[]) AS x(id, label)
        WHERE l.id = x.id AND l.placeholder_label IS DISTINCT FROM x.label`,
      [ids, labels]
    );
  }

  return variants.rows.length;
}

export async function patchStoreModules(
  storeId: number,
  body: {
    enabled_modules?: unknown;
    module_remotes?: unknown;
    vertical?: unknown;
    attribution?: unknown;
    status?: unknown;
    contact?: unknown;
    note?: unknown;
    /**
     * Module ids to connect from the catalog (СА3-А): the server composes each
     * entry from the module's card and its current release, so the operator
     * ticks a module instead of typing its address.
     */
    connect?: unknown;
  }
): Promise<SuperStoreRow | null> {
  const current = await getStore(storeId);
  if (!current) return null;
  const card = cardPatchOf(body);
  if (body.attribution !== undefined && typeof body.attribution !== 'boolean') {
    throw new SuperValidationError('attribution must be true or false');
  }

  // Validate everything against the state this request would produce, before
  // writing anything: setting `vertical: clothing` while `vertical-flowers` is
  // registered and registering `vertical-flowers` on a clothing store are the
  // same mistake, and both have to fail whichever order they arrive in — or
  // together in one body.
  let vertical: VerticalId | undefined;
  if (body.vertical !== undefined) {
    if (!hasVertical(body.vertical)) {
      throw new SuperValidationError(`unknown vertical "${String(body.vertical)}"`);
    }
    vertical = body.vertical;
  }
  const effectiveVertical = vertical ?? current.vertical;

  const patch: StorePatch = {};
  if (body.enabled_modules !== undefined) {
    if (!Array.isArray(body.enabled_modules)) {
      throw new SuperValidationError('enabled_modules must be an array');
    }
    patch.enabled_modules = sanitizeEnabledModules(body.enabled_modules);
  }
  const connect = connectIdsOf(body.connect);
  if (connect.length > 0) {
    // The map the store would have without the ticks, then the ticked modules
    // on top — one validation of the whole, exactly as for a typed entry.
    const base = body.module_remotes !== undefined ? body.module_remotes : current.module_remotes;
    patch.module_remotes = await composeConnect(storeId, connect, base, effectiveVertical);
  } else if (body.module_remotes !== undefined) {
    patch.module_remotes = await validatedRemotes(storeId, body.module_remotes, effectiveVertical);
  } else if (vertical !== undefined) {
    // The vertical moved but the remotes did not: the entry already stored has
    // to still be legal against the new column, or the till would download a
    // module the sell screen never asks for.
    await validatedRemotes(storeId, current.module_remotes, effectiveVertical);
  }
  // A pin means the same thing on this page as in a rollout: the module stays
  // on the address it runs. Taking the module away is allowed — its pin leaves
  // with it, below.
  if (patch.module_remotes) assertPinsKept(current, patch.module_remotes);

  if (vertical !== undefined && vertical !== current.vertical) {
    await setStoreVertical(storeId, vertical);
  }
  await updateStore(storeId, patch);
  if (patch.module_remotes && 'tables' in patch.module_remotes && !('tables' in current.module_remotes)) {
    await ensureFirstHall(storeId);
  }
  if (patch.module_remotes) {
    // A pin is about a module the store runs: one that left takes its pin along.
    await pool.query(`DELETE FROM pos_module_pins WHERE store_id = $1 AND NOT (module_id = ANY($2::text[]))`, [
      storeId,
      Object.keys(patch.module_remotes),
    ]);
  }
  if (typeof body.attribution === 'boolean' && body.attribution !== current.attribution) {
    // Its own statement, like `vertical`: the column is not in
    // `STORE_PATCH_COLUMNS`, which is what keeps the owner from writing it.
    await pool.query('UPDATE pos_stores SET attribution = $2 WHERE id = $1', [storeId, body.attribution]);
    // The guest menu is cached per process; its footer changes with this.
    invalidatePublicMenu(storeId);
  }
  if (card) await writeStoreCard(storeId, card);
  return getStore(storeId);
}

/**
 * The store's map with the ticked modules composed in from the catalog, checked
 * whole (`validatedRemotes`) — what a `connect` would write, without writing.
 */
async function composeConnect(
  storeId: number,
  connect: string[],
  base: unknown,
  vertical: VerticalId
): Promise<Record<string, string | ModuleRemoteEntry>> {
  if (!base || typeof base !== 'object' || Array.isArray(base)) {
    throw new SuperValidationError('module_remotes must be an object');
  }
  const fiscal = await getFiscalSettings(storeId);
  let composed: Record<string, ModuleRemoteEntry>;
  try {
    composed = await entriesForConnect(connect, {
      vertical,
      fiscalProvider: fiscal?.provider ?? null,
      remotes: base as Record<string, unknown>,
    });
  } catch (error) {
    if (error instanceof ModuleCatalogError) throw new SuperValidationError(error.message);
    throw error;
  }
  const merged = await validatedRemotes(storeId, { ...(base as Record<string, unknown>), ...composed }, vertical);
  const dropped = connect.filter((id) => !(id in merged));
  if (dropped.length > 0) {
    // The catalog's own card did not pass the stores' rules — a card edited
    // around the checks. Nothing is written rather than a module silently missing.
    throw new SuperValidationError(`Картка каталогу модуля «${dropped.join('», «')}» не проходить перевірку — виправте її на сторінці модуля`);
  }
  return merged;
}

/**
 * Would `patchStoreModules(storeId, { connect: [moduleId] })` pass? The same
 * composition, the same whole-map rules and pins, nothing written — so «Підключити
 * на всіх» refuses before the first store moves, not half-way through the group.
 */
export async function checkConnect(storeId: number, moduleId: string): Promise<void> {
  const current = await getStore(storeId);
  if (!current) throw new SuperValidationError('Магазин не знайдено');
  const merged = await composeConnect(storeId, [moduleId], current.module_remotes, current.vertical);
  assertPinsKept(current, merged);
}

/** The ticked module ids of a patch body: a list of strings, each once. */
function connectIdsOf(input: unknown): string[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input) || input.length > 20 || !input.every((id) => typeof id === 'string')) {
    throw new SuperValidationError('connect — список id модулів');
  }
  return [...new Set((input as string[]).map((id) => id.trim()).filter(Boolean))];
}

/**
 * «Столи» connected for the first time: the floor-plan editor needs one hall
 * to draw tables into (POS_TABLES.md) — the same one `createStore` gives a
 * store opened from a restaurant template. Only when the store has no hall at
 * all, so reconnecting the module never adds a second «Зала».
 */
async function ensureFirstHall(storeId: number): Promise<void> {
  await pool.query(
    `INSERT INTO pos_halls (store_id, name, sort_order, is_active)
     SELECT $1, 'Зала', 0, TRUE
      WHERE NOT EXISTS (SELECT 1 FROM pos_halls WHERE store_id = $1)`,
    [storeId]
  );
}

const CONTACT_MAX = 300;
const NOTE_MAX = 4000;

interface StoreCardPatch {
  status?: StoreStatus;
  /** `null` clears the field. */
  contact?: string | null;
  note?: string | null;
}

/**
 * The operator's own fields out of a patch body, or null when it carries none.
 * Checked before anything is written, like the rest of the body: a bad status
 * must not leave the modules half-saved.
 */
function cardPatchOf(body: { status?: unknown; contact?: unknown; note?: unknown }): StoreCardPatch | null {
  const out: StoreCardPatch = {};
  if (body.status !== undefined) {
    if (!isStoreStatus(body.status)) throw new SuperValidationError('Статус: demo, onboarding, live, paused або left');
    out.status = body.status;
  }
  const field = (value: unknown, max: number, name: string): string | null => {
    if (value === null) return null;
    if (typeof value !== 'string') throw new SuperValidationError(`${name}: текст`);
    const clean = value.trim();
    if (clean.length > max) throw new SuperValidationError(`${name}: до ${max} символів`);
    return clean === '' ? null : clean;
  };
  if (body.contact !== undefined) out.contact = field(body.contact, CONTACT_MAX, 'Контакт');
  if (body.note !== undefined) out.note = field(body.note, NOTE_MAX, 'Нотатка');
  return Object.keys(out).length ? out : null;
}

/** Upsert the store's card: an absent field keeps what is stored. */
async function writeStoreCard(storeId: number, patch: StoreCardPatch, db: Queryable = pool): Promise<void> {
  await db.query(
    `INSERT INTO pos_super_store_cards (store_id, status, contact, note)
     VALUES ($1, COALESCE($2, 'live'), $4, $6)
     ON CONFLICT (store_id) DO UPDATE
        SET status  = COALESCE($2, pos_super_store_cards.status),
            contact = CASE WHEN $3 THEN $4 ELSE pos_super_store_cards.contact END,
            note    = CASE WHEN $5 THEN $6 ELSE pos_super_store_cards.note END,
            updated_at = NOW()`,
    [
      storeId,
      patch.status ?? null,
      patch.contact !== undefined,
      patch.contact ?? null,
      patch.note !== undefined,
      patch.note ?? null,
    ]
  );
}

/**
 * The store code a till types at login. Lower case only: `loginWithPin`
 * lower-cases what the cashier typed and then compares it exactly, so a code
 * with a capital letter could never be entered with a PIN.
 */
const STORE_SLUG_RE = /^[a-z0-9][a-z0-9-]{2,40}$/;
const MIN_OWNER_PASSWORD = 10;

export interface CreateStoreInput {
  name?: unknown;
  slug?: unknown;
  /** A store whose configuration — vertical, modules, module remotes, menu look — the new one starts from. */
  template_store_id?: unknown;
  owner_login?: unknown;
  owner_password?: unknown;
  owner_name?: unknown;
  /**
   * A store group to open the store in (СК1): its owner is then the group's
   * person — the row is tied to it and the login and password above are not
   * asked for; the person's password opens the new store too.
   */
  store_group_id?: unknown;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * A real store for a new client (TechDocs/POS_ONBOARDING.md, O1): the store
 * row, its owner and — when the template seats guests — an empty hall the
 * owner draws tables into. From a template it copies only configuration
 * (vertical, enabled modules, module remotes, menu overrides, currency and
 * time zone): never a catalogue, staff, the QR-menu token, ПРРО or the
 * public profile — those are the client's own.
 *
 * The password is typed by the super admin and only ever leaves here hashed:
 * it is not logged and not returned.
 */
export async function createStore(input: CreateStoreInput): Promise<SuperStoreRow> {
  const name = text(input.name);
  if (name.length < 1 || name.length > 120) {
    throw new SuperValidationError('Назва магазину — від 1 до 120 символів');
  }
  const slug = text(input.slug).toLowerCase();
  if (!STORE_SLUG_RE.test(slug)) {
    throw new SuperValidationError(
      'Код магазину — від 3 до 41 символу: латинські малі літери, цифри й дефіс, на початку літера чи цифра'
    );
  }
  let groupId: number | null = null;
  if (input.store_group_id != null && input.store_group_id !== '') {
    groupId = Number(input.store_group_id);
    if (!Number.isInteger(groupId) || groupId <= 0) throw new SuperValidationError('Мережа — це id');
  }
  const login = text(input.owner_login);
  const password = typeof input.owner_password === 'string' ? input.owner_password : '';
  if (groupId === null) {
    if (login.length < 3 || login.length > 120 || /\s/.test(login)) {
      throw new SuperValidationError('Логін власника — email або слово без пробілів, від 3 до 120 символів');
    }
    if (password.length < MIN_OWNER_PASSWORD || password.length > 200) {
      throw new SuperValidationError(`Пароль власника — щонайменше ${MIN_OWNER_PASSWORD} символів`);
    }
  }
  const ownerName = text(input.owner_name).slice(0, 80) || 'Власник';
  let templateId: number | null = null;
  if (input.template_store_id != null && input.template_store_id !== '') {
    templateId = Number(input.template_store_id);
    if (!Number.isInteger(templateId) || templateId <= 0) {
      throw new SuperValidationError('Шаблон — це id магазину');
    }
  }
  const passwordHash = groupId === null ? await hashPassword(password) : null;

  const client = await pool.connect();
  let storeId: number;
  try {
    await client.query('BEGIN');
    const taken = await client.query(`SELECT 1 FROM pos_stores WHERE lower(slug) = $1`, [slug]);
    if (taken.rows.length) throw new SuperConflictError(`Код «${slug}» уже зайнятий`);

    // The group's person, locked with the group so it cannot be emptied meanwhile.
    let person: { id: number; login: string; display_name: string; currency: string | null } | null = null;
    if (groupId !== null) {
      const group = await client.query(`SELECT id FROM pos_store_groups WHERE id = $1 FOR UPDATE`, [groupId]);
      if (!group.rows.length) throw new SuperValidationError('Мережу не знайдено');
      const found = await client.query(
        `SELECT p.id, p.login, p.display_name,
                (SELECT s.currency FROM pos_stores s WHERE s.store_group_id = p.store_group_id LIMIT 1) AS currency
           FROM pos_people p WHERE p.store_group_id = $1 AND p.is_group_owner`,
        [groupId]
      );
      if (!found.rows.length) throw new SuperValidationError('У мережі немає власника');
      person = {
        id: Number(found.rows[0].id),
        login: String(found.rows[0].login),
        display_name: String(found.rows[0].display_name),
        currency: (found.rows[0].currency as string | null) ?? null,
      };
    }

    let inserted;
    if (templateId != null) {
      inserted = await client.query(
        `INSERT INTO pos_stores (name, slug, currency, timezone, vertical, enabled_modules, module_remotes, nav_overrides)
         SELECT $1, $2, t.currency, t.timezone, t.vertical, t.enabled_modules, t.module_remotes, t.nav_overrides
           FROM pos_stores t WHERE t.id = $3
         RETURNING id, module_remotes`,
        [name, slug, templateId]
      );
      if (!inserted.rows.length) throw new SuperValidationError('Шаблон не знайдено');
    } else {
      inserted = await client.query(
        `INSERT INTO pos_stores (name, slug) VALUES ($1, $2) RETURNING id, module_remotes`,
        [name, slug]
      );
    }
    storeId = Number(inserted.rows[0].id);

    if (person) {
      const currency = await client.query(`SELECT currency FROM pos_stores WHERE id = $1`, [storeId]);
      if (person.currency && currency.rows[0].currency !== person.currency) {
        throw new SuperValidationError(
          templateId === null
            ? `У мережі валюта ${person.currency}, а магазин без шаблону відкривається в ${currency.rows[0].currency} — оберіть шаблон у валюті мережі`
            : `У мережі валюта ${person.currency}, а шаблон дає ${currency.rows[0].currency} — оберіть інший шаблон`
        );
      }
      // Tied from the start: the person's login, no password of its own.
      await client.query(
        `INSERT INTO pos_staff (store_id, role, display_name, login, person_id) VALUES ($1, 'owner', $2, $3, $4)`,
        [storeId, text(input.owner_name).slice(0, 80) || person.display_name, person.login, person.id]
      );
      await client.query(`UPDATE pos_stores SET store_group_id = $2 WHERE id = $1`, [storeId, groupId]);
    } else {
      await client.query(
        `INSERT INTO pos_staff (store_id, role, display_name, login, password_hash)
         VALUES ($1, 'owner', $2, $3, $4)`,
        [storeId, ownerName, login, passwordHash]
      );
    }

    // The restaurant switch is the `tables` module's presence (POS_TABLES.md):
    // give it the one hall the floor-plan editor needs, with no tables in it —
    // only the owner knows how many there are.
    const remotes = (inserted.rows[0].module_remotes ?? {}) as Record<string, unknown>;
    if ('tables' in remotes) {
      await client.query(`INSERT INTO pos_halls (store_id, name, sort_order, is_active) VALUES ($1, 'Зала', 0, TRUE)`, [
        storeId,
      ]);
    }
    // A store opened here is a client being connected, until the operator says
    // it works: the overview counts its days to the first sale.
    await writeStoreCard(storeId, { status: 'onboarding' }, client);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    // Two super admins racing for one code: the UNIQUE index answers.
    if ((error as { code?: string }).code === '23505') throw new SuperConflictError(`Код «${slug}» уже зайнятий`);
    throw error;
  } finally {
    client.release();
  }

  logger.info('pos super: store created', { storeId, slug, templateId, storeGroupId: groupId });
  const row = await getStore(storeId);
  if (!row) throw new Error(`store ${storeId} vanished after creation`);
  return row;
}

export interface OwnerPasswordReset {
  staff_id: number;
  login: string | null;
  /** Sessions of that owner that were ended — every device signs in again. */
  sessions_ended: number;
  /**
   * The owner's row is tied to a store group's person (СК1): the password
   * changed is the person's, it opens every store of the group, and the
   * sessions ended are those of every store. Absent for a store's own owner.
   */
  store_group?: { id: number; name: string; stores: number; store_ids: number[] };
}

/**
 * Give a store's owner a new password (СА5) — for the owner who lost theirs,
 * since there is no e-mail to send a link to. The super admin types it and
 * hands it over; like `createStore`, only its hash leaves this function: it is
 * not logged, not journalled and not returned. Every session of that owner
 * ends, so a password that leaked stops working on the devices it opened.
 *
 * Only an OWNER's password: a seller signs in by PIN, which is the owner's to
 * change. Null — no such store, or no such active owner in it.
 */
export async function resetOwnerPassword(storeId: number, staffId: number, password: unknown): Promise<OwnerPasswordReset | null> {
  const value = typeof password === 'string' ? password : '';
  if (value.length < MIN_OWNER_PASSWORD || value.length > 200) {
    throw new SuperValidationError(`Пароль власника — щонайменше ${MIN_OWNER_PASSWORD} символів`);
  }
  // bcrypt holds no lock: hash first, then read and write under the locks.
  const hash = await hashPassword(value);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Whether the row is tied decides WHICH password changes, so it is read
    // under the locks the group acts take, in their order — group, person,
    // then the row — and a store leaving or joining a group meanwhile is
    // either waited for or refused, never written past.
    const peek = await client.query(`SELECT person_id FROM pos_staff WHERE id = $1 AND store_id = $2`, [staffId, storeId]);
    const peekPerson = peek.rows[0]?.person_id == null ? null : Number(peek.rows[0].person_id);
    if (peekPerson !== null) {
      await client.query(
        `SELECT g.id FROM pos_store_groups g JOIN pos_people p ON p.store_group_id = g.id WHERE p.id = $1 FOR UPDATE OF g`,
        [peekPerson]
      );
      await client.query(`SELECT id FROM pos_people WHERE id = $1 FOR UPDATE`, [peekPerson]);
    }
    const found = await client.query(
      `SELECT st.id, st.login, st.person_id, p.login AS person_login, g.id AS group_id, g.name AS group_name
         FROM pos_staff st
         LEFT JOIN pos_people p ON p.id = st.person_id
         LEFT JOIN pos_store_groups g ON g.id = p.store_group_id
        WHERE st.id = $1 AND st.store_id = $2 AND st.role = 'owner' AND st.is_active
        FOR UPDATE OF st`,
      [staffId, storeId]
    );
    if (found.rows.length === 0) {
      await client.query('ROLLBACK');
      return null;
    }
    const row = found.rows[0];
    const person = row.person_id == null ? null : Number(row.person_id);
    if (person !== peekPerson) {
      throw new SuperConflictError('Магазин щойно увійшов у мережу або вийшов із неї — відкрийте картку ще раз і повторіть');
    }
    let out: OwnerPasswordReset;
    if (person !== null) {
      // A row tied to a person keeps no password (migration 128): writing one
      // here would be refused by the CHECK, and nobody would read it. The
      // person's password is the one this owner types, in every store.
      await client.query(`UPDATE pos_people SET password_hash = $2, updated_at = NOW() WHERE id = $1`, [person, hash]);
      const rows = await client.query(`SELECT id, store_id FROM pos_staff WHERE person_id = $1 ORDER BY store_id`, [person]);
      const ids = rows.rows.map((r) => Number(r.id));
      const ended = await client.query(`DELETE FROM pos_sessions WHERE staff_id = ANY($1::bigint[])`, [ids]);
      out = {
        staff_id: staffId,
        login: (row.person_login as string | null) ?? null,
        sessions_ended: ended.rowCount ?? 0,
        store_group: {
          id: Number(row.group_id),
          name: String(row.group_name),
          stores: ids.length,
          store_ids: rows.rows.map((r) => Number(r.store_id)),
        },
      };
    } else {
      await client.query(`UPDATE pos_staff SET password_hash = $2 WHERE id = $1`, [staffId, hash]);
      const ended = await client.query(`DELETE FROM pos_sessions WHERE staff_id = $1`, [staffId]);
      out = { staff_id: staffId, login: (row.login as string | null) ?? null, sessions_ended: ended.rowCount ?? 0 };
    }
    await client.query('COMMIT');
    logger.info('pos super: owner password reset', { storeId, staffId, storeGroup: out.store_group?.id ?? null });
    return out;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export interface SupportSessionStart {
  support_id: number;
  staff_id: number;
  login: string | null;
  /** The store session the operator's new tab runs on — the same shape a login answers. */
  auth: AuthResponse;
}

/** Who asks for a visit, and why — the journal's half of `startSupportSession`. */
export interface SupportSessionAsk {
  reason: string;
  ip: string | null;
  /** The super token the request carried — never stored, only its fingerprint and its end. */
  superToken: string;
}

/**
 * «Увійти як власник» (TechDocs/POS_SUPER_ADMIN_V2.md, СА9): a thirty-minute
 * session of an ACTIVE OWNER of this store, for the operator. What it may do is
 * `core/support.ts`; the reason is the route's to require, and the journal's
 * `support.start` row is written in the same transaction as the visit. It
 * never outlives the super login that asked for it, and it stops answering
 * once the super password changes. Null — no such store, or no such active
 * owner in it.
 */
export async function startSupportSession(
  storeId: number,
  staffId: number,
  ask: SupportSessionAsk
): Promise<SupportSessionStart | null> {
  const found = await pool.query(
    `SELECT id, login FROM pos_staff WHERE id = $1 AND store_id = $2 AND role = 'owner' AND is_active`,
    [staffId, storeId]
  );
  if (found.rows.length === 0) return null;
  const keyId = superKeyId();
  if (!keyId) throw new Error('super admin is not configured');
  const login = (found.rows[0].login as string | null) ?? null;
  const { auth, supportId } = await createSupportSession(storeId, staffId, {
    reason: ask.reason,
    login,
    ip: ask.ip,
    session: sessionOf(ask.superToken),
    superExpiresAt: superTokenExpiry(ask.superToken),
    superKeyId: keyId,
  });
  logger.info('pos super: support session started', { storeId, staffId, supportId });
  return { support_id: supportId, staff_id: staffId, login, auth };
}

/** Why a pinned store is not moved — one sentence for the bulk form and a rollout alike. */
export const PINNED_REFUSAL = 'версію закріплено — зніміть закріплення на сторінці магазину';

/** Why a store was not moved after all: its address changed while the act was under way. */
export const CHANGED_MEANWHILE = 'адресу модуля щойно змінили — магазин не чіпали';

/**
 * A map's OWN entry for `id` — never one of `Object.prototype`'s: a module id
 * such as `constructor` passes the id rule, and `{}['constructor']` is a function.
 */
export function ownEntry<T>(map: Record<string, T>, id: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(map, id) ? map[id] : undefined;
}

/** The address an entry of `module_remotes` points at. */
export function entryUrl(entry: string | ModuleRemoteEntry | undefined): string | null {
  return entry === undefined ? null : typeof entry === 'string' ? entry : entry.url;
}

/** A pinned module may leave the store, but not change its address. */
function assertPinsKept(current: SuperStoreRow, next: Record<string, string | ModuleRemoteEntry>): void {
  for (const id of Object.keys(current.module_pins)) {
    const before = entryUrl(ownEntry(current.module_remotes, id));
    const after = entryUrl(ownEntry(next, id));
    if (before !== null && after !== null && before !== after) {
      throw new SuperValidationError(`«${id}»: ${PINNED_REFUSAL}`);
    }
  }
}

/**
 * Put `url` into one store's entry for `moduleId`: a string entry is replaced,
 * an object entry keeps its presentation. The whole map is validated as it
 * would stand, by the rules every other write passes. The store must have the
 * entry — connecting a module is `patchStoreModules`, not this.
 *
 * The store is read again here, right before the write: the map is written
 * whole, and a rollout walks many stores one after another — an edit made to
 * this store meanwhile must not be overwritten by what the act read at its
 * start. A pinned module is refused here, so no caller can move one; and with
 * `expectedUrl` a store whose address is no longer the one the caller judged is
 * refused too, rather than moved on a stale reading.
 */
export async function setStoreModuleUrl(storeId: number, moduleId: string, url: string, expectedUrl?: string): Promise<void> {
  const store = await getStore(storeId);
  if (!store) throw new SuperValidationError('store not found');
  const entry = ownEntry(store.module_remotes, moduleId);
  if (entry === undefined) throw new SuperValidationError('module is not connected');
  if (ownEntry(store.module_pins, moduleId)) throw new SuperValidationError(PINNED_REFUSAL);
  if (expectedUrl !== undefined && entryUrl(entry) !== expectedUrl) throw new SuperValidationError(CHANGED_MEANWHILE);
  const next = {
    ...store.module_remotes,
    [moduleId]: typeof entry === 'string' ? url : { ...entry, url },
  };
  const sanitized = await validatedRemotes(store.id, next, store.vertical);
  if (ownEntry(sanitized, moduleId) === undefined) throw new SuperValidationError('entry rejected by validation');
  await updateStore(store.id, { module_remotes: sanitized });
}

export interface RepointReport {
  updated: Array<{ id: number; slug: string }>;
  /** Stores that do not use this module at all — nothing to re-point. */
  skipped: Array<{ id: number; slug: string }>;
  failed: Array<{ id: number; slug: string; error: string }>;
}

const MODULE_ID_RE = /^[a-z][a-z0-9-]{1,40}$/;

/**
 * Point `module_id` at a new `url` in every target store that already has it:
 * a string entry is replaced, an object entry keeps its presentation and gets
 * the new `url`. A store without the entry is skipped — adding a brand-new
 * online-only module needs its title/nav, which is the per-store editor's job.
 * Each store is validated and written on its own; the report is honest about
 * partial success.
 */
export async function repointModuleRemote(params: {
  moduleId: string;
  url: string;
  storeIds?: number[];
}): Promise<RepointReport> {
  const moduleId = params.moduleId.trim();
  const url = params.url.trim();
  if (!MODULE_ID_RE.test(moduleId)) throw new SuperValidationError('module_id is not a module id');
  if (!isAllowedRemoteUrl(url)) {
    throw new SuperValidationError('url must be https://, root-relative or http://localhost');
  }
  if (params.storeIds !== undefined) {
    if (!Array.isArray(params.storeIds) || !params.storeIds.every((id) => Number.isInteger(id) && id > 0)) {
      throw new SuperValidationError('store_ids must be an array of store ids');
    }
  }

  const all = await listStores();
  const wanted = params.storeIds ? new Set(params.storeIds) : null;
  const targets = wanted ? all.filter((s) => wanted.has(s.id)) : all;

  const report: RepointReport = { updated: [], skipped: [], failed: [] };
  for (const store of targets) {
    if (ownEntry(store.module_remotes, moduleId) === undefined) {
      report.skipped.push({ id: store.id, slug: store.slug });
      continue;
    }
    try {
      // A pin means the same thing everywhere: this form may not move the
      // store either (`setStoreModuleUrl` refuses it). Unpinning is one tap on
      // the store's page.
      await setStoreModuleUrl(store.id, moduleId, url);
      report.updated.push({ id: store.id, slug: store.slug });
    } catch (error) {
      report.failed.push({
        id: store.id,
        slug: store.slug,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return report;
}
