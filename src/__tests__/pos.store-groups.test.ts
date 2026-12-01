// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.store-groups.test.ts — several stores of one owner
// (TechDocs/POS_STORE_GROUPS.md, СК1, migration 128): the super admin joins
// stores into a group whose ONE person holds the password, each store's owner
// row tied to it and keeping none of its own.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { firstVerified } from '../pos/auth.service.js';
import { hashPassword } from '../pos/core/crypto.js';
import {
  applyPosMigrations,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  dropTestStoreGroup,
  hasDb,
  issueToken,
  type TestStore,
} from './helpers/pos-fixtures.js';

const PASSWORD = 'store-groups-super-password';
const IP = '10.84.0.1';
const NEW_PASSWORD = 'group-new-pass-77';
/** Every test store's owner has the same password; B's gets its own, so «B's old password» means something. */
const B_PASSWORD = 'b-own-pass-99';

describe('the owner login’s password check (pure)', () => {
  it('compares each distinct hash once, however many rows share it, and keeps the rows’ order', async () => {
    const calls: string[] = [];
    const verify = async (password: string, hash: string) => {
      calls.push(hash);
      return hash === `ok:${password}`;
    };
    // Fifty tied rows carry one person's hash: a wrong guess is one comparison.
    const tied = Array.from({ length: 50 }, (_, i) => ({ id: i, hash: 'person' }));
    expect(await firstVerified(tied, 'guess', verify)).toBeNull();
    expect(calls).toEqual(['person']);
    // The first row the password opens wins; a row with no hash is skipped; another hash is compared once too.
    calls.length = 0;
    const rows = [{ id: 1, hash: null }, { id: 2, hash: 'person' }, { id: 3, hash: 'ok:pw' }, { id: 4, hash: 'person' }, { id: 5, hash: 'ok:pw' }];
    expect(await firstVerified(rows, 'pw', verify)).toEqual({ id: 3, hash: 'ok:pw' });
    expect(calls).toEqual(['person', 'ok:pw']);
  });
});

describe.skipIf(!hasDb)('store groups (СК1)', () => {
  let app: FastifyInstance;
  let a: TestStore;
  let b: TestStore;
  let c: TestStore;
  let usd: TestStore;
  let twoOwners: TestStore;
  let token = '';
  const groups: number[] = [];
  const extraStores: number[] = [];
  const run = String(Date.now()).slice(-6);

  const headers = () => ({ 'x-pos-super-token': token, 'x-real-ip': IP });
  const call = (method: 'GET' | 'POST' | 'DELETE' | 'PATCH', path: string, payload?: unknown) =>
    app.inject({
      method,
      url: `/api/pos/super${path}`,
      headers: headers(),
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  const ownerLogin = (login: string, password: string, slug?: string) =>
    app.inject({
      method: 'POST',
      url: '/api/pos/auth/owner/login',
      payload: { login, password, ...(slug ? { store_slug: slug } : {}) },
    });
  const me = (bearer: string) =>
    app.inject({ method: 'GET', url: '/api/pos/me', headers: { authorization: `Bearer ${bearer}` } });
  const journal = async (action: string) =>
    (await pool.query(`SELECT * FROM pos_super_audit WHERE ip = $1 AND action = $2 ORDER BY id DESC`, [IP, action])).rows;

  beforeAll(async () => {
    process.env.POS_SUPER_PASSWORD = PASSWORD;
    await applyPosMigrations();
    app = await buildPosTestApp();
    a = await createTestStore('sg_a');
    b = await createTestStore('sg_b');
    c = await createTestStore('sg_c');
    usd = await createTestStore('sg_usd');
    twoOwners = await createTestStore('sg_two');
    await pool.query(`UPDATE pos_stores SET currency = 'USD' WHERE id = $1`, [usd.storeId]);
    await pool.query(`UPDATE pos_staff SET password_hash = $2 WHERE id = $1`, [b.ownerId, await hashPassword(B_PASSWORD)]);
    expect((await ownerLogin(b.ownerLogin, B_PASSWORD, b.slug)).statusCode).toBe(200);
    await pool.query(
      `INSERT INTO pos_staff (store_id, role, display_name, login, password_hash)
       SELECT store_id, 'owner', 'Second Owner', $2, password_hash FROM pos_staff WHERE id = $1`,
      [twoOwners.ownerId, `second-${twoOwners.ownerLogin}`]
    );
    const login = await app.inject({
      method: 'POST',
      url: '/api/pos/super/login',
      headers: { 'x-real-ip': IP },
      payload: { password: PASSWORD },
    });
    token = login.json().token;
  }, 120000);

  afterAll(async () => {
    await app?.close();
    for (const id of groups) await dropTestStoreGroup(id);
    for (const id of extraStores) await dropTestStore(id);
    for (const s of [a, b, c, usd, twoOwners]) await dropTestStore(s?.storeId);
    await pool.query(`DELETE FROM pos_super_audit WHERE ip LIKE '10.84.%'`);
    await pool.query(`DELETE FROM pos_super_login_attempts WHERE ip LIKE '10.84.%'`);
    delete process.env.POS_SUPER_PASSWORD;
    await pool.end();
  });

  it('is the super admin’s alone', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/pos/super/store-groups' });
    expect(res.statusCode).toBe(401);
    const owner = await app.inject({
      method: 'GET',
      url: '/api/pos/super/store-groups',
      headers: { authorization: `Bearer ${a.ownerToken}` },
    });
    expect(owner.statusCode).toBe(401);
  });

  it('joins two stores, A’s owner keeping their password; B’s old one stops working', async () => {
    const bSession = await issueToken(b.storeId, b.ownerId);
    const res = await call('POST', '/store-groups', {
      name: `Мережа ${run}`,
      plan: 'pilot',
      members: [{ store_id: a.storeId }, { store_id: b.storeId }],
      source_store_id: a.storeId,
      reason: 'власник попросив один вхід',
    });
    expect(res.statusCode).toBe(201);
    const group = res.json();
    groups.push(group.id);
    expect(group).toMatchObject({ name: `Мережа ${run}`, plan: 'pilot', currency: 'UAH', sessions_ended: 0 });
    expect(group.person).toMatchObject({ login: a.ownerLogin, last_store_id: a.storeId });
    expect(group.stores.map((s: { id: number }) => s.id)).toEqual([a.storeId, b.storeId].sort((x, y) => x - y));
    for (const s of group.stores) expect(s.owner).not.toBeNull();

    // The rows keep no password; the person's opens both stores.
    const rows = await pool.query(
      `SELECT id, login, password_hash, person_id FROM pos_staff WHERE id = ANY($1::bigint[]) ORDER BY id`,
      [[a.ownerId, b.ownerId]]
    );
    for (const row of rows.rows) {
      expect(row.password_hash).toBeNull();
      expect(Number(row.person_id)).toBe(group.person.id);
      expect(row.login).toBe(a.ownerLogin);
    }
    const intoB = await ownerLogin(a.ownerLogin, a.ownerPassword, b.slug);
    expect(intoB.statusCode).toBe(200);
    expect(intoB.json().store.id).toBe(b.storeId);
    expect((await ownerLogin(b.ownerLogin, B_PASSWORD, b.slug)).statusCode).toBe(401);
    expect((await ownerLogin(a.ownerLogin, B_PASSWORD, b.slug)).statusCode).toBe(401);
    // Keeping a password signs nobody out.
    expect((await me(bSession)).statusCode).toBe(200);
  });

  it('without a store code, lands in the store the person last entered', async () => {
    const intoB = await ownerLogin(a.ownerLogin, a.ownerPassword, b.slug);
    expect(intoB.json().store.id).toBe(b.storeId);
    const bare = await ownerLogin(a.ownerLogin, a.ownerPassword);
    expect(bare.statusCode).toBe(200);
    expect(bare.json().store.id).toBe(b.storeId);
    const intoA = await ownerLogin(a.ownerLogin, a.ownerPassword, a.slug);
    expect(intoA.json().store.id).toBe(a.storeId);
    expect((await ownerLogin(a.ownerLogin, a.ownerPassword)).json().store.id).toBe(a.storeId);
  });

  it('a tied row can never hold a password of its own', async () => {
    await expect(
      pool.query(`UPDATE pos_staff SET password_hash = 'x' WHERE id = $1`, [b.ownerId])
    ).rejects.toThrow(/pos_staff_person_no_own_hash/);
  });

  it('refuses a store already in a group, another currency, two owners unnamed and no reason', async () => {
    const again = await call('POST', '/store-groups', {
      name: 'Друга',
      members: [{ store_id: a.storeId }],
      source_store_id: a.storeId,
      reason: 'перевірка',
    });
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toContain('уже в мережі');

    const groupId = groups[0];
    const currency = await call('POST', `/store-groups/${groupId}/stores`, { store_id: usd.storeId, reason: 'перевірка' });
    expect(currency.statusCode).toBe(400);
    expect(currency.json().error).toContain('валюта');

    const unnamed = await call('POST', `/store-groups/${groupId}/stores`, { store_id: twoOwners.storeId, reason: 'перевірка' });
    expect(unnamed.statusCode).toBe(400);
    expect(unnamed.json().error).toContain('кілька власників');

    const noReason = await call('POST', `/store-groups/${groupId}/stores`, { store_id: c.storeId });
    expect(noReason.statusCode).toBe(400);

    const missing = await call('GET', '/store-groups/999999999');
    expect(missing.statusCode).toBe(404);
    const outsider = await call('DELETE', `/store-groups/${groupId}/stores/${c.storeId}`, { reason: 'перевірка' });
    expect(outsider.statusCode).toBe(404);
  });

  it('adds a store, then takes one out: its owner signs in with the group’s password and their own code', async () => {
    const groupId = groups[0];
    const added = await call('POST', `/store-groups/${groupId}/stores`, { store_id: c.storeId, reason: 'третій заклад' });
    expect(added.statusCode).toBe(200);
    expect(added.json().stores).toHaveLength(3);
    expect((await ownerLogin(a.ownerLogin, a.ownerPassword, c.slug)).statusCode).toBe(200);

    const removed = await call('DELETE', `/store-groups/${groupId}/stores/${b.storeId}`, { reason: 'продали точку' });
    expect(removed.statusCode).toBe(200);
    expect(removed.json().stores.map((s: { id: number }) => s.id)).not.toContain(b.storeId);
    const row = await pool.query(`SELECT login, password_hash, person_id FROM pos_staff WHERE id = $1`, [b.ownerId]);
    expect(row.rows[0].person_id).toBeNull();
    expect(row.rows[0].password_hash).not.toBeNull();
    const store = await pool.query(`SELECT store_group_id FROM pos_stores WHERE id = $1`, [b.storeId]);
    expect(store.rows[0].store_group_id).toBeNull();
    // The row keeps the login and the password it had in the group.
    const back = await ownerLogin(a.ownerLogin, a.ownerPassword, b.slug);
    expect(back.statusCode).toBe(200);
    expect(back.json().store.id).toBe(b.storeId);
  });

  it('a new password for the group signs every store out and opens every store', async () => {
    const groupId = groups[0];
    const sessionA = await issueToken(a.storeId, a.ownerId);
    const sessionC = await issueToken(c.storeId, c.ownerId);
    const res = await call('POST', `/store-groups/${groupId}/owner/password`, {
      new_password: NEW_PASSWORD,
      reason: 'власник забув пароль',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ login: a.ownerLogin, stores: 2 });
    expect(res.json().sessions_ended).toBeGreaterThanOrEqual(2);
    expect((await me(sessionA)).statusCode).toBe(401);
    expect((await me(sessionC)).statusCode).toBe(401);
    expect((await ownerLogin(a.ownerLogin, a.ownerPassword, a.slug)).statusCode).toBe(401);
    expect((await ownerLogin(a.ownerLogin, NEW_PASSWORD, c.slug)).statusCode).toBe(200);
    const short = await call('POST', `/store-groups/${groupId}/owner/password`, { new_password: 'short', reason: 'перевірка' });
    expect(short.statusCode).toBe(400);
  });

  it('the store card’s password reset on a tied owner changes the group’s password', async () => {
    const res = await call('POST', `/stores/${c.storeId}/staff/${c.ownerId}/password`, {
      password: 'card-reset-pass-55',
      reason: 'власник забув пароль',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().store_group).toMatchObject({ id: groups[0], stores: 2 });
    expect(res.json().login).toBe(a.ownerLogin);
    expect((await ownerLogin(a.ownerLogin, 'card-reset-pass-55', a.slug)).statusCode).toBe(200);
    expect((await ownerLogin(a.ownerLogin, NEW_PASSWORD, a.slug)).statusCode).toBe(401);

    const card = await call('GET', `/stores/${c.storeId}`);
    const owner = card.json().staff.find((s: { id: number }) => s.id === c.ownerId);
    expect(owner.store_group_password).toBe(true);
    expect(card.json().store.store_group).toMatchObject({ id: groups[0] });
  });

  it('opens a new store straight into the group: its owner is the group’s person', async () => {
    const slug = `sg-new-${run}`;
    const res = await call('POST', '/stores', {
      name: 'Третя точка',
      slug,
      template_store_id: a.storeId,
      store_group_id: groups[0],
    });
    expect(res.statusCode).toBe(201);
    extraStores.push(res.json().id);
    expect(res.json().store_group).toMatchObject({ id: groups[0] });
    const row = await pool.query(`SELECT login, password_hash, person_id FROM pos_staff WHERE store_id = $1`, [
      res.json().id,
    ]);
    expect(row.rows).toHaveLength(1);
    expect(row.rows[0]).toMatchObject({ login: a.ownerLogin, password_hash: null });
    expect((await ownerLogin(a.ownerLogin, 'card-reset-pass-55', slug)).statusCode).toBe(200);

    const usdTemplate = await call('POST', '/stores', {
      name: 'Доларова',
      slug: `sg-usd-${run}`,
      template_store_id: usd.storeId,
      store_group_id: groups[0],
    });
    expect(usdTemplate.statusCode).toBe(400);
  });

  it('a group with a new login and password signs the tied rows out', async () => {
    const session = await issueToken(twoOwners.storeId, twoOwners.ownerId);
    const res = await call('POST', '/store-groups', {
      name: `Нова ${run}`,
      members: [{ store_id: twoOwners.storeId, staff_id: twoOwners.ownerId }],
      login: `group-${run}@test.local`,
      new_password: NEW_PASSWORD,
      reason: 'нова мережа',
    });
    expect(res.statusCode).toBe(201);
    groups.push(res.json().id);
    expect(res.json().sessions_ended).toBeGreaterThanOrEqual(1);
    expect((await me(session)).statusCode).toBe(401);
    expect((await ownerLogin(`group-${run}@test.local`, NEW_PASSWORD, twoOwners.slug)).statusCode).toBe(200);
    // The second owner of that store keeps their own login and password.
    expect((await ownerLogin(`second-${twoOwners.ownerLogin}`, twoOwners.ownerPassword, twoOwners.slug)).statusCode).toBe(
      200
    );
    const taken = await call('POST', '/store-groups', {
      name: 'Ще одна',
      members: [{ store_id: usd.storeId }],
      login: `GROUP-${run}@test.local`,
      new_password: NEW_PASSWORD,
      reason: 'перевірка',
    });
    expect(taken.statusCode).toBe(409);
  });

  it('patches the name, mark and note; refuses an unknown mark', async () => {
    // Every write of a group is journalled with its reason, a rename too.
    expect((await call('PATCH', `/store-groups/${groups[0]}`, { name: 'Без причини' })).statusCode).toBe(400);
    const res = await call('PATCH', `/store-groups/${groups[0]}`, {
      name: `Перейменована ${run}`,
      plan: 'network',
      note: 'пілот',
      reason: 'власник перейменував заклад',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ name: `Перейменована ${run}`, plan: 'network', note: 'пілот' });
    expect((await call('PATCH', `/store-groups/${groups[0]}`, { plan: 'gold', reason: 'перевірка' })).statusCode).toBe(400);
    expect((await call('PATCH', '/store-groups/999999999', { name: 'x', reason: 'перевірка' })).statusCode).toBe(404);
    const list = await call('GET', '/store-groups');
    expect(list.json().groups.map((g: { id: number }) => g.id)).toEqual(expect.arrayContaining(groups));
  });

  it('journals every act with its stores and the group, never a password', async () => {
    const [create] = await journal('store_group.create');
    expect(create).toBeDefined();
    const created = (await journal('store_group.create')).find((r) => r.details?.store_group_id === groups[0]);
    expect(created.store_ids.map(Number)).toEqual([a.storeId, b.storeId].sort((x, y) => x - y));
    const fresh = (await journal('store_group.create')).find((r) => r.details?.store_group_id === groups[1]);
    expect(fresh.details.body.new_password).toBe('•••');
    expect(JSON.stringify(fresh)).not.toContain(NEW_PASSWORD);

    const [removed] = await journal('store_group.store_remove');
    expect(removed.store_ids.map(Number)).toContain(b.storeId);
    expect(removed.changes).toEqual(expect.arrayContaining([expect.objectContaining({ field: `store:${b.storeId}` })]));
    const [password] = await journal('store_group.owner_password');
    expect(JSON.stringify(password)).not.toContain(NEW_PASSWORD);
    // A group's new password is every store's event: each one's history shows it.
    const members = [a.storeId, c.storeId].sort((x, y) => x - y);
    expect(password.store_ids.map(Number)).toEqual(members);
    const [cardReset] = await journal('store.owner_password');
    expect(cardReset.details).toMatchObject({ store_group_id: groups[0], stores: 2 });
    expect(cardReset.store_ids.map(Number)).toEqual(members);

    const page = await call('GET', `/audit?store_group_id=${groups[0]}&limit=50`);
    const actions = page.json().items.map((r: { action: string }) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'store_group.create',
        'store_group.store_add',
        'store_group.store_remove',
        'store_group.owner_password',
        'store_group.update',
        'store.owner_password',
        'store.create',
      ])
    );
    const section = await call('GET', '/audit?group=store_group&limit=200');
    for (const row of section.json().items) expect(row.action.startsWith('store_group.')).toBe(true);
    const stores = await call('GET', '/audit?group=store&limit=200');
    for (const row of stores.json().items) expect(row.action.startsWith('store.')).toBe(true);
  });

  it('without a store code, prefers the group’s stores to one that left it — a sold store keeps the old password', async () => {
    const low = await createTestStore('sg_low');
    const high = await createTestStore('sg_high');
    extraStores.push(low.storeId, high.storeId);
    const res = await call('POST', '/store-groups', {
      name: `Продаж ${run}`,
      members: [{ store_id: low.storeId }, { store_id: high.storeId }],
      source_store_id: low.storeId,
      reason: 'перевірка продажу точки',
    });
    expect(res.statusCode).toBe(201);
    groups.push(res.json().id);
    // The store the person entered last — the one with the lower row — is sold and taken out.
    expect((await call('DELETE', `/store-groups/${res.json().id}/stores/${low.storeId}`, { reason: 'продали точку' })).statusCode).toBe(200);
    expect(res.json().person.last_store_id).toBe(low.storeId);
    const bare = await ownerLogin(low.ownerLogin, low.ownerPassword);
    expect(bare.statusCode).toBe(200);
    expect(bare.json().store.id).toBe(high.storeId);
    // With its own code the sold store still opens, until its card gives it a new password.
    expect((await ownerLogin(low.ownerLogin, low.ownerPassword, low.slug)).json().store.id).toBe(low.storeId);
  });

  it('cuts a long owner name to the person’s, and refuses a login too long to be one', async () => {
    const named = await createTestStore('sg_named');
    const longLogin = await createTestStore('sg_longlogin');
    extraStores.push(named.storeId, longLogin.storeId);
    await pool.query(`UPDATE pos_staff SET display_name = $2 WHERE id = $1`, [named.ownerId, 'Я'.repeat(100)]);
    const res = await call('POST', '/store-groups', {
      name: `Довга назва ${run}`,
      members: [{ store_id: named.storeId }],
      source_store_id: named.storeId,
      reason: 'перевірка довгого імені',
    });
    expect(res.statusCode, res.body).toBe(201);
    groups.push(res.json().id);
    expect(res.json().person.display_name).toHaveLength(80);

    await pool.query(`UPDATE pos_staff SET login = $2 WHERE id = $1`, [longLogin.ownerId, `${'l'.repeat(130)}-${run}`]);
    const refused = await call('POST', '/store-groups', {
      name: `Довгий логін ${run}`,
      members: [{ store_id: longLogin.storeId }],
      source_store_id: longLogin.storeId,
      reason: 'перевірка довгого логіна',
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error).toContain('довший за 120');
  });
});
