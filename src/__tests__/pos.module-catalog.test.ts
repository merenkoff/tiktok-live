// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.module-catalog.test.ts — the module catalog, the registry
// of releases and connecting a module to a store with a tick
// (TechDocs/POS_SUPER_ADMIN_V2.md, СА3-А; migration 120).
//
// The catalog is one table for the whole deployment, and this file shares its
// database with every other suite: it touches the seeded cards only through
// releases of its own (version 90.x.x, removed afterwards) and makes its own
// card (`zz-cat-…`) for everything else.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { updateFiscalSettings } from '../pos/fiscal/settings.service.js';
import { compareVersions, kindOfModule, versionFromUrl } from '../pos/module-catalog.service.js';
import { MODULE_REQUIRES } from '../pos/core/modules.js';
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
const own = (id: string, version: string) => `https://the-live.shop/api/modules/${id}/${version}/remote-entry.js`;
const jsd = (id: string, version: string) => `https://cdn.jsdelivr.net/gh/o/r@module-${id}-v${version}/${id}/remote-entry.js`;

describe('reading a release address (pure)', () => {
  it('finds the version of THIS module in both kinds of address', () => {
    expect(versionFromUrl('tables', own('tables', '2.9.3'))).toBe('2.9.3');
    expect(versionFromUrl('tables', jsd('tables', '2.10.0'))).toBe('2.10.0');
    expect(versionFromUrl('tables', 'https://the-live.shop/api/modules/t/tok.en/tables/2.9.3/remote-entry.js')).toBe('2.9.3');
  });

  it('takes no version from another module’s address, a pre-release or a development address', () => {
    expect(versionFromUrl('pass', own('tables', '2.9.3'))).toBeNull();
    expect(versionFromUrl('tables', jsd('tables', '2.9.3-beta.1'))).toBeNull();
    expect(versionFromUrl('tables', 'http://localhost:5009/remote-entry.js')).toBeNull();
    // `vertical-cafe` must not read `cafe`'s — or a longer id's — release as its own.
    expect(versionFromUrl('cafe', jsd('vertical-cafe', '2.9.3'))).toBeNull();
  });

  it('compares versions as numbers and sorts a module by its id’s prefix', () => {
    expect(compareVersions('2.10.0', '2.9.3')).toBeGreaterThan(0);
    expect(compareVersions('2.9.3', '2.9.3')).toBe(0);
    expect(compareVersions('1.99.99', '2.0.0')).toBeLessThan(0);
    expect([kindOfModule('vertical-cafe'), kindOfModule('fiscal-checkbox'), kindOfModule('tables')]).toEqual(['vertical', 'fiscal', 'feature']);
  });
});

describe.skipIf(!hasDb)('module catalog routes', () => {
  let app: FastifyInstance;
  let cafe: TestStore;
  let shop: TestStore;
  let token = '';
  const OWN_ID = `zz-cat-${Date.now().toString(36)}`;
  const headers = () => ({ 'x-pos-super-token': token });
  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) =>
    app.inject({ method, url: `/api/pos/super${url}`, headers: headers(), ...(payload === undefined ? {} : { payload: payload as object }) });
  const moduleOf = async (id: string) =>
    ((await call('GET', '/modules')).json().modules as Array<Record<string, any>>).find((m) => m.id === id);
  /** Register 90.x.x for a seeded module and make it current — this file's own release. */
  const release = async (id: string, version: string, url = own(id, version)) => {
    const res = await call('POST', `/modules/${id}/releases`, { url });
    expect([200, 201], res.body).toContain(res.statusCode);
    const made = await call('POST', `/modules/${id}/current`, { release_id: res.json().release.id });
    expect(made.statusCode, made.body).toBe(200);
    return res.json().release as { id: number; version: string; url: string };
  };
  const remotesOf = async (storeId: number) =>
    (await pool.query(`SELECT module_remotes FROM pos_stores WHERE id = $1`, [storeId])).rows[0].module_remotes as Record<string, any>;
  const halls = async (storeId: number) =>
    (await pool.query(`SELECT name FROM pos_halls WHERE store_id = $1`, [storeId])).rows.map((r) => r.name as string);
  const before = new Map<string, number | null>();
  /** The seeded cards this file registers a 90.x release for. */
  const TOUCHED = ['tables', 'debts', 'pass', 'fiscal-cashalot', 'fiscal-checkbox', 'vertical-flowers'];

  beforeAll(async () => {
    process.env.POS_SUPER_PASSWORD = PASSWORD;
    await applyPosMigrations();
    app = await buildPosTestApp();
    cafe = await createTestStore('rcatcafe');
    shop = await createTestStore('rcatshop');
    await pool.query(`UPDATE pos_stores SET vertical = 'cafe' WHERE id = $1`, [cafe.storeId]);
    const login = await app.inject({ method: 'POST', url: '/api/pos/super/login', payload: { password: PASSWORD } });
    token = login.json().token;
    const rows = await pool.query(`SELECT id, current_release_id FROM pos_module_catalog`);
    for (const row of rows.rows) before.set(row.id, row.current_release_id === null ? null : Number(row.current_release_id));
  }, 120000);

  afterAll(async () => {
    // Give the seeded cards this file touched back the release they pointed at,
    // and take this file's releases away — only those: another suite
    // (`pos.super.kitchens`) holds its own on other cards at the same time.
    for (const id of TOUCHED) {
      await pool.query(`UPDATE pos_module_catalog SET current_release_id = $2 WHERE id = $1`, [id, before.get(id) ?? null]);
    }
    await pool.query(`DELETE FROM pos_module_catalog WHERE id = $1`, [OWN_ID]);
    await pool.query(
      `DELETE FROM pos_module_releases WHERE (version LIKE '90.%' AND module_id = ANY($2::text[])) OR module_id = $1`,
      [OWN_ID, TOUCHED]
    );
    await app?.close();
    await dropTestStore(cafe?.storeId);
    await dropTestStore(shop?.storeId);
    delete process.env.POS_SUPER_PASSWORD;
    await pool.end();
  });


  it('is the super admin’s alone', async () => {
    for (const h of [{}, auth(cafe.ownerToken), auth(cafe.sellerToken)]) {
      expect((await app.inject({ method: 'GET', url: '/api/pos/super/modules', headers: h })).statusCode).toBe(401);
      expect(
        (await app.inject({ method: 'POST', url: '/api/pos/super/modules/tables/current', headers: h, payload: { release_id: 1 } })).statusCode
      ).toBe(401);
    }
  });

  it('lists the seeded modules with what each is for and what it needs', async () => {
    const list = (await call('GET', '/modules')).json();
    const byId = new Map((list.modules as Array<Record<string, any>>).map((m) => [m.id, m]));
    for (const id of ['vertical-cafe', 'vertical-flowers', 'vertical-grocery', 'tables', 'pass', 'remote-kitchen', 'debts', 'stocktake', 'tiktok-live', 'fiscal-checkbox', 'fiscal-cashalot']) {
      expect(byId.has(id), id).toBe(true);
    }
    expect(byId.get('tables')).toMatchObject({ title: 'Столи', route_path: '/tables', kind: 'feature', verticals: ['cafe'], requires: [], is_active: true });
    expect(byId.get('tables')!.nav).toEqual([{ label: 'Столи', location: 'cashier-primary', order: 60, icon: 'Table', match: '/tables' }]);
    expect(byId.get('vertical-flowers')).toMatchObject({ kind: 'vertical', verticals: ['flowers'] });
    expect(byId.get('fiscal-cashalot')).toMatchObject({ kind: 'fiscal', verticals: [] });
    // What the catalog shows the operator is what the server enforces — for
    // every module it lists. One that came after the seed (`online-pay`, ОП4-Б)
    // is listed by its first release, its card's dependencies held by
    // `pos.module-presentation.test.ts`.
    for (const [id, needs] of Object.entries(MODULE_REQUIRES)) {
      if (byId.has(id)) expect(byId.get(id)!.requires).toEqual([...needs]);
    }
    expect(byId.get('pass')!.requires).toEqual(['tables']);
    expect(Array.isArray(list.unlisted)).toBe(true);
  });

  describe('a card of one’s own', () => {
    const card = {
      id: OWN_ID,
      title: 'Бронювання',
      route_path: '/booking',
      nav: [{ label: 'Бронь', location: 'cashier-primary', order: 63, icon: 'Calendar', match: '/booking' }],
      icon: 'Calendar',
      verticals: ['cafe'],
      description: '  Столи на вечір.  ',
    };

    it('refuses a card that the stores’ map would not accept, in words', async () => {
      const cases: Array<[Record<string, unknown>, RegExp]> = [
        [{ ...card, id: 'stock' }, /не id вбудованого/],
        [{ ...card, id: 'Bad Id' }, /Id модуля/],
        [{ ...card, route_path: 'booking' }, /сторінка — як \/tables/],
        [{ ...card, nav: [] }, /від 1 до 8 пунктів/],
        [{ ...card, title: 'x'.repeat(81) }, /до 80 символів/],
        [{ ...card, icon: '<svg>' }, /Іконка/],
        [{ ...card, verticals: ['pharmacy'] }, /Невідомий тип бізнесу «pharmacy»/],
        [{ ...card, description: 'x'.repeat(501) }, /до 500 символів/],
        [{ ...card, sort_order: 1.5 }, /ціле число/],
      ];
      for (const [body, words] of cases) {
        const res = await call('POST', '/modules', body);
        expect(res.statusCode, JSON.stringify(body).slice(0, 80)).toBe(400);
        expect(res.json().error).toMatch(words);
      }
      expect(await moduleOf(OWN_ID)).toBeUndefined();
    });

    it('is created, edited field by field, and cannot be made twice', async () => {
      const created = await call('POST', '/modules', card);
      expect(created.statusCode, created.body).toBe(201);
      expect(created.json()).toMatchObject({
        id: OWN_ID,
        title: 'Бронювання',
        kind: 'feature',
        verticals: ['cafe'],
        requires: [],
        description: 'Столи на вечір.',
        current: null,
        releases: [],
        stores: 0,
        behind: 0,
        is_active: true,
      });
      expect((await call('POST', '/modules', card)).statusCode).toBe(409);

      const edited = await call('PATCH', `/modules/${OWN_ID}`, { title: 'Бронь столів', verticals: [], is_active: false });
      expect(edited.statusCode, edited.body).toBe(200);
      // What the patch did not name stays.
      expect(edited.json()).toMatchObject({ title: 'Бронь столів', verticals: [], is_active: false, route_path: '/booking', icon: 'Calendar', description: 'Столи на вечір.' });
      expect((await call('PATCH', `/modules/${OWN_ID}`, { route_path: '/Bad Path' })).statusCode).toBe(400);
      expect((await moduleOf(OWN_ID))!.route_path).toBe('/booking');
      expect((await call('PATCH', '/modules/zz-no-such-module', { title: 'X' })).statusCode).toBe(404);
      await call('PATCH', `/modules/${OWN_ID}`, { is_active: true, verticals: ['cafe'] });
    });

    it('registers a release without making it current, and a second address for one version is refused', async () => {
      const first = await call('POST', `/modules/${OWN_ID}/releases`, { url: jsd(OWN_ID, '1.0.0'), min_host_platform: 24, key_id: 'abcdef0123456789', built_at: '2026-11-29T10:00:00.000Z' });
      expect(first.statusCode, first.body).toBe(201);
      expect(first.json().release).toMatchObject({ version: '1.0.0', source: 'manual', min_host_platform: 24, key_id: 'abcdef0123456789', built_at: '2026-11-29T10:00:00.000Z' });
      // Registered — and nothing else: the operator chooses the current release.
      expect(first.json().module.current).toBeNull();

      const again = await call('POST', `/modules/${OWN_ID}/releases`, { url: jsd(OWN_ID, '1.0.0') });
      expect(again.statusCode).toBe(200);
      expect(again.json().status).toBe('already');
      // …and a re-registration that names nothing keeps what the first one said.
      expect(again.json().release.min_host_platform).toBe(24);

      const moved = await call('POST', `/modules/${OWN_ID}/releases`, { url: own(OWN_ID, '1.0.0') });
      expect(moved.statusCode).toBe(409);
      expect(moved.json().error).toMatch(/уже зареєстрована за іншою адресою/);

      const cases: Array<[Record<string, unknown>, RegExp]> = [
        [{}, /Вставте адресу/],
        [{ url: 'http://evil.example.com/remote-entry.js' }, /https:\/\//],
        [{ url: own('tables', '2.9.3') }, /не видно версії модуля/],
        [{ url: jsd(OWN_ID, '1.1.0'), version: '1.2.0' }, /називає версію 1\.1\.0, а вказано 1\.2\.0/],
        [{ url: 'https://cdn.example.com/x/remote-entry.js', version: 'new' }, /три числа через крапку/],
      ];
      for (const [body, words] of cases) {
        const res = await call('POST', `/modules/${OWN_ID}/releases`, body);
        expect(res.statusCode, JSON.stringify(body)).toBe(400);
        expect(res.json().error).toMatch(words);
      }
      // An address that names no version takes the one typed beside it.
      const typed = await call('POST', `/modules/${OWN_ID}/releases`, { url: 'https://cdn.example.com/x/remote-entry.js', version: '1.10.0' });
      expect(typed.statusCode, typed.body).toBe(201);
      expect((await call('POST', '/modules/zz-no-such-module/releases', { url: jsd('zz-no-such-module', '1.0.0') })).statusCode).toBe(404);

      // Newest first — 1.10.0 is newer than 1.0.0.
      expect((await moduleOf(OWN_ID))!.releases.map((r: { version: string }) => r.version)).toEqual(['1.10.0', '1.0.0']);
    });

    it('makes a release current only when it is this module’s', async () => {
      const mine = (await moduleOf(OWN_ID))!.releases as Array<{ id: number; version: string }>;
      const foreign = await release('debts', '90.0.1');
      expect((await call('POST', `/modules/${OWN_ID}/current`, { release_id: foreign.id })).statusCode).toBe(404);
      expect((await call('POST', `/modules/${OWN_ID}/current`, { release_id: 'latest' })).statusCode).toBe(400);
      const set = await call('POST', `/modules/${OWN_ID}/current`, { release_id: mine.find((r) => r.version === '1.0.0')!.id });
      expect(set.statusCode).toBe(200);
      expect(set.json().current).toMatchObject({ version: '1.0.0', url: jsd(OWN_ID, '1.0.0') });
    });
  });

  describe('connecting with a tick — PATCH /super/stores/:id { connect }', () => {
    const connect = (storeId: number, body: Record<string, unknown>) => call('PATCH', `/stores/${storeId}`, body);

    it('composes the entry from the card and its current release, and gives «Столи» one hall, once', async () => {
      await release('tables', '90.1.0');
      expect(await halls(cafe.storeId)).toEqual([]);
      const res = await connect(cafe.storeId, { connect: ['tables'] });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().module_remotes.tables).toEqual({
        url: own('tables', '90.1.0'),
        title: 'Столи',
        routePath: '/tables',
        icon: 'Table',
        nav: [{ label: 'Столи', location: 'cashier-primary', order: 60, icon: 'Table', match: '/tables' }],
      });
      expect(await halls(cafe.storeId)).toEqual(['Зала']);

      // Disconnected and ticked again: the same hall, not a second one.
      await connect(cafe.storeId, { module_remotes: {} });
      expect(await remotesOf(cafe.storeId)).toEqual({});
      await connect(cafe.storeId, { connect: ['tables'] });
      expect(await halls(cafe.storeId)).toEqual(['Зала']);
    });

    it('gives the hall to «Столи» typed in by hand too', async () => {
      const temp = await createTestStore('rcathand');
      try {
        await pool.query(`UPDATE pos_stores SET vertical = 'cafe' WHERE id = $1`, [temp.storeId]);
        const entry = { url: jsd('tables', '2.8.0'), title: 'Столи', routePath: '/tables', nav: [{ label: 'Столи', location: 'cashier-primary', order: 60 }] };
        expect((await connect(temp.storeId, { module_remotes: { tables: entry } })).statusCode).toBe(200);
        expect(await halls(temp.storeId)).toEqual(['Зала']);
      } finally {
        await dropTestStore(temp.storeId);
      }
    });

    it('keeps what the store already runs, and takes a tick together with a typed map', async () => {
      await release('debts', '90.0.1');
      const kept = await remotesOf(cafe.storeId);
      const res = await connect(cafe.storeId, { connect: ['debts', 'debts'] });
      expect(res.statusCode, res.body).toBe(200);
      expect(Object.keys(res.json().module_remotes).sort()).toEqual(['debts', 'tables']);
      expect(res.json().module_remotes.tables).toEqual(kept.tables);

      // One body: the map as the operator left it (a module taken out), and a tick on top.
      const both = await connect(cafe.storeId, { module_remotes: { tables: kept.tables }, connect: ['debts'] });
      expect(Object.keys(both.json().module_remotes).sort()).toEqual(['debts', 'tables']);
      const only = await connect(cafe.storeId, { module_remotes: { tables: kept.tables } });
      expect(Object.keys(only.json().module_remotes)).toEqual(['tables']);
    });

    it('ticked again, a module moves to the current release', async () => {
      await release('tables', '90.2.0');
      const res = await connect(cafe.storeId, { connect: ['tables'] });
      expect(res.json().module_remotes.tables.url).toBe(own('tables', '90.2.0'));
      const row = await moduleOf('tables');
      expect(row!.current.version).toBe('90.2.0');
      expect(row!.stores).toBeGreaterThanOrEqual(1);
    });

    it('counts the stores that run a module and those behind its current release', async () => {
      const temp = await createTestStore('rcatold');
      try {
        await pool.query(`UPDATE pos_stores SET vertical = 'cafe', module_remotes = $2::jsonb WHERE id = $1`, [
          temp.storeId,
          JSON.stringify({ [OWN_ID]: { url: jsd(OWN_ID, '0.9.0'), title: 'Бронь', routePath: '/booking', nav: [{ label: 'Бронь', location: 'cashier-primary', order: 63 }] } }),
        ]);
        expect(await moduleOf(OWN_ID)).toMatchObject({ stores: 1, behind: 1 });
        await connect(temp.storeId, { connect: [OWN_ID] });
        expect(await moduleOf(OWN_ID)).toMatchObject({ stores: 1, behind: 0 });
        expect((await remotesOf(temp.storeId))[OWN_ID].url).toBe(jsd(OWN_ID, '1.0.0'));
      } finally {
        await dropTestStore(temp.storeId);
      }
    });

    it('says why a module cannot be connected, in the operator’s words — and writes nothing', async () => {
      await release('pass', '90.0.1');
      await release('fiscal-cashalot', '90.0.1');
      await release('fiscal-checkbox', '90.0.1');
      await release('vertical-flowers', '90.0.1');
      await call('PATCH', `/modules/${OWN_ID}`, { is_active: false });
      await updateFiscalSettings(shop.storeId, { provider: 'checkbox' });
      const beforeShop = await remotesOf(shop.storeId);

      const cases: Array<[number, unknown, RegExp]> = [
        [shop.storeId, ['zz-no-such-module'], /Модуля «zz-no-such-module» немає в каталозі/],
        [shop.storeId, ['tables'], /Модуль «Столи» — для типу «Кафе», а магазин — «Одяг»/],
        [shop.storeId, ['vertical-flowers'], /для типу «Квіти», а магазин — «Одяг»/],
        [shop.storeId, ['fiscal-cashalot'], /налаштовано ПРРО Checkbox, а модуль «Фіскалізація \(Cashalot\)» — для Cashalot/],
        [shop.storeId, ['fiscal-checkbox', 'fiscal-cashalot'], /ПРРО Checkbox|вже є/],
        [cafe.storeId, [OWN_ID], /Модуль «Бронь столів» вимкнено в каталозі/],
        [cafe.storeId, ['remote-kitchen'], /немає поточного релізу|потрібен модуль «Кафе»/],
        [cafe.storeId, 'tables', /connect — список id модулів/],
        [cafe.storeId, [1], /connect — список id модулів/],
      ];
      for (const [storeId, ids, words] of cases) {
        const res = await connect(storeId, { connect: ids, name: 'ignored' });
        expect(res.statusCode, JSON.stringify(ids)).toBe(400);
        expect(res.json().error).toMatch(words);
      }
      expect(await remotesOf(shop.storeId)).toEqual(beforeShop);
      await call('PATCH', `/modules/${OWN_ID}`, { is_active: true });
    });

    it('wants the module a module works on, and takes both in one save', async () => {
      const temp = await createTestStore('rcatdep');
      try {
        await pool.query(`UPDATE pos_stores SET vertical = 'cafe' WHERE id = $1`, [temp.storeId]);
        const alone = await connect(temp.storeId, { connect: ['pass'] });
        expect(alone.statusCode).toBe(400);
        expect(alone.json().error).toMatch(/Модулю «Роздача» потрібен модуль «Столи» — підключіть і його/);
        const together = await connect(temp.storeId, { connect: ['pass', 'tables'] });
        expect(together.statusCode, together.body).toBe(200);
        expect(Object.keys(together.json().module_remotes).sort()).toEqual(['pass', 'tables']);
        expect(await halls(temp.storeId)).toEqual(['Зала']);
      } finally {
        await dropTestStore(temp.storeId);
      }
    });

    it('connects the one ПРРО module that matches the store’s provider, and never a second', async () => {
      const ok = await connect(shop.storeId, { connect: ['fiscal-checkbox'] });
      expect(ok.statusCode, ok.body).toBe(200);
      expect(ok.json().module_remotes['fiscal-checkbox'].url).toBe(own('fiscal-checkbox', '90.0.1'));
      await updateFiscalSettings(shop.storeId, { provider: null });
      const second = await connect(shop.storeId, { connect: ['fiscal-cashalot'] });
      expect(second.statusCode).toBe(400);
      expect(second.json().error).toMatch(/вже є «Фіскалізація \(Checkbox\)» — спершу відключіть його/);
    });

    it('a body without ticks is the request it always was', async () => {
      const res = await connect(shop.storeId, { connect: [], status: 'live' });
      expect(res.statusCode).toBe(200);
      expect(Object.keys(res.json().module_remotes)).toEqual(['fiscal-checkbox']);
    });
  });
});
