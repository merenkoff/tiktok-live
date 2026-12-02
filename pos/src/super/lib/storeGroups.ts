// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Several stores of one owner in the super admin (TechDocs/POS_STORE_GROUPS.md,
// СК1): the words and the small rules the pages share, apart from the pages so
// they are tested on their own.

import type { SuperStoreGroup, SuperStoreGroupConnect, SuperStoreRow } from '../superApi';

export const STORE_GROUPS = '/super/store-groups';

export const storeGroupPath = (id: number): string => `${STORE_GROUPS}/${id}`;

/** Stores that may come into a group: in none yet. A store that left the platform is not offered. */
export function freeStores(stores: readonly SuperStoreRow[]): SuperStoreRow[] {
  return stores.filter((s) => !s.store_group && s.status !== 'left');
}

/** «3 магазини» */
export function storesText(n: number): string {
  const d = n % 10;
  const h = n % 100;
  const word = d === 1 && h !== 11 ? 'магазин' : d >= 2 && d <= 4 && (h < 12 || h > 14) ? 'магазини' : 'магазинів';
  return `${n} ${word}`;
}

/** The currencies of the stores chosen, when there is more than one — a group has one. */
export function currencyClash(stores: readonly Pick<SuperStoreRow, 'currency'>[]): string | null {
  const set = [...new Set(stores.map((s) => s.currency))];
  return set.length > 1 ? `У мережі одна валюта, а тут різні: ${set.join(', ')}` : null;
}

/**
 * What tying the stores does to their owners' passwords, said before the save
 * (Д8): one login and password for every store, the others' old ones stop.
 */
export function passwordConsequence(
  chosen: readonly Pick<SuperStoreRow, 'id' | 'name'>[],
  sourceId: number | null,
  login: string
): string {
  if (sourceId === null) {
    return `Власник входитиме в усі обрані магазини логіном ${login || '…'} і новим паролем. Старі паролі всіх цих магазинів перестануть діяти, а відкриті кабінети закриються.`;
  }
  const source = chosen.find((s) => s.id === sourceId);
  const others = chosen.filter((s) => s.id !== sourceId).map((s) => `«${s.name}»`);
  const tail = others.length
    ? ` Старі логін і пароль ${others.join(', ')} перестануть діяти — власник там входитиме так само, як у «${source?.name ?? '…'}».`
    : '';
  return `Логін і пароль лишаються ті, якими власник уже входить у «${source?.name ?? '…'}».${tail}`;
}

/** The group's owner, for the list: «owner@cafe.ua». */
export const groupLogin = (group: Pick<SuperStoreGroup, 'person'>): string => group.person?.login ?? '—';

/**
 * The handover note's last sentence after «Новий магазин»: a store opened into
 * a group has no password of its own — its owner signs in with the group's —
 * while any other store's is the one the operator typed (and is never shown).
 */
export function handoverPasswordText(store: Pick<SuperStoreRow, 'store_group'>): string {
  return store.store_group
    ? `Пароль — пароль мережі «${store.store_group.name}»: той самий, яким власник уже входить в інші її магазини.`
    : 'Пароль — той, що ви ввели: тут він не показується.';
}

/** The owner's day across the group (СК3): the online module behind «Усі магазини» and the panel on «Сьогодні». */
export const GROUP_DAY_MODULE = 'store-group';

/**
 * Where the group's day stands: which stores have the module, which do not —
 * or null when the server does not say (`modules` came with СК3).
 */
export function groupDayState(
  group: Pick<SuperStoreGroup, 'stores'>
): { connected: number; total: number; missing: string[] } | null {
  if (group.stores.some((store) => !Array.isArray(store.modules))) return null;
  const missing = group.stores.filter((store) => !store.modules!.includes(GROUP_DAY_MODULE)).map((store) => store.name);
  return { connected: group.stores.length - missing.length, total: group.stores.length, missing };
}

/** What «Підключити на всіх» did, in one sentence for the toast. */
export function connectResultText(result: Pick<SuperStoreGroupConnect, 'connected' | 'already' | 'failed'>): string {
  const names = (list: Array<{ name: string }>) => list.map((store) => `«${store.name}»`).join(', ');
  const parts: string[] = [];
  if (result.connected.length > 0) parts.push(`Підключено: ${names(result.connected)}`);
  else parts.push('Підключати нічого — модуль уже є в усіх магазинах');
  if (result.failed.length > 0) {
    parts.push(`не вдалося: ${result.failed.map((store) => `«${store.name}» — ${store.error}`).join('; ')}`);
  }
  return `${parts.join('; ')}.`;
}
