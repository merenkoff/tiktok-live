// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/super-kitchens.service.ts — the kitchen network as the operator sees
// it, and linking two stores in one step (TechDocs/POS_SUPER_ADMIN_V2.md, СА4;
// «Віддалена кухня» itself is TechDocs/POS_REMOTE_KITCHEN.md).
//
// A link used to be half of what makes a dark kitchen work: the form wrote the
// `pos_kitchen_links` row, and then the operator had to walk to the «Модулі»
// tab of BOTH stores and connect the module there — nothing said so, and
// nothing showed the network as a whole. Two things here:
//
//   getKitchenNetwork()  every store that cooks and every link between them,
//                        as FACTS — which modules each end has, how many
//                        sellers the section is closed for, how many kitchen
//                        dishes the cafe sells, a week of orders. The words
//                        («модуль не підключено») are the client's, because the
//                        linking wizard says the same sentences about a pair
//                        that is not linked yet.
//   linkStores()         the link AND the modules both ends need, the modules
//                        first — a pair whose module cannot be connected is
//                        refused with nothing written.
//
// Counts and names only, like the rest of the super admin: never an order's
// dishes, a price or a guest.
//
// Nothing imports this file but the routes.

import { pool } from '../db.js';
import { VERTICAL_MODULE_PREFIX } from './core/modules.js';
import { getFiscalSettings } from './fiscal/settings.service.js';
import { entriesForConnect, ModuleCatalogError } from './module-catalog.service.js';
import * as rk from './remote-kitchen.service.js';
import { getStore, patchStoreModules, SuperValidationError } from './super.service.js';
import { isStoreStatus, type StoreStatus } from './super-health.js';
import { verticalOrDefault } from './verticals/index.js';

export const REMOTE_KITCHEN_MODULE = 'remote-kitchen';

/** How far back «за тиждень» looks: seven days to the minute, the same for every store. */
export const NETWORK_WEEK_DAYS = 7;

export interface NetworkStore {
  id: number;
  name: string;
  slug: string;
  status: StoreStatus;
  /** The phone the place publishes on its guest menu — the wizard's default for the kitchen's phone. */
  public_phone: string | null;
  /**
   * Its type of business has a kitchen. A store that does not is listed only as
   * an end of a link — its vertical moved off the café after it was linked — so
   * that link stays on «Кухні», where it can be revoked, instead of vanishing.
   */
  cooks: boolean;
  /** Its sell-screen module (`vertical-cafe`) is connected: without it there is no board and no café till. */
  has_vertical_module: boolean;
  /** «Віддалена кухня» is connected. */
  has_module: boolean;
  /** Active sellers, and how many of them the owner keeps off the «Віддалена кухня» section. */
  sellers: number;
  sellers_closed: number;
  /** As a kitchen: does it take requests now. A store that never set it accepts. */
  accepting: boolean;
  paused_until: string | null;
  load_minutes: number;
  /**
   * The group of stores of one owner it is in (СК1). Two stores of different
   * groups may still be linked — a kitchen may cook for another owner's cafe —
   * and the wizard only says so (Д22).
   */
  store_group: { id: number; name: string } | null;
}

export interface NetworkLink {
  id: number;
  cafe_store_id: number;
  kitchen_store_id: number;
  status: rk.KitchenLink['status'];
  kitchen_title: string;
  kitchen_phone: string | null;
  transit_minutes: number;
  answer_seconds: number;
  quote_ttl_seconds: number;
  auto_confirm_max_min: number | null;
  /** How many of the kitchen's dishes the cafe sells; 0 — the cafe's owner has imported no menu yet. */
  dishes: number;
  /** Paid orders of the last seven days. */
  week: {
    /** Reached the cafe. */
    orders: number;
    /** …of them, at the cafe by the FIRST promise — the time the guest was told. */
    on_time: number;
    /** …of them, nobody timed (agreed by phone offline, filed late). */
    untimed: number;
    /** Cancelled before reaching the cafe. */
    cancelled: number;
    last_order_at: string | null;
  };
}

export interface KitchenNetwork {
  /** Every store that cooks, linked or not. */
  stores: NetworkStore[];
  /** Every link, revoked ones included. */
  links: NetworkLink[];
}

const iso = (value: unknown): string | null => (value ? new Date(value as string | Date).toISOString() : null);

export async function getKitchenNetwork(): Promise<KitchenNetwork> {
  const [storeRows, linkRows] = await Promise.all([
    pool.query(
      `SELECT s.id, s.name, s.slug, s.vertical, s.module_remotes, s.public_phone,
              s.store_group_id, sg.name AS store_group_name,
              COALESCE(c.status, 'live') AS status,
              ks.accepting, ks.paused_until, ks.load_minutes,
              COALESCE(st.sellers, 0)::int AS sellers, COALESCE(st.closed, 0)::int AS sellers_closed
         FROM pos_stores s
         LEFT JOIN pos_super_store_cards c ON c.store_id = s.id
         LEFT JOIN pos_store_groups sg ON sg.id = s.store_group_id
         LEFT JOIN pos_kitchen_status ks ON ks.kitchen_store_id = s.id
         LEFT JOIN LATERAL (
           SELECT COUNT(*) AS sellers,
                  COUNT(*) FILTER (WHERE $1 = ANY(f.blocked_sections)) AS closed
             FROM pos_staff f
            WHERE f.store_id = s.id AND f.is_active AND f.role = 'seller'
         ) st ON TRUE
        ORDER BY s.name, s.id`,
      [REMOTE_KITCHEN_MODULE]
    ),
    pool.query(
      `SELECT l.*,
              (SELECT COUNT(*)::int FROM pos_kitchen_link_items li WHERE li.link_id = l.id) AS dishes,
              COALESCE(w.orders, 0) AS orders, COALESCE(w.on_time, 0) AS on_time,
              COALESCE(w.untimed, 0) AS untimed, COALESCE(w.cancelled, 0) AS cancelled, w.last_order_at
         FROM pos_kitchen_links l
         LEFT JOIN LATERAL (
           SELECT COUNT(*) FILTER (WHERE ${rk.REACHED_CAFE})::int AS orders,
                  COUNT(*) FILTER (
                    WHERE ${rk.REACHED_CAFE} AND o.promised_at IS NOT NULL
                      AND ${rk.AT_CAFE} <= o.promised_at - make_interval(mins => d.minutes)
                  )::int AS on_time,
                  COUNT(*) FILTER (
                    WHERE ${rk.REACHED_CAFE} AND (o.promised_at IS NULL OR ${rk.AT_CAFE} IS NULL)
                  )::int AS untimed,
                  COUNT(*) FILTER (WHERE o.status = 'cancelled' AND NOT ${rk.REACHED_CAFE})::int AS cancelled,
                  MAX(o.paid_at) AS last_order_at
             FROM pos_remote_orders o
            CROSS JOIN LATERAL (
              -- The first promise is the moved one less every «+N хв» the kitchen gave.
              SELECT COALESCE(SUM((e.payload->>'minutes')::int), 0)::int AS minutes
                FROM pos_remote_order_events e
               WHERE e.remote_order_id = o.id AND e.kind = 'delayed'
            ) d
            WHERE o.link_id = l.id
              AND o.paid_at >= NOW() - make_interval(days => $1)
         ) w ON TRUE
        ORDER BY l.id`,
      [NETWORK_WEEK_DAYS]
    ),
  ]);

  const ends = new Set(linkRows.rows.flatMap((row) => [Number(row.cafe_store_id), Number(row.kitchen_store_id)]));
  const stores: NetworkStore[] = storeRows.rows
    .map((row) => ({ row, cooks: verticalOrDefault(row.vertical as string | undefined).kitchen === true }))
    .filter(({ row, cooks }) => cooks || ends.has(Number(row.id)))
    .map(({ row, cooks }) => {
      const remotes = (row.module_remotes ?? {}) as Record<string, unknown>;
      const pausedUntil = row.paused_until == null ? null : new Date(row.paused_until as string);
      // A pause past its end has lifted itself (`getKitchenStatus`): read-time, no cron.
      const pauseOver = row.accepting === false && pausedUntil != null && pausedUntil.getTime() <= Date.now();
      return {
        id: Number(row.id),
        name: String(row.name),
        slug: String(row.slug),
        status: isStoreStatus(row.status) ? row.status : 'live',
        public_phone: (row.public_phone as string | null) ?? null,
        cooks,
        has_vertical_module: `${VERTICAL_MODULE_PREFIX}${String(row.vertical)}` in remotes,
        has_module: REMOTE_KITCHEN_MODULE in remotes,
        sellers: Number(row.sellers),
        sellers_closed: Number(row.sellers_closed),
        accepting: row.accepting == null ? true : row.accepting === true || pauseOver,
        paused_until: pauseOver ? null : iso(row.paused_until),
        load_minutes: row.load_minutes == null ? 0 : Number(row.load_minutes),
        store_group:
          row.store_group_id == null ? null : { id: Number(row.store_group_id), name: String(row.store_group_name) },
      };
    });

  const links: NetworkLink[] = linkRows.rows.map((row) => ({
    id: Number(row.id),
    cafe_store_id: Number(row.cafe_store_id),
    kitchen_store_id: Number(row.kitchen_store_id),
    status: row.status as rk.KitchenLink['status'],
    kitchen_title: String(row.kitchen_title),
    kitchen_phone: (row.kitchen_phone as string | null) ?? null,
    transit_minutes: Number(row.transit_minutes),
    answer_seconds: Number(row.answer_seconds),
    quote_ttl_seconds: Number(row.quote_ttl_seconds),
    auto_confirm_max_min: row.auto_confirm_max_min == null ? null : Number(row.auto_confirm_max_min),
    dishes: Number(row.dishes),
    week: {
      orders: Number(row.orders),
      on_time: Number(row.on_time),
      untimed: Number(row.untimed),
      cancelled: Number(row.cancelled),
      last_order_at: iso(row.last_order_at),
    },
  }));

  return { stores, links };
}

export interface LinkStoresResult {
  link: rk.KitchenLink;
  /** The modules this call connected, per store; empty where an end had them. */
  connected: Array<{ store_id: number; modules: string[] }>;
}

/**
 * Link a cafe to a kitchen. With `connect_modules` the modules both ends need —
 * the café sell screen and «Віддалена кухня» — are connected from the catalog
 * first, each from its current release.
 *
 * Order matters, because the two stores are two rows and there is no one
 * transaction over them: the pair is checked, then BOTH ends' modules are
 * checked against the catalog, and only then is anything written — so a module
 * with no release refuses the whole thing with both stores as they were. What
 * is left is two writes that can no longer be refused by a rule; a crash
 * between them leaves a module connected and no link, which the same call
 * repeated completes (a module an end already has is skipped, a revoked pair
 * is revived).
 */
export async function linkStores(
  input: rk.CreateLinkInput & { connect_modules?: unknown }
): Promise<LinkStoresResult> {
  if (input.connect_modules !== true) return { link: await rk.createLink(input), connected: [] };

  const plan = await rk.assertLinkable(input);
  const todo: Array<{ storeId: number; modules: string[] }> = [];
  for (const storeId of [plan.kitchen, plan.cafe]) {
    const store = await getStore(storeId);
    if (!store) throw new rk.RemoteKitchenNotFound('Магазин не знайдено');
    const wanted = [`${VERTICAL_MODULE_PREFIX}${store.vertical}`, REMOTE_KITCHEN_MODULE];
    const modules = wanted.filter((id) => !(id in store.module_remotes));
    if (modules.length === 0) continue;
    const fiscal = await getFiscalSettings(storeId);
    try {
      await entriesForConnect(modules, {
        vertical: store.vertical,
        fiscalProvider: fiscal?.provider ?? null,
        remotes: store.module_remotes,
      });
    } catch (error) {
      if (error instanceof ModuleCatalogError) throw new rk.RemoteKitchenError(`«${store.name}»: ${error.message}`);
      throw error;
    }
    todo.push({ storeId, modules });
  }

  const connected: LinkStoresResult['connected'] = [];
  for (const { storeId, modules } of todo) {
    try {
      await patchStoreModules(storeId, { connect: modules });
    } catch (error) {
      if (error instanceof SuperValidationError) throw new rk.RemoteKitchenError(error.message);
      throw error;
    }
    connected.push({ store_id: storeId, modules });
  }
  return { link: await rk.createLink(input), connected };
}
