// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The words «Співробітники» says about a row tied to a store group's person
// (СК5, TechDocs/POS_STORE_GROUPS.md): the person's one PIN opens a till in
// every store they work in, only the owner of all those stores changes it,
// and a person switched off is off everywhere. Pure, tested apart from the page.

import type { AuthResponse, StaffMember } from '../../types';

/** A store's name list in the page's words: «Парк, Кухня». */
function names(stores: ReadonlyArray<{ name: string }>): string {
  return stores.map((store) => `«${store.name}»`).join(', ');
}

/** «PIN спільний: «Парк», «Кухня»» — only for a person who works in more than one store. */
export function sharedPinText(member: StaffMember): string | null {
  const stores = member.person?.stores ?? [];
  return stores.length > 1 ? `PIN спільний: ${names(stores)}` : null;
}

/** Switched off in every store at once — the row's own switch cannot bring them back. */
export function offEverywhere(member: StaffMember): boolean {
  return member.person != null && !member.person.is_active;
}

/** «Вимкнути тут» for a person who works elsewhere too; «Вимкнути» otherwise. */
export function switchOffWord(member: StaffMember): string {
  return (member.person?.stores.length ?? 0) > 1 ? 'Вимкнути тут' : 'Вимкнути';
}

/**
 * Whether this session may change a person's PIN: only the owner of the
 * group, in their own session — a co-owner of one store or a support visit is
 * refused by the server (`mayEditPerson`), so the page does not offer it.
 * A store's own row is anybody's.
 */
export function mayChangePin(member: StaffMember, auth: AuthResponse | null): boolean {
  if (member.person == null) return true;
  if (!auth || auth.support != null) return false;
  // `null` is the server saying «not a group's owner». A login kept from before
  // the server said either way (no field at all) is offered the button — the
  // server still judges — rather than told the group's own owner may not.
  return auth.store_group !== null;
}

/** Whether the PIN must be a marketer's six digits: this row's role, or any row of the person. */
export function needsLongPin(member: StaffMember): boolean {
  return member.role === 'marketer' || member.person?.marketer === true;
}

/** After a PIN change: where the new PIN opens a till, when that is more than here. */
export function sharedPinNotice(
  member: StaffMember,
  shared: ReadonlyArray<{ id: number; name: string }> | null
): string | null {
  if (!shared || shared.length < 2) return null;
  return `${member.display_name}: новий PIN діє в ${names(shared)}.`;
}
