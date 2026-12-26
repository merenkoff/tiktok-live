// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/store-group-people.service.ts — one person working in several stores
// of a group (TechDocs/POS_STORE_GROUPS.md, СК5): the group owner's page
// «Люди» in the `store-group` module.
//
// A person (`pos_people`, not the group's owner) holds ONE PIN and has a
// `pos_staff` row in each store where they work. The role and the till's
// closed sections stay the row's — they are the store's — and the name is the
// person's, copied into every row. Every route, journal and guard keeps
// working on the row's `staff_id`, exactly as for the group's owner (СК1).
//
// The PIN is what says who logs in, so whatever makes a PIN open one more
// store checks it there first — which needs the PIN itself, not its hash:
// «Додати в магазин» and «Це та сама людина» therefore ask for the PIN (the one
// the person has, or a new one), never «keep the hash». What cannot be checked
// — a person switched back on, a store joining the group — PIN login guards
// (`attemptPinLogin` refuses a PIN two people of a store share when one is a
// person's).
//
// Who: the group's owner, in a store that connected the module, never a
// support visit (one store's) — `scopeOf` and the route's `groupOwner`. Every
// store named is one of the owner's group stores, or the same 404.
//
// Locks, in the order the super admin's group acts take them (group → person →
// row): the group FOR SHARE, so a store cannot leave mid-act, then the person,
// then the rows by id.

import { pool } from '../db.js';
import { logger } from '../logger.js';
import {
  givePersonPinTx,
  mayEditPerson,
  personPinMatches,
  personPinRole,
  pinForRole,
  reopenPinLogin,
  rowPinMatches,
  setPersonPin,
  StaffError,
  type StaffRole,
} from './auth.service.js';
import { readBlockedSections } from './core/staffSections.js';
import { groupStoresOf } from './store-group-summary.service.js';
import type { PosAuthContext, PosRole } from './types.js';
import { verticalOffersRole } from './verticals/index.js';

type DbClient = { query: typeof pool.query };

/** A person's name, as `pos_people.display_name` holds it. */
const NAME_MAX = 80;
/** «Це та сама людина» names at most this many rows at once. */
const MERGE_MAX = 20;

/** A refusal in the owner's words, with the status the route answers. */
export class PeopleError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409 = 400
  ) {
    super(message);
    this.name = 'PeopleError';
  }
}

const NOT_FOUND = 'Не знайдено';

export interface PeopleStore {
  id: number;
  name: string;
  vertical: string;
  /** Whether the store's vertical offers the marketer (only the café does). */
  marketer: boolean;
}

export interface PeopleRow {
  staff_id: number;
  store_id: number;
  role: StaffRole;
  is_active: boolean;
  /** How many of the till's sections the owner closed for this row. */
  closed_sections: number;
}

export interface PersonView {
  /** Null — a store's own row, not yet one person with anybody. */
  person_id: number | null;
  display_name: string;
  /** The person's switch (all stores at once); for a store's own row — the row's. */
  is_active: boolean;
  has_pin: boolean;
  /** One per store, in the order of `stores`. */
  rows: PeopleRow[];
}

export interface PeopleView {
  group: { id: number; name: string };
  stores: PeopleStore[];
  people: PersonView[];
}

interface Scope {
  groupId: number;
  groupName: string;
  stores: PeopleStore[];
  byId: Map<number, PeopleStore>;
}

/**
 * The group owner's stores — the switcher's list — or null for every session
 * that is not the group owner's own (a seller, a marketer, a support visit, an
 * owner outside a group or a co-owner who is not the group's).
 */
async function scopeOf(auth: PosAuthContext): Promise<Scope | null> {
  if (auth.personId == null || auth.role !== 'owner' || auth.support) return null;
  const owner = await pool.query(`SELECT 1 FROM pos_people WHERE id = $1 AND is_group_owner AND is_active`, [
    auth.personId,
  ]);
  if (owner.rows.length === 0) return null;
  const rows = await groupStoresOf(auth.personId);
  if (rows.length === 0) return null;
  const stores = rows.map((r) => ({
    id: r.id,
    name: r.name,
    vertical: r.vertical,
    marketer: verticalOffersRole(r.vertical, 'marketer'),
  }));
  return { groupId: rows[0].group_id, groupName: rows[0].group_name, stores, byId: new Map(stores.map((s) => [s.id, s])) };
}

async function requireScope(auth: PosAuthContext): Promise<Scope> {
  const scope = await scopeOf(auth);
  if (!scope) throw new PeopleError(NOT_FOUND, 404);
  return scope;
}

function idOf(value: unknown, what: string): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d{1,12}$/.test(value) ? Number(value) : NaN;
  if (!Number.isInteger(n) || n <= 0) throw new PeopleError(`${what} — це id`);
  return n;
}

function pinOf(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') throw new PeopleError('Потрібен PIN');
  return value;
}

function nameOf(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new PeopleError('Імʼя — це текст');
  const name = value.trim().slice(0, NAME_MAX);
  if (!name) throw new PeopleError('Імʼя не може бути порожнім');
  return name;
}

// ── Reading ─────────────────────────────────────────────────────────────────

interface StaffRowRead {
  id: number;
  store_id: number;
  role: PosRole;
  display_name: string;
  is_active: boolean;
  person_id: number | null;
  person_name: string | null;
  person_active: boolean | null;
  has_pin: boolean;
  blocked_sections: unknown;
}

/** The non-owner rows of the scope's stores that are a store's own or one of the group's people's. */
async function scopedRows(db: DbClient, scope: Scope, onlyIds: readonly number[] | null = null): Promise<StaffRowRead[]> {
  const result = await db.query(
    `SELECT st.id, st.store_id, st.role, st.display_name, st.is_active, st.person_id, st.blocked_sections,
            p.display_name AS person_name, p.is_active AS person_active,
            (CASE WHEN st.person_id IS NULL THEN st.pin_hash ELSE p.pin_hash END) IS NOT NULL AS has_pin
       FROM pos_staff st
       LEFT JOIN pos_people p ON p.id = st.person_id
      WHERE st.store_id = ANY($1::bigint[]) AND st.role <> 'owner' AND st.service IS NULL
        AND (st.person_id IS NULL OR (p.store_group_id = $2 AND NOT p.is_group_owner))
        AND ($3::bigint[] IS NULL OR st.id = ANY($3::bigint[]))
      ORDER BY st.id`,
    [scope.stores.map((s) => s.id), scope.groupId, onlyIds ? [...onlyIds] : null]
  );
  return result.rows.map((row) => ({
    id: Number(row.id),
    store_id: Number(row.store_id),
    role: row.role as PosRole,
    display_name: String(row.display_name),
    is_active: Boolean(row.is_active),
    person_id: row.person_id == null ? null : Number(row.person_id),
    person_name: row.person_name == null ? null : String(row.person_name),
    person_active: row.person_active == null ? null : Boolean(row.person_active),
    has_pin: Boolean(row.has_pin),
    blocked_sections: row.blocked_sections,
  }));
}

function viewOf(scope: Scope, rows: StaffRowRead[]): PeopleView {
  const order = new Map(scope.stores.map((s, i) => [s.id, i]));
  const people = new Map<string, PersonView>();
  for (const row of rows) {
    const key = row.person_id != null ? `p${row.person_id}` : `s${row.id}`;
    let person = people.get(key);
    if (!person) {
      person = {
        person_id: row.person_id,
        display_name: row.person_name ?? row.display_name,
        is_active: row.person_id != null ? Boolean(row.person_active) : row.is_active,
        has_pin: row.has_pin,
        rows: [],
      };
      people.set(key, person);
    }
    person.rows.push({
      staff_id: row.id,
      store_id: row.store_id,
      role: row.role as StaffRole,
      is_active: row.is_active,
      closed_sections: row.role === 'seller' ? readBlockedSections(row.blocked_sections).length : 0,
    });
  }
  const list = [...people.values()];
  for (const p of list) p.rows.sort((a, b) => (order.get(a.store_id) ?? 0) - (order.get(b.store_id) ?? 0));
  list.sort(
    (a, b) =>
      a.display_name.localeCompare(b.display_name, 'uk') ||
      (a.person_id ?? 0) - (b.person_id ?? 0) ||
      a.rows[0].staff_id - b.rows[0].staff_id
  );
  return { group: { id: scope.groupId, name: scope.groupName }, stores: scope.stores, people: list };
}

/** The group's people and every store's own staff, for «Люди». Null — not the group owner's session. */
export async function listPeople(auth: PosAuthContext): Promise<PeopleView | null> {
  const scope = await scopeOf(auth);
  if (!scope) return null;
  return viewOf(scope, await scopedRows(pool, scope));
}

// ── Locks ───────────────────────────────────────────────────────────────────

async function inTransaction<T>(work: (client: DbClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await work(client);
    await client.query('COMMIT');
    return out;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * The group FOR SHARE — a store leaving or a group password reset waits for
 * this act — and every store named still in the group, or the same 404.
 */
async function lockScope(client: DbClient, scope: Scope, storeIds: readonly number[]): Promise<void> {
  await client.query(`SELECT 1 FROM pos_store_groups WHERE id = $1 FOR SHARE`, [scope.groupId]);
  const ids = [...new Set(storeIds)];
  const still = await client.query(
    `SELECT count(*)::int AS n FROM pos_stores WHERE id = ANY($1::bigint[]) AND store_group_id = $2`,
    [ids, scope.groupId]
  );
  if (Number(still.rows[0].n) !== ids.length) throw new PeopleError(NOT_FOUND, 404);
}

async function lockPerson(client: DbClient, scope: Scope, personId: number): Promise<{ name: string; active: boolean }> {
  const person = await client.query(
    `SELECT display_name, is_active FROM pos_people
      WHERE id = $1 AND store_group_id = $2 AND NOT is_group_owner FOR UPDATE`,
    [personId, scope.groupId]
  );
  if (person.rows.length === 0) throw new PeopleError(NOT_FOUND, 404);
  return { name: String(person.rows[0].display_name), active: Boolean(person.rows[0].is_active) };
}

/** The rows, locked by id, each still what the act read: in the same store, of the same person. */
async function lockRows(client: DbClient, rows: readonly StaffRowRead[]): Promise<void> {
  const ids = [...rows].map((r) => r.id).sort((a, b) => a - b);
  const locked = await client.query(
    `SELECT id, store_id, person_id FROM pos_staff WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE`,
    [ids]
  );
  const now = new Map(locked.rows.map((r) => [Number(r.id), r]));
  for (const row of rows) {
    const live = now.get(row.id);
    const livePerson = live?.person_id == null ? null : Number(live.person_id);
    if (!live || Number(live.store_id) !== row.store_id || livePerson !== row.person_id) {
      throw new PeopleError('Поки ви дивились, тут щось змінилось — оновіть сторінку', 409);
    }
  }
}

async function newPerson(client: DbClient, scope: Scope, name: string): Promise<number> {
  const created = await client.query(
    `INSERT INTO pos_people (store_group_id, display_name, is_group_owner) VALUES ($1, $2, FALSE) RETURNING id`,
    [scope.groupId, name.slice(0, NAME_MAX)]
  );
  return Number(created.rows[0].id);
}

/** Tie a store's own rows to the person: they keep their role and sections, and lose their own PIN. */
async function tieRows(client: DbClient, personId: number, staffIds: readonly number[]): Promise<void> {
  if (staffIds.length === 0) return;
  await client.query(
    `UPDATE pos_staff SET person_id = $1, pin_hash = NULL, pin_unchecked = FALSE, password_hash = NULL, updated_at = NOW()
      WHERE id = ANY($2::bigint[]) AND person_id IS NULL`,
    [personId, [...staffIds]]
  );
}

async function personRows(client: DbClient, personId: number): Promise<Array<{ id: number; store_id: number }>> {
  const rows = await client.query(`SELECT id, store_id FROM pos_staff WHERE person_id = $1 ORDER BY id FOR UPDATE`, [
    personId,
  ]);
  return rows.rows.map((r) => ({ id: Number(r.id), store_id: Number(r.store_id) }));
}

function storeName(scope: Scope, storeId: number): string {
  return scope.byId.get(storeId)?.name ?? `#${storeId}`;
}

// ── Acts ────────────────────────────────────────────────────────────────────

export interface PeopleWrite extends PeopleView {
  /** The stores the person's PIN opens now, by name. */
  pin_stores: Array<{ id: number; name: string }>;
}

/**
 * «Додати в магазин»: the person — or a store's own row, which becomes a person
 * here — gets a row in one more store, with the same role and every section of
 * the till open. The PIN is typed: the one they have, or a new one for every
 * store; `pin_changed` says which it was.
 */
export async function addPersonToStore(
  auth: PosAuthContext,
  body: { staff_id?: unknown; store_id?: unknown; pin?: unknown }
): Promise<PeopleWrite & { pin_changed: boolean }> {
  const scope = await requireScope(auth);
  const staffId = idOf(body.staff_id, 'Співробітник');
  const storeId = idOf(body.store_id, 'Магазин');
  const target = scope.byId.get(storeId);
  if (!target) throw new PeopleError(NOT_FOUND, 404);
  const [source] = await scopedRows(pool, scope, [staffId]);
  if (!source) throw new PeopleError(NOT_FOUND, 404);
  if (source.store_id === storeId) throw new PeopleError(`${source.person_name ?? source.display_name} уже працює в «${target.name}»`);
  if (source.role === 'marketer' && !target.marketer) {
    throw new PeopleError(`У «${target.name}» немає ролі «Маркетолог» — вона є лише в кафе й ресторані`);
  }
  const role = source.role as StaffRole;
  const pinRole = source.person_id != null ? await personPinRole(pool, source.person_id, role) : role;
  const pin = pinForRole(pinOf(body.pin), pinRole);

  const out = await inTransaction(async (client) => {
    await lockScope(client, scope, [source.store_id, storeId]);
    let personId = source.person_id;
    let name = source.display_name;
    if (personId != null) {
      name = (await lockPerson(client, scope, personId)).name;
      const there = await client.query(`SELECT is_active FROM pos_staff WHERE person_id = $1 AND store_id = $2`, [
        personId,
        storeId,
      ]);
      if (there.rows.length) {
        throw new PeopleError(
          there.rows[0].is_active
            ? `${name} уже працює в «${target.name}»`
            : `${name} уже є в «${target.name}», але там вимкнено — увімкніть там`,
          409
        );
      }
    }
    await lockRows(client, [source]);
    const pinChanged =
      personId != null ? !(await personPinMatches(client, personId, pin)) : !(await rowPinMatches(client, source.id, pin));
    if (personId == null) {
      personId = await newPerson(client, scope, name);
      await tieRows(client, personId, [source.id]);
    }
    const stores = await givePersonPinTx(client, personId, pin, { alsoStoreIds: [storeId] });
    await client.query(
      `INSERT INTO pos_staff (store_id, role, display_name, person_id) VALUES ($1, $2, $3, $4)`,
      [storeId, role, name, personId]
    );
    const pinStores = [...stores, { id: target.id, name: target.name }].sort(
      (a, b) => a.name.localeCompare(b.name, 'uk') || a.id - b.id
    );
    return { personId, pinChanged, pinStores };
  });
  await reopenPinLogin(out.pinStores.map((s) => s.id));
  logger.info('POS store group: person added to a store', {
    storeGroupId: scope.groupId,
    personId: out.personId,
    storeId,
    pinChanged: out.pinChanged,
  });
  return {
    ...viewOf(scope, await scopedRows(pool, scope)),
    pin_stores: out.pinStores,
    pin_changed: out.pinChanged,
  };
}

/**
 * «Це та сама людина»: rows of different stores become one person, each
 * keeping its role and sections. At most one of them may already be a person
 * (its other rows stay theirs); the name is the one given, else the person's,
 * else the first row's; the PIN is typed and becomes the person's everywhere.
 */
export async function mergePeople(
  auth: PosAuthContext,
  body: { staff_ids?: unknown; pin?: unknown; display_name?: unknown }
): Promise<PeopleWrite> {
  const scope = await requireScope(auth);
  if (!Array.isArray(body.staff_ids)) throw new PeopleError('Оберіть, кого обʼєднати');
  const ids = body.staff_ids.map((v) => idOf(v, 'Співробітник'));
  if (new Set(ids).size !== ids.length) throw new PeopleError('Співробітника названо двічі');
  if (ids.length < 2) throw new PeopleError('Оберіть щонайменше двох — у різних магазинах');
  if (ids.length > MERGE_MAX) throw new PeopleError(`Не більше ${MERGE_MAX} за раз`);
  const rows = await scopedRows(pool, scope, ids);
  if (rows.length !== ids.length) throw new PeopleError(NOT_FOUND, 404);
  const persons = [...new Set(rows.map((r) => r.person_id).filter((id): id is number => id != null))];
  if (persons.length > 1) {
    throw new PeopleError('Двоє з них уже записані як різні люди — спершу відʼєднайте одного з магазину', 409);
  }
  if (rows.every((r) => r.person_id != null)) {
    throw new PeopleError('Це вже одна людина — обʼєднувати нічого. PIN змінюють окремо');
  }
  const personId0 = persons[0] ?? null;
  const name = nameOf(body.display_name) ?? rows.find((r) => r.person_name)?.person_name ?? rows[0].display_name;
  const roleNeeded: PosRole = rows.some((r) => r.role === 'marketer') ? 'marketer' : 'seller';
  const pinRole = personId0 != null ? await personPinRole(pool, personId0, roleNeeded) : roleNeeded;
  const pin = pinForRole(pinOf(body.pin), pinRole);

  const out = await inTransaction(async (client) => {
    await lockScope(client, scope, rows.map((r) => r.store_id));
    if (personId0 != null) await lockPerson(client, scope, personId0);
    await lockRows(client, rows);
    // One row per store: every store of the result is named once.
    const theirs = personId0 != null ? await personRows(client, personId0) : [];
    const seen = new Map<number, number>();
    for (const r of [...theirs, ...rows.filter((x) => x.person_id == null).map((x) => ({ id: x.id, store_id: x.store_id }))]) {
      if (seen.has(r.store_id) && seen.get(r.store_id) !== r.id) {
        throw new PeopleError(`Двоє з них працюють в одному магазині («${storeName(scope, r.store_id)}») — це різні люди`);
      }
      seen.set(r.store_id, r.id);
    }
    const personId = personId0 ?? (await newPerson(client, scope, name));
    await tieRows(
      client,
      personId,
      rows.filter((r) => r.person_id == null).map((r) => r.id)
    );
    await client.query(`UPDATE pos_people SET display_name = $2, updated_at = NOW() WHERE id = $1`, [personId, name]);
    await client.query(`UPDATE pos_staff SET display_name = $2, updated_at = NOW() WHERE person_id = $1`, [
      personId,
      name,
    ]);
    const stores = await givePersonPinTx(client, personId, pin);
    return { personId, stores };
  });
  await reopenPinLogin(out.stores.map((s) => s.id));
  logger.info('POS store group: rows made one person', {
    storeGroupId: scope.groupId,
    personId: out.personId,
    rows: ids.length,
  });
  return { ...viewOf(scope, await scopedRows(pool, scope)), pin_stores: out.stores };
}

/**
 * The person's name — copied into every row — and the switch for all their
 * stores at once. Switching off ends every session of every row; the rows keep
 * their own switches, so switching back on brings back exactly what was.
 */
export async function patchPerson(
  auth: PosAuthContext,
  personId: number,
  body: { display_name?: unknown; is_active?: unknown }
): Promise<PeopleView> {
  const scope = await requireScope(auth);
  const name = nameOf(body.display_name);
  const active = body.is_active === undefined ? null : body.is_active;
  if (active !== null && typeof active !== 'boolean') throw new PeopleError('is_active — так чи ні');
  if (name === null && active === null) throw new PeopleError('Нічого змінювати');
  await inTransaction(async (client) => {
    await client.query(`SELECT 1 FROM pos_store_groups WHERE id = $1 FOR SHARE`, [scope.groupId]);
    await lockPerson(client, scope, personId);
    const rows = await personRows(client, personId);
    if (name !== null) {
      await client.query(`UPDATE pos_people SET display_name = $2, updated_at = NOW() WHERE id = $1`, [personId, name]);
      await client.query(`UPDATE pos_staff SET display_name = $2, updated_at = NOW() WHERE person_id = $1`, [
        personId,
        name,
      ]);
    }
    if (active !== null) {
      await client.query(`UPDATE pos_people SET is_active = $2, updated_at = NOW() WHERE id = $1`, [personId, active]);
      if (!active) {
        await client.query(`DELETE FROM pos_sessions WHERE staff_id = ANY($1::bigint[])`, [rows.map((r) => r.id)]);
      }
    }
  });
  logger.info('POS store group: person changed', { storeGroupId: scope.groupId, personId, renamed: name !== null, active });
  return viewOf(scope, await scopedRows(pool, scope));
}

/** A new PIN for the person, from «Люди»: checked in every store it opens. */
export async function setGroupPersonPin(
  auth: PosAuthContext,
  personId: number,
  body: { pin?: unknown }
): Promise<PeopleWrite> {
  const scope = await requireScope(auth);
  const person = await pool.query(
    `SELECT 1 FROM pos_people WHERE id = $1 AND store_group_id = $2 AND NOT is_group_owner`,
    [personId, scope.groupId]
  );
  if (person.rows.length === 0 || !(await mayEditPerson(pool, auth, personId))) throw new PeopleError(NOT_FOUND, 404);
  const stores = await setPersonPin(personId, pinOf(body.pin), 'seller', auth);
  return { ...viewOf(scope, await scopedRows(pool, scope)), pin_stores: stores };
}

async function personRowIn(client: DbClient, personId: number, storeId: number): Promise<number> {
  const row = await client.query(`SELECT id FROM pos_staff WHERE person_id = $1 AND store_id = $2 FOR UPDATE`, [
    personId,
    storeId,
  ]);
  if (row.rows.length === 0) throw new PeopleError(NOT_FOUND, 404);
  return Number(row.rows[0].id);
}

/** «Більше не працює тут» and back — one store's row of the person. */
export async function setPersonRowActive(
  auth: PosAuthContext,
  personId: number,
  storeId: number,
  body: { is_active?: unknown }
): Promise<PeopleView> {
  const scope = await requireScope(auth);
  if (!scope.byId.has(storeId)) throw new PeopleError(NOT_FOUND, 404);
  if (typeof body.is_active !== 'boolean') throw new PeopleError('is_active — так чи ні');
  const active = body.is_active;
  await inTransaction(async (client) => {
    await lockScope(client, scope, [storeId]);
    const person = await lockPerson(client, scope, personId);
    const staffId = await personRowIn(client, personId, storeId);
    if (active && !person.active) {
      throw new PeopleError(`${person.name}: вимкнено в усіх магазинах — спершу увімкніть усюди`, 409);
    }
    await client.query(`UPDATE pos_staff SET is_active = $2, updated_at = NOW() WHERE id = $1`, [staffId, active]);
    if (!active) await client.query(`DELETE FROM pos_sessions WHERE staff_id = $1`, [staffId]);
  });
  return viewOf(scope, await scopedRows(pool, scope));
}

/**
 * «Відʼєднати»: one store's row stops being the person's — it keeps their name,
 * role and a copy of their PIN, and stays on only if the person was. A person
 * left with no row is deleted.
 */
export async function untiePersonRow(auth: PosAuthContext, personId: number, storeId: number): Promise<PeopleView> {
  const scope = await requireScope(auth);
  if (!scope.byId.has(storeId)) throw new PeopleError(NOT_FOUND, 404);
  await inTransaction(async (client) => {
    await lockScope(client, scope, [storeId]);
    await lockPerson(client, scope, personId);
    const staffId = await personRowIn(client, personId, storeId);
    await client.query(
      `UPDATE pos_staff st
          SET person_id = NULL, pin_hash = p.pin_hash, pin_unchecked = (p.pin_hash IS NOT NULL),
              is_active = st.is_active AND p.is_active, updated_at = NOW()
         FROM pos_people p
        WHERE st.id = $1 AND p.id = st.person_id`,
      [staffId]
    );
    await client.query(
      `DELETE FROM pos_people p WHERE p.id = $1 AND NOT EXISTS (SELECT 1 FROM pos_staff st WHERE st.person_id = p.id)`,
      [personId]
    );
  });
  logger.info('POS store group: row untied from a person', { storeGroupId: scope.groupId, personId, storeId });
  return viewOf(scope, await scopedRows(pool, scope));
}

/** A `StaffError` from the shared PIN rules, as the same answer. */
export function peopleRefusal(error: unknown): PeopleError | null {
  if (error instanceof PeopleError) return error;
  if (error instanceof StaffError) return new PeopleError(error.message, error.status);
  return null;
}
