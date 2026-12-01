// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.devices.test.ts — the registry of tills
// (TechDocs/POS_SUPER_ADMIN_V2.md, СА6): a till says its versions, a desktop
// that cannot is still noted by its header, and the operator reads which tills
// do not load a module their store runs.
//
// The catalog of modules is one table for every suite, so this file brings a
// module of its own (`zz-dev-…`) and removes it afterwards.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import {
  DEVICE_KEEP_DAYS,
  DeviceHelloError,
  MAX_DEVICES_PER_STORE,
  SILENT_TILL_MAX_PLATFORM,
  parseHello,
  pruneDevices,
  setDeviceTrackingForTests,
} from '../pos/devices.service.js';
import { registerRelease } from '../pos/module-catalog.service.js';
import {
  blockedModules,
  compareVersions,
  deviceAttention,
  fleetOf,
  newestOf,
  plural,
  type DeviceFacts,
  type StoreModuleNeed,
  type SuperDevice,
} from '../pos/super-devices.service.js';
import {
  applyPosMigrations,
  auth,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  hasDb,
  type TestStore,
} from './helpers/pos-fixtures.js';

const good = (over: Record<string, unknown> = {}) => ({
  device_key: 'till-0001-aaaa',
  shell: 'cashier',
  app_version: '2.11.0',
  platform_version: 26,
  api_version: 2,
  os: 'windows',
  ...over,
});

const NOW = Date.parse('2026-12-01T10:00:00Z');
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();
const facts = (over: Partial<DeviceFacts> = {}): DeviceFacts => ({
  id: 1,
  store_id: 7,
  shell: 'cashier',
  os: 'windows',
  app_version: '2.11.0',
  platform_version: 26,
  api_version: 2,
  reported_at: daysAgo(0),
  first_seen_at: daysAgo(40),
  last_seen_at: daysAgo(0),
  last_staff: 'Оля',
  ...over,
});
const need = (title: string, needs: number, version = '3.0.0'): StoreModuleNeed => ({
  module_id: title.toLowerCase(),
  title,
  version,
  needs,
});

describe('what a till says about itself (pure)', () => {
  it('keeps a good hello and reads the api version from a header-like string', () => {
    expect(parseHello(good({ api_version: '2', app_version: ' 2.11.0 ' }))).toEqual({
      device_key: 'till-0001-aaaa',
      shell: 'cashier',
      app_version: '2.11.0',
      platform_version: 26,
      api_version: 2,
      os: 'windows',
    });
    expect(parseHello(good({ shell: 'tablet', os: 'ios', app_version: '2.11.0-rc.1' })).shell).toBe('tablet');
    // The longest version it takes fits the column it is written to.
    const longest = '1234.1234.123456-abcdefghijklmno';
    expect(longest).toHaveLength(32);
    expect(parseHello(good({ app_version: longest })).app_version).toBe(longest);
  });

  it('an operating system it does not know is «other», an api version it cannot read is unknown', () => {
    expect(parseHello(good({ os: 'BeOS', api_version: 'two' }))).toMatchObject({ os: 'other', api_version: null });
  });

  it('refuses the whole hello for one bad field, in words', () => {
    for (const bad of [
      { device_key: 'short' },
      { device_key: 'has spaces in it' },
      { shell: 'web' },
      { shell: undefined },
      { app_version: '2.11' },
      { app_version: 'latest' },
      // 33 characters: would not fit `pos_devices.app_version` — a 400, never a 500.
      { app_version: '1234.1234.123456-abcdefghijklmnop' },
      { platform_version: 0 },
      { platform_version: '26.5' },
      { platform_version: null },
    ]) {
      expect(() => parseHello(good(bad)), JSON.stringify(bad)).toThrow(DeviceHelloError);
    }
    expect(() => parseHello(null)).toThrow(DeviceHelloError);
  });
});

describe('which modules a till does not load (pure)', () => {
  it('a till that said its platform is judged by it', () => {
    const modules = [need('Столи', 25), need('Роздача', 27)];
    expect(blockedModules({ shell: 'cashier', platform_version: 26 }, modules).map((m) => m.title)).toEqual(['Роздача']);
    expect(blockedModules({ shell: 'tablet', platform_version: 27 }, modules)).toEqual([]);
  });

  it('a desktop that never reported is on the last silent platform at most — nothing is claimed below it', () => {
    const modules = [need('Столи', SILENT_TILL_MAX_PLATFORM), need('Нове', SILENT_TILL_MAX_PLATFORM + 1)];
    expect(blockedModules({ shell: 'cashier', platform_version: null }, modules).map((m) => m.title)).toEqual(['Нове']);
  });

  it('compares versions by number, not by letter', () => {
    expect(compareVersions('2.10.0', '2.9.3')).toBeGreaterThan(0);
    expect(compareVersions('2.9.3', '2.9.3')).toBe(0);
    expect(compareVersions('2.9.3-rc.1', '2.9.3')).toBe(0);
    expect(compareVersions('1.99.99', '2.0.0')).toBeLessThan(0);
  });

  it('names the newest program of each kind, and who is behind, silent or away', () => {
    const { devices, newest } = fleetOf(
      [
        facts({ id: 1 }),
        facts({ id: 2, app_version: '2.10.5', platform_version: 25 }),
        facts({ id: 3, app_version: null, platform_version: null, reported_at: null, last_seen_at: daysAgo(31) }),
        facts({ id: 4, shell: 'tablet', app_version: '2.10.5', platform_version: 25, os: 'android' }),
      ],
      new Map([[7, [need('Нове', 26)]]]),
      NOW
    );
    expect(newest).toEqual({
      cashier: { app_version: '2.11.0', platform_version: 26 },
      tablet: { app_version: '2.10.5', platform_version: 25 },
    });
    expect(devices.map((d) => [d.id, d.state, d.active, d.blocked.length])).toEqual([
      [1, 'current', true, 0],
      [2, 'behind', true, 1],
      [3, 'silent', false, 1],
      // The only tablet is the newest tablet — and still does not load the module.
      [4, 'current', true, 1],
    ]);
  });

  it('on one program, the tablet with the higher platform is the newest — whichever comes first', () => {
    const older = { shell: 'tablet' as const, app_version: '2.10.0', platform_version: 25 };
    const reloaded = { ...older, platform_version: 26 };
    const top = { app_version: '2.10.0', platform_version: 26 };
    expect(newestOf([older, reloaded]).tablet).toEqual(top);
    expect(newestOf([reloaded, older]).tablet).toEqual(top);
  });

  it('agrees a number with its noun the Ukrainian way', () => {
    const word = (n: number) => plural(n, 'каса', 'каси', 'кас');
    expect([1, 2, 5, 11, 12, 14, 21, 22, 25, 101, 111, 112].map(word)).toEqual([
      'каса', 'каси', 'кас', 'кас', 'кас', 'кас', 'каса', 'каси', 'кас', 'каса', 'кас', 'кас',
    ]);
  });

  it('writes the overview’s sentence per store, leaving out tills not seen for a month', () => {
    const device = (over: Partial<SuperDevice>): SuperDevice => ({ ...facts(), active: true, state: 'behind', blocked: [], ...over });
    const lines = deviceAttention([
      device({ store_id: 1, blocked: [need('Столи', 26)] }),
      device({ store_id: 2, id: 2, blocked: [need('Столи', 26)] }),
      device({ store_id: 2, id: 3, blocked: [need('Столи', 26), need('Роздача', 26)] }),
      device({ store_id: 3, id: 4, active: false, blocked: [need('Столи', 26)] }),
      device({ store_id: 4, id: 5 }),
    ]);
    expect([...lines.keys()]).toEqual([1, 2]);
    expect(lines.get(1)).toBe('1 каса не завантажує «Столи» — потрібно оновити програму на касі');
    expect(lines.get(2)).toBe('2 каси не завантажують «Столи», «Роздача» — потрібно оновити програму на касах');
  });

  it('names a tablet apart from a desktop till, with its own cure, and agrees 21 the Ukrainian way', () => {
    const device = (over: Partial<SuperDevice>): SuperDevice => ({ ...facts(), active: true, state: 'behind', blocked: [need('Столи', 26)], ...over });
    const lines = deviceAttention([
      device({ store_id: 1, shell: 'tablet' }),
      device({ store_id: 2, id: 2 }),
      device({ store_id: 2, id: 3, shell: 'tablet' }),
      device({ store_id: 2, id: 4, shell: 'tablet' }),
      ...Array.from({ length: 21 }, (_, i) => device({ store_id: 3, id: 10 + i })),
    ]);
    expect(lines.get(1)).toBe('1 планшет не завантажує «Столи» — потрібно перезапустити застосунок на планшеті');
    expect(lines.get(2)).toBe(
      '1 каса і 2 планшети не завантажують «Столи» — потрібно оновити програму на касі й перезапустити застосунок на планшетах'
    );
    expect(lines.get(3)).toBe('21 каса не завантажує «Столи» — потрібно оновити програму на касах');
  });
});

describe.skipIf(!hasDb)('the registry of tills', () => {
  const PASSWORD = 'correct-horse-battery-staple';
  const ID = `zz-dev-${Date.now().toString(36)}`;
  const TITLE = 'Проба Пристроїв';
  const IP = '203.0.113.126';
  const url = (version: string) => `https://the-live.shop/api/modules/${ID}/${version}/remote-entry.js`;

  let app: FastifyInstance;
  let store: TestStore;
  let other: TestStore;
  let token = '';

  const hello = (who: string, payload: unknown, extra: Record<string, string> = {}) =>
    app.inject({ method: 'POST', url: '/api/pos/devices/hello', headers: { ...auth(who), ...extra }, payload: payload as object });
  const superGet = (path: string) =>
    app.inject({ method: 'GET', url: `/api/pos/super${path}`, headers: { 'x-pos-super-token': token, 'x-real-ip': IP } });
  const rowsOf = async (storeId: number) =>
    (await pool.query(`SELECT * FROM pos_devices WHERE store_id = $1 ORDER BY id`, [storeId])).rows;
  const fleetOfStore = async (storeId: number): Promise<SuperDevice[]> =>
    ((await superGet('/devices')).json().devices as SuperDevice[]).filter((d) => d.store_id === storeId);
  const until = async (check: () => Promise<boolean>) => {
    for (let i = 0; i < 50; i += 1) {
      if (await check()) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('the background write never landed');
  };

  beforeAll(async () => {
    process.env.POS_SUPER_PASSWORD = PASSWORD;
    await applyPosMigrations();
    app = await buildPosTestApp();
    store = await createTestStore('dev_a');
    other = await createTestStore('dev_b');
    const login = await app.inject({
      method: 'POST',
      url: '/api/pos/super/login',
      headers: { 'x-real-ip': IP },
      payload: { password: PASSWORD },
    });
    token = login.json().token;
    // The store runs one module from a release that needs a platform no silent till can have.
    await registerRelease({ moduleId: ID, url: url('93.0.1'), source: 'manual', minHostPlatform: SILENT_TILL_MAX_PLATFORM + 1 });
    await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [
      store.storeId,
      JSON.stringify({
        [ID]: { url: url('93.0.1'), title: TITLE, routePath: '/zz-dev', nav: [{ label: 'Проба', location: 'cashier-primary', order: 90 }] },
      }),
    ]);
    // The other store points at the same release by a bare address — the form
    // that overrides a module the app ships, whose till keeps its own copy when
    // it cannot load the override. Nothing goes missing there.
    await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [
      other.storeId,
      JSON.stringify({ [ID]: url('93.0.1') }),
    ]);
  }, 120000);

  afterAll(async () => {
    setDeviceTrackingForTests(false);
    await pool.query(`DELETE FROM pos_module_releases WHERE module_id = $1`, [ID]);
    await pool.query(`DELETE FROM pos_super_audit WHERE ip = $1`, [IP]);
    await pool.query(`DELETE FROM pos_super_login_attempts WHERE ip = $1`, [IP]);
    await app?.close();
    for (const s of [store, other]) await dropTestStore(s?.storeId);
    delete process.env.POS_SUPER_PASSWORD;
    await pool.end();
  });

  it('a till says its versions; saying them again changes the same row', async () => {
    const first = await hello(store.sellerToken, good({ device_key: 'desk-reported-01', app_version: '9100.0.1', platform_version: SILENT_TILL_MAX_PLATFORM }));
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json()).toEqual({ ok: true });
    let rows = await rowsOf(store.storeId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      device_key: 'desk-reported-01',
      shell: 'cashier',
      app_version: '9100.0.1',
      platform_version: SILENT_TILL_MAX_PLATFORM,
      api_version: 2,
      os: 'windows',
      last_staff_id: String(store.sellerId),
    });
    expect(rows[0].reported_at).not.toBeNull();

    // The owner signs in on the same till after an update.
    const again = await hello(store.ownerToken, good({ device_key: 'desk-reported-01', app_version: '9100.0.2', platform_version: SILENT_TILL_MAX_PLATFORM }));
    expect(again.statusCode).toBe(200);
    rows = await rowsOf(store.storeId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ app_version: '9100.0.2', last_staff_id: String(store.ownerId) });
  });

  it('refuses a hello it cannot read and one with no session; another store’s till is another row', async () => {
    const bad = await hello(store.sellerToken, good({ shell: 'web' }));
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toContain('Оболонка');
    const anonymous = await app.inject({ method: 'POST', url: '/api/pos/devices/hello', payload: good() });
    expect(anonymous.statusCode).toBe(401);
    expect(await rowsOf(store.storeId)).toHaveLength(1);

    // The same computer signed in at another shop is that shop's till too.
    expect((await hello(other.sellerToken, good({ device_key: 'desk-reported-01', app_version: '9100.0.2' }))).statusCode).toBe(200);
    expect(await rowsOf(other.storeId)).toHaveLength(1);
    expect(await rowsOf(store.storeId)).toHaveLength(1);
  });

  it('a desktop that cannot say anything is noted by its header — once in a while, and without versions', async () => {
    setDeviceTrackingForTests(true);
    const me = () =>
      app.inject({
        method: 'GET',
        url: '/api/pos/me',
        headers: { ...auth(store.sellerToken), 'x-pos-device-id': 'desk-silent-0001', 'x-pos-api-version': '2' },
      });
    expect((await me()).statusCode).toBe(200);
    const silent = async () => (await rowsOf(store.storeId)).find((r) => r.device_key === 'desk-silent-0001');
    await until(async () => Boolean(await silent()));
    expect(await silent()).toMatchObject({
      shell: 'cashier',
      app_version: null,
      platform_version: null,
      reported_at: null,
      api_version: 2,
      last_staff_id: String(store.sellerId),
    });

    // The next request of the same till writes nothing: the row keeps the time it is given here.
    await pool.query(`UPDATE pos_devices SET last_seen_at = NOW() - INTERVAL '3 days' WHERE device_key = 'desk-silent-0001'`);
    expect((await me()).statusCode).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(new Date((await silent())!.last_seen_at).getTime()).toBeLessThan(Date.now() - 2 * 86_400_000);

    // A request with no device id, or a junk one, notes nothing.
    await app.inject({ method: 'GET', url: '/api/pos/me', headers: { ...auth(store.sellerToken), 'x-pos-device-id': 'no' } });
    await app.inject({ method: 'GET', url: '/api/pos/me', headers: auth(store.sellerToken) });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await rowsOf(store.storeId)).toHaveLength(2);

    // Seeing a till that HAS reported does not forget what it said.
    setDeviceTrackingForTests(true);
    await app.inject({
      method: 'GET',
      url: '/api/pos/me',
      headers: { ...auth(store.sellerToken), 'x-pos-device-id': 'desk-reported-01' },
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    const reported = (await rowsOf(store.storeId)).find((r) => r.device_key === 'desk-reported-01');
    expect(reported).toMatchObject({ app_version: '9100.0.2', shell: 'cashier' });
    expect(reported!.reported_at).not.toBeNull();
    setDeviceTrackingForTests(false);
  });

  it('the operator reads the tills with what each does not load — and nobody else does', async () => {
    // A tablet on a program new enough for the module.
    await hello(store.sellerToken, good({ device_key: 'tablet-new-0001', shell: 'tablet', os: 'android', app_version: '9100.0.3', platform_version: SILENT_TILL_MAX_PLATFORM + 1 }));

    expect((await app.inject({ method: 'GET', url: '/api/pos/super/devices' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/pos/super/devices', headers: auth(store.ownerToken) })).statusCode).toBe(401);

    const res = await superGet('/devices');
    expect(res.statusCode, res.body).toBe(200);
    const fleet = res.json();
    expect(fleet.silent_max_platform).toBe(SILENT_TILL_MAX_PLATFORM);
    expect(fleet.stores.find((s: { id: number }) => s.id === store.storeId)).toMatchObject({ slug: store.slug, status: 'live' });
    expect(fleet.newest.tablet.app_version).toBe('9100.0.3');

    const mine = await fleetOfStore(store.storeId);
    const by = (key: string) => mine.find((d) => (d as unknown as { device_key?: string }).device_key === key);
    // The key of a till never leaves: it is what a till proves itself to the ПРРО with.
    expect(by('desk-reported-01')).toBeUndefined();
    const reported = mine.find((d) => d.app_version === '9100.0.2')!;
    const silent = mine.find((d) => d.app_version === null)!;
    const tablet = mine.find((d) => d.shell === 'tablet')!;
    // The seller's request was the last one seen from that till.
    expect(reported).toMatchObject({ shell: 'cashier', state: 'current', active: true, last_staff: 'Test Seller' });
    expect(reported.blocked).toEqual([{ module_id: ID, title: TITLE, version: '93.0.1', needs: SILENT_TILL_MAX_PLATFORM + 1 }]);
    // Last seen three days ago, never reported — and certainly without the module.
    expect(silent).toMatchObject({ state: 'silent', active: true, reported_at: null });
    expect(silent.blocked).toHaveLength(1);
    expect(tablet).toMatchObject({ state: 'current', os: 'android', blocked: [] });

    // The other store's override is never «missing», even on a till below it.
    await hello(other.sellerToken, good({ device_key: 'desk-old-other-01', app_version: '9100.0.1', platform_version: SILENT_TILL_MAX_PLATFORM }));
    const others = await fleetOfStore(other.storeId);
    expect(others.some((d) => d.platform_version === SILENT_TILL_MAX_PLATFORM)).toBe(true);
    expect(others.every((d) => d.blocked.length === 0)).toBe(true);
  });

  it('the store’s card lists them, and «Огляд» says the store has tills to update', async () => {
    const card = (await superGet(`/stores/${store.storeId}`)).json();
    expect(card.devices).toHaveLength(3);
    expect(card.devices.every((d: SuperDevice) => d.store_id === store.storeId)).toBe(true);
    // The card reads only its store, and judges each till exactly as «Пристрої» does.
    const fleet = await fleetOfStore(store.storeId);
    const judged = (list: SuperDevice[]) =>
      list.map((d) => [d.id, d.state, d.active, d.blocked.map((m) => m.module_id)]).sort((a, b) => Number(a[0]) - Number(b[0]));
    expect(judged(card.devices)).toEqual(judged(fleet));

    const overview = (await superGet('/overview')).json();
    const line = overview.attention.find((a: { store_id: number; kind: string }) => a.store_id === store.storeId && a.kind === 'devices');
    expect(line).toMatchObject({
      tone: 'warn',
      text: `2 каси не завантажують «${TITLE}» — потрібно оновити програму на касах`,
    });
    expect(overview.attention.some((a: { store_id: number; kind: string }) => a.store_id === other.storeId && a.kind === 'devices')).toBe(false);
  });

  it('a registry that cannot be read leaves «Огляд» and the store’s card standing', async () => {
    const query = pool.query.bind(pool) as (...args: unknown[]) => Promise<unknown>;
    const spy = vi.spyOn(pool, 'query').mockImplementation(((text: unknown, ...rest: unknown[]) =>
      typeof text === 'string' && text.includes('pos_devices')
        ? Promise.reject(new Error('registry down'))
        : query(text, ...rest)) as typeof pool.query);
    try {
      const overview = await superGet('/overview');
      expect(overview.statusCode, overview.body).toBe(200);
      expect(overview.json().attention.some((a: { kind: string }) => a.kind === 'devices')).toBe(false);
      const card = await superGet(`/stores/${store.storeId}`);
      expect(card.statusCode, card.body).toBe(200);
      expect(card.json().devices).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it('a store session reads nothing of it', async () => {
    for (const path of ['/api/pos/me', '/api/pos/store']) {
      const res = await app.inject({ method: 'GET', url: path, headers: auth(store.ownerToken) });
      expect(res.statusCode).toBe(200);
      expect(res.body).not.toContain('9100.0.2');
      expect(res.body).not.toContain('desk-reported-01');
    }
  });

  it('keeps at most the cap per store, the tills seen last; a till nobody saw for half a year goes', async () => {
    await pool.query(
      `INSERT INTO pos_devices (store_id, device_key, shell, last_seen_at)
       SELECT $1, 'filler-' || lpad(g::text, 6, '0'), 'cashier', NOW() - (g || ' hours')::interval
         FROM generate_series(1, $2) g`,
      [other.storeId, MAX_DEVICES_PER_STORE]
    );
    // Two over the cap already (the filler plus the two tills from before); a new till pushes the three oldest out.
    expect((await hello(other.sellerToken, good({ device_key: 'desk-newcomer-01' }))).statusCode).toBe(200);
    const keys = (await rowsOf(other.storeId)).map((r) => String(r.device_key));
    expect(keys).toHaveLength(MAX_DEVICES_PER_STORE);
    expect(keys).toContain('desk-newcomer-01');
    expect(keys).not.toContain(`filler-${String(MAX_DEVICES_PER_STORE).padStart(6, '0')}`);

    await pool.query(
      `UPDATE pos_devices SET last_seen_at = NOW() - make_interval(days => $2) WHERE store_id = $1 AND device_key = 'filler-000001'`,
      [other.storeId, DEVICE_KEEP_DAYS + 1]
    );
    await pool.query(
      `UPDATE pos_devices SET last_seen_at = NOW() - make_interval(days => $2) WHERE store_id = $1 AND device_key = 'filler-000002'`,
      [other.storeId, DEVICE_KEEP_DAYS - 1]
    );
    expect(await pruneDevices()).toBeGreaterThanOrEqual(1);
    const left = (await rowsOf(other.storeId)).map((r) => String(r.device_key));
    expect(left).not.toContain('filler-000001');
    expect(left).toContain('filler-000002');
  });
});
