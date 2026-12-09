// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.store-switch.test.ts — one login and a store switcher for
// the owner of a store group (TechDocs/POS_STORE_GROUPS.md, СК2): the session
// answer names the group's stores, `POST /auth/switch` moves the session to
// another of them, and a tab that started with another store is refused
// (`X-POS-Store` → 409 `store_switched`).

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

// A switch is not a client launch: the counter is the copy's one row, shared by
// every test file at once, so it is watched through the function instead.
const launches = vi.hoisted(() => ({ count: 0 }));
vi.mock('../pos/license/notice.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../pos/license/notice.js')>();
  return {
    ...original,
    noteClientLaunch: async () => {
      launches.count += 1;
      return null;
    },
  };
});

import { pool } from '../db.js';
import {
  applyPosMigrations,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  dropTestStoreGroup,
  hasDb,
  type TestStore,
} from './helpers/pos-fixtures.js';

const PASSWORD = 'store-switch-super-password';
const IP = '10.85.0.1';

describe.skipIf(!hasDb)('one login and the store switcher (СК2)', () => {
  let app: FastifyInstance;
  let a: TestStore;
  let b: TestStore;
  let loose: TestStore;
  let otherA: TestStore;
  let otherB: TestStore;
  let superToken = '';
  const groups: number[] = [];
  const run = String(Date.now()).slice(-6);

  const superCall = (method: 'GET' | 'POST', path: string, payload?: unknown) =>
    app.inject({
      method,
      url: `/api/pos/super${path}`,
      headers: { 'x-pos-super-token': superToken, 'x-real-ip': IP },
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  const ownerLogin = async (store: TestStore, slug: string = store.slug) => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/pos/auth/owner/login',
      payload: { login: store.ownerLogin, password: store.ownerPassword, store_slug: slug },
    });
    expect(res.statusCode).toBe(200);
    return res.json();
  };
  const me = (token: string, headers: Record<string, string> = {}) =>
    app.inject({ method: 'GET', url: '/api/pos/me', headers: { authorization: `Bearer ${token}`, ...headers } });
  const switchTo = (token: string, storeId: unknown, headers: Record<string, string> = {}) =>
    app.inject({
      method: 'POST',
      url: '/api/pos/auth/switch',
      headers: { authorization: `Bearer ${token}`, ...headers },
      payload: { store_id: storeId } as object,
    });
  const makeGroup = async (name: string, members: TestStore[]) => {
    const res = await superCall('POST', '/store-groups', {
      name,
      members: members.map((s) => ({ store_id: s.storeId })),
      source_store_id: members[0].storeId,
      reason: 'власник попросив один вхід',
    });
    expect(res.statusCode).toBe(201);
    groups.push(res.json().id);
    return res.json() as { id: number; person: { id: number } };
  };

  let group: { id: number; person: { id: number } };

  beforeAll(async () => {
    process.env.POS_SUPER_PASSWORD = PASSWORD;
    await applyPosMigrations();
    app = await buildPosTestApp();
    a = await createTestStore('sk2_a');
    b = await createTestStore('sk2_b');
    loose = await createTestStore('sk2_loose');
    otherA = await createTestStore('sk2_oa');
    otherB = await createTestStore('sk2_ob');
    const login = await app.inject({
      method: 'POST',
      url: '/api/pos/super/login',
      headers: { 'x-real-ip': IP },
      payload: { password: PASSWORD },
    });
    superToken = login.json().token;
    group = await makeGroup(`Мережа ${run}`, [a, b]);
    await makeGroup(`Інша ${run}`, [otherA, otherB]);
  }, 120000);

  beforeEach(() => {
    launches.count = 0;
  });

  afterAll(async () => {
    await app?.close();
    for (const id of groups) await dropTestStoreGroup(id);
    for (const s of [a, b, loose, otherA, otherB]) await dropTestStore(s?.storeId);
    await pool.query(`DELETE FROM pos_super_audit WHERE ip LIKE '10.85.%'`);
    await pool.query(`DELETE FROM pos_super_login_attempts WHERE ip LIKE '10.85.%'`);
    delete process.env.POS_SUPER_PASSWORD;
    await pool.end();
  });

  it('names the group’s stores in the login and /me answer of the group’s owner only', async () => {
    const login = await ownerLogin(a);
    expect(login.store_group).toEqual({
      id: group.id,
      name: `Мережа ${run}`,
      stores: [a, b].map((s) => ({ id: s.storeId, name: `Test store ${s.slug}`, slug: s.slug, vertical: 'clothing' })),
    });
    expect((await me(login.token)).json().store_group).toEqual(login.store_group);
    // A seller, and the owner of a store outside any group, get none.
    expect((await me(a.sellerToken)).json().store_group).toBeNull();
    expect((await me(loose.ownerToken)).json().store_group).toBeNull();
  });

  it('moves the session to another store of the group and back, keeping its end', async () => {
    const login = await ownerLogin(a);
    const there = await switchTo(login.token, b.storeId);
    expect(there.statusCode).toBe(200);
    const intoB = there.json();
    expect(intoB.store.id).toBe(b.storeId);
    expect(intoB.staff.id).toBe(b.ownerId);
    expect(intoB.token).not.toBe(login.token);
    // Switching never extends a session without a password.
    expect(intoB.expires_at).toBe(login.expires_at);
    expect(intoB.store_group.stores.map((s: { id: number }) => s.id)).toEqual([a.storeId, b.storeId]);
    // One browser, one token: the old one is dead.
    expect((await me(login.token)).statusCode).toBe(401);
    const person = await pool.query(`SELECT last_store_id FROM pos_people WHERE id = $1`, [group.person.id]);
    expect(Number(person.rows[0].last_store_id)).toBe(b.storeId);

    const back = await switchTo(intoB.token, a.storeId);
    expect(back.statusCode).toBe(200);
    expect(back.json().store.id).toBe(a.storeId);
    expect(back.json().expires_at).toBe(login.expires_at);
    expect((await me(back.json().token)).json().store.id).toBe(a.storeId);
    // A switch is not a client launch; the two logins and the /me were.
    expect(launches.count).toBe(1 + 1);
  });

  it('answers the same session for the store it is already in', async () => {
    const login = await ownerLogin(a);
    const same = await switchTo(login.token, a.storeId);
    expect(same.statusCode).toBe(200);
    expect(same.json().token).toBe(login.token);
    expect((await me(login.token)).statusCode).toBe(200);
  });

  it('refuses a store outside the group the same way it refuses one that does not exist', async () => {
    const login = await ownerLogin(a);
    for (const target of [loose.storeId, otherA.storeId, 999_999_999]) {
      const res = await switchTo(login.token, target);
      expect(res.statusCode).toBe(404);
      expect(res.json().error).toBe('Магазин не знайдено');
    }
    // Nothing moved.
    expect((await me(login.token)).json().store.id).toBe(a.storeId);
  });

  it('refuses a store where the owner’s row is off, and a person switched off', async () => {
    const login = await ownerLogin(a);
    await pool.query(`UPDATE pos_staff SET is_active = FALSE WHERE id = $1`, [b.ownerId]);
    try {
      expect((await switchTo(login.token, b.storeId)).statusCode).toBe(404);
    } finally {
      await pool.query(`UPDATE pos_staff SET is_active = TRUE WHERE id = $1`, [b.ownerId]);
    }
    await pool.query(`UPDATE pos_people SET is_active = FALSE WHERE id = $1`, [group.person.id]);
    try {
      // A person switched off has no session at all any more (СК5): not
      // another store, and not this one either.
      expect((await switchTo(login.token, b.storeId)).statusCode).toBe(401);
      expect((await me(login.token)).statusCode).toBe(401);
    } finally {
      await pool.query(`UPDATE pos_people SET is_active = TRUE WHERE id = $1`, [group.person.id]);
    }
  });

  it('refuses a seller, the desktop till, a bad store and a token another tab already gave up', async () => {
    const seller = await switchTo(a.sellerToken, b.storeId);
    expect(seller.statusCode).toBe(403);

    const login = await ownerLogin(a);
    const till = await switchTo(login.token, b.storeId, { 'x-pos-device-id': 'till-1' });
    expect(till.statusCode).toBe(409);
    expect(till.json().code).toBe('switch_on_till');

    for (const bad of [null, 'b', 0, -3, 1.5]) {
      expect((await switchTo(login.token, bad)).statusCode).toBe(400);
    }

    // Two tabs switch with one token at once: the first wins, the second finds no session.
    const [first, second] = await Promise.all([switchTo(login.token, b.storeId), switchTo(login.token, b.storeId)]);
    expect([first.statusCode, second.statusCode].sort()).toEqual([200, 401]);
  });

  it('keeps a support visit in the store it was opened for', async () => {
    const visit = await superCall('POST', `/stores/${a.storeId}/staff/${a.ownerId}/support-session`, {
      reason: 'власник попросив допомогти',
    });
    expect(visit.statusCode).toBe(201);
    const token = visit.json().auth.token;
    expect(visit.json().auth.store_group).toBeNull();
    const res = await switchTo(token, b.storeId);
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('support_forbidden');
  });

  describe('X-POS-Store', () => {
    it('refuses a tab that started with another store, on a read and on a write', async () => {
      const login = await ownerLogin(a);
      expect((await me(login.token, { 'x-pos-store': String(a.storeId) })).statusCode).toBe(200);

      const read = await me(login.token, { 'x-pos-store': String(b.storeId) });
      expect(read.statusCode).toBe(409);
      expect(read.json()).toMatchObject({ code: 'store_switched' });

      const before = await pool.query(`SELECT count(*)::int AS n FROM pos_customers WHERE store_id = $1`, [a.storeId]);
      const write = await app.inject({
        method: 'POST',
        url: '/api/pos/customers',
        headers: { authorization: `Bearer ${login.token}`, 'x-pos-store': String(b.storeId) },
        payload: { name: 'Чужа вкладка', phone: '+380671112233' },
      });
      expect(write.statusCode).toBe(409);
      const after = await pool.query(`SELECT count(*)::int AS n FROM pos_customers WHERE store_id = $1`, [a.storeId]);
      expect(after.rows[0].n).toBe(before.rows[0].n);

      // A tab that sends nothing — an older client, the desktop — is not judged.
      expect((await me(login.token)).statusCode).toBe(200);
      // The switch itself is refused to a tab of another store.
      expect((await switchTo(login.token, b.storeId, { 'x-pos-store': String(b.storeId) })).statusCode).toBe(409);
    });

    it('lets any tab sign the device out, and the login ignores it', async () => {
      const login = await ownerLogin(a);
      const out = await app.inject({
        method: 'POST',
        url: '/api/pos/auth/logout',
        headers: { authorization: `Bearer ${login.token}`, 'x-pos-store': String(b.storeId) },
      });
      expect(out.statusCode).toBe(200);
      expect((await me(login.token)).statusCode).toBe(401);

      const again = await app.inject({
        method: 'POST',
        url: '/api/pos/auth/owner/login',
        headers: { 'x-pos-store': String(b.storeId) },
        payload: { login: a.ownerLogin, password: a.ownerPassword, store_slug: a.slug },
      });
      expect(again.statusCode).toBe(200);
    });
  });
});
