// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.store-group-summary.test.ts — the consolidated «Сьогодні»
// of a store group (TechDocs/POS_STORE_GROUPS.md, СК3): `GET
// /store-group/summary` sums the group's stores, each on its own calendar, for
// the group's owner only; a remote kitchen's dish is counted once; and the
// super admin's «Підключити на всіх» connects a module in every store of the
// group, checked in all of them before any is written, and journalled.

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import type { SalesSummary } from '../pos/analytics.service.js';
import { createStaff } from '../pos/auth.service.js';
import { createCatalogModule, registerRelease, setCurrentRelease } from '../pos/module-catalog.service.js';
import * as rk from '../pos/remote-kitchen.service.js';
import { sumGroup, type GroupStoreSummary } from '../pos/store-group-summary.js';
import {
  applyPosMigrations,
  auth,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  dropTestStoreGroup,
  hasDb,
  issueToken,
  seedProduct,
  type TestStore,
} from './helpers/pos-fixtures.js';

// ── The arithmetic, without a database ──────────────────────────────────────

const day = (overrides: Partial<SalesSummary> = {}): SalesSummary => ({
  from: '2026-12-02',
  to: '2026-12-02',
  sales_count: 0,
  gross_cents: 0,
  refunded_cents: 0,
  net_cents: 0,
  avg_check_cents: 0,
  rounding_cents: 0,
  refund_rounding_cents: 0,
  top_items: [],
  payments: [],
  daily: [],
  ...overrides,
});

const row = (id: number, summary: SalesSummary, currency = 'UAH'): GroupStoreSummary => ({
  id,
  name: `Магазин ${id}`,
  slug: `s${id}`,
  vertical: 'cafe',
  currency,
  timezone: 'Europe/Kyiv',
  current: id === 1,
  summary,
});

describe('sumGroup', () => {
  it('takes the average check as Σ net / Σ receipts, never the mean of the stores’ averages', () => {
    const totals = sumGroup([
      row(1, day({ sales_count: 300, gross_cents: 3_000_00, net_cents: 3_000_00, avg_check_cents: 1_000 })),
      row(2, day({ sales_count: 3, gross_cents: 300_00, net_cents: 300_00, avg_check_cents: 10_000 })),
    ]);
    expect(totals?.sales_count).toBe(303);
    expect(totals?.net_cents).toBe(3_300_00);
    expect(totals?.avg_check_cents).toBe(Math.round(3_300_00 / 303));
  });

  it('merges payments by method and days by date', () => {
    const totals = sumGroup([
      row(
        1,
        day({
          payments: [
            { method: 'cash', amount_cents: 100, unconfirmed_cents: 0 },
            { method: 'card', amount_cents: 50, unconfirmed_cents: 0 },
          ],
          daily: [{ date: '2026-12-02', gross_cents: 150, refunded_cents: 0, net_cents: 150, sales_count: 2 }],
        })
      ),
      row(
        2,
        day({
          payments: [{ method: 'card', amount_cents: 200, unconfirmed_cents: 20 }],
          daily: [
            { date: '2026-12-03', gross_cents: 120, refunded_cents: 0, net_cents: 120, sales_count: 1 },
            { date: '2026-12-02', gross_cents: 80, refunded_cents: 10, net_cents: 70, sales_count: 1 },
          ],
        })
      ),
    ]);
    expect(totals?.payments).toEqual([
      { method: 'card', amount_cents: 250, unconfirmed_cents: 20 },
      { method: 'cash', amount_cents: 100, unconfirmed_cents: 0 },
    ]);
    expect(totals?.daily).toEqual([
      { date: '2026-12-02', gross_cents: 230, refunded_cents: 10, net_cents: 220, sales_count: 3 },
      { date: '2026-12-03', gross_cents: 120, refunded_cents: 0, net_cents: 120, sales_count: 1 },
    ]);
  });

  it('sums nothing across currencies, nor an empty group', () => {
    expect(sumGroup([row(1, day()), row(2, day(), 'EUR')])).toBeNull();
    expect(sumGroup([])).toBeNull();
  });
});

// ── The route ───────────────────────────────────────────────────────────────

const PASSWORD = 'store-group-summary-super-password';
const IP = '10.86.0.1';
const FAR_EAST = 'Pacific/Kiritimati';

const todayIn = (timeZone: string): string => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
const shiftDay = (date: string, days: number): string => {
  const at = new Date(`${date}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};

describe.skipIf(!hasDb)('the consolidated «Сьогодні» of a store group (СК3)', () => {
  let app: FastifyInstance;
  let a: TestStore;
  let b: TestStore;
  let loose: TestStore;
  let superToken = '';
  let groupId = 0;
  let ownerA = '';
  let latte = 0;
  let pizza = 0;
  let kitchenPizza = 0;
  let kompot = 0;
  let uzvar = 0;
  const run = String(Date.now()).slice(-6);
  const MODULE = `sk3-test-${run}`;
  const moduleUrl = `https://the-live.shop/api/modules/${MODULE}/1.0.0/remote-entry.js`;

  const superCall = (method: 'GET' | 'POST', path: string, payload?: unknown) =>
    app.inject({
      method,
      url: `/api/pos/super${path}`,
      headers: { 'x-pos-super-token': superToken, 'x-real-ip': IP },
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  const ownerLogin = async (slug: string) => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/pos/auth/owner/login',
      payload: { login: a.ownerLogin, password: a.ownerPassword, store_slug: slug },
    });
    expect(res.statusCode, res.body).toBe(200);
    return res.json().token as string;
  };
  const summary = (token: string, query = '') =>
    app.inject({ method: 'GET', url: `/api/pos/store-group/summary${query}`, headers: auth(token) });
  const sell = async (store: TestStore, variantId: number, method: 'cash' | 'card', cents: number) => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/pos/sales/complete',
      headers: auth(store.sellerToken),
      payload: {
        items: [{ variant_id: variantId, quantity: 1 }],
        payments: [{ method, amount_cents: cents }],
        client_uuid: randomUUID(),
      },
    });
    expect(res.statusCode, res.body).toBe(201);
  };
  const connectStoreGroupModule = (storeId: number) =>
    pool.query(
      `UPDATE pos_stores SET module_remotes = module_remotes || jsonb_build_object('store-group', 'https://x.test/store-group.js')
        WHERE id = $1`,
      [storeId]
    );
  const remotesOf = async (storeId: number) =>
    (await pool.query(`SELECT module_remotes FROM pos_stores WHERE id = $1`, [storeId])).rows[0].module_remotes as Record<
      string,
      unknown
    >;
  const journal = async (action: string) =>
    (await pool.query(`SELECT * FROM pos_super_audit WHERE ip = $1 AND action = $2 ORDER BY id DESC`, [IP, action])).rows;

  beforeAll(async () => {
    process.env.POS_SUPER_PASSWORD = PASSWORD;
    await applyPosMigrations();
    app = await buildPosTestApp();
    a = await createTestStore('sk3_a');
    b = await createTestStore('sk3_b');
    loose = await createTestStore('sk3_loose');
    // A cafe and its kitchen, the kitchen on the far side of the date line.
    await pool.query(`UPDATE pos_stores SET vertical = 'cafe' WHERE id = ANY($1::bigint[])`, [[a.storeId, b.storeId]]);
    await pool.query(`UPDATE pos_stores SET timezone = $2 WHERE id = $1`, [b.storeId, FAR_EAST]);
    ({ variantId: latte } = await seedProduct(a.storeId, { name: 'Лате', priceCents: 10_000 }));
    ({ variantId: pizza } = await seedProduct(a.storeId, { name: 'Маргарита', priceCents: 20_000 }));
    const kp = await seedProduct(b.storeId, { name: 'Маргарита (кухня)', priceCents: 20_000, quantity: 20 });
    kitchenPizza = kp.variantId;
    await pool.query(`UPDATE pos_products SET prep_minutes = 15 WHERE id = $1`, [kp.productId]);
    ({ variantId: kompot } = await seedProduct(b.storeId, { name: 'Компот', priceCents: 5_000 }));
    ({ variantId: uzvar } = await seedProduct(b.storeId, { name: 'Узвар', priceCents: 3_000 }));

    const login = await app.inject({
      method: 'POST',
      url: '/api/pos/super/login',
      headers: { 'x-real-ip': IP },
      payload: { password: PASSWORD },
    });
    superToken = login.json().token;
    const group = await superCall('POST', '/store-groups', {
      name: `Пульчинелла ${run}`,
      members: [{ store_id: a.storeId }, { store_id: b.storeId }],
      source_store_id: a.storeId,
      reason: 'власник попросив один вхід',
    });
    expect(group.statusCode, group.body).toBe(201);
    groupId = group.json().id;
    await connectStoreGroupModule(a.storeId);
    await connectStoreGroupModule(loose.storeId);
    ownerA = await ownerLogin(a.slug);

    await sell(a, latte, 'cash', 10_000);
    await sell(b, kompot, 'card', 5_000);
    await sell(b, uzvar, 'cash', 3_000);
  }, 120000);

  afterAll(async () => {
    await app?.close();
    await pool.query(`DELETE FROM pos_module_releases WHERE module_id = $1`, [MODULE]);
    await pool.query(`DELETE FROM pos_module_catalog WHERE id = $1`, [MODULE]);
    await pool.query(`DELETE FROM pos_kitchen_links WHERE cafe_store_id = $1`, [a?.storeId]);
    await dropTestStoreGroup(groupId);
    for (const s of [a, b, loose]) await dropTestStore(s?.storeId);
    await pool.query(`DELETE FROM pos_super_audit WHERE ip LIKE '10.86.%'`);
    await pool.query(`DELETE FROM pos_super_login_attempts WHERE ip LIKE '10.86.%'`);
    delete process.env.POS_SUPER_PASSWORD;
    await pool.end();
  });

  it('sums the group’s stores, each on its own today', async () => {
    const res = await summary(ownerA);
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.group).toEqual({ id: groupId, name: `Пульчинелла ${run}` });
    expect(body).toMatchObject({ from: null, to: null, mixed_currency: false });
    expect(body.stores.map((s: GroupStoreSummary) => [s.id, s.current, s.timezone])).toEqual([
      [a.storeId, true, 'Europe/Kyiv'],
      [b.storeId, false, FAR_EAST],
    ]);
    const [first, second] = body.stores as GroupStoreSummary[];
    expect(first.summary).toMatchObject({ from: todayIn('Europe/Kyiv'), sales_count: 1, net_cents: 10_000 });
    expect(second.summary).toMatchObject({ from: todayIn(FAR_EAST), sales_count: 2, net_cents: 8_000 });

    // 18 000 over three receipts is 6 000 — not the 7 000 the two stores’ averages would make.
    expect(body.totals).toMatchObject({ currency: 'UAH', sales_count: 3, gross_cents: 18_000, net_cents: 18_000, avg_check_cents: 6_000 });
    expect(body.totals.payments).toEqual([
      { method: 'cash', amount_cents: 13_000, unconfirmed_cents: 0 },
      { method: 'card', amount_cents: 5_000, unconfirmed_cents: 0 },
    ]);
  });

  it('takes a window of dates, read on each store’s own calendar', async () => {
    const today = todayIn('Europe/Kyiv');
    const from = shiftDay(today, -1);
    const to = shiftDay(today, 1);
    const res = await summary(ownerA, `?from=${from}&to=${to}`);
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ from, to });
    expect(body.totals.sales_count).toBe(3);
    expect(body.totals.daily.map((d: { date: string }) => d.date)).toEqual([from, today, to]);
    expect(body.totals.daily.reduce((n: number, d: { sales_count: number }) => n + d.sales_count, 0)).toBe(3);
  });

  it('gives rows and no total when the stores do not share a currency', async () => {
    await pool.query(`UPDATE pos_stores SET currency = 'EUR' WHERE id = $1`, [b.storeId]);
    try {
      const body = (await summary(ownerA)).json();
      expect(body.mixed_currency).toBe(true);
      expect(body.totals).toBeNull();
      expect(body.stores).toHaveLength(2);
    } finally {
      await pool.query(`UPDATE pos_stores SET currency = 'UAH' WHERE id = $1`, [b.storeId]);
    }
  });

  it('counts a remote kitchen’s dish once: the cafe’s receipt is the one sale', async () => {
    const link = await rk.createLink({
      cafe_store_id: a.storeId,
      kitchen_store_id: b.storeId,
      kitchen_title: 'Кухня',
      kitchen_phone: '+380000000000',
      transit_minutes: 10,
    });
    await rk.setLinkItem(link, pizza, kitchenPizza);
    const before = (await summary(ownerA)).json();

    const ask = await app.inject({
      method: 'POST',
      url: '/api/pos/remote-kitchen/orders',
      headers: auth(a.sellerToken),
      payload: { client_uuid: randomUUID(), items: [{ variant_id: pizza, quantity: 1 }], guest_label: 'Стіл 3' },
    });
    expect(ask.statusCode, ask.body).toBe(201);
    const order = ask.json();
    const paid = await app.inject({
      method: 'POST',
      url: '/api/pos/sales/complete',
      headers: auth(a.sellerToken),
      payload: {
        items: [{ variant_id: pizza, quantity: 1 }],
        payments: [{ method: 'cash', amount_cents: 20_000 }],
        remote_order_id: order.id,
        remote_quoted_minutes: order.quoted_minutes,
        client_uuid: randomUUID(),
      },
    });
    expect(paid.statusCode, paid.body).toBe(201);
    // The kitchen did its part: the order is the cafe's receipt's, cooking, and its pizza left the kitchen's shelf.
    const kitchenSide = await pool.query(`SELECT status, cafe_sale_id FROM pos_remote_orders WHERE id = $1`, [order.id]);
    expect(kitchenSide.rows[0]).toMatchObject({ status: 'cooking', cafe_sale_id: String(paid.json().id) });
    const shelf = await pool.query(`SELECT quantity FROM pos_stock WHERE variant_id = $1`, [kitchenPizza]);
    expect(Number(shelf.rows[0].quantity)).toBe(19);

    const after = (await summary(ownerA)).json();
    expect(after.totals.sales_count).toBe(before.totals.sales_count + 1);
    expect(after.totals.net_cents).toBe(before.totals.net_cents + 20_000);
    expect(after.stores[1].summary.sales_count).toBe(before.stores[1].summary.sales_count);
  });

  it('is the group owner’s alone, and only where the module is connected', async () => {
    // A seller and a marketer of the same store.
    expect((await summary(a.sellerToken)).statusCode).toBe(403);
    const marketer = await createStaff(a.storeId, { displayName: 'Оля', pin: '135790', role: 'marketer' });
    const refusedMarketer = await summary(await issueToken(a.storeId, marketer.id));
    expect(refusedMarketer.statusCode).toBe(403);
    expect(refusedMarketer.json().code).toBe('role_forbidden');

    // A support visit is one store's: it does not read the owner's others.
    const visit = await superCall('POST', `/stores/${a.storeId}/staff/${a.ownerId}/support-session`, {
      reason: 'власник попросив допомогти',
    });
    expect(visit.statusCode, visit.body).toBe(201);
    const refusedVisit = await summary(visit.json().auth.token);
    expect(refusedVisit.statusCode).toBe(403);
    expect(refusedVisit.json().code).toBe('support_forbidden');

    // An owner outside any group has no group's day, the module connected or not.
    expect((await summary(loose.ownerToken)).statusCode).toBe(404);
    // The group's owner in a store that has not connected the module.
    expect((await summary(await ownerLogin(b.slug))).statusCode).toBe(404);

    const bad = await summary(ownerA, '?from=2026-06-01&to=2026-01-01');
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toBe('from must be <= to');
    // `to` alone would read every store from its first sale.
    const unbounded = await summary(ownerA, '?to=2026-01-01');
    expect(unbounded.statusCode).toBe(400);
    expect(unbounded.json().error).toBe('to needs from');
  });

  it('«Підключити на всіх» checks every store first, connects the rest, and is journalled', async () => {
    await createCatalogModule({
      id: MODULE,
      title: 'Тест СК3',
      route_path: '/sk3-test',
      nav: [{ label: 'Тест', location: 'admin-sidebar', order: 90 }],
    });
    const connect = (body: Record<string, unknown>) => superCall('POST', `/store-groups/${groupId}/connect`, body);

    expect((await connect({ module_id: MODULE })).statusCode).toBe(400);
    expect((await connect({ module_id: 'Not A Module!', reason: 'власник попросив' })).statusCode).toBe(400);
    expect((await superCall('POST', '/store-groups/999999999/connect', { module_id: MODULE, reason: 'тест' })).statusCode).toBe(404);

    // No current release: refused in words naming a store, nothing written anywhere.
    const early = await connect({ module_id: MODULE, reason: 'власник попросив' });
    expect(early.statusCode).toBe(400);
    expect(early.json().error).toContain('«Test store sk3_a');
    expect(MODULE in (await remotesOf(a.storeId))).toBe(false);
    expect(MODULE in (await remotesOf(b.storeId))).toBe(false);
    expect(await journal('store_group.connect')).toHaveLength(0);

    const { release } = await registerRelease({ moduleId: MODULE, url: moduleUrl, source: 'manual' });
    await setCurrentRelease(MODULE, release.id);

    // A store whose map the write would refuse as a whole (here «Роздача»
    // without «Столи»): the act stops before ANY store moves, naming it.
    await pool.query(
      `UPDATE pos_stores SET module_remotes = module_remotes || jsonb_build_object('pass', $2::jsonb) WHERE id = $1`,
      [
        b.storeId,
        JSON.stringify({
          url: 'https://x.test/pass/1.0.0/remote-entry.js',
          title: 'Роздача',
          routePath: '/pass',
          nav: [{ label: 'Роздача', location: 'cashier-primary', order: 30 }],
        }),
      ]
    );
    const blocked = await connect({ module_id: MODULE, reason: 'власник попросив' });
    expect(blocked.statusCode, blocked.body).toBe(400);
    expect(blocked.json().error).toContain('«Test store sk3_b');
    expect(MODULE in (await remotesOf(a.storeId))).toBe(false);
    expect(await journal('store_group.connect')).toHaveLength(0);
    await pool.query(`UPDATE pos_stores SET module_remotes = module_remotes - 'pass' WHERE id = $1`, [b.storeId]);

    // A store that already runs it keeps its own address.
    await pool.query(
      `UPDATE pos_stores SET module_remotes = module_remotes || jsonb_build_object($2::text, 'https://x.test/own.js') WHERE id = $1`,
      [a.storeId, MODULE]
    );

    const done = await connect({ module_id: MODULE, reason: 'власник попросив' });
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json()).toMatchObject({
      module_id: MODULE,
      connected: [{ store_id: b.storeId }],
      already: [{ store_id: a.storeId }],
      failed: [],
    });
    expect((await remotesOf(a.storeId))[MODULE]).toBe('https://x.test/own.js');
    expect((await remotesOf(b.storeId))[MODULE]).toMatchObject({ url: moduleUrl, title: 'Тест СК3' });
    const member = done.json().group.stores.find((s: { id: number }) => s.id === b.storeId);
    expect(member.modules).toContain(MODULE);

    const [row] = await journal('store_group.connect');
    expect(row.module_id).toBe(MODULE);
    expect(row.store_ids.map(Number)).toEqual([b.storeId]);
    expect(row.reason).toBe('власник попросив');
    expect(row.details).toMatchObject({ store_group_id: groupId });
    expect(row.changes).toEqual([{ field: `store:${b.storeId}/remote:${MODULE}`, from: null, to: moduleUrl }]);

    // Again: nothing left to connect, nothing changed in the journal's eyes.
    const again = await connect({ module_id: MODULE, reason: 'ще раз' });
    expect(again.json()).toMatchObject({ connected: [], already: [{ store_id: a.storeId }, { store_id: b.storeId }] });
  });
});
