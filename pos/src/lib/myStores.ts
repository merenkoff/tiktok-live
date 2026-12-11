// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The words and the one rule of the cabinet's store switcher (СК2,
// TechDocs/POS_STORE_GROUPS.md): what the list is called, and where the owner
// lands in the other store. Pure, so both are tested apart from the screens.

import type { StoreGroupInfo } from '../types';

/** The verticals whose stores are «заклади» — the café and, with its tables, the restaurant. */
const PLACE_VERTICALS = new Set(['cafe']);

export interface MyStoresWords {
  /** The list's heading: «Мої заклади» / «Мої магазини». */
  list: string;
  /** One of them, in the accusative after «в»: «заклад» / «магазин». */
  one: string;
  /** The group's day for all of them together (СК3): «Усі заклади» / «Усі магазини». */
  all: string;
}

/**
 * «Мої заклади» when every store of the group is a café or a restaurant,
 * otherwise «Мої магазини» — a group that mixes a shop with a café is a group
 * of shops (decision Д6 of 2026-12-02). Never «Мережа»: «без мережі» on a till
 * means «offline».
 */
export function myStoresWords(stores: ReadonlyArray<{ vertical: string }>): MyStoresWords {
  const places = stores.length > 0 && stores.every((store) => PLACE_VERTICALS.has(store.vertical));
  return places
    ? { list: 'Мої заклади', one: 'заклад', all: 'Усі заклади' }
    : { list: 'Мої магазини', one: 'магазин', all: 'Усі магазини' };
}

/** Does the session have another store to switch to? */
export function canSwitchStore(group: StoreGroupInfo | null | undefined): group is StoreGroupInfo {
  return Boolean(group && group.stores.length > 1);
}

/** A path segment that names one record — a product, a document — rather than a section. */
function isRecordSegment(segment: string): boolean {
  return /^\d+$/.test(segment) || segment === 'new';
}

/**
 * Where the owner lands in the other store (decision Д26): the same section of
 * the cabinet. A page of one record goes to its section — the other store has
 * no product 123 — and the query and the hash, which hold this store's filters
 * and ids, are left behind. A section the other store does not have is taken
 * care of by the routes' catch-all, which sends to the start page.
 */
export function switchTargetPath(pathname: string): string {
  const segments = pathname.split('/').filter(Boolean);
  if (segments[0] !== 'admin') return '/admin';
  const kept: string[] = [];
  for (const segment of segments) {
    if (isRecordSegment(segment)) break;
    kept.push(segment);
  }
  return `/${kept.join('/')}`;
}

/** The online module with the group's day — the panel on «Сьогодні» and the page «Усі магазини» (СК3). */
export const STORE_GROUP_MODULE_ID = 'store-group';

/** Where the module draws the group's day in the cabinet. */
export const ALL_STORES_PATH = '/admin/stores';

/** «Переміщення» — stock from this store to another of the group (СК6), drawn by the same module. */
export const TRANSFERS_PATH = `${ALL_STORES_PATH}/transfers`;

/**
 * Has this store connected the group's module (an own key of its
 * `module_remotes`, as the server checks)? Where «Переміщення» lives.
 */
export function hasStoreGroupModule(remotes: Record<string, unknown> | null | undefined): boolean {
  return !!remotes && Object.prototype.hasOwnProperty.call(remotes, STORE_GROUP_MODULE_ID);
}
