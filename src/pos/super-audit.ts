// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/super-audit.ts — the super admin's journal
// (TechDocs/POS_SUPER_ADMIN_V2.md, СА5; migration 122).
//
// Every act of the super admin that went through leaves one row: what it was,
// which stores and which module it was about, what it CHANGED (field, was,
// became), the reason where one was given, and where it came from.
//
// No route knows about it. Two hooks on the POS plugin look the matched route
// up in `SUPER_AUDIT` below: before the handler they read the state the act may
// change, after it — the same state again, and the difference is the journal's
// `changes`. So the journal says what really changed in the database, not what
// the request asked for, and a route added tomorrow is journalled by naming it
// here — `pos.super.audit.test.ts` walks every `/super` route that writes and
// fails on one this table does not know.
//
// Rules:
//  - a row is written only for an act that SUCCEEDED (status below 400) and
//    only for a request that carried a valid super token;
//  - writing the journal never fails the act: an error here is a warning;
//  - no password, key or token ever reaches a row (`redact`); a guest's or a
//    lead's phone is never read into a state;
//  - the journal has no foreign keys — it outlives the store it speaks of.
//
// There is one password and no operator accounts yet (decision Д5), so «who»
// is the address and a fingerprint of the token: which login the act belongs to.

import { createHash } from 'crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { pool } from '../db.js';
import { logger } from '../logger.js';
import { effectiveEnabledModules } from './core/modules.js';
import { SUPER_TOKEN_HEADER, verifySuperToken } from './core/superAuth.js';
import { SUPPORT_PIN_WATCH_HOURS, SUPPORT_UNJOURNALLED, supportRouteKey } from './core/support.js';
import { remoteIpOf } from './license/activations.service.js';
import type { PosAuthContext } from './types.js';

export interface AuditChange {
  field: string;
  from: string | number | boolean | null;
  to: string | number | boolean | null;
}

export interface AuditRow {
  id: number;
  created_at: string;
  action: string;
  store_ids: number[];
  module_id: string | null;
  changes: AuditChange[];
  details: Record<string, unknown> | null;
  reason: string | null;
  ip: string | null;
  session: string | null;
}

/** A flat picture of what an act may change: field → value. */
type State = Record<string, string | number | boolean | null>;

interface Ctx {
  params: Record<string, string>;
  body: Record<string, unknown>;
  /** The handler's answer — present only after the act. */
  result?: Record<string, unknown>;
}

interface AuditSpec {
  action: string;
  /** Stores the act is about, as far as the request says. Stores named by a changed `store:<id>` field are added. */
  stores?: (ctx: Ctx) => unknown[];
  module?: (ctx: Ctx) => unknown;
  /** Read before and after the act; the difference becomes `changes`. */
  state?: (ctx: Ctx) => Promise<State>;
  /** A request that writes nothing (a preview) leaves no row. */
  skip?: (ctx: Ctx) => boolean;
  /** Facts worth keeping that are in neither the request nor a state. */
  extra?: (ctx: Ctx) => Record<string, unknown>;
}

const VALUE_MAX = 300;
const DETAILS_MAX_BYTES = 4096;
const CHANGES_MAX = 200;

// ── What a state is made of ─────────────────────────────────────────────────

const idOf = (value: unknown): number | null => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d{1,12}$/.test(value) ? Number(value) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
};

const urlOfEntry = (entry: unknown): string =>
  typeof entry === 'string' ? entry : entry && typeof entry === 'object' ? String((entry as { url?: unknown }).url ?? '') : '';

function remotesOf(value: unknown): Array<[string, string]> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  return Object.keys(value).map((id) => [id, urlOfEntry((value as Record<string, unknown>)[id])]);
}

/** A store as the super admin can change it. Never its catalogue, sales or people. */
async function storeState(storeId: number | null, prefix = ''): Promise<State> {
  if (storeId === null) return {};
  const found = await pool.query(
    `SELECT s.name, s.slug, s.vertical, s.enabled_modules, s.module_remotes, s.attribution,
            COALESCE(c.status, 'live') AS status, c.contact, c.note, g.name AS store_group
       FROM pos_stores s
       LEFT JOIN pos_super_store_cards c ON c.store_id = s.id
       LEFT JOIN pos_store_groups g ON g.id = s.store_group_id
      WHERE s.id = $1`,
    [storeId]
  );
  if (found.rows.length === 0) return {};
  const row = found.rows[0];
  const state: State = {
    [`${prefix}name`]: row.name,
    [`${prefix}slug`]: row.slug,
    [`${prefix}vertical`]: row.vertical,
    [`${prefix}attribution`]: row.attribution === true,
    [`${prefix}status`]: row.status,
    [`${prefix}contact`]: row.contact ?? null,
    [`${prefix}note`]: row.note ?? null,
    [`${prefix}store_group`]: row.store_group ?? null,
  };
  for (const id of effectiveEnabledModules(row.enabled_modules as string[] | null)) state[`${prefix}enabled:${id}`] = true;
  for (const [id, url] of remotesOf(row.module_remotes)) state[`${prefix}remote:${id}`] = url;
  const pins = await pool.query(`SELECT module_id, reason FROM pos_module_pins WHERE store_id = $1`, [storeId]);
  for (const pin of pins.rows) state[`${prefix}pin:${pin.module_id}`] = pin.reason || 'закріплено';
  // The storefront's own domains (ІМ6): which hosts answer for the store, and which one it lives at.
  const domains = await pool.query(`SELECT host, is_primary FROM pos_store_domains WHERE store_id = $1`, [storeId]);
  for (const domain of domains.rows) state[`${prefix}domain:${domain.host}`] = domain.is_primary ? 'основний' : 'додатковий';
  return state;
}

/**
 * A module's catalog card and its registry of releases. The card's source
 * (`card_from`: the version it was taken from, or «вручну») and its
 * dependencies are in it because making a release current changes them too.
 */
async function moduleCard(moduleId: string | null): Promise<State> {
  if (!moduleId) return {};
  const state: State = {};
  const card = await pool.query(
    `SELECT c.title, c.route_path, c.nav, c.icon, c.verticals, c.requires, c.description, c.sort_order, c.is_active,
            r.version AS current, src.version AS card_from
       FROM pos_module_catalog c
       LEFT JOIN pos_module_releases r ON r.id = c.current_release_id
       LEFT JOIN pos_module_releases src ON src.id = c.card_release_id
      WHERE c.id = $1`,
    [moduleId]
  );
  if (card.rows.length > 0) {
    const row = card.rows[0];
    Object.assign(state, {
      title: row.title,
      route_path: row.route_path,
      nav: JSON.stringify(row.nav ?? []),
      icon: row.icon ?? null,
      verticals: ((row.verticals as string[] | null) ?? []).join(', '),
      requires: ((row.requires as string[] | null) ?? []).join(', '),
      card_from: row.card_from ?? 'вручну',
      description: row.description ?? null,
      sort_order: Number(row.sort_order),
      is_active: row.is_active === true,
      current: row.current ?? null,
    });
  }
  const releases = await pool.query(`SELECT version, url FROM pos_module_releases WHERE module_id = $1`, [moduleId]);
  for (const r of releases.rows) state[`release:${r.version}`] = r.url;
  return state;
}

/** The card (without its registry of releases, which a rollout never changes) and where every store points. */
async function moduleCardAndStores(moduleId: string | null): Promise<State> {
  const card = await moduleCard(moduleId);
  for (const key of Object.keys(card)) if (key.startsWith('release:')) delete card[key];
  return { ...card, ...(await moduleStores(moduleId)) };
}

/** Where every store's copy of a module points, and which release is current — what a rollout moves. */
async function moduleStores(moduleId: string | null): Promise<State> {
  if (!moduleId) return {};
  const state: State = {};
  const current = await pool.query(
    `SELECT r.version FROM pos_module_catalog c JOIN pos_module_releases r ON r.id = c.current_release_id WHERE c.id = $1`,
    [moduleId]
  );
  state.current = current.rows[0]?.version ?? null;
  const stores = await pool.query(
    `SELECT id, module_remotes -> $1 AS entry FROM pos_stores WHERE module_remotes ? $1`,
    [moduleId]
  );
  for (const row of stores.rows) state[`store:${row.id}`] = urlOfEntry(row.entry);
  return state;
}

const LINK_FIELDS = ['status', 'kitchen_title', 'kitchen_phone', 'transit_minutes', 'answer_seconds', 'quote_ttl_seconds', 'auto_confirm_max_min'];

function linkState(row: Record<string, unknown> | undefined): State {
  if (!row) return {};
  const state: State = { cafe_store_id: Number(row.cafe_store_id), kitchen_store_id: Number(row.kitchen_store_id) };
  for (const f of LINK_FIELDS) state[f] = (row[f] as string | number | null) ?? null;
  return state;
}

async function linkById(id: number | null): Promise<Record<string, unknown> | undefined> {
  if (id === null) return undefined;
  return (await pool.query(`SELECT * FROM pos_kitchen_links WHERE id = $1`, [id])).rows[0];
}

/** A pair being linked: the link, and the modules of both ends — the wizard connects those too. */
async function pairState(cafeId: number | null, kitchenId: number | null): Promise<State> {
  if (cafeId === null || kitchenId === null) return {};
  const link = (
    await pool.query(`SELECT * FROM pos_kitchen_links WHERE cafe_store_id = $1 AND kitchen_store_id = $2`, [cafeId, kitchenId])
  ).rows[0];
  const state = linkState(link);
  for (const storeId of [cafeId, kitchenId]) {
    const row = (await pool.query(`SELECT module_remotes FROM pos_stores WHERE id = $1`, [storeId])).rows[0];
    for (const [id, url] of remotesOf(row?.module_remotes)) state[`store:${storeId}/remote:${id}`] = url;
  }
  return state;
}

/** A lead as the salesperson keeps it: its status and note. Never the phone or the name. */
async function leadState(id: number | null): Promise<State> {
  if (id === null) return {};
  const row = (await pool.query(`SELECT status, note FROM crm_leads WHERE id = $1`, [id])).rows[0];
  return row ? { status: row.status, note: row.note ?? null } : {};
}

/**
 * A store group as the super admin changes it (СК1): its name, tariff mark and
 * note, its person's login — never a password, which the person's row holds —
 * and one `store:<id>` field per store in it, so a store's own «Історія дій»
 * sees the act that brought it in or took it out.
 */
async function storeGroupState(groupId: number | null): Promise<State> {
  if (groupId === null) return {};
  const found = await pool.query(
    `SELECT g.name, g.plan, g.note, p.login
       FROM pos_store_groups g
       LEFT JOIN pos_people p ON p.store_group_id = g.id AND p.is_group_owner
      WHERE g.id = $1`,
    [groupId]
  );
  if (found.rows.length === 0) return {};
  const row = found.rows[0];
  const state: State = { name: row.name, plan: row.plan ?? null, note: row.note ?? null, login: row.login ?? null };
  const stores = await pool.query(`SELECT id FROM pos_stores WHERE store_group_id = $1`, [groupId]);
  for (const store of stores.rows) state[`store:${store.id}`] = 'member';
  return state;
}

/**
 * One module across a store group's stores (СК3): its address in each store
 * (`store:<id>/remote:<module>`, the kitchen pair's form), absent where the
 * store does not have it — so «Підключити на всіх» reads as the stores it reached.
 */
async function groupModuleState(groupId: number | null, moduleId: unknown): Promise<State> {
  if (groupId === null || typeof moduleId !== 'string' || !moduleId) return {};
  const stores = await pool.query(`SELECT id, module_remotes FROM pos_stores WHERE store_group_id = $1`, [groupId]);
  const state: State = {};
  for (const store of stores.rows) {
    for (const [id, url] of remotesOf(store.module_remotes)) if (id === moduleId) state[`store:${store.id}/remote:${id}`] = url;
  }
  return state;
}

const hryvnias = (cents: unknown): string => (Number(cents) / 100).toFixed(2);
const addonWords = (cents: unknown, period: unknown): string => `${hryvnias(cents)} ₴ ${period === 'once' ? 'один раз' : 'на місяць'}`;

/**
 * A store's account in the operator's ledger and the notice it is shown (СА8):
 * the tariff, its price, the last paid day, the extras, how many payments are
 * written down and their sum. Read from the tables themselves — the journal
 * says what the ledger holds, not what a request asked for.
 */
async function billingState(storeId: number | null): Promise<State> {
  if (storeId === null) return {};
  const state: State = {};
  const account = (
    await pool.query(
      `SELECT plan, price_cents, tills_included, to_char(paid_until, 'YYYY-MM-DD') AS paid_until,
              launch_free, to_char(launch_until, 'YYYY-MM-DD') AS launch_until, note
         FROM pos_store_billing WHERE store_id = $1`,
      [storeId]
    )
  ).rows[0];
  if (account) {
    Object.assign(state, {
      billing_plan: account.plan,
      billing_price: `${hryvnias(account.price_cents)} ₴`,
      billing_tills: Number(account.tills_included),
      billing_paid_until: account.paid_until ?? null,
      // The free launch (Д21): «до 31.12.2026», «без дати кінця», or nothing.
      billing_launch: account.launch_free ? (account.launch_until ?? 'без дати кінця') : null,
      billing_note: account.note ?? null,
    });
  }
  const addons = await pool.query(
    `SELECT module_id, price_cents, period, settled FROM pos_store_billing_addons WHERE store_id = $1`,
    [storeId]
  );
  for (const a of addons.rows) {
    state[`addon:${a.module_id}`] = addonWords(a.price_cents, a.period);
    // A one-time extra taken during the launch: the owner's decision (Д22).
    if (a.settled) state[`addon_settled:${a.module_id}`] = a.settled;
  }
  const payments = (
    await pool.query(`SELECT count(*)::int AS n, COALESCE(sum(amount_cents), 0)::bigint AS total FROM pos_store_payments WHERE store_id = $1`, [storeId])
  ).rows[0];
  state.payments = Number(payments.n);
  state.payments_total = `${hryvnias(payments.total)} ₴`;
  const notice = (await pool.query(`SELECT text, audience FROM pos_store_notices WHERE store_id = $1`, [storeId])).rows[0];
  if (notice) {
    state.notice = notice.text;
    state.notice_audience = notice.audience;
  }
  return state;
}

/** The price list of extras: which modules are paid and what one costs. */
async function addonPriceState(): Promise<State> {
  const state: State = {};
  const prices = await pool.query(`SELECT module_id, price_cents, period FROM pos_billing_addon_prices`);
  for (const p of prices.rows) state[`price:${p.module_id}`] = addonWords(p.price_cents, p.period);
  return state;
}

// ── The table: every super route that writes ────────────────────────────────

const storeParam = (ctx: Ctx) => idOf(ctx.params.id);
const moduleParam = (ctx: Ctx) => ctx.params.id ?? null;

/** The store group an act on `/super/store-groups/:id…` is about. */
const groupOfParams = (ctx: Ctx): Record<string, unknown> => ({ store_group_id: idOf(ctx.params.id) });
/** «Новий магазин» opened straight into a group (СК1). */
const groupOfBody = (ctx: Ctx): Record<string, unknown> => {
  const id = idOf(ctx.body.store_group_id);
  return id === null ? {} : { store_group_id: id };
};
/** A tied owner's reset changes the group's password. */
/**
 * The stores a password act reached: every store of the group when the
 * password is a group person's (СК1), so each store's «Історія дій» shows
 * that its owner's password changed and its sessions ended.
 */
const storesReached = (value: unknown): unknown[] => {
  const ids = (value as { store_ids?: unknown } | null | undefined)?.store_ids;
  return Array.isArray(ids) ? ids : [];
};
const groupOfReset = (ctx: Ctx): Record<string, unknown> => {
  const group = ctx.result?.store_group as { id?: unknown; stores?: unknown } | undefined;
  return group && typeof group === 'object' ? { store_group_id: idOf(group.id), stores: group.stores } : {};
};

/** Which printer a profile is for — its driver and the name the operator gave it. */
const printerName = (ctx: Ctx): Record<string, unknown> => ({ driver: ctx.result?.driver, title: ctx.result?.title });

/**
 * `METHOD /super/…` (as registered, without `/api/pos`) → how its act is
 * journalled. A `/super` route that writes and is not here must be in
 * `NOT_JOURNALLED` — the sweep test holds the two lists to the routes that exist.
 */
/** Whether a store's guests go to the transport project's people base (migration 136). Never a guest. */
async function peopleShareState(storeId: number | null): Promise<State> {
  if (storeId === null) return {};
  const found = await pool.query(`SELECT people_share, people_city FROM pos_stores WHERE id = $1`, [storeId]);
  if (found.rows.length === 0) return {};
  return { people_share: found.rows[0].people_share === true, people_city: found.rows[0].people_city ?? null };
}

export const SUPER_AUDIT: Readonly<Record<string, AuditSpec>> = {
  'POST /super/stores': {
    action: 'store.create',
    stores: (ctx) => [ctx.result?.id],
    state: (ctx) => storeState(idOf(ctx.result?.id)),
    extra: groupOfBody,
  },
  'PATCH /super/stores/:id': {
    action: 'store.update',
    stores: (ctx) => [storeParam(ctx)],
    state: (ctx) => storeState(storeParam(ctx)),
  },
  'PUT /super/stores/:id/people': {
    action: 'store.people',
    stores: (ctx) => [storeParam(ctx)],
    state: (ctx) => peopleShareState(storeParam(ctx)),
  },
  'POST /super/stores/:id/import/choiceqr': {
    action: 'store.import',
    stores: (ctx) => [storeParam(ctx)],
    skip: (ctx) => ctx.body.apply !== true,
    extra: (ctx) => ({ created: Array.isArray(ctx.result?.created) ? ctx.result?.created.length : 0, done: ctx.result?.done === true }),
  },
  'POST /super/stores/:id/staff/:staffId/password': {
    action: 'store.owner_password',
    stores: (ctx) => [storeParam(ctx), ...storesReached(ctx.result?.store_group)],
    // A tied owner's password is the group's (СК1): the row says which group, and how many stores it opens.
    extra: (ctx) => ({
      staff_id: ctx.result?.staff_id,
      login: ctx.result?.login,
      sessions_ended: ctx.result?.sessions_ended,
      ...groupOfReset(ctx),
    }),
  },
  'POST /super/stores/:id/domains': {
    action: 'store.domain_add',
    stores: (ctx) => [storeParam(ctx)],
    state: (ctx) => storeState(storeParam(ctx)),
  },
  'PATCH /super/stores/:id/domains/:domainId': {
    action: 'store.domain_primary',
    stores: (ctx) => [storeParam(ctx)],
    state: (ctx) => storeState(storeParam(ctx)),
  },
  'DELETE /super/stores/:id/domains/:domainId': {
    action: 'store.domain_remove',
    stores: (ctx) => [storeParam(ctx)],
    state: (ctx) => storeState(storeParam(ctx)),
  },
  'PUT /super/stores/:id/pins/:moduleId': {
    action: 'store.pin',
    stores: (ctx) => [storeParam(ctx)],
    module: (ctx) => ctx.params.moduleId,
    state: (ctx) => storeState(storeParam(ctx)),
  },
  'DELETE /super/stores/:id/pins/:moduleId': {
    action: 'store.unpin',
    stores: (ctx) => [storeParam(ctx)],
    module: (ctx) => ctx.params.moduleId,
    state: (ctx) => storeState(storeParam(ctx)),
  },
  'POST /super/modules': {
    action: 'module.create',
    module: (ctx) => ctx.body.id,
    state: (ctx) => moduleCard(typeof ctx.body.id === 'string' ? ctx.body.id.trim() : null),
  },
  'PATCH /super/modules/:id': { action: 'module.update', module: moduleParam, state: (ctx) => moduleCard(moduleParam(ctx)) },
  'POST /super/modules/:id/releases': { action: 'module.release', module: moduleParam, state: (ctx) => moduleCard(moduleParam(ctx)) },
  'POST /super/modules/:id/current': { action: 'module.current', module: moduleParam, state: (ctx) => moduleCard(moduleParam(ctx)) },
  // A rollout to everyone, and its rollback, also change the card (СА3-В): the row says that too.
  'POST /super/modules/:id/rollouts': { action: 'module.rollout', module: moduleParam, state: (ctx) => moduleCardAndStores(moduleParam(ctx)) },
  'POST /super/modules/:id/rollouts/revert': {
    action: 'module.revert',
    module: moduleParam,
    state: (ctx) => moduleCardAndStores(moduleParam(ctx)),
  },
  'POST /super/module-remotes/repoint': {
    action: 'module.repoint',
    module: (ctx) => ctx.body.module_id,
    state: (ctx) => moduleStores(typeof ctx.body.module_id === 'string' ? ctx.body.module_id.trim() : null),
  },
  'POST /super/remote-kitchen/links': {
    action: 'kitchen.link',
    stores: (ctx) => [ctx.body.cafe_store_id, ctx.body.kitchen_store_id],
    state: (ctx) => pairState(idOf(ctx.body.cafe_store_id), idOf(ctx.body.kitchen_store_id)),
  },
  'PATCH /super/remote-kitchen/links/:id': {
    action: 'kitchen.link_update',
    stores: (ctx) => [ctx.result?.cafe_store_id, ctx.result?.kitchen_store_id],
    state: async (ctx) => linkState(await linkById(idOf(ctx.params.id))),
  },
  'DELETE /super/licenses/:fingerprint': { action: 'license.delete' },
  'PUT /super/license-notice': { action: 'license.notice' },
  'PUT /super/license-copies/:instanceId/notice': { action: 'license.copy_notice' },
  'PATCH /super/leads/:id': { action: 'lead.update', state: (ctx) => leadState(idOf(ctx.params.id)) },
  // A lead becomes a store (СА7). The row names the store; the lead is a number.
  'PUT /super/leads/:id/stores/:storeId': {
    action: 'lead.link',
    stores: (ctx) => [ctx.params.storeId],
    state: (ctx) => leadState(idOf(ctx.params.id)),
  },
  'DELETE /super/leads/:id/stores/:storeId': {
    action: 'lead.unlink',
    stores: (ctx) => [ctx.params.storeId],
  },
  'POST /super/leads/notify/test': { action: 'lead.notify_test' },
  // Several stores of one owner (СК1). The row keeps the group's id in its
  // details (`GET /super/audit?store_group_id=`), and a store that came in or
  // left is named by its `store:<id>` field.
  'POST /super/store-groups': {
    action: 'store_group.create',
    stores: (ctx) => (Array.isArray(ctx.body.members) ? ctx.body.members.map((m) => (m as { store_id?: unknown })?.store_id) : []),
    state: (ctx) => storeGroupState(idOf(ctx.result?.id)),
    extra: (ctx) => ({ store_group_id: idOf(ctx.result?.id), sessions_ended: ctx.result?.sessions_ended }),
  },
  'PATCH /super/store-groups/:id': {
    action: 'store_group.update',
    state: (ctx) => storeGroupState(idOf(ctx.params.id)),
    extra: groupOfParams,
  },
  'POST /super/store-groups/:id/stores': {
    action: 'store_group.store_add',
    stores: (ctx) => [ctx.body.store_id],
    state: (ctx) => storeGroupState(idOf(ctx.params.id)),
    extra: groupOfParams,
  },
  'DELETE /super/store-groups/:id/stores/:storeId': {
    action: 'store_group.store_remove',
    stores: (ctx) => [ctx.params.storeId],
    state: (ctx) => storeGroupState(idOf(ctx.params.id)),
    extra: groupOfParams,
  },
  // «Підключити на всіх» (СК3): the module's address in every store of the
  // group, so each store a module reached is named by its changed field.
  'POST /super/store-groups/:id/connect': {
    action: 'store_group.connect',
    module: (ctx) => ctx.body.module_id,
    state: (ctx) => groupModuleState(idOf(ctx.params.id), ctx.body.module_id),
    extra: (ctx) => ({ ...groupOfParams(ctx), failed: Array.isArray(ctx.result?.failed) ? ctx.result.failed.length : undefined }),
  },
  'POST /super/store-groups/:id/owner/password': {
    action: 'store_group.owner_password',
    stores: (ctx) => storesReached(ctx.result),
    state: (ctx) => storeGroupState(idOf(ctx.params.id)),
    extra: (ctx) => ({ ...groupOfParams(ctx), login: ctx.result?.login, sessions_ended: ctx.result?.sessions_ended }),
  },
  // The operator's ledger (СА8). Every row diffs the account itself.
  'PUT /super/stores/:id/billing': { action: 'billing.account', stores: (ctx) => [storeParam(ctx)], state: (ctx) => billingState(storeParam(ctx)) },
  'DELETE /super/stores/:id/billing': { action: 'billing.stop', stores: (ctx) => [storeParam(ctx)], state: (ctx) => billingState(storeParam(ctx)) },
  'PUT /super/stores/:id/billing/addons/:moduleId': {
    action: 'billing.addon',
    stores: (ctx) => [storeParam(ctx)],
    module: (ctx) => ctx.params.moduleId,
    state: (ctx) => billingState(storeParam(ctx)),
  },
  'POST /super/stores/:id/billing/addons/:moduleId/settle': {
    action: 'billing.addon_settle',
    stores: (ctx) => [storeParam(ctx)],
    module: (ctx) => ctx.params.moduleId,
    state: (ctx) => billingState(storeParam(ctx)),
  },
  'DELETE /super/stores/:id/billing/addons/:moduleId': {
    action: 'billing.addon_remove',
    stores: (ctx) => [storeParam(ctx)],
    module: (ctx) => ctx.params.moduleId,
    state: (ctx) => billingState(storeParam(ctx)),
  },
  'POST /super/stores/:id/billing/payments': {
    action: 'billing.payment',
    stores: (ctx) => [storeParam(ctx)],
    state: (ctx) => billingState(storeParam(ctx)),
  },
  'DELETE /super/stores/:id/billing/payments/:paymentId': {
    action: 'billing.payment_delete',
    stores: (ctx) => [storeParam(ctx)],
    state: (ctx) => billingState(storeParam(ctx)),
  },
  'PUT /super/stores/:id/notice': { action: 'billing.notice', stores: (ctx) => [storeParam(ctx)], state: (ctx) => billingState(storeParam(ctx)) },
  'DELETE /super/stores/:id/notice': {
    action: 'billing.notice_clear',
    stores: (ctx) => [storeParam(ctx)],
    state: (ctx) => billingState(storeParam(ctx)),
  },
  'PUT /super/billing/addons/:moduleId': { action: 'billing.price', module: (ctx) => ctx.params.moduleId, state: () => addonPriceState() },
  'DELETE /super/billing/addons/:moduleId': { action: 'billing.price_remove', module: (ctx) => ctx.params.moduleId, state: () => addonPriceState() },
  'POST /super/printer-profiles/reports/:id/approve': { action: 'printer.approve', extra: printerName },
  'DELETE /super/printer-profiles/reports/:id': { action: 'printer.report_delete' },
  'PATCH /super/printer-profiles/:id': { action: 'printer.update', extra: printerName },
  'DELETE /super/printer-profiles/:id': { action: 'printer.delete' },
};

/**
 * `/super` routes that are not a GET and still leave no row through the hooks:
 * the login journals itself (there is no token yet), the probe only reads, and
 * a support visit journals itself before it is given.
 */
export const NOT_JOURNALLED: ReadonlySet<string> = new Set([
  'POST /super/login',
  'POST /super/module-remotes/probe-url',
  // «Увійти як власник» (СА9) journals itself, in the same transaction that
  // opens the visit: a visit the journal could not take is never given.
  'POST /super/stores/:id/staff/:staffId/support-session',
]);

// ── Redaction, the difference, the write ────────────────────────────────────

// By the KEY's name, never the value: a module called `pass` is a key of `module_remotes` and must stay readable.
const SECRET_KEY_RE = /password|passwd|secret|token|(^|_)pin($|_)|(^|_)key($|_)/i;
const REDACTED = '•••';

/** The request as it was sent, with every value under a secret-looking key blotted out. */
export function redact(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== 'object') return typeof value === 'string' ? value.slice(0, 2000) : value;
  if (depth > 6) return REDACTED;
  if (Array.isArray(value)) return value.slice(0, 200).map((v) => redact(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    out[key] = SECRET_KEY_RE.test(key) ? REDACTED : redact((value as Record<string, unknown>)[key], depth + 1);
  }
  return out;
}

const clip = (value: string | number | boolean | null): string | number | boolean | null =>
  typeof value === 'string' && value.length > VALUE_MAX ? `${value.slice(0, VALUE_MAX)}…` : value;

/** What differs between two states, field by field; a field absent on one side reads as null there. */
export function diffStates(before: State, after: State): AuditChange[] {
  const changes: AuditChange[] = [];
  for (const field of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    const from = before[field] ?? null;
    const to = after[field] ?? null;
    if (from !== to) changes.push({ field, from: clip(from), to: clip(to) });
  }
  return changes.slice(0, CHANGES_MAX);
}

/** A fingerprint of a super token: which login an act belongs to. */
export const sessionOf = (token: string): string => createHash('sha256').update(token).digest('hex').slice(0, 12);

function tokenOf(request: FastifyRequest): string | null {
  const header = request.headers[SUPER_TOKEN_HEADER];
  const token = (Array.isArray(header) ? header[0] : header)?.trim();
  return token && verifySuperToken(token) ? token : null;
}

function reasonOf(body: Record<string, unknown>): string | null {
  const text = typeof body.reason === 'string' ? body.reason.trim() : '';
  return text ? text.slice(0, 500) : null;
}

function detailsOf(ctx: Ctx, extra: Record<string, unknown> | undefined): Record<string, unknown> | null {
  const details: Record<string, unknown> = {};
  if (Object.keys(ctx.params).length > 0) details.params = ctx.params;
  if (Object.keys(ctx.body).length > 0) details.body = redact(ctx.body);
  if (extra) Object.assign(details, redact(extra) as Record<string, unknown>);
  if (Object.keys(details).length === 0) return null;
  if (JSON.stringify(details).length <= DETAILS_MAX_BYTES) return details;
  // A long body goes; what the act is about — its params and the facts it keeps — stays.
  const kept = { params: ctx.params, ...(extra ? (redact(extra) as Record<string, unknown>) : {}), truncated: true };
  return JSON.stringify(kept).length > DETAILS_MAX_BYTES ? { params: ctx.params, truncated: true } : kept;
}

export interface AuditEntry {
  action: string;
  store_ids?: number[];
  module_id?: string | null;
  changes?: AuditChange[];
  details?: Record<string, unknown> | null;
  reason?: string | null;
  ip?: string | null;
  session?: string | null;
}

type Queryable = { query: typeof pool.query };

// Tests: make the strict journal fail, to see that what depends on it is refused.
let journalBrokenForTests = false;

/** Tests: `true` makes every `insertAudit` throw until it is set back. */
export function breakJournalForTests(broken: boolean): void {
  journalBrokenForTests = broken;
}

/**
 * Write one row and say which — or THROW. For the acts whose row is the point
 * (a support visit and what it writes, СА9): their callers refuse the act when
 * the journal cannot take it, and pass a transaction's client so the row and
 * the act commit together.
 */
export async function insertAudit(entry: AuditEntry, db: Queryable = pool): Promise<{ id: number; createdAt: Date }> {
  if (journalBrokenForTests) throw new Error('journal unavailable (test)');
  const result = await db.query(
    `INSERT INTO pos_super_audit (action, store_ids, module_id, changes, details, reason, ip, session)
     VALUES ($1, $2::int[], $3, $4::jsonb, $5::jsonb, $6, $7, $8)
     RETURNING id, created_at`,
    [
      entry.action,
      entry.store_ids ?? [],
      entry.module_id ?? null,
      JSON.stringify(entry.changes ?? []),
      entry.details ? JSON.stringify(entry.details) : null,
      entry.reason ?? null,
      entry.ip || null,
      entry.session ?? null,
    ]
  );
  return { id: Number(result.rows[0].id), createdAt: new Date(result.rows[0].created_at) };
}

/** Write one row. Never throws — the journal must not be able to fail an act. */
export async function recordAudit(entry: AuditEntry): Promise<void> {
  try {
    await insertAudit(entry);
  } catch (error) {
    logger.warn('Super audit: row not written', { action: entry.action, error: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * Wrong passwords journalled per hour, at most. They are the one kind of row a
 * caller with no token can cause, so they are the one kind with a ceiling: past
 * it the journal already says «somebody is trying», and the server's log keeps
 * counting.
 */
export const FAILED_LOGIN_ROWS_PER_HOUR = 120;

// Tests share one database and every file's wrong passwords land in the same
// hour, so under vitest there is no ceiling unless a test sets one.
let failedLoginCeiling = process.env.VITEST ? Number.POSITIVE_INFINITY : FAILED_LOGIN_ROWS_PER_HOUR;

/** Tests: set the hourly ceiling, or `null` for the default. */
export function setFailedLoginCeilingForTests(ceiling: number | null): void {
  failedLoginCeiling = ceiling ?? (process.env.VITEST ? Number.POSITIVE_INFINITY : FAILED_LOGIN_ROWS_PER_HOUR);
}

/** The journal's «вхід» for a token, for a route that writes its own row (the leads export). */
export function sessionOfToken(token: string | undefined): string | null {
  return token && verifySuperToken(token) ? sessionOf(token) : null;
}

/** A login, journalled by its own route: there is no token for the hooks to trust yet. */
export async function recordLogin(
  request: FastifyRequest,
  outcome: 'login.ok' | 'login.failed' | 'login.locked',
  extra: { token?: string; locked_until?: string } = {}
): Promise<void> {
  if (outcome !== 'login.ok' && Number.isFinite(failedLoginCeiling)) {
    try {
      const recent = await pool.query(
        `SELECT count(*)::int AS n FROM pos_super_audit
          WHERE action IN ('login.failed', 'login.locked') AND created_at > NOW() - INTERVAL '1 hour'`
      );
      if (Number(recent.rows[0]?.n ?? 0) >= failedLoginCeiling) return;
    } catch {
      // The count is a ceiling, not a gate: when it cannot be read, the row is written.
    }
  }
  await recordAudit({
    action: outcome,
    ip: remoteIpOf(request),
    session: extra.token ? sessionOf(extra.token) : null,
    details: extra.locked_until ? { locked_until: extra.locked_until } : null,
  });
}

// ── The hooks ───────────────────────────────────────────────────────────────

interface Pending {
  spec: AuditSpec;
  ctx: Ctx;
  before: State | null;
  token: string;
}

const pending = new WeakMap<FastifyRequest, Pending>();

function specOf(request: FastifyRequest): AuditSpec | undefined {
  const url = request.routeOptions?.url;
  if (!url || request.method === 'GET') return undefined;
  const path = url.startsWith('/api/pos/') ? url.slice('/api/pos'.length) : url;
  if (!path.startsWith('/super/')) return undefined;
  return SUPER_AUDIT[`${request.method} ${path}`];
}

const objectOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/**
 * Journal every super-admin act on this instance's routes. Costs a route that
 * is not a super write one map lookup.
 */
export function registerSuperAudit(fastify: FastifyInstance): void {
  registerSupportJournal(fastify);
  fastify.addHook('preHandler', async (request) => {
    const spec = specOf(request);
    if (!spec) return;
    // Nothing is read for a caller the handler is about to turn away.
    const token = tokenOf(request);
    if (!token) return;
    const ctx: Ctx = { params: objectOf(request.params) as Record<string, string>, body: objectOf(request.body) };
    if (spec.skip?.(ctx)) return;
    let before: State | null = null;
    if (spec.state) {
      try {
        before = await spec.state(ctx);
      } catch (error) {
        logger.warn('Super audit: state not read before the act', { action: spec.action, error: String(error) });
      }
    }
    pending.set(request, { spec, ctx, before, token });
  });

  fastify.addHook('onSend', async (request, reply, payload) => {
    const entry = pending.get(request);
    if (!entry) return payload;
    pending.delete(request);
    if (reply.statusCode >= 400) return payload;
    const { spec, ctx, before, token } = entry;
    try {
      if (typeof payload === 'string' && payload.startsWith('{')) ctx.result = objectOf(JSON.parse(payload));
    } catch {
      // An answer that is not JSON has nothing the journal needs.
    }
    try {
      const changes = spec.state && before ? diffStates(before, await spec.state(ctx)) : [];
      const stores = new Set<number>();
      for (const raw of spec.stores?.(ctx) ?? []) {
        const id = idOf(raw);
        if (id !== null) stores.add(id);
      }
      // A rollout names its stores by what moved.
      for (const change of changes) {
        const named = /^store:(\d+)/.exec(change.field);
        if (named) stores.add(Number(named[1]));
      }
      const moduleId = spec.module?.(ctx);
      await recordAudit({
        action: spec.action,
        store_ids: [...stores].sort((a, b) => a - b),
        module_id: typeof moduleId === 'string' && moduleId.trim() ? moduleId.trim().slice(0, 41) : null,
        changes,
        details: detailsOf(ctx, spec.extra?.(ctx)),
        reason: reasonOf(ctx.body),
        ip: remoteIpOf(request),
        session: sessionOf(token),
      });
    } catch (error) {
      logger.warn('Super audit: act not journalled', { action: spec.action, error: String(error) });
    }
    return payload;
  });
}

// ── What a support session wrote ────────────────────────────────────────────

/** A customer's or a buyer's own data: the journal says THAT it was written, not what it was. */
const PERSONAL_KEY_RE = /phone|email|buyer|document|address|birthday/i;

function withoutPersonal(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== 'object' || depth > 6) return value;
  if (Array.isArray(value)) return value.map((v) => withoutPersonal(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    out[key] = PERSONAL_KEY_RE.test(key) ? REDACTED : withoutPersonal(inner, depth + 1);
  }
  return out;
}

/** A support write's row: written BEFORE the write, kept only if the write went through. */
interface PendingSupportWrite {
  id: number;
  /** When the row was written — every stock movement of the write is later. */
  since: Date;
  key: string;
  storeId: number;
  staffId: number;
  supportId: number;
}

const supportPending = new WeakMap<FastifyRequest, PendingSupportWrite>();

/** The routes of a visit that can move stock — their movements are marked as the visit's. */
const STOCK_MOVING_RE = /^(POST|PATCH|PUT|DELETE) \/(stock|products|variants|remote-kitchen\/link\/import)(\/|$)/;

/**
 * Every write a support session makes in a store (СА9) — the other half of
 * «Увійти як власник»: the operator is in somebody's cabinet, so what it
 * changes there is on record, under the visit it belongs to (`support_id`).
 *
 * The row is written BEFORE the write, by `ensurePosAuth` once the route is
 * known to be open to the visit, and a write the journal could not take is
 * refused (false → 503): no write of a visit can happen unrecorded. The answer
 * decides what stays — a refusal (any 4xx/5xx) wrote nothing, so its row goes
 * too (`registerSupportJournal`). Reads and the two dry runs
 * (`SUPPORT_UNJOURNALLED`) write no row. The body is kept with secrets and
 * personal data blotted out, and dropped whole when it is too long to be
 * worth reading.
 */
export async function beginSupportWrite(request: FastifyRequest, auth: PosAuthContext): Promise<boolean> {
  const support = auth.support;
  if (!support || supportPending.has(request)) return true;
  const key = supportRouteKey(request.method, request.routeOptions?.url);
  if (!key || /^(GET|HEAD|OPTIONS) /.test(key) || SUPPORT_UNJOURNALLED.has(key)) return true;
  const ended = key === 'POST /auth/logout';
  const details: Record<string, unknown> = { support_id: support.id, route: key };
  if (!ended) {
    const params = objectOf(request.params);
    const body = objectOf(request.body);
    if (Object.keys(params).length > 0) details.params = params;
    if (Object.keys(body).length > 0) {
      const kept = withoutPersonal(redact(body));
      if (JSON.stringify(kept).length <= DETAILS_MAX_BYTES) details.body = kept;
      else details.truncated = true;
    }
  }
  try {
    const row = await insertAudit({
      action: ended ? 'support.end' : 'support.write',
      store_ids: [auth.storeId],
      details,
      ip: remoteIpOf(request),
    });
    supportPending.set(request, {
      id: row.id,
      since: row.createdAt,
      key,
      storeId: auth.storeId,
      staffId: auth.staffId,
      supportId: support.id,
    });
    return true;
  } catch (error) {
    logger.error('Super audit: support write refused — the journal did not take it', {
      route: key,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

/**
 * What the answer decides about a support write's row: a refusal's goes, and a
 * write that moved stock marks its movements as the visit's — the movement's
 * staff is the owner (it is the owner's session), and the store's own history
 * must not show the owner a receipt they never made.
 */
function registerSupportJournal(fastify: FastifyInstance): void {
  fastify.addHook('onSend', async (request, reply, payload) => {
    const pending = supportPending.get(request);
    if (!pending) return payload;
    supportPending.delete(request);
    try {
      if (reply.statusCode >= 400) {
        await pool.query(`DELETE FROM pos_super_audit WHERE id = $1`, [pending.id]);
      } else if (STOCK_MOVING_RE.test(pending.key)) {
        await pool.query(
          `UPDATE pos_stock_movements SET support_session_id = $1
            WHERE store_id = $2 AND staff_id = $3 AND support_session_id IS NULL AND created_at >= $4`,
          [pending.supportId, pending.storeId, pending.staffId, pending.since]
        );
      }
    } catch (error) {
      logger.warn('Super audit: support write not settled', { route: pending.key, error: String(error) });
    }
    return payload;
  });
}

/**
 * A PIN login with a PIN a visit gave, within a day of it (СА9): a row of its
 * own (`support.pin_login`), with the address it came from — so a PIN set in
 * a visit cannot become an unrecorded way to the till, which the visit itself
 * may not use. False when the journal could not take it: the caller then
 * refuses the login.
 */
export async function journalSupportPinLogin(
  request: FastifyRequest,
  login: { storeId: number; staffId: number }
): Promise<boolean> {
  try {
    const marked = await pool.query(
      `SELECT pin_support_session_id FROM pos_staff
        WHERE id = $1 AND store_id = $2 AND pin_support_session_id IS NOT NULL
          AND pin_support_set_at > NOW() - make_interval(hours => $3)`,
      [login.staffId, login.storeId, SUPPORT_PIN_WATCH_HOURS]
    );
    if (marked.rows.length === 0) return true;
    await insertAudit({
      action: 'support.pin_login',
      store_ids: [login.storeId],
      details: { support_id: Number(marked.rows[0].pin_support_session_id), staff_id: login.staffId },
      ip: remoteIpOf(request),
    });
    return true;
  } catch (error) {
    logger.error('Super audit: PIN login refused — the journal did not take it', {
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

// ── Reading the journal ─────────────────────────────────────────────────────

/** The sections of the journal's filter — a prefix of the action each. */
export const AUDIT_GROUPS = ['store', 'store_group', 'module', 'kitchen', 'billing', 'license', 'lead', 'printer', 'support', 'login'] as const;

export interface AuditQuery {
  store_id?: unknown;
  module_id?: unknown;
  /** One store group's acts (СК1) — they keep its id in their details. */
  store_group_id?: unknown;
  group?: unknown;
  limit?: unknown;
  offset?: unknown;
}

export interface AuditPage {
  items: AuditRow[];
  total: number;
  /** Wrong passwords at the super admin's door in the last 24 hours, and from how many addresses. */
  failed_logins: { count: number; addresses: number };
}

const iso = (value: unknown): string => new Date(value as string | Date).toISOString();

export async function listAudit(query: AuditQuery): Promise<AuditPage> {
  const where: string[] = [];
  const params: unknown[] = [];
  const storeId = idOf(query.store_id);
  if (storeId !== null) {
    params.push(storeId);
    where.push(`$${params.length} = ANY(store_ids)`);
  }
  if (typeof query.module_id === 'string' && /^[a-z][a-z0-9-]{1,40}$/.test(query.module_id)) {
    params.push(query.module_id);
    where.push(`module_id = $${params.length}`);
  }
  const groupId = idOf(query.store_group_id);
  if (groupId !== null) {
    params.push(String(groupId));
    where.push(`details->>'store_group_id' = $${params.length}`);
  }
  if (typeof query.group === 'string' && (AUDIT_GROUPS as readonly string[]).includes(query.group)) {
    // `_` is LIKE's one-character wildcard: the section's own underscore is meant literally.
    params.push(`${query.group.replace(/_/g, '\\_')}.%`);
    where.push(`action LIKE $${params.length}`);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
  const offset = Math.max(Number(query.offset) || 0, 0);
  const [rows, total, failed] = await Promise.all([
    pool.query(`SELECT * FROM pos_super_audit ${clause} ORDER BY id DESC LIMIT ${limit} OFFSET ${offset}`, params),
    pool.query(`SELECT count(*)::int AS n FROM pos_super_audit ${clause}`, params),
    pool.query(
      `SELECT count(*)::int AS n, count(DISTINCT ip)::int AS addresses
         FROM pos_super_audit
        WHERE action IN ('login.failed', 'login.locked') AND created_at >= NOW() - INTERVAL '24 hours'`
    ),
  ]);
  return {
    items: rows.rows.map((row) => ({
      id: Number(row.id),
      created_at: iso(row.created_at),
      action: String(row.action),
      store_ids: ((row.store_ids as number[] | null) ?? []).map(Number),
      module_id: (row.module_id as string | null) ?? null,
      changes: (row.changes as AuditChange[] | null) ?? [],
      details: (row.details as Record<string, unknown> | null) ?? null,
      reason: (row.reason as string | null) ?? null,
      ip: (row.ip as string | null) ?? null,
      session: (row.session as string | null) ?? null,
    })),
    total: Number(total.rows[0]?.n ?? 0),
    failed_logins: { count: Number(failed.rows[0]?.n ?? 0), addresses: Number(failed.rows[0]?.addresses ?? 0) },
  };
}
