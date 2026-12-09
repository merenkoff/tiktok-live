// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/store-groups.service.ts — several stores of one owner
// (TechDocs/POS_STORE_GROUPS.md, СК1, migration 128).
//
// The super admin joins stores into a group whose ONE person holds the
// password; each store's owner row is tied to that person by `person_id` and
// keeps no password of its own. Every route, journal and guard goes on working
// on the store's own row — only where the password lives changes:
//
//   * tying a row empties its `password_hash` (the CHECK of 128 insists), so a
//     reader that forgets the person reads NULL and lets nobody in;
//   * untying it — taking a store out of the group — copies the person's hash
//     back, so its owner signs in with the password they already use;
//   * the person's login becomes the row's login in every store it is tied in,
//     so the store's own people list and the owner's login form say one name.
//
// Only the super admin calls this (the routes are `/super/store-groups*`), and
// each act is journalled by `super-audit.ts`. It imports `super.service` for
// its errors; nothing there imports this file.

import type { PoolClient } from 'pg';
import { pool } from '../db.js';
import { logger } from '../logger.js';
import { hashPassword } from './core/crypto.js';
import { checkConnect, getStore, patchStoreModules, SuperConflictError, SuperValidationError } from './super.service.js';

/** The operator's mark of the tariff (Д4) — read by nothing that switches anything. */
export const STORE_GROUP_PLANS = ['pilot', 'network'] as const;
export type StoreGroupPlan = (typeof STORE_GROUP_PLANS)[number];

const MIN_PASSWORD = 10;
/** `pos_people.login` / `display_name` (migration 128). */
const PERSON_LOGIN_MAX = 120;
const PERSON_NAME_MAX = 80;
const MAX_MEMBERS = 50;
const NAME_MAX = 120;
const NOTE_MAX = 4000;

export interface StoreGroupMember {
  id: number;
  name: string;
  slug: string;
  currency: string;
  vertical: string;
  /** The operator's status of the store (`pos_super_store_cards`); no card — `live`. */
  status: string;
  /** The store's owner row tied to the group's person. */
  owner: { staff_id: number; display_name: string; login: string | null } | null;
  /** Active owners of the store NOT tied to the person — co-owners who keep their own password. */
  other_owners: number;
  /** The online modules the store has connected — the keys of its `module_remotes` (СК3). */
  modules: string[];
}

export interface StoreGroupView {
  id: number;
  name: string;
  plan: StoreGroupPlan | null;
  note: string | null;
  created_at: string;
  updated_at: string;
  /** The group's owner — the one who signs in to every store with one password. */
  person: { id: number; display_name: string; login: string; last_store_id: number | null } | null;
  /** The stores' common currency; null for a group with no store left. */
  currency: string | null;
  stores: StoreGroupMember[];
}

const iso = (value: unknown): string => (value instanceof Date ? value.toISOString() : String(value));

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function idOf(value: unknown, what: string): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d{1,12}$/.test(value) ? Number(value) : NaN;
  if (!Number.isInteger(n) || n <= 0) throw new SuperValidationError(`${what} — це id`);
  return n;
}

function nameOf(value: unknown): string {
  const name = text(value);
  if (name.length < 1 || name.length > NAME_MAX) {
    throw new SuperValidationError(`Назва мережі — від 1 до ${NAME_MAX} символів`);
  }
  return name;
}

function planOf(value: unknown): StoreGroupPlan | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string' && (STORE_GROUP_PLANS as readonly string[]).includes(value)) {
    return value as StoreGroupPlan;
  }
  throw new SuperValidationError(`Тариф — один із: ${STORE_GROUP_PLANS.join(', ')} або порожньо`);
}

function noteOf(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new SuperValidationError('Примітка — це текст');
  const note = value.trim();
  if (note.length > NOTE_MAX) throw new SuperValidationError(`Примітка — до ${NOTE_MAX} символів`);
  return note || null;
}

function loginOf(value: unknown): string {
  const login = text(value);
  if (login.length < 3 || login.length > PERSON_LOGIN_MAX || /\s/.test(login)) {
    throw new SuperValidationError('Логін мережі — email або слово без пробілів, від 3 до 120 символів');
  }
  return login;
}

function passwordOf(value: unknown): string {
  const password = typeof value === 'string' ? value : '';
  if (password.length < MIN_PASSWORD || password.length > 200) {
    throw new SuperValidationError(`Пароль мережі — щонайменше ${MIN_PASSWORD} символів`);
  }
  return password;
}

// ── Reading ─────────────────────────────────────────────────────────────────

const GROUP_SELECT = `
  SELECT g.id, g.name, g.plan, g.note, g.created_at, g.updated_at,
         p.id AS person_id, p.display_name AS person_name, p.login AS person_login,
         p.last_store_id AS person_last_store_id
    FROM pos_store_groups g
    LEFT JOIN pos_people p ON p.store_group_id = g.id AND p.is_group_owner`;

function moduleIdsOf(remotes: unknown): string[] {
  if (!remotes || typeof remotes !== 'object' || Array.isArray(remotes)) return [];
  return Object.keys(remotes).sort();
}

async function membersOf(groupIds: number[]): Promise<Map<number, StoreGroupMember[]>> {
  const out = new Map<number, StoreGroupMember[]>();
  if (groupIds.length === 0) return out;
  const result = await pool.query(
    `SELECT s.store_group_id, s.id, s.name, s.slug, s.currency, s.vertical, s.module_remotes,
            COALESCE(card.status, 'live') AS status,
            tied.id AS owner_id, tied.display_name AS owner_name, tied.login AS owner_login,
            (SELECT count(*)::int FROM pos_staff o
              WHERE o.store_id = s.id AND o.role = 'owner' AND o.is_active
                AND o.person_id IS DISTINCT FROM own.id) AS other_owners
       FROM pos_stores s
       LEFT JOIN pos_super_store_cards card ON card.store_id = s.id
       LEFT JOIN pos_people own ON own.store_group_id = s.store_group_id AND own.is_group_owner
       LEFT JOIN pos_staff tied ON tied.store_id = s.id AND tied.person_id = own.id
      WHERE s.store_group_id = ANY($1::bigint[])
      ORDER BY s.id`,
    [groupIds]
  );
  for (const row of result.rows) {
    const groupId = Number(row.store_group_id);
    const list = out.get(groupId) ?? [];
    list.push({
      id: Number(row.id),
      name: String(row.name),
      slug: String(row.slug),
      currency: String(row.currency),
      vertical: String(row.vertical),
      status: String(row.status),
      owner:
        row.owner_id == null
          ? null
          : { staff_id: Number(row.owner_id), display_name: String(row.owner_name), login: row.owner_login ?? null },
      other_owners: Number(row.other_owners ?? 0),
      modules: moduleIdsOf(row.module_remotes),
    });
    out.set(groupId, list);
  }
  return out;
}

function viewOf(row: Record<string, unknown>, stores: StoreGroupMember[]): StoreGroupView {
  return {
    id: Number(row.id),
    name: String(row.name),
    plan: (STORE_GROUP_PLANS as readonly string[]).includes(String(row.plan)) ? (row.plan as StoreGroupPlan) : null,
    note: (row.note as string | null) ?? null,
    created_at: iso(row.created_at),
    updated_at: iso(row.updated_at),
    person:
      row.person_id == null
        ? null
        : {
            id: Number(row.person_id),
            display_name: String(row.person_name),
            login: String(row.person_login),
            last_store_id: row.person_last_store_id == null ? null : Number(row.person_last_store_id),
          },
    currency: stores[0]?.currency ?? null,
    stores,
  };
}

export async function listStoreGroups(): Promise<StoreGroupView[]> {
  const result = await pool.query(`${GROUP_SELECT} ORDER BY g.id`);
  const members = await membersOf(result.rows.map((row) => Number(row.id)));
  return result.rows.map((row) => viewOf(row, members.get(Number(row.id)) ?? []));
}

export async function getStoreGroup(groupId: number): Promise<StoreGroupView | null> {
  const result = await pool.query(`${GROUP_SELECT} WHERE g.id = $1`, [groupId]);
  if (result.rows.length === 0) return null;
  const members = await membersOf([groupId]);
  return viewOf(result.rows[0], members.get(groupId) ?? []);
}

// ── Tying a store's owner row ───────────────────────────────────────────────

interface LockedStore {
  id: number;
  name: string;
  currency: string;
  store_group_id: number | null;
}

interface OwnerRow {
  id: number;
  display_name: string;
  login: string | null;
  password_hash: string | null;
  pin_hash: string | null;
}

/** The stores, locked in id order so two acts never wait on each other in a ring. */
async function lockStores(client: PoolClient, storeIds: number[]): Promise<Map<number, LockedStore>> {
  const result = await client.query(
    `SELECT id, name, currency, store_group_id FROM pos_stores WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE`,
    [storeIds]
  );
  const out = new Map<number, LockedStore>();
  for (const row of result.rows) {
    out.set(Number(row.id), {
      id: Number(row.id),
      name: String(row.name),
      currency: String(row.currency),
      store_group_id: row.store_group_id == null ? null : Number(row.store_group_id),
    });
  }
  for (const id of storeIds) {
    if (!out.has(id)) throw new SuperValidationError(`Магазин #${id} не знайдено`);
  }
  return out;
}

async function assertFree(client: PoolClient, store: LockedStore): Promise<void> {
  if (store.store_group_id === null) return;
  const other = await client.query(`SELECT name FROM pos_store_groups WHERE id = $1`, [store.store_group_id]);
  const name = other.rows[0]?.name ?? `#${store.store_group_id}`;
  throw new SuperConflictError(`Магазин «${store.name}» уже в мережі «${name}» — спершу приберіть його звідти`);
}

/**
 * The store's owner row the operator means: the one named, or the store's only
 * active owner. Two owners and no choice is a refusal in words — guessing would
 * hand one co-owner's store to the other's password.
 */
async function ownerRowOf(client: PoolClient, store: LockedStore, staffId: unknown): Promise<OwnerRow> {
  const owners = await client.query(
    `SELECT id, display_name, login, password_hash, pin_hash FROM pos_staff
      WHERE store_id = $1 AND role = 'owner' AND is_active AND person_id IS NULL
      ORDER BY id FOR UPDATE`,
    [store.id]
  );
  const rows: OwnerRow[] = owners.rows.map((row) => ({
    id: Number(row.id),
    display_name: String(row.display_name),
    login: row.login ?? null,
    password_hash: row.password_hash ?? null,
    pin_hash: row.pin_hash ?? null,
  }));
  if (staffId !== undefined && staffId !== null && staffId !== '') {
    const wanted = idOf(staffId, 'Власник');
    const row = rows.find((r) => r.id === wanted);
    if (!row) throw new SuperValidationError(`У магазині «${store.name}» немає такого активного власника`);
    return row;
  }
  if (rows.length === 0) throw new SuperValidationError(`У магазині «${store.name}» немає активного власника`);
  if (rows.length > 1) {
    throw new SuperValidationError(`У магазині «${store.name}» кілька власників — оберіть, кого прив'язати до мережі`);
  }
  return rows[0];
}

async function tieRow(
  client: PoolClient,
  store: LockedStore,
  row: OwnerRow,
  person: { id: number; login: string },
  groupId: number
): Promise<void> {
  const clash = await client.query(
    `SELECT 1 FROM pos_staff WHERE store_id = $1 AND id <> $2 AND lower(login) = lower($3)`,
    [store.id, row.id, person.login]
  );
  if (clash.rows.length) {
    throw new SuperConflictError(
      `У магазині «${store.name}» логін «${person.login}» уже має інший працівник — змініть його там або оберіть інший логін`
    );
  }
  // The PIN lives on the person too (СК5): the first tied row's PIN becomes
  // the person's, every later one stops working. PIN login refuses a PIN that
  // reaches a store where someone else has it (`attemptPinLogin`).
  if (row.pin_hash) {
    await client.query(`UPDATE pos_people SET pin_hash = $2 WHERE id = $1 AND pin_hash IS NULL`, [
      person.id,
      row.pin_hash,
    ]);
  }
  await client.query(
    `UPDATE pos_staff SET login = $2, password_hash = NULL, pin_hash = NULL, pin_unchecked = FALSE, person_id = $3 WHERE id = $1`,
    [row.id, person.login, person.id]
  );
  await client.query(`UPDATE pos_stores SET store_group_id = $2 WHERE id = $1`, [store.id, groupId]);
}

function assertOneCurrency(stores: LockedStore[], groupCurrency: string | null): void {
  const currencies = new Set(stores.map((s) => s.currency));
  if (groupCurrency) currencies.add(groupCurrency);
  if (currencies.size > 1) {
    throw new SuperValidationError(`У мережі одна валюта, а тут різні: ${[...currencies].join(', ')}`);
  }
}

async function loginTaken(client: PoolClient, login: string): Promise<void> {
  const taken = await client.query(`SELECT 1 FROM pos_people WHERE lower(login) = lower($1)`, [login]);
  if (taken.rows.length) throw new SuperConflictError(`Логін «${login}» уже має інша мережа`);
}

async function inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await work(client);
    await client.query('COMMIT');
    return out;
  } catch (error) {
    await client.query('ROLLBACK');
    // Two operators racing for one login: the UNIQUE index answers.
    if ((error as { code?: string; constraint?: string }).constraint === 'idx_pos_people_login') {
      throw new SuperConflictError('Цей логін уже має інша мережа');
    }
    throw error;
  } finally {
    client.release();
  }
}

// ── Acts ────────────────────────────────────────────────────────────────────

export interface CreateStoreGroupInput {
  name?: unknown;
  plan?: unknown;
  note?: unknown;
  /** The stores, each with the owner row to tie when the store has several. */
  members?: unknown;
  /**
   * The store whose owner's login and password become the group's (Д7) —
   * nobody has to be told a new one. Absent: `login` + `new_password`.
   */
  source_store_id?: unknown;
  login?: unknown;
  new_password?: unknown;
  display_name?: unknown;
}

export interface StoreGroupCreated extends StoreGroupView {
  /** Sessions ended because a new password was given — 0 when the password was kept. */
  sessions_ended: number;
}

/**
 * A group from stores that are in none. Either the owner of one of them keeps
 * the login and password they have — the others' old passwords stop working
 * (Д8) and nobody signs out — or the operator gives a new login and password,
 * which signs every tied row out, as a password reset does.
 */
export async function createStoreGroup(input: CreateStoreGroupInput): Promise<StoreGroupCreated> {
  const name = nameOf(input.name);
  const plan = planOf(input.plan);
  const note = noteOf(input.note);
  if (!Array.isArray(input.members) || input.members.length === 0) {
    throw new SuperValidationError('Оберіть хоча б один магазин');
  }
  if (input.members.length > MAX_MEMBERS) throw new SuperValidationError(`Не більше ${MAX_MEMBERS} магазинів`);
  const members = input.members.map((raw) => {
    const m = (raw ?? {}) as { store_id?: unknown; staff_id?: unknown };
    return { storeId: idOf(m.store_id, 'Магазин'), staffId: m.staff_id };
  });
  if (new Set(members.map((m) => m.storeId)).size !== members.length) {
    throw new SuperValidationError('Магазин названо двічі');
  }
  const sourceId =
    input.source_store_id === undefined || input.source_store_id === null || input.source_store_id === ''
      ? null
      : idOf(input.source_store_id, 'Магазин, чий пароль лишається');
  if (sourceId !== null && !members.some((m) => m.storeId === sourceId)) {
    throw new SuperValidationError('Магазин, чий пароль лишається, має бути серед магазинів мережі');
  }
  // A new password is hashed before the transaction: bcrypt holds no lock.
  const fresh =
    sourceId === null
      ? {
          login: loginOf(input.login),
          hash: await hashPassword(passwordOf(input.new_password)),
          name: text(input.display_name).slice(0, PERSON_NAME_MAX),
        }
      : null;

  const created = await inTransaction(async (client) => {
    const stores = await lockStores(
      client,
      members.map((m) => m.storeId).sort((a, b) => a - b)
    );
    for (const store of stores.values()) await assertFree(client, store);
    assertOneCurrency([...stores.values()], null);

    const rows = new Map<number, OwnerRow>();
    for (const m of members) rows.set(m.storeId, await ownerRowOf(client, stores.get(m.storeId)!, m.staffId));

    let login: string;
    let hash: string;
    let displayName: string;
    if (fresh) {
      login = fresh.login;
      hash = fresh.hash;
      displayName = fresh.name || rows.get(members[0].storeId)!.display_name.slice(0, PERSON_NAME_MAX);
    } else {
      const source = rows.get(sourceId!)!;
      const sourceStore = stores.get(sourceId!)!;
      if (!source.password_hash || !source.login) {
        throw new SuperValidationError(
          `У власника магазину «${sourceStore.name}» немає логіна з паролем — задайте мережі новий логін і пароль`
        );
      }
      // A store row's login and name may be longer than a person's columns
      // (255 against 120 and 80): a login is refused in words — it is what the
      // owner types — and a name is cut, as «Новий магазин» cuts one.
      if (source.login.length > PERSON_LOGIN_MAX) {
        throw new SuperValidationError(
          `Логін власника магазину «${sourceStore.name}» довший за ${PERSON_LOGIN_MAX} символів — задайте мережі новий логін і пароль`
        );
      }
      login = source.login;
      hash = source.password_hash;
      displayName = source.display_name.slice(0, PERSON_NAME_MAX);
    }
    await loginTaken(client, login);

    const group = await client.query(
      `INSERT INTO pos_store_groups (name, plan, note) VALUES ($1, $2, $3) RETURNING id`,
      [name, plan, note]
    );
    const groupId = Number(group.rows[0].id);
    const person = await client.query(
      `INSERT INTO pos_people (store_group_id, display_name, login, password_hash, is_group_owner, last_store_id)
       VALUES ($1, $2, $3, $4, TRUE, $5) RETURNING id`,
      [groupId, displayName, login, hash, sourceId]
    );
    const personRef = { id: Number(person.rows[0].id), login };
    // The store whose password is kept is tied first, so its owner's PIN is the
    // one that stays (СК5).
    const order = [...members].sort((a, b) => Number(b.storeId === sourceId) - Number(a.storeId === sourceId));
    for (const m of order) await tieRow(client, stores.get(m.storeId)!, rows.get(m.storeId)!, personRef, groupId);

    let sessionsEnded = 0;
    if (fresh) {
      const ended = await client.query(`DELETE FROM pos_sessions WHERE staff_id = ANY($1::bigint[])`, [
        [...rows.values()].map((r) => r.id),
      ]);
      sessionsEnded = ended.rowCount ?? 0;
    }
    return { groupId, sessionsEnded };
  });

  logger.info('pos super: store group created', {
    storeGroupId: created.groupId,
    stores: members.length,
    passwordKept: sourceId !== null,
  });
  const view = await getStoreGroup(created.groupId);
  if (!view) throw new Error(`store group ${created.groupId} vanished after creation`);
  return { ...view, sessions_ended: created.sessionsEnded };
}

export interface StoreGroupPatch {
  name?: unknown;
  plan?: unknown;
  note?: unknown;
}

/** The group's name, tariff mark and note. A field left out is left as it is. */
export async function patchStoreGroup(groupId: number, patch: StoreGroupPatch): Promise<StoreGroupView | null> {
  const sets: string[] = [];
  const values: unknown[] = [groupId];
  if (patch.name !== undefined) {
    values.push(nameOf(patch.name));
    sets.push(`name = $${values.length}`);
  }
  if (patch.plan !== undefined) {
    values.push(planOf(patch.plan));
    sets.push(`plan = $${values.length}`);
  }
  if (patch.note !== undefined) {
    values.push(noteOf(patch.note));
    sets.push(`note = $${values.length}`);
  }
  if (sets.length === 0) throw new SuperValidationError('Немає що змінювати');
  const result = await pool.query(
    `UPDATE pos_store_groups SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1 RETURNING id`,
    values
  );
  if (result.rows.length === 0) return null;
  return getStoreGroup(groupId);
}

interface LockedGroup {
  id: number;
  person: { id: number; login: string };
}

async function lockGroup(client: PoolClient, groupId: number): Promise<LockedGroup | null> {
  const group = await client.query(`SELECT id FROM pos_store_groups WHERE id = $1 FOR UPDATE`, [groupId]);
  if (group.rows.length === 0) return null;
  const person = await client.query(
    `SELECT id, login FROM pos_people WHERE store_group_id = $1 AND is_group_owner FOR UPDATE`,
    [groupId]
  );
  if (person.rows.length === 0) throw new Error(`store group ${groupId} has no owner`);
  return { id: groupId, person: { id: Number(person.rows[0].id), login: String(person.rows[0].login) } };
}

/**
 * One more store into the group: its owner row is tied to the person, so its
 * old password stops working (Д8) and the group's opens it.
 */
export async function addStoreToGroup(
  groupId: number,
  body: { store_id?: unknown; staff_id?: unknown }
): Promise<StoreGroupView | null> {
  const storeId = idOf(body.store_id, 'Магазин');
  const done = await inTransaction(async (client) => {
    const group = await lockGroup(client, groupId);
    if (!group) return false;
    const stores = await lockStores(client, [storeId]);
    const store = stores.get(storeId)!;
    await assertFree(client, store);
    const current = await client.query(`SELECT currency FROM pos_stores WHERE store_group_id = $1 LIMIT 1`, [groupId]);
    assertOneCurrency([store], current.rows[0]?.currency ?? null);
    const row = await ownerRowOf(client, store, body.staff_id);
    await tieRow(client, store, row, group.person, groupId);
    return true;
  });
  if (!done) return null;
  logger.info('pos super: store joined a group', { storeGroupId: groupId, storeId });
  return getStoreGroup(groupId);
}

/**
 * A store out of the group. Its tied rows get the person's password back, so
 * its owner signs in with the password they use today, with the store's code;
 * the group may stay with no store at all. Null — no such group, or the store
 * is not in it.
 */
export async function removeStoreFromGroup(groupId: number, storeId: number): Promise<StoreGroupView | null> {
  const done = await inTransaction(async (client) => {
    const group = await lockGroup(client, groupId);
    if (!group) return false;
    const store = await client.query(`SELECT id FROM pos_stores WHERE id = $1 AND store_group_id = $2 FOR UPDATE`, [
      storeId,
      groupId,
    ]);
    if (store.rows.length === 0) return false;
    // Every tied row of the store — its owner's and its staff's (СК5) — gets
    // the person's password and PIN back; a person switched off everywhere
    // leaves a row that is off too, or untying would bring them back here.
    await client.query(
      `UPDATE pos_staff st
          SET password_hash = p.password_hash, pin_hash = p.pin_hash, person_id = NULL,
              pin_unchecked = (p.pin_hash IS NOT NULL),
              is_active = st.is_active AND p.is_active
         FROM pos_people p
        WHERE st.person_id = p.id AND st.store_id = $1 AND p.store_group_id = $2`,
      [storeId, groupId]
    );
    // A person who worked only there has no row left to be a person of.
    await client.query(
      `DELETE FROM pos_people p
        WHERE p.store_group_id = $1 AND NOT p.is_group_owner
          AND NOT EXISTS (SELECT 1 FROM pos_staff st WHERE st.person_id = p.id)`,
      [groupId]
    );
    await client.query(`UPDATE pos_stores SET store_group_id = NULL WHERE id = $1`, [storeId]);
    await client.query(`UPDATE pos_people SET last_store_id = NULL WHERE store_group_id = $2 AND last_store_id = $1`, [
      storeId,
      groupId,
    ]);
    return true;
  });
  if (!done) return null;
  logger.info('pos super: store left a group', { storeGroupId: groupId, storeId });
  return getStoreGroup(groupId);
}

export interface StoreGroupPasswordReset {
  login: string;
  /** Sessions of the person's rows that were ended — every device signs in again. */
  sessions_ended: number;
  /** In how many stores the new password opens the owner's cabinet. */
  stores: number;
  /** Which stores — the journal names each, so every store's history shows the reset. */
  store_ids: number[];
}

/**
 * A new password for the group's person (СА5's reset for a group): like the
 * store owner's, it is typed by the super admin, only its hash leaves here, and
 * every session of every tied row ends.
 */
export async function resetGroupPassword(groupId: number, password: unknown): Promise<StoreGroupPasswordReset | null> {
  const hash = await hashPassword(passwordOf(password));
  const out = await inTransaction(async (client) => {
    const group = await lockGroup(client, groupId);
    if (!group) return null;
    await client.query(`UPDATE pos_people SET password_hash = $2, updated_at = NOW() WHERE id = $1`, [
      group.person.id,
      hash,
    ]);
    const rows = await client.query(`SELECT id, store_id FROM pos_staff WHERE person_id = $1 ORDER BY store_id`, [
      group.person.id,
    ]);
    const ids = rows.rows.map((r) => Number(r.id));
    const ended = await client.query(`DELETE FROM pos_sessions WHERE staff_id = ANY($1::bigint[])`, [ids]);
    return {
      login: group.person.login,
      sessions_ended: ended.rowCount ?? 0,
      stores: ids.length,
      store_ids: rows.rows.map((r) => Number(r.store_id)),
    };
  });
  if (out) logger.info('pos super: store group password reset', { storeGroupId: groupId, stores: out.stores });
  return out;
}

// ── Connecting a module in every store of the group ─────────────────────────

const MODULE_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

export interface StoreGroupModuleConnect {
  module_id: string;
  /** Stores this act connected the module in. */
  connected: Array<{ store_id: number; name: string }>;
  /** Stores that already had it — left as they were. */
  already: Array<{ store_id: number; name: string }>;
  /**
   * Stores whose write was refused AFTER the check passed (another write got
   * there first) — said in words, the others kept, so the journal row still
   * records what did change.
   */
  failed: Array<{ store_id: number; name: string; error: string }>;
  group: StoreGroupView;
}

/**
 * «Підключити на всіх» (СК3): connect one module from the catalog in every
 * store of the group that does not have it yet — the mechanism of the kitchen
 * wizard's `connect_modules` (`linkStores` in `super-kitchens.service.ts`).
 *
 * The stores are separate rows with no transaction over them, so every store
 * is CHECKED against the catalog first (no current release, another type of
 * business, the module it works on missing — refused in words naming the
 * store) and only then is anything written: a refusal leaves every store as it
 * was. A store that already runs the module is skipped, so the same call
 * repeated after a crash completes the rest.
 */
export async function connectModuleInGroup(groupId: number, moduleId: unknown): Promise<StoreGroupModuleConnect | null> {
  const id = text(moduleId);
  if (!MODULE_ID_RE.test(id)) throw new SuperValidationError('Вкажіть модуль, який підключити');
  const group = await getStoreGroup(groupId);
  if (!group) return null;
  if (group.stores.length === 0) throw new SuperValidationError('У мережі немає жодного магазину');

  const todo: Array<{ store_id: number; name: string }> = [];
  const already: StoreGroupModuleConnect['already'] = [];
  for (const member of group.stores) {
    const store = await getStore(member.id);
    if (!store) continue;
    if (Object.prototype.hasOwnProperty.call(store.module_remotes, id)) {
      already.push({ store_id: store.id, name: store.name });
      continue;
    }
    // The whole check a connect makes — the catalog's entry, the composed map's
    // rules, the pins — so a store the write would refuse stops the act before
    // any other store moved.
    try {
      await checkConnect(store.id, id);
    } catch (error) {
      if (error instanceof SuperValidationError) throw new SuperValidationError(`«${store.name}»: ${error.message}`);
      throw error;
    }
    todo.push({ store_id: store.id, name: store.name });
  }

  const connected: StoreGroupModuleConnect['connected'] = [];
  const failed: StoreGroupModuleConnect['failed'] = [];
  for (const store of todo) {
    try {
      if (await patchStoreModules(store.store_id, { connect: [id] })) connected.push(store);
    } catch (error) {
      // Stores already connected stay connected and the answer says so — a
      // throw here would answer an error, and the journal (written only for an
      // answer below 400) would never hear of the stores that did move.
      if (!(error instanceof SuperValidationError)) {
        logger.warn('pos super: group connect failed for a store', { storeGroupId: groupId, storeId: store.store_id, moduleId: id, error: String(error) });
      }
      failed.push({ ...store, error: error instanceof SuperValidationError ? error.message : 'Не вдалося підключити — спробуйте ще раз' });
    }
  }
  if (connected.length > 0) {
    logger.info('pos super: module connected across a store group', {
      storeGroupId: groupId,
      moduleId: id,
      stores: connected.map((store) => store.store_id),
    });
  }
  return { module_id: id, connected, already, failed, group: (await getStoreGroup(groupId)) ?? group };
}
