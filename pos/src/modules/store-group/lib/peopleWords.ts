// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The words and rules of «Працівники всіх закладів / магазинів» (СК5,
// TechDocs/POS_STORE_GROUPS.md). Pure, so they are tested apart from the page.
// The server judges every act again; these only keep the page from offering
// what it would refuse, and say why.

import { myStoresWords } from '@host/lib/myStores';
import type { PeopleRole, PeopleRow, PeopleStore, PeopleView, PersonView } from './peopleApi';

/** «Працівники всіх закладів» for a group of cafés, else «Працівники всіх магазинів» (Д6). */
export function peopleTitle(stores: ReadonlyArray<{ vertical: string }>): string {
  return myStoresWords(stores).one === 'заклад' ? 'Працівники всіх закладів' : 'Працівники всіх магазинів';
}

export const ROLE_WORDS: Record<PeopleRole, string> = {
  seller: 'продавець',
  marketer: 'маркетолог',
};

/** «1 розділ», «2 розділи», «5 розділів». */
export function sectionsText(n: number): string {
  const tens = n % 100;
  const ones = n % 10;
  const word = tens >= 11 && tens <= 14 ? 'розділів' : ones === 1 ? 'розділ' : ones >= 2 && ones <= 4 ? 'розділи' : 'розділів';
  return `${n} ${word}`;
}

export function storeName(view: Pick<PeopleView, 'stores'>, storeId: number): string {
  return view.stores.find((s) => s.id === storeId)?.name ?? `#${storeId}`;
}

/** What a store's row says under the person: the role and what of the till is closed there. */
export function rowText(row: PeopleRow): string {
  const parts = [ROLE_WORDS[row.role] ?? row.role];
  if (row.closed_sections > 0) parts.push(`закрито ${sectionsText(row.closed_sections)} каси`);
  if (!row.is_active) parts.push('тут не працює');
  return parts.join(' · ');
}

/** The role the person's PIN must suit: a marketer's six digits when any row is a marketer's. */
export function pinRoleOf(people: ReadonlyArray<PersonView>): PeopleRole {
  return people.some((p) => p.rows.some((r) => r.role === 'marketer')) ? 'marketer' : 'seller';
}

export function pinHint(role: PeopleRole): string {
  return role === 'marketer' ? 'PIN з 6 цифр' : 'PIN з 4–6 цифр';
}

/** A PIN as typed: digits only, at most six. */
export function pinInput(value: string): string {
  return value.replace(/\D/g, '').slice(0, 6);
}

export function pinComplete(pin: string, role: PeopleRole): boolean {
  return role === 'marketer' ? /^\d{6}$/.test(pin) : /^\d{4,6}$/.test(pin);
}

export interface AddChoice {
  store: PeopleStore;
  /** Why the person cannot go there; null — they can. */
  refused: string | null;
}

/**
 * The stores «Додати в магазин» offers: every store the person has no row in.
 * A marketer only where the store's type of business has the role (the café).
 */
export function addChoices(view: PeopleView, person: PersonView): AddChoice[] {
  const here = new Set(person.rows.map((r) => r.store_id));
  const marketer = person.rows.some((r) => r.role === 'marketer');
  return view.stores
    .filter((store) => !here.has(store.id))
    .map((store) => ({
      store,
      refused: marketer && !store.marketer ? 'немає ролі маркетолога' : null,
    }));
}

/** «Додати в магазин» — while the person works and there is a store they may go to. */
export function canAdd(view: PeopleView, person: PersonView): boolean {
  return person.is_active && addChoices(view, person).some((c) => c.refused === null);
}

/** The key a person keeps on the page while the list is read again: the person, else the row. */
export function personKey(person: PersonView): string {
  return person.person_id != null ? `p${person.person_id}` : `s${person.rows[0]?.staff_id ?? 0}`;
}

/**
 * Whether the chosen can become one person, and if not, why — the server's
 * own refusals, said before the tap: two who are already different people, or
 * two who work in one store.
 */
export function mergeRefusal(view: PeopleView, chosen: ReadonlyArray<PersonView>): string | null {
  if (chosen.length < 2) return 'Оберіть двох або більше — у різних магазинах';
  if (chosen.filter((p) => p.person_id != null).length > 1) {
    return 'Двоє з них уже записані як різні люди — спершу відʼєднайте одного з магазину';
  }
  const seen = new Set<number>();
  for (const person of chosen) {
    for (const row of person.rows) {
      if (seen.has(row.store_id)) {
        return `Двоє з них працюють в одному магазині («${storeName(view, row.store_id)}») — це різні люди`;
      }
      seen.add(row.store_id);
    }
  }
  return null;
}

/** The staff ids the server takes for «Це та сама людина»: one row of each chosen. */
export function mergeIds(chosen: ReadonlyArray<PersonView>): number[] {
  return chosen.map((p) => p.rows[0].staff_id);
}

/** «Парк», «Кухня» — where a PIN opens a till. */
export function storesText(stores: ReadonlyArray<{ name: string }>): string {
  return stores.map((s) => `«${s.name}»`).join(', ');
}
