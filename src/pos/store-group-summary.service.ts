// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/store-group-summary.service.ts — the consolidated «Сьогодні» of a
// store group (TechDocs/POS_STORE_GROUPS.md, СК3): `GET /store-group/summary`.
//
// Which stores: the group's stores where the session's person has an active
// owner row — the very list the store switcher offers (`storeGroupOf` in
// `auth.service.ts`), so the owner never sees a store they cannot open.
// How: one `getSalesSummary` per store, read on THAT store's calendar, then the
// pure sum of `store-group-summary.ts`. A support visit, a seller, a marketer
// and an owner outside a group get nothing (the route answers 404/403).
//
// A dish of the remote kitchen is counted once on its own: the kitchen writes
// no `pos_sales` for a cafe's order (`markPaidTx`), the cafe's receipt is the
// one sale — so summing both stores counts it once.

import { pool } from '../db.js';
import { getSalesSummary } from './analytics.service.js';
import { sumGroup, type GroupStoreSummary, type GroupTotals } from './store-group-summary.js';
import type { PosAuthContext } from './types.js';
import { verticalOrDefault } from './verticals/index.js';

/** The online-only module that carries the panel and the page «Усі магазини». */
export const STORE_GROUP_MODULE = 'store-group';

export interface StoreGroupSummary {
  group: { id: number; name: string };
  /** The window asked for; null — each store's own today, on its own calendar. */
  from: string | null;
  to: string | null;
  /** The stores do not share one currency: rows only, no total. */
  mixed_currency: boolean;
  totals: GroupTotals | null;
  /** One row per store, in the switcher's order (by name). */
  stores: GroupStoreSummary[];
}

/** How many stores are read at once — a group of fifty must not take the pool. */
const PARALLEL = 4;

export interface GroupStoreRow {
  group_id: number;
  group_name: string;
  id: number;
  name: string;
  slug: string;
  vertical: string;
  currency: string;
  timezone: string;
}

/** The group's stores where the person has an active owner row — the switcher's list, by name. */
export async function groupStoresOf(personId: number): Promise<GroupStoreRow[]> {
  const result = await pool.query(
    `SELECT g.id AS group_id, g.name AS group_name, s.id, s.name, s.slug, s.vertical, s.currency, s.timezone
       FROM pos_people p
       JOIN pos_store_groups g ON g.id = p.store_group_id
       JOIN pos_staff st ON st.person_id = p.id AND st.role = 'owner' AND st.is_active
       JOIN pos_stores s ON s.id = st.store_id AND s.store_group_id = p.store_group_id
      WHERE p.id = $1 AND p.is_active
      ORDER BY lower(s.name), s.id`,
    [personId]
  );
  return result.rows.map((row) => ({
    group_id: Number(row.group_id),
    group_name: String(row.group_name),
    id: Number(row.id),
    name: String(row.name),
    slug: String(row.slug),
    vertical: verticalOrDefault(row.vertical as string | null).id,
    currency: String(row.currency || 'UAH'),
    timezone: String(row.timezone || 'Europe/Kyiv'),
  }));
}

/**
 * The group's day — or null when the session is not a group owner's (a seller,
 * a marketer, a support visit, an owner outside a group, a person switched
 * off). The window has already passed `badRange`; with no dates each store
 * answers for its own today.
 */
export async function storeGroupSummary(
  auth: PosAuthContext,
  window: { from?: string; to?: string } = {}
): Promise<StoreGroupSummary | null> {
  if (auth.personId == null || auth.role !== 'owner' || auth.support) return null;
  const rows = await groupStoresOf(auth.personId);
  if (rows.length === 0) return null;

  const stores: GroupStoreSummary[] = [];
  for (let i = 0; i < rows.length; i += PARALLEL) {
    const batch = rows.slice(i, i + PARALLEL);
    const summaries = await Promise.all(
      batch.map((row) => getSalesSummary(row.id, { from: window.from, to: window.to, timezone: row.timezone }))
    );
    batch.forEach((row, index) =>
      stores.push({
        id: row.id,
        name: row.name,
        slug: row.slug,
        vertical: row.vertical,
        currency: row.currency,
        timezone: row.timezone,
        current: row.id === auth.storeId,
        summary: summaries[index],
      })
    );
  }

  const mixed = new Set(stores.map((store) => store.currency)).size > 1;
  return {
    group: { id: rows[0].group_id, name: rows[0].group_name },
    from: window.from ?? null,
    to: window.to ?? window.from ?? null,
    mixed_currency: mixed,
    totals: mixed ? null : sumGroup(stores),
    stores,
  };
}

/** Whether the store's `module_remotes` names the module as its own key. */
export function hasStoreGroupModule(remotes: unknown): boolean {
  return (
    !!remotes &&
    typeof remotes === 'object' &&
    !Array.isArray(remotes) &&
    Object.prototype.hasOwnProperty.call(remotes, STORE_GROUP_MODULE)
  );
}
