// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/delivery/directory.ts — Nova Poshta's address book, cached (track ДС, ДС1).
//
// Cities and warehouses are the same for every store, so the cache is keyed by
// what was asked, not by whose key asked it. In process memory: right for the
// one-replica API (TechDocs/POS_SINGLE_INSTANCE.md lists it), and a second
// instance would only ask Nova Poshta twice.

import type {
  NovaPoshtaCity,
  NovaPoshtaClient,
  NovaPoshtaWarehouse,
} from '../../novaposhta.js';

const CITY_TTL_MS = 24 * 60 * 60 * 1000;
const WAREHOUSE_TTL_MS = 60 * 60 * 1000;
const MAX_ENTRIES = 500;

interface Entry<T> {
  value: T;
  expires: number;
}

const cities = new Map<string, Entry<NovaPoshtaCity[]>>();
const warehouses = new Map<string, Entry<NovaPoshtaWarehouse[]>>();

function remember<T>(map: Map<string, Entry<T>>, key: string, value: T, ttl: number): void {
  if (map.size >= MAX_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, { value, expires: Date.now() + ttl });
}

function recall<T>(map: Map<string, Entry<T>>, key: string): T | undefined {
  const hit = map.get(key);
  if (!hit) return undefined;
  if (hit.expires <= Date.now()) {
    map.delete(key);
    return undefined;
  }
  return hit.value;
}

/** Normalise what a person typed so «Малин», « малин » and «МАЛИН» share an entry. */
export function directoryQuery(raw: unknown, max = 60): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, max);
}

export async function searchCities(np: NovaPoshtaClient, query: string): Promise<NovaPoshtaCity[]> {
  const cached = recall(cities, query);
  if (cached) return cached;
  const found = await np.searchCities(query);
  remember(cities, query, found, CITY_TTL_MS);
  return found;
}

export async function findWarehouses(
  np: NovaPoshtaClient,
  cityRef: string,
  query: string,
  kind?: NovaPoshtaWarehouse['kind']
): Promise<NovaPoshtaWarehouse[]> {
  const key = `${cityRef}|${query}|${kind ?? ''}`;
  const cached = recall(warehouses, key);
  if (cached) return cached;
  const found = await np.findWarehouses(cityRef, query, kind);
  remember(warehouses, key, found, WAREHOUSE_TTL_MS);
  return found;
}

/** Tests only: forget everything. */
export function clearDirectoryCacheForTests(): void {
  cities.clear();
  warehouses.clear();
}
