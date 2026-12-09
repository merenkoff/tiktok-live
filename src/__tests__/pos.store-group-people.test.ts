// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.store-group-people.test.ts — one person working in several
// stores of a group (TechDocs/POS_STORE_GROUPS.md, СК5): the PIN lives on the
// person and opens every store where they have a row; «Додати в магазин» and
// «Це та сама людина» take a PIN that is checked free in each of those stores;
// a store's «Співробітники» changes the person's PIN only in the group owner's
// hands and switches one row; the group's page switches the person off
// everywhere; «Відʼєднати» and a store leaving the group give the row its PIN
// back; and PIN login refuses a PIN two people of a store share when one of
// them is a person's.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { createStaff } from '../pos/auth.service.js';
import { hashPassword, hashPin } from '../pos/core/crypto.js';
import {
  applyPosMigrations,
  auth,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  dropTestStoreGroup,
  hasDb,
  issueToken,
  type TestStore,
} from './helpers/pos-fixtures.js';

const PASSWORD = 'people-super-password';
const IP = '10.88.0.1';

interface PersonView {
  person_id: number | null;
  display_name: string;
  is_active: boolean;
  has_pin: boolean;
  rows: Array<{ staff_id: number; store_id: number; role: string; is_active: boolean; closed_sections: number }>;
}

describe.skipIf(!hasDb)('one person in several stores (СК5)', () => {
  let app: FastifyInstance;
  let a: TestStore; // a cafe: the session's store, with the module
  let b: TestStore; // a cafe
  let c: TestStore; // a clothing shop
  let outsider: TestStore;
  let superToken = '';
  let groupId = 0;
  let owner = '';
  const run = String(Date.now()).slice(-6);

  const call = (token: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
    app.inject({ method, url: `/api/pos${url}`, headers: auth(token), ...(payload === undefined ? {} : { payload: payload as object }) });
  const ok = async (token: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) => {
    const res = await call(token, method, url, payload);
    expect(res.statusCode, `${method} ${url}: ${res.body}`).toBeLessThan(300);
    return res.json();
  };
  const superCall = (method: 'POST' | 'DELETE', path: string, payload: unknown) =>
    app.inject({
      method,
      url: `/api/pos/super${path}`,
      headers: { 'x-pos-super-token': superToken, 'x-real-ip': IP },
      payload: payload as object,
    });
  /** A till's PIN login, after the store's wrong-PIN counter is put back — the tests miss on purpose. */
  const pinLogin = async (store: TestStore, pin: string) => {
    await pool.query(`UPDATE pos_stores SET pin_failed_count = 0, pin_locked_until = NULL WHERE id = $1`, [store.storeId]);
    return app.inject({ method: 'POST', url: '/api/pos/auth/staff/pin', payload: { store_slug: store.slug, pin } });
  };
  const pinOpens = async (store: TestStore, pin: string): Promise<number | null> => {
    const res = await pinLogin(store, pin);
    return res.statusCode === 200 ? Number(res.json().staff.id) : null;
  };
  const personOf = (list: PersonView[], staffId: number) => list.find((p) => p.rows.some((r) => r.staff_id === staffId))!;
  const staffRow = async (id: number) =>
    (await pool.query(`SELECT * FROM pos_staff WHERE id = $1`, [id])).rows[0] as Record<string, unknown>;

  beforeAll(async () => {
    process.env.POS_SUPER_PASSWORD = PASSWORD;
    await applyPosMigrations();
    app = await buildPosTestApp();
    a = await createTestStore('sk5_a');
    b = await createTestStore('sk5_b');
    c = await createTestStore('sk5_c');
    outsider = await createTestStore('sk5_out');
    await pool.query(`UPDATE pos_stores SET vertical = 'cafe' WHERE id = ANY($1::bigint[])`, [[a.storeId, b.storeId]]);
    await pool.query(`UPDATE pos_stores SET name = $2 WHERE id = $1`, [a.storeId, `А-парк ${run}`]);
    await pool.query(`UPDATE pos_stores SET name = $2 WHERE id = $1`, [b.storeId, `Б-кухня ${run}`]);
    await pool.query(`UPDATE pos_stores SET name = $2 WHERE id = $1`, [c.storeId, `В-одяг ${run}`]);
    // The owners' own PINs, before the group: A's is kept (its password is the
    // group's), B's stops working.
    await pool.query(`UPDATE pos_staff SET pin_hash = $2 WHERE id = $1`, [a.ownerId, await hashPin('2468')]);
    await pool.query(`UPDATE pos_staff SET pin_hash = $2 WHERE id = $1`, [b.ownerId, await hashPin('1357')]);

    const login = await app.inject({
      method: 'POST',
      url: '/api/pos/super/login',
      headers: { 'x-real-ip': IP },
      payload: { password: PASSWORD },
    });
    superToken = login.json().token;
    const group = await superCall('POST', '/store-groups', {
      name: `Мережа ${run}`,
      members: [b, a, c].map((s) => ({ store_id: s.storeId })),
      source_store_id: a.storeId,
      reason: 'власник попросив один вхід',
    });
    expect(group.statusCode, group.body).toBe(201);
    groupId = group.json().id;
    await pool.query(
      `UPDATE pos_stores SET module_remotes = module_remotes || jsonb_build_object('store-group', 'https://x.test/store-group.js')
        WHERE id = $1`,
      [a.storeId]
    );
    const res = await app.inject({
      method: 'POST',
      url: '/api/pos/auth/owner/login',
      payload: { login: a.ownerLogin, password: a.ownerPassword, store_slug: a.slug },
    });
    expect(res.statusCode, res.body).toBe(200);
    owner = res.json().token;
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM pos_super_audit WHERE ip LIKE '10.88.%'`);
    await pool.query(`DELETE FROM pos_super_login_attempts WHERE ip LIKE '10.88.%'`);
    await dropTestStoreGroup(groupId);
    for (const s of [a, b, c, outsider]) if (s) await dropTestStore(s.storeId);
    await app?.close();
  });

  it('moves the owner’s PIN to the person: the kept store’s opens every store, the others’ stop', async () => {
    const person = await pool.query(`SELECT pin_hash FROM pos_people WHERE store_group_id = $1 AND is_group_owner`, [
      groupId,
    ]);
    expect(person.rows[0].pin_hash).toBeTruthy();
    expect((await staffRow(a.ownerId)).pin_hash).toBeNull();
    expect((await staffRow(b.ownerId)).pin_hash).toBeNull();
    expect(await pinOpens(b, '2468')).toBe(b.ownerId);
    expect(await pinOpens(b, '1357')).toBeNull();
  });

  it('lists the group’s stores and every store’s own staff, never an owner or another store’s', async () => {
    const view = await ok(owner, 'GET', '/store-group/people');
    expect(view.group.id).toBe(groupId);
    expect(view.stores.map((s: { id: number }) => s.id)).toEqual([a.storeId, b.storeId, c.storeId]);
    expect(view.stores.map((s: { marketer: boolean }) => s.marketer)).toEqual([true, true, false]);
    const ids = view.people.flatMap((p: PersonView) => p.rows.map((r) => r.staff_id));
    expect(ids).toEqual(expect.arrayContaining([a.sellerId, b.sellerId, c.sellerId]));
    expect(ids).not.toContain(a.ownerId);
    expect(ids).not.toContain(outsider.sellerId);
    const seller = personOf(view.people, a.sellerId);
    expect(seller).toMatchObject({ person_id: null, has_pin: true, is_active: true });
  });

  it('is the group owner’s alone, in a store that connected the module', async () => {
    expect((await call(a.sellerToken, 'GET', '/store-group/people')).statusCode).toBe(403);
    const ownerB = await issueToken(b.storeId, b.ownerId);
    expect((await call(ownerB, 'GET', '/store-group/people')).statusCode).toBe(404);
    expect((await call(outsider.ownerToken, 'GET', '/store-group/people')).statusCode).toBe(404);
    // A co-owner of A, not tied to the group's person.
    const coOwner = await pool.query(
      `INSERT INTO pos_staff (store_id, role, display_name, login, password_hash)
       VALUES ($1, 'owner', 'Співвласник', $2, $3) RETURNING id`,
      [a.storeId, `co-${run}@test.local`, await hashPassword('co-owner-pw-1')]
    );
    const co = await issueToken(a.storeId, Number(coOwner.rows[0].id));
    expect((await call(co, 'GET', '/store-group/people')).statusCode).toBe(404);
    expect((await call(co, 'POST', '/store-group/people/merge', { staff_ids: [1, 2], pin: '1111' })).statusCode).toBe(404);
  });

  let person = 0;
  let inB = 0;

  it('«Додати в магазин»: a PIN someone there has is refused, a free one ties the row and opens both stores', async () => {
    const taken = await call(owner, 'POST', '/store-group/people/add-to-store', {
      staff_id: a.sellerId,
      store_id: b.storeId,
      pin: b.sellerPin,
    });
    expect(taken.statusCode).toBe(409);
    expect(taken.json().error).toContain(`Б-кухня ${run}`);

    const added = await ok(owner, 'POST', '/store-group/people/add-to-store', {
      staff_id: a.sellerId,
      store_id: b.storeId,
      pin: '7777',
    });
    expect(added.pin_changed).toBe(true);
    expect(added.pin_stores.map((s: { id: number }) => s.id)).toEqual([a.storeId, b.storeId]);
    const view = personOf(added.people, a.sellerId);
    expect(view.person_id).toBeTruthy();
    person = view.person_id!;
    expect(view.rows.map((r) => [r.store_id, r.role, r.is_active])).toEqual([
      [a.storeId, 'seller', true],
      [b.storeId, 'seller', true],
    ]);
    inB = view.rows[1].staff_id;
    expect((await staffRow(a.sellerId)).pin_hash).toBeNull();
    expect((await staffRow(inB)).display_name).toBe('Test Seller');

    expect(await pinOpens(a, '7777')).toBe(a.sellerId);
    expect(await pinOpens(b, '7777')).toBe(inB);
    expect(await pinOpens(a, a.sellerPin)).toBeNull();
    expect(await pinOpens(b, b.sellerPin)).toBe(b.sellerId);

    const again = await call(owner, 'POST', '/store-group/people/add-to-store', {
      staff_id: a.sellerId,
      store_id: b.storeId,
      pin: '7777',
    });
    expect(again.statusCode).toBe(409);
    // The same PIN typed again leaves it as it was.
    const same = await ok(owner, 'POST', '/store-group/people/add-to-store', {
      staff_id: inB,
      store_id: c.storeId,
      pin: '7777',
    });
    expect(same.pin_changed).toBe(false);
    expect(await pinOpens(c, '7777')).not.toBeNull();
  });

  it('refuses a marketer in a store whose type of business has none', async () => {
    const marketer = await createStaff(a.storeId, { displayName: `Маркетолог ${run}`, pin: '246810', role: 'marketer' });
    const res = await call(owner, 'POST', '/store-group/people/add-to-store', {
      staff_id: marketer.id,
      store_id: c.storeId,
      pin: '246810',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain('Маркетолог');
    // And a person's PIN is six digits once one of their rows is a marketer's.
    const short = await call(owner, 'POST', '/store-group/people/add-to-store', {
      staff_id: marketer.id,
      store_id: b.storeId,
      pin: '2468',
    });
    expect(short.statusCode).toBe(400);

    // A marketer's row that is switched off still counts: switching it back on
    // checks no PIN, so the person's PIN stays six digits.
    await ok(owner, 'POST', '/store-group/people/add-to-store', { staff_id: marketer.id, store_id: b.storeId, pin: '246811' });
    await pool.query(`UPDATE pos_staff SET role = 'seller' WHERE id = $1`, [marketer.id]);
    await pool.query(`UPDATE pos_staff SET is_active = FALSE WHERE person_id = $1 AND store_id = $2`, [
      (await staffRow(marketer.id)).person_id,
      b.storeId,
    ]);
    const four = await call(owner, 'POST', `/staff/${marketer.id}/pin`, { pin: '2469' });
    expect(four.statusCode, four.body).toBe(400);
    await ok(owner, 'POST', `/staff/${marketer.id}/pin`, { pin: '246812' });
  });

  it('«Співробітники» marks the person and changes their PIN in every store — only in the group owner’s hands', async () => {
    const listed = await ok(owner, 'GET', '/staff');
    const row = listed.find((s: { id: number }) => s.id === a.sellerId);
    expect(row.person).toMatchObject({ id: person, is_active: true });
    expect(row.person.stores.map((s: { id: number }) => s.id)).toEqual([a.storeId, b.storeId, c.storeId]);
    expect(row.has_pin).toBe(true);
    const ownRow = listed.find((s: { id: number }) => s.id === a.ownerId);
    expect(ownRow.person.stores).toHaveLength(3);

    const clash = await call(owner, 'POST', `/staff/${a.sellerId}/pin`, { pin: b.sellerPin });
    expect(clash.statusCode).toBe(409);
    expect(clash.json().error).toContain(`Б-кухня ${run}`);

    const changed = await ok(owner, 'POST', `/staff/${a.sellerId}/pin`, { pin: '8888' });
    expect(changed.shared_stores.map((s: { id: number }) => s.id)).toEqual([a.storeId, b.storeId, c.storeId]);
    expect(await pinOpens(b, '8888')).toBe(inB);
    expect(await pinOpens(b, '7777')).toBeNull();

    const co = (await pool.query(`SELECT id FROM pos_staff WHERE store_id = $1 AND display_name = 'Співвласник'`, [a.storeId]))
      .rows[0];
    const coToken = await issueToken(a.storeId, Number(co.id));
    const refused = await call(coToken, 'POST', `/staff/${a.sellerId}/pin`, { pin: '9191' });
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error).toContain('власник усіх цих магазинів');
  });

  it('counts a person’s PIN when another store gives one of its own', async () => {
    await expect(createStaff(b.storeId, { displayName: 'Новенька', pin: '8888' })).rejects.toThrow(/PIN уже має/);
  });

  it('«Це та сама людина»: rows of two stores become one person with the PIN typed', async () => {
    const inA = await createStaff(a.storeId, { displayName: `Олена ${run}`, pin: '6666' });
    const inBOwn = await createStaff(b.storeId, { displayName: `Олена К. ${run}`, pin: '5555' });
    const sameStore = await createStaff(b.storeId, { displayName: `Ще хтось ${run}`, pin: '4444' });

    const twoInB = await call(owner, 'POST', '/store-group/people/merge', {
      staff_ids: [inBOwn.id, sameStore.id],
      pin: '5151',
    });
    expect(twoInB.statusCode).toBe(400);
    expect(twoInB.json().error).toContain('різні люди');

    const twoPeople = await call(owner, 'POST', '/store-group/people/merge', {
      staff_ids: [a.sellerId, inBOwn.id, inA.id],
      pin: '5151',
    });
    expect(twoPeople.statusCode).toBe(400); // A's seller and Олена of A are in one store

    const merged = await ok(owner, 'POST', '/store-group/people/merge', {
      staff_ids: [inA.id, inBOwn.id],
      pin: '5555',
      display_name: `Олена ${run}`,
    });
    const view = personOf(merged.people, inA.id);
    expect(view.rows.map((r) => r.staff_id).sort()).toEqual([inA.id, inBOwn.id].sort());
    expect((await staffRow(inBOwn.id)).display_name).toBe(`Олена ${run}`);
    expect(await pinOpens(a, '5555')).toBe(inA.id);
    expect(await pinOpens(b, '5555')).toBe(inBOwn.id);
    expect(await pinOpens(a, '6666')).toBeNull();

    // Rows that are one person already: nothing to join, and no PIN change by the back door.
    const already = await call(owner, 'POST', '/store-group/people/merge', { staff_ids: [inA.id, inBOwn.id], pin: '5656' });
    expect(already.statusCode).toBe(400);
    expect(already.json().error).toContain('вже одна людина');
    expect(await pinOpens(a, '5555')).toBe(inA.id);

    const otherPerson = await call(owner, 'POST', '/store-group/people/merge', {
      staff_ids: [inA.id, inB],
      pin: '5555',
    });
    expect(otherPerson.statusCode).toBe(409);
  });

  it('renames the person in every row, and switches them off and on everywhere', async () => {
    await ok(owner, 'PATCH', `/store-group/people/${person}`, { display_name: `Тарас ${run}` });
    expect((await staffRow(a.sellerId)).display_name).toBe(`Тарас ${run}`);
    expect((await staffRow(inB)).display_name).toBe(`Тарас ${run}`);

    const session = await issueToken(b.storeId, inB);
    expect((await call(session, 'GET', '/me')).statusCode).toBe(200);
    const off = await ok(owner, 'PATCH', `/store-group/people/${person}`, { is_active: false });
    expect(personOf(off.people, inB).is_active).toBe(false);
    expect((await call(session, 'GET', '/me')).statusCode).toBe(401);
    expect(await pinOpens(a, '8888')).toBeNull();
    expect(await pinOpens(b, '8888')).toBeNull();
    // The rows keep their own switches; a store's «Увімкнути» cannot undo it.
    expect((await staffRow(inB)).is_active).toBe(true);
    const ownerB = await issueToken(b.storeId, b.ownerId);
    const back = await call(ownerB, 'PATCH', `/staff/${inB}`, { is_active: true });
    expect(back.statusCode).toBe(409);

    await ok(owner, 'PATCH', `/store-group/people/${person}`, { is_active: true });
    expect(await pinOpens(b, '8888')).toBe(inB);
  });

  it('switches one store’s row off — «більше не працює тут» — and leaves the others', async () => {
    await ok(owner, 'PATCH', `/store-group/people/${person}/stores/${b.storeId}`, { is_active: false });
    expect(await pinOpens(b, '8888')).toBeNull();
    expect(await pinOpens(a, '8888')).toBe(a.sellerId);
    // A store's own «Співробітники» does the same for its row.
    const ownerB = await issueToken(b.storeId, b.ownerId);
    expect((await call(ownerB, 'PATCH', `/staff/${inB}`, { is_active: true })).statusCode).toBe(200);
    expect(await pinOpens(b, '8888')).toBe(inB);
    const outside = await call(owner, 'PATCH', `/store-group/people/${person}/stores/${outsider.storeId}`, {
      is_active: false,
    });
    expect(outside.statusCode).toBe(404);
  });

  it('refuses at the till a PIN two people of a store share when one of them is a person’s', async () => {
    // A clash nobody could have checked: a row given the person's PIN behind the API.
    const legacy = await pool.query(
      `INSERT INTO pos_staff (store_id, role, display_name, pin_hash) VALUES ($1, 'seller', 'Старий запис', $2) RETURNING id`,
      [b.storeId, await hashPin('8888')]
    );
    const res = await pinLogin(b, '8888');
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('pin_shared');
    // The PIN was right: it is no miss, and repeating it never locks the store.
    for (let i = 0; i < 5; i += 1) {
      const next = await app.inject({ method: 'POST', url: '/api/pos/auth/staff/pin', payload: { store_slug: b.slug, pin: '8888' } });
      expect(next.statusCode).toBe(403);
    }
    const counter = await pool.query(`SELECT pin_failed_count, pin_locked_until FROM pos_stores WHERE id = $1`, [b.storeId]);
    expect(counter.rows[0]).toMatchObject({ pin_failed_count: 0, pin_locked_until: null });
    await pool.query(`DELETE FROM pos_staff WHERE id = $1`, [Number(legacy.rows[0].id)]);
    expect(await pinOpens(b, '8888')).toBe(inB);
  });

  it('«Відʼєднати» gives the row the person’s PIN; a person with no row left is gone', async () => {
    // Someone in the store already has that PIN — a clash the untying cannot see in a hash.
    const twin = await pool.query(
      `INSERT INTO pos_staff (store_id, role, display_name, pin_hash) VALUES ($1, 'seller', 'Двійник', $2) RETURNING id`,
      [c.storeId, await hashPin('8888')]
    );
    const untied = await ok(owner, 'DELETE', `/store-group/people/${person}/stores/${c.storeId}`);
    const cRow = untied.people.find((p: PersonView) => p.person_id === null && p.rows.some((r) => r.store_id === c.storeId && r.staff_id !== c.sellerId && r.staff_id !== Number(twin.rows[0].id)));
    expect(cRow).toBeTruthy();
    expect(cRow.rows[0].is_active).toBe(true);
    // The copied PIN is guarded like a person's: a clash is said, never a login as the other row.
    expect((await staffRow(cRow.rows[0].staff_id)).pin_unchecked).toBe(true);
    const clash = await pinLogin(c, '8888');
    expect(clash.statusCode).toBe(403);
    expect(clash.json().code).toBe('pin_shared');
    await pool.query(`DELETE FROM pos_staff WHERE id = $1`, [Number(twin.rows[0].id)]);
    expect(await pinOpens(c, '8888')).toBe(cRow.rows[0].staff_id);
    // It logged in as the only match: the PIN is the row's own from now on.
    expect((await staffRow(cRow.rows[0].staff_id)).pin_unchecked).toBe(false);
    expect(personOf(untied.people, inB).rows.map((r) => r.store_id)).toEqual([a.storeId, b.storeId]);

    const olena = (await pool.query(`SELECT person_id FROM pos_staff WHERE display_name = $1 AND store_id = $2`, [
      `Олена ${run}`,
      a.storeId,
    ])).rows[0].person_id;
    await ok(owner, 'DELETE', `/store-group/people/${olena}/stores/${a.storeId}`);
    await ok(owner, 'DELETE', `/store-group/people/${olena}/stores/${b.storeId}`);
    expect((await pool.query(`SELECT 1 FROM pos_people WHERE id = $1`, [olena])).rows).toHaveLength(0);
  });

  it('gives a store leaving the group its people’s PINs back, and forgets a person who worked only there', async () => {
    const onlyB = await createStaff(b.storeId, { displayName: `Тільки Б ${run}`, pin: '3131' });
    await ok(owner, 'POST', '/store-group/people/add-to-store', { staff_id: onlyB.id, store_id: a.storeId, pin: '3232' });
    const lone = (await staffRow(onlyB.id)).person_id;
    await ok(owner, 'DELETE', `/store-group/people/${lone}/stores/${a.storeId}`);

    const removed = await superCall('DELETE', `/store-groups/${groupId}/stores/${b.storeId}`, { reason: 'продали точку' });
    expect(removed.statusCode, removed.body).toBe(200);
    expect((await staffRow(inB)).person_id).toBeNull();
    expect((await staffRow(inB)).pin_hash).toBeTruthy();
    expect((await staffRow(inB)).pin_unchecked).toBe(true);
    expect(await pinOpens(b, '8888')).toBe(inB);
    expect(await pinOpens(a, '8888')).toBe(a.sellerId);
    expect((await pool.query(`SELECT 1 FROM pos_people WHERE id = $1`, [lone])).rows).toHaveLength(0);
  });
});
