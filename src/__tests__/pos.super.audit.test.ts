// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.super.audit.test.ts — the super admin's journal, the lock
// on its door and the owner's new password (TechDocs/POS_SUPER_ADMIN_V2.md, СА5).
//
// The journal and the login counter are tables every suite shares, so this
// file makes all its requests from one address of its own and reads only the
// rows that carry it.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { diffStates, NOT_JOURNALLED, redact, setFailedLoginCeilingForTests, SUPER_AUDIT, type AuditRow } from '../pos/super-audit.js';
import { attemptSuperLogin, forgetSuperLoginAttempts, pruneSuperLoginAttempts } from '../pos/super-login.js';
import {
  applyPosMigrations,
  auth,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  hasDb,
  type TestStore,
} from './helpers/pos-fixtures.js';

const PASSWORD = 'correct-horse-battery-staple';
const octet = () => 1 + Math.floor(Math.random() * 250);
const IP = `10.77.${octet()}.${octet()}`;
const MODULE = `zz-aud-${Date.now().toString(36)}`;
const url = (version: string) => `https://the-live.shop/api/modules/${MODULE}/${version}/remote-entry.js`;

describe('the pure halves', () => {
  it('blots out a secret by the name of its key, at any depth — and leaves a module called «pass» readable', () => {
    expect(
      redact({
        name: 'Шабля',
        owner_password: 'hunter2hunter2',
        nested: { api_key: 'k', token: 't', list: [{ pin: '1234', title: 'ok' }] },
        module_remotes: { pass: { url: 'https://x/remote-entry.js' } },
        key_id: 'abcdef',
      })
    ).toEqual({
      name: 'Шабля',
      owner_password: '•••',
      nested: { api_key: '•••', token: '•••', list: [{ pin: '•••', title: 'ok' }] },
      module_remotes: { pass: { url: 'https://x/remote-entry.js' } },
      key_id: '•••',
    });
  });

  it('reads the difference of two states field by field; an absent field is null on that side', () => {
    expect(
      diffStates(
        { status: 'live', note: null, 'remote:tables': 'a', 'enabled:stock': true, same: 1 },
        { status: 'paused', note: 'Ремонт', 'remote:pass': 'b', same: 1 }
      )
    ).toEqual([
      { field: 'enabled:stock', from: true, to: null },
      { field: 'note', from: null, to: 'Ремонт' },
      { field: 'remote:pass', from: null, to: 'b' },
      { field: 'remote:tables', from: 'a', to: null },
      { field: 'status', from: 'live', to: 'paused' },
    ]);
    expect(diffStates({ a: 'x'.repeat(400) }, { a: 'y' })[0].from).toHaveLength(301);
  });
});

describe.skipIf(!hasDb)('the super admin’s journal', () => {
  let app: FastifyInstance;
  let cafe: TestStore;
  let kitchen: TestStore;
  let token = '';
  let session = '';
  const created: number[] = [];

  const headers = () => ({ 'x-pos-super-token': token, 'x-real-ip': IP });
  const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH', path: string, payload?: unknown, extra: Record<string, string> = headers()) =>
    app.inject({ method, url: `/api/pos/super${path}`, headers: extra, ...(payload === undefined ? {} : { payload: payload as object }) });
  /** This file's rows, newest first. */
  const rows = async (action?: string): Promise<AuditRow[]> =>
    (
      await pool.query(
        `SELECT * FROM pos_super_audit WHERE ip = $1 ${action ? 'AND action = $2' : ''} ORDER BY id DESC`,
        action ? [IP, action] : [IP]
      )
    ).rows as AuditRow[];
  const last = async (action: string): Promise<AuditRow> => (await rows(action))[0];
  const fieldsOf = (row: AuditRow) => Object.fromEntries(row.changes.map((c) => [c.field, [c.from, c.to]]));

  beforeAll(async () => {
    process.env.POS_SUPER_PASSWORD = PASSWORD;
    await applyPosMigrations();
    app = await buildPosTestApp();
    cafe = await createTestStore('aud_cafe');
    kitchen = await createTestStore('aud_kitchen');
    await pool.query(`UPDATE pos_stores SET vertical = 'cafe' WHERE id = ANY($1::bigint[])`, [[cafe.storeId, kitchen.storeId]]);
    const login = await app.inject({ method: 'POST', url: '/api/pos/super/login', headers: { 'x-real-ip': IP }, payload: { password: PASSWORD } });
    token = login.json().token;
    session = (await last('login.ok')).session ?? '';
  }, 120000);

  afterAll(async () => {
    await pool.query(`DELETE FROM pos_super_audit WHERE ip LIKE '10.77.%' OR ip = $1`, [IP]);
    await pool.query(`DELETE FROM pos_super_login_attempts WHERE ip LIKE '10.77.%'`);
    await pool.query(`DELETE FROM pos_module_releases WHERE module_id = $1`, [MODULE]);
    await pool.query(`DELETE FROM pos_module_catalog WHERE id = $1`, [MODULE]);
    await app?.close();
    for (const id of [cafe?.storeId, kitchen?.storeId, ...created]) await dropTestStore(id);
    delete process.env.POS_SUPER_PASSWORD;
    await pool.end();
  });

  it('knows every super route that writes — and names no route that does not exist', async () => {
    const sweep = Fastify({ logger: false });
    const writes = new Set<string>();
    sweep.addHook('onRoute', (route) => {
      for (const method of Array.isArray(route.method) ? route.method : [route.method]) {
        if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') continue;
        if (route.url.startsWith('/api/pos/super/')) writes.add(`${method} ${route.url.slice('/api/pos'.length)}`);
      }
    });
    const { registerPosPlugin } = await import('../pos/pos.plugin.js');
    await registerPosPlugin(sweep);
    await sweep.ready();
    await sweep.close();

    const known = new Set([...Object.keys(SUPER_AUDIT), ...NOT_JOURNALLED]);
    expect([...writes].filter((route) => !known.has(route)).sort(), 'a super route that writes and is not journalled').toEqual([]);
    expect([...known].filter((route) => !writes.has(route)).sort(), 'the journal names a route that is not registered').toEqual([]);
  });

  it('is the super admin’s alone, and the login that opened it is its first row', async () => {
    for (const h of [{}, auth(cafe.ownerToken), auth(cafe.sellerToken)]) {
      expect((await app.inject({ method: 'GET', url: '/api/pos/super/audit', headers: h })).statusCode).toBe(401);
    }
    expect(session).toMatch(/^[0-9a-f]{12}$/);
    const opened = await last('login.ok');
    expect(opened).toMatchObject({ action: 'login.ok', ip: IP, store_ids: [], module_id: null, changes: [] });
  });

  it('writes what an act CHANGED — field, was, became — with the store, the address and the login it belongs to', async () => {
    const res = await call('PATCH', `/stores/${cafe.storeId}`, {
      status: 'paused',
      note: 'Ремонт до грудня',
      enabled_modules: ['returns', 'stock'],
    });
    expect(res.statusCode).toBe(200);

    const row = await last('store.update');
    expect(row).toMatchObject({ action: 'store.update', store_ids: [cafe.storeId], module_id: null, ip: IP, session, reason: null });
    const fields = fieldsOf(row);
    expect(fields.status).toEqual(['live', 'paused']);
    expect(fields.note).toEqual([null, 'Ремонт до грудня']);
    // A fresh store runs every bundled module; the request kept two of them.
    const switched = Object.keys(fields).filter((f) => f.startsWith('enabled:'));
    expect(switched.length).toBeGreaterThan(0);
    for (const f of switched) expect(fields[f]).toEqual([true, null]);
    // What the request named but did not change is not a change.
    expect(fields).not.toHaveProperty('enabled:returns');
    expect(fields).not.toHaveProperty('enabled:stock');
    expect(fields).not.toHaveProperty('vertical');
    expect(row.details).toMatchObject({ params: { id: String(cafe.storeId) }, body: { status: 'paused' } });
  });

  it('leaves no row for an act that was refused, and reads nothing for a caller without a token', async () => {
    const before = (await rows()).length;
    expect((await call('PATCH', `/stores/${cafe.storeId}`, { status: 'archived' })).statusCode).toBe(400);
    expect((await call('PATCH', `/stores/${cafe.storeId}`, { note: 'x' }, { 'x-real-ip': IP })).statusCode).toBe(401);
    expect((await call('PATCH', `/stores/${cafe.storeId}`, { note: 'x' }, { ...auth(cafe.ownerToken), 'x-real-ip': IP })).statusCode).toBe(401);
    expect((await call('PATCH', '/stores/999999999', { note: 'x' })).statusCode).toBe(404);
    expect((await rows()).length).toBe(before);
    // A read is never an act.
    await call('GET', '/stores');
    await call('GET', '/audit');
    expect((await rows()).length).toBe(before);
  });

  it('opens a store without ever writing its owner’s password down', async () => {
    const slug = `aud-new-${Date.now().toString(36)}`;
    const res = await call('POST', '/stores', {
      name: 'Нова кав’ярня',
      slug,
      template_store_id: null,
      owner_login: `${slug}@test.local`,
      owner_password: 'Таємний-Пароль-42',
    });
    expect(res.statusCode).toBe(201);
    const id = res.json().id as number;
    created.push(id);

    const row = await last('store.create');
    expect(row.store_ids).toEqual([id]);
    expect(fieldsOf(row).slug).toEqual([null, slug]);
    expect(fieldsOf(row).status).toEqual([null, 'onboarding']);
    expect(row.details).toMatchObject({ body: { slug, owner_password: '•••' } });
    expect(JSON.stringify(row)).not.toContain('Таємний-Пароль-42');
  });

  describe('an owner’s new password', () => {
    const reset = (staffId: number, body: Record<string, unknown>, storeId = cafe.storeId) =>
      call('POST', `/stores/${storeId}/staff/${staffId}/password`, body);
    const ownerLogin = (password: string) =>
      app.inject({ method: 'POST', url: '/api/pos/auth/owner/login', payload: { login: cafe.ownerLogin, password } });

    it('wants a reason and a real password, and is for an owner of that store only', async () => {
      const before = (await rows('store.owner_password')).length;
      expect((await reset(cafe.ownerId, { password: 'Новий-Пароль-2026' })).json().error).toMatch(/причину/);
      expect((await reset(cafe.ownerId, { password: 'Новий-Пароль-2026', reason: ' ' })).statusCode).toBe(400);
      expect((await reset(cafe.ownerId, { password: 'short', reason: 'Забула пароль' })).json().error).toMatch(/щонайменше 10/);
      // A seller signs in by PIN; another store's owner is not this store's.
      expect((await reset(cafe.sellerId, { password: 'Новий-Пароль-2026', reason: 'Забула пароль' })).statusCode).toBe(404);
      expect((await reset(kitchen.ownerId, { password: 'Новий-Пароль-2026', reason: 'Забула пароль' })).statusCode).toBe(404);
      expect((await reset(cafe.ownerId, { password: 'x' }, 0)).statusCode).toBe(400);
      for (const h of [{}, auth(cafe.ownerToken)]) {
        const res = await app.inject({
          method: 'POST',
          url: `/api/pos/super/stores/${cafe.storeId}/staff/${cafe.ownerId}/password`,
          headers: h,
          payload: { password: 'Новий-Пароль-2026', reason: 'x'.repeat(5) },
        });
        expect(res.statusCode).toBe(401);
      }
      expect((await rows('store.owner_password')).length).toBe(before);
      expect((await ownerLogin(cafe.ownerPassword)).statusCode).toBe(200);
    });

    it('replaces the password, ends that owner’s sessions and journals the act without the password', async () => {
      // A session the owner has open somewhere.
      const open = (await ownerLogin(cafe.ownerPassword)).json().token as string;
      expect((await app.inject({ method: 'GET', url: '/api/pos/me', headers: auth(open) })).statusCode).toBe(200);

      const res = await reset(cafe.ownerId, { password: 'Новий-Пароль-2026', reason: 'Олена забула пароль, дзвонила з її номера' });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body).toMatchObject({ staff_id: cafe.ownerId, login: cafe.ownerLogin });
      expect(body.sessions_ended).toBeGreaterThanOrEqual(1);
      expect(JSON.stringify(body)).not.toContain('Новий-Пароль-2026');

      expect((await ownerLogin(cafe.ownerPassword)).statusCode).toBe(401);
      expect((await ownerLogin('Новий-Пароль-2026')).statusCode).toBe(200);
      expect((await app.inject({ method: 'GET', url: '/api/pos/me', headers: auth(open) })).statusCode).toBe(401);
      // The seller's session is not the owner's.
      expect((await app.inject({ method: 'GET', url: '/api/pos/me', headers: auth(cafe.sellerToken) })).statusCode).toBe(200);

      const row = await last('store.owner_password');
      expect(row).toMatchObject({ store_ids: [cafe.storeId], reason: 'Олена забула пароль, дзвонила з її номера', session });
      expect(row.details).toMatchObject({ staff_id: cafe.ownerId, login: cafe.ownerLogin, body: { password: '•••' } });
      expect(JSON.stringify(row)).not.toContain('Новий-Пароль-2026');
    });
  });

  it('names the module and every store a bulk act moved — from what moved, not from what was asked', async () => {
    const entry = (address: string) => ({ url: address, title: 'Аудит', routePath: '/zz-aud', nav: [{ label: 'Аудит', location: 'cashier-primary', order: 90 }] });
    for (const store of [cafe, kitchen]) {
      await pool.query(`UPDATE pos_stores SET module_remotes = module_remotes || $2::jsonb WHERE id = $1`, [
        store.storeId,
        JSON.stringify({ [MODULE]: entry(url('93.0.1')) }),
      ]);
    }
    // Both are asked for; one is pinned and stays.
    expect((await call('PUT', `/stores/${kitchen.storeId}/pins/${MODULE}`, { reason: 'каса на 2.6' })).statusCode).toBe(200);
    const pinned = await last('store.pin');
    expect(pinned).toMatchObject({ store_ids: [kitchen.storeId], module_id: MODULE, reason: 'каса на 2.6' });
    expect(fieldsOf(pinned)[`pin:${MODULE}`]).toEqual([null, 'каса на 2.6']);

    const res = await call('POST', '/module-remotes/repoint', { module_id: MODULE, url: url('93.0.2'), store_ids: [cafe.storeId, kitchen.storeId] });
    expect(res.statusCode).toBe(200);
    const row = await last('module.repoint');
    expect(row).toMatchObject({ module_id: MODULE, store_ids: [cafe.storeId] });
    expect(fieldsOf(row)).toEqual({ [`store:${cafe.storeId}`]: [url('93.0.1'), url('93.0.2')] });

    expect((await call('DELETE', `/stores/${kitchen.storeId}/pins/${MODULE}`)).statusCode).toBe(200);
    expect(fieldsOf(await last('store.unpin'))[`pin:${MODULE}`]).toEqual(['каса на 2.6', null]);
  });

  it('journals a route of another file too: a kitchen link carries both of its stores', async () => {
    const res = await call('POST', '/remote-kitchen/links', {
      cafe_store_id: cafe.storeId,
      kitchen_store_id: kitchen.storeId,
      kitchen_title: 'Кухня аудиту',
      transit_minutes: 12,
    });
    expect(res.statusCode).toBe(201);
    const linkId = res.json().id as number;
    const made = await last('kitchen.link');
    expect(made.store_ids).toEqual([cafe.storeId, kitchen.storeId].sort((a, b) => a - b));
    expect(fieldsOf(made)).toMatchObject({ status: [null, 'active'], kitchen_title: [null, 'Кухня аудиту'], transit_minutes: [null, 12] });

    expect((await call('PATCH', `/remote-kitchen/links/${linkId}`, { status: 'paused' })).statusCode).toBe(200);
    const paused = await last('kitchen.link_update');
    expect(paused.store_ids).toEqual([cafe.storeId, kitchen.storeId].sort((a, b) => a - b));
    expect(fieldsOf(paused)).toEqual({ status: ['active', 'paused'] });
  });

  it('reads back newest first, by store, by module and by section, a page at a time', async () => {
    const page = async (query: string) => (await call('GET', `/audit${query}`)).json() as { items: AuditRow[]; total: number };

    const ofStore = await page(`?store_id=${cafe.storeId}&limit=200`);
    expect(ofStore.total).toBe(ofStore.items.length);
    expect(ofStore.items.every((r) => r.store_ids.includes(cafe.storeId))).toBe(true);
    expect(ofStore.items.map((r) => r.id)).toEqual([...ofStore.items.map((r) => r.id)].sort((a, b) => b - a));
    expect(new Set(ofStore.items.map((r) => r.action))).toEqual(
      new Set(['store.update', 'store.owner_password', 'module.repoint', 'kitchen.link', 'kitchen.link_update'])
    );
    // The kitchen's history holds the acts that named it — the pin, the link — and not the cafe's own.
    const ofKitchen = await page(`?store_id=${kitchen.storeId}&limit=200`);
    expect(new Set(ofKitchen.items.map((r) => r.action))).toEqual(new Set(['store.pin', 'store.unpin', 'kitchen.link', 'kitchen.link_update']));

    const ofModule = await page(`?module_id=${MODULE}`);
    expect(ofModule.items.map((r) => r.action)).toEqual(['store.unpin', 'module.repoint', 'store.pin']);

    const kitchens = await page(`?group=kitchen&store_id=${cafe.storeId}`);
    expect(kitchens.items.map((r) => r.action)).toEqual(['kitchen.link_update', 'kitchen.link']);

    const first = await page(`?store_id=${cafe.storeId}&limit=2`);
    const second = await page(`?store_id=${cafe.storeId}&limit=2&offset=2`);
    expect(first.items).toHaveLength(2);
    expect(first.total).toBe(ofStore.total);
    expect(second.items[0].id).toBeLessThan(first.items[1].id);
    // A filter the journal does not know is no filter, never an error.
    expect((await call('GET', '/audit?group=everything&module_id=Bad Id&store_id=x')).statusCode).toBe(200);
  });

  it('never shows the journal to the store it speaks of', async () => {
    for (const path of ['/api/pos/me', '/api/pos/store']) {
      const res = await app.inject({ method: 'GET', url: path, headers: auth(cafe.sellerToken) });
      expect(res.body).not.toContain('Ремонт до грудня');
      expect(res.body).not.toContain('Олена забула пароль');
    }
  });

  describe('the lock on the door', () => {
    const from = `10.77.${octet()}.${octet()}`;
    const attempt = (password: string, ip = from) =>
      app.inject({ method: 'POST', url: '/api/pos/super/login', headers: { 'x-real-ip': ip }, payload: { password } });
    const journal = async (ip = from) =>
      (await pool.query(`SELECT action, details FROM pos_super_audit WHERE ip = $1 ORDER BY id`, [ip])).rows as Array<{
        action: string;
        details: { locked_until?: string } | null;
      }>;

    it('counts wrong passwords per address in the database, closes the door on the fifth and journals each', async () => {
      for (let i = 0; i < 4; i += 1) expect((await attempt('nope')).statusCode).toBe(401);
      // Still open: four misses are free.
      expect((await pool.query(`SELECT failed_count, locked_until FROM pos_super_login_attempts WHERE ip = $1`, [from])).rows).toEqual([
        { failed_count: 4, locked_until: null },
      ]);
      expect((await attempt('nope')).statusCode).toBe(401);
      const closed = await attempt(PASSWORD);
      expect(closed.statusCode).toBe(429);
      expect(Number(closed.headers['retry-after'])).toBeGreaterThan(0);
      expect(Number(closed.headers['retry-after'])).toBeLessThanOrEqual(60);
      expect(closed.json().retry_after_seconds).toBeGreaterThan(0);

      const written = await journal();
      expect(written.map((r) => r.action)).toEqual(['login.failed', 'login.failed', 'login.failed', 'login.failed', 'login.locked']);
      expect(written[4].details?.locked_until).toMatch(/^\d{4}-/);
      // Knocking on a closed door writes nothing — a flood cannot fill the journal.
      await attempt('nope');
      await attempt('nope');
      expect(await journal()).toHaveLength(5);

      // Another address has its own count, and the journal says how many were turned away today.
      const other = `10.77.${octet()}.${octet()}`;
      expect((await attempt(PASSWORD, other)).statusCode).toBe(200);
      const summary = (await call('GET', '/audit?group=login')).json();
      expect(summary.failed_logins.count).toBeGreaterThanOrEqual(5);
      expect(summary.failed_logins.addresses).toBeGreaterThanOrEqual(1);
    });

    it('a right password clears the count; the ladder grows with each miss after the lock and forgets after a quiet day', async () => {
      const ip = `10.77.${octet()}.${octet()}`;
      // The real clock: the table is pruned on it, and a row dated long ago would be swept by a neighbour's miss.
      const t0 = new Date();
      const at = (minutes: number) => new Date(t0.getTime() + minutes * 60_000);
      const miss = (when: Date) => attemptSuperLogin(ip, () => false, when);
      try {
        await miss(at(0));
        await miss(at(0));
        expect(await attemptSuperLogin(ip, () => true, at(0))).toEqual({ ok: true });
        expect((await pool.query(`SELECT 1 FROM pos_super_login_attempts WHERE ip = $1`, [ip])).rows).toEqual([]);

        for (let i = 0; i < 4; i += 1) expect(await miss(at(1))).toEqual({ ok: false, reason: 'wrong', lockedUntil: null });
        expect(await miss(at(1))).toEqual({ ok: false, reason: 'wrong', lockedUntil: at(2) });
        // Closed: the password is not even looked at.
        let looked = false;
        const closed = await attemptSuperLogin(
          ip,
          () => {
            looked = true;
            return true;
          },
          at(1.5)
        );
        expect(closed).toEqual({ ok: false, reason: 'locked', lockedUntil: at(2) });
        expect(looked).toBe(false);
        // The next miss after the minute costs five, then fifteen.
        expect(await miss(at(3))).toEqual({ ok: false, reason: 'wrong', lockedUntil: at(8) });
        expect(await miss(at(9))).toEqual({ ok: false, reason: 'wrong', lockedUntil: at(24) });
        // A day of quiet and the count starts again.
        expect(await miss(at(24 * 60 + 30))).toEqual({ ok: false, reason: 'wrong', lockedUntil: null });
        expect((await pool.query(`SELECT failed_count FROM pos_super_login_attempts WHERE ip = $1`, [ip])).rows[0].failed_count).toBe(1);
      } finally {
        await forgetSuperLoginAttempts(ip);
      }
    });

    it('keeps a caller with no token from filling the tables: stale addresses are pruned, journalled misses have a ceiling', async () => {
      const [stale, held, fresh, flood] = [0, 1, 2, 3].map(() => `10.77.${octet()}.${octet()}`);
      try {
        await pool.query(
          `INSERT INTO pos_super_login_attempts (ip, failed_count, locked_until, last_failed_at) VALUES
             ($1, 3, NULL, NOW() - INTERVAL '2 days'),
             ($2, 9, NOW() + INTERVAL '10 minutes', NOW() - INTERVAL '2 days'),
             ($3, 2, NULL, NOW() - INTERVAL '1 hour')
           ON CONFLICT (ip) DO NOTHING`,
          [stale, held, fresh]
        );
        // The cap is far above what the shared test database holds, so only the day-old rule acts here.
        await pruneSuperLoginAttempts(new Date(), 1_000_000);
        const left = (await pool.query(`SELECT ip FROM pos_super_login_attempts WHERE ip = ANY($1)`, [[stale, held, fresh]])).rows.map((r) => r.ip);
        expect(left.sort()).toEqual([held, fresh].sort());

        // Past the hourly ceiling a wrong password is still refused and still counted — it just leaves no row.
        setFailedLoginCeilingForTests(0);
        expect((await attempt('nope', flood)).statusCode).toBe(401);
        expect(await journal(flood)).toEqual([]);
        expect((await pool.query(`SELECT failed_count FROM pos_super_login_attempts WHERE ip = $1`, [flood])).rows[0].failed_count).toBe(1);
        setFailedLoginCeilingForTests(null);
        expect((await attempt('nope', flood)).statusCode).toBe(401);
        expect((await journal(flood)).map((r) => r.action)).toEqual(['login.failed']);
      } finally {
        setFailedLoginCeilingForTests(null);
        for (const ip of [stale, held, fresh, flood]) await forgetSuperLoginAttempts(ip);
        await pool.query(`DELETE FROM pos_super_audit WHERE ip = $1`, [flood]);
      }
    });

    it('counts a burst from one address one by one', async () => {
      const ip = `10.77.${octet()}.${octet()}`;
      try {
        const now = new Date();
        const results = await Promise.all(Array.from({ length: 8 }, () => attemptSuperLogin(ip, () => false, now)));
        // Five were judged — the fifth closed the door — and three met it closed.
        expect(results.filter((r) => !r.ok && r.reason === 'wrong')).toHaveLength(5);
        expect(results.filter((r) => !r.ok && r.reason === 'locked')).toHaveLength(3);
      } finally {
        await forgetSuperLoginAttempts(ip);
      }
    });
  });
});
