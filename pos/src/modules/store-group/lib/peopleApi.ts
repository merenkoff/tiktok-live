// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Працівники всіх закладів / магазинів» (СК5, TechDocs/POS_STORE_GROUPS.md):
// the calls of `/store-group/people*`, through the host's client so the token,
// the base URL and `X-POS-Store` stay the host's business. Every write answers
// the whole list again, so the page never reads twice.

import { api } from '@pos/platform';

export type PeopleRole = 'seller' | 'marketer';

export interface PeopleStore {
  id: number;
  name: string;
  vertical: string;
  /** Whether the store's type of business offers the marketer (the café does). */
  marketer: boolean;
}

export interface PeopleRow {
  staff_id: number;
  store_id: number;
  role: PeopleRole;
  is_active: boolean;
  /** How many of the till's sections the owner closed for this row. */
  closed_sections: number;
}

export interface PersonView {
  /** Null — a store's own employee, not yet one person with anybody. */
  person_id: number | null;
  display_name: string;
  /** The person's switch, for all stores at once; for a store's own employee — the row's. */
  is_active: boolean;
  has_pin: boolean;
  /** One per store the person works in, in the order of `stores`. */
  rows: PeopleRow[];
}

export interface PeopleView {
  group: { id: number; name: string };
  stores: PeopleStore[];
  people: PersonView[];
}

export interface PeopleWrite extends PeopleView {
  /** Where the person's PIN opens a till now. */
  pin_stores: Array<{ id: number; name: string }>;
}

/**
 * `api.posRequest`, called as a METHOD: it reaches its axios client through
 * `this`, and a detached call fails inside the host before any request leaves.
 */
export function fetchPeople(): Promise<PeopleView> {
  return api.posRequest<PeopleView>('get', '/store-group/people');
}

/** «Додати в магазин»: the same role, every section open; the PIN typed — theirs or a new one. */
export function addToStore(body: {
  staff_id: number;
  store_id: number;
  pin: string;
}): Promise<PeopleWrite & { pin_changed: boolean }> {
  return api.posRequest('post', '/store-group/people/add-to-store', body);
}

/** «Це та сама людина»: employees of different stores become one person with one PIN. */
export function mergePeople(body: { staff_ids: number[]; pin: string; display_name?: string }): Promise<PeopleWrite> {
  return api.posRequest('post', '/store-group/people/merge', body);
}

/** The name in every store, or the switch for every store at once. */
export function patchPerson(personId: number, body: { display_name?: string; is_active?: boolean }): Promise<PeopleView> {
  return api.posRequest('patch', `/store-group/people/${personId}`, body);
}

export function setPersonPin(personId: number, pin: string): Promise<PeopleWrite> {
  return api.posRequest('post', `/store-group/people/${personId}/pin`, { pin });
}

/** «Більше не працює тут» and back — one store. */
export function setRowActive(personId: number, storeId: number, isActive: boolean): Promise<PeopleView> {
  return api.posRequest('patch', `/store-group/people/${personId}/stores/${storeId}`, { is_active: isActive });
}

/** «Відʼєднати»: the store's row keeps the name, the role and a copy of the PIN. */
export function untieRow(personId: number, storeId: number): Promise<PeopleView> {
  return api.posRequest('delete', `/store-group/people/${personId}/stores/${storeId}`);
}
