// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.super-billing.test.ts — the operator's ledger
// (TechDocs/POS_SUPER_ADMIN_V2.md, СА8): a store's tariff, extras and payments
// kept by hand; what the server counts by itself (overdue, more tills than the
// tariff, a paid module off the account); and the notice a store may be shown.
//
// The rule every case rests on: the ledger is the operator's — a store's own
// session never reads it and nothing in it blocks a store. The one thing that
// reaches a store is the line of text the operator chose to send.
//
// The price list of extras is one table for every suite, so this file prices a
// module of its own (`zz-bill-…`) and removes it afterwards.

import fs from 'fs';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { noticeVisibleTo } from '../pos/store-notice.js';
import {
  ADDON_EXTRA_DEVICES,
  BILLING_PLANS,
  DEFAULT_TILLS_INCLUDED,
  DUE_SOON_DAYS,
  STORE_NOTICE_MAX,
  dayOf,
  daysBetween,
  issueKey,
  issuesLine,
  noticeOutlived,
  standingOf,
  suggestedNotice,
  uaDay,
  type StandingInput,
} from '../pos/super-billing.js';
import { summarize, type BillingRow } from '../pos/super-billing.service.js';
import { applyPosMigrations, auth, buildPosTestApp, createTestStore, dropTestStore, hasDb, type TestStore } from './helpers/pos-fixtures.js';

const TODAY = '2026-12-01';
const input = (over: Partial<StandingInput> = {}): StandingInput => ({
  account: { plan: 'external-prro', price_cents: 20_000, tills_included: 4, paid_until: '2026-12-31' },
  addons: [],
  connected: [],
  tills: 1,
  tablets: 0,
  today: TODAY,
  ...over,
});
const account = (over: Partial<NonNullable<StandingInput['account']>>) => ({
  plan: 'external-prro',
  price_cents: 20_000,
  tills_included: 4,
  paid_until: '2026-12-31' as string | null,
  ...over,
});

describe('where a store stands with its tariff (pure)', () => {
  it('a store with no account is measured against nothing', () => {
    const s = standingOf(input({ account: null, tills: 40, connected: [{ module_id: 'tables', title: 'Столи' }] }));
    expect(s).toEqual({
      state: 'untracked',
      monthly_cents: 0,
      recurring_cents: 0,
      days_left: null,
      launch_over: false,
      devices_included: 0,
      launch_once: [],
      issues: [],
    });
  });

  it('adds the monthly extras to the tariff and leaves out the ones paid once', () => {
    const s = standingOf(
      input({
        addons: [
          { module_id: 'tables', price_cents: 15_000, period: 'month' },
          { module_id: 'debts', price_cents: 40_000, period: 'once' },
        ],
      })
    );
    expect(s.monthly_cents).toBe(35_000);
    expect(s.state).toBe('paid');
    expect(s.days_left).toBe(30);
  });

  it('tells free from «a price with no date», and a week left from plenty', () => {
    expect(standingOf(input({ account: account({ plan: 'custom', price_cents: 0, paid_until: null }) })).state).toBe('free');
    expect(standingOf(input({ account: account({ paid_until: null }) })).state).toBe('undated');
    // A free tariff with a monthly extra is not free.
    expect(
      standingOf(input({ account: account({ price_cents: 0, paid_until: null }), addons: [{ module_id: 'tables', price_cents: 15_000, period: 'month' }] })).state
    ).toBe('undated');
    const left = (day: string) => standingOf(input({ account: account({ paid_until: day }) }));
    expect(left('2026-12-09')).toMatchObject({ state: 'paid', days_left: 8 });
    expect(left('2026-12-08')).toMatchObject({ state: 'due_soon', days_left: DUE_SOON_DAYS });
    // The last paid day is still paid.
    expect(left(TODAY)).toMatchObject({ state: 'due_soon', days_left: 0, issues: [] });
  });

  it('is overdue from the day after, and says for how long in the operator’s and the store’s words', () => {
    const s = standingOf(input({ account: account({ paid_until: '2026-11-30' }) }));
    expect(s.state).toBe('overdue');
    expect(s.days_left).toBeNull();
    expect(s.issues).toEqual([
      { kind: 'overdue', text: 'оплату прострочено на 1 день (оплачено до 30.11.2026)', hint: 'оплату прострочено з 01.12.2026' },
    ]);
    expect(standingOf(input({ account: account({ paid_until: '2026-11-26' }) })).issues[0].text).toMatch(/на 5 днів/);
    expect(standingOf(input({ account: account({ paid_until: '2026-11-28' }) })).issues[0].text).toMatch(/на 3 дні /);
  });

  it('charges nothing while the free launch runs, extras included, and says what follows it (Д21, Д22)', () => {
    const tables = { module_id: 'tables', price_cents: 15_000, period: 'month' };
    const open = standingOf(input({ account: account({ paid_until: null, launch_free: true, launch_until: null }), addons: [tables] }));
    expect(open).toMatchObject({ state: 'launch', monthly_cents: 0, recurring_cents: 35_000, days_left: null, launch_over: false, issues: [] });
    const dated = standingOf(input({ account: account({ paid_until: null, launch_free: true, launch_until: '2026-12-31' }), addons: [tables] }));
    expect(dated).toMatchObject({ state: 'launch', monthly_cents: 0, recurring_cents: 35_000, days_left: 30 });
    // The launch's last day is still free.
    expect(standingOf(input({ account: account({ paid_until: null, launch_free: true, launch_until: TODAY }) }))).toMatchObject({ state: 'launch', days_left: 0 });
    // What the store is over is still counted while it runs — the account must be right before it starts paying.
    const over = standingOf(
      input({ account: account({ launch_free: true, launch_until: null }), tills: 6, connected: [{ module_id: 'debts', title: 'Борги' }] })
    );
    expect(over.state).toBe('launch');
    expect(over.issues.map((i) => i.kind)).toEqual(['tills', 'addon']);
  });

  it('after the launch the paid time ran to its last day: late from the day after, never «undated»', () => {
    const ended = standingOf(input({ account: account({ paid_until: null, launch_free: true, launch_until: '2026-11-28' }) }));
    expect(ended).toMatchObject({ state: 'overdue', monthly_cents: 20_000, recurring_cents: 20_000, launch_over: true });
    expect(ended.issues).toEqual([
      { kind: 'overdue', text: 'оплату прострочено на 3 дні (безкоштовний запуск до 28.11.2026)', hint: 'оплату прострочено з 29.11.2026' },
    ]);
    // A payment written down since moves the day as for anyone.
    expect(
      standingOf(input({ account: account({ paid_until: '2026-12-28', launch_free: true, launch_until: '2026-11-28' }) }))
    ).toMatchObject({ state: 'paid', days_left: 27, launch_over: true });
    // A «paid until» from before the launch's end never shortens it.
    expect(
      standingOf(input({ account: account({ paid_until: '2026-10-31', launch_free: true, launch_until: '2026-12-05' }) }))
    ).toMatchObject({ state: 'launch', days_left: 4 });
    // An account with no launch is untouched by a stale `launch_until`.
    expect(standingOf(input({ account: account({ paid_until: null, launch_free: false, launch_until: '2026-11-28' }) })).state).toBe('undated');
  });

  it('keeps a one-time extra taken during the launch waiting for the owner’s decision until it is written down (Д22)', () => {
    const debts = (over: Record<string, unknown> = {}) => ({
      module_id: 'debts',
      title: 'Борги',
      price_cents: 40_000,
      period: 'once',
      added_on: '2026-11-20',
      settled: null,
      ...over,
    });
    const launch = account({ paid_until: null, launch_free: true, launch_until: '2026-11-30' });
    expect(standingOf(input({ account: launch, addons: [debts()] })).launch_once).toEqual([{ module_id: 'debts', title: 'Борги', price_cents: 40_000 }]);
    // Decided either way, priced at nothing, taken after the launch, monthly, or on an account with no launch: nothing waits.
    for (const addon of [
      debts({ settled: 'paid' }),
      debts({ settled: 'waived' }),
      debts({ price_cents: 0 }),
      debts({ added_on: '2026-12-01' }),
      debts({ period: 'month' }),
    ]) {
      expect(standingOf(input({ account: launch, addons: [addon] })).launch_once).toEqual([]);
    }
    expect(standingOf(input({ account: account({ launch_free: false }), addons: [debts()] })).launch_once).toEqual([]);
    // A launch with no end yet: everything taken so far was taken during it.
    expect(
      standingOf(input({ account: account({ launch_free: true, launch_until: null }), addons: [debts({ added_on: '2026-12-01' })] })).launch_once
    ).toHaveLength(1);
  });

  it('counts every device against the tariff — tills and tablets alike — and paid modules against the account', () => {
    const s = standingOf(
      input({
        tills: 6,
        addons: [{ module_id: 'tables', price_cents: 15_000, period: 'month' }],
        connected: [
          { module_id: 'tables', title: 'Столи' },
          { module_id: 'debts', title: 'Борги' },
        ],
      })
    );
    expect(s.state).toBe('paid');
    expect(s.issues.map((i) => [i.kind, i.text])).toEqual([
      ['tills', 'пристроїв у роботі 6 (6 кас), у тарифі 4'],
      ['addon', 'модуль «Борги» підключено, а в тарифі його немає'],
    ]);
    expect(s.issues[1].module_id).toBe('debts');
    // Exactly as many devices as the tariff includes is not over it — two tills and two tablets are four.
    expect(standingOf(input({ tills: 4 })).issues).toEqual([]);
    expect(standingOf(input({ tills: 2, tablets: 2 })).issues).toEqual([]);
    // A waiter's tablet is a till of the store too (Д19): one more is over.
    const mixed = standingOf(input({ tills: 2, tablets: 3 })).issues[0];
    expect(mixed).toMatchObject({
      kind: 'tills',
      text: 'пристроїв у роботі 5 (2 каси, 3 планшети), у тарифі 4',
      hint: 'у роботі 5 пристроїв (2 каси, 3 планшети), а тариф розрахований на 4',
    });
    expect(standingOf(input({ tills: 0, tablets: 5 })).issues[0].text).toBe('пристроїв у роботі 5 (5 планшетів), у тарифі 4');
    expect(standingOf(input({ tills: 1, tablets: 1, account: account({ tills_included: 1 }) })).issues[0].hint).toBe(
      'у роботі 2 пристрої (1 каса, 1 планшет), а тариф розрахований на 1'
    );
  });

  it('«Роздача» on the account adds four devices to the tariff — and nothing while it is only connected (Д20)', () => {
    const pass = { module_id: 'pass', price_cents: 10_000, period: 'month', title: 'Роздача' };
    // One till and seven waiters' phones: eight devices, the tariff's four and «Роздача»'s four.
    const covered = standingOf(input({ tills: 1, tablets: 7, addons: [pass], connected: [{ module_id: 'pass', title: 'Роздача' }] }));
    expect(covered).toMatchObject({ devices_included: 8, monthly_cents: 30_000, issues: [] });
    // One more is over, and the sentence says where the eight come from.
    const over = standingOf(input({ tills: 1, tablets: 8, addons: [pass] })).issues[0];
    expect(over).toMatchObject({
      kind: 'tills',
      text: 'пристроїв у роботі 9 (1 каса, 8 планшетів), у тарифі 8 (4 + 4 з «Роздача»)',
      hint: 'у роботі 9 пристроїв (1 каса, 8 планшетів), а тариф розрахований на 8',
    });
    // Connected without being on the account: the module is the issue, and the tariff stays at four.
    const unpaid = standingOf(input({ tills: 1, tablets: 7, connected: [{ module_id: 'pass', title: 'Роздача' }] }));
    expect(unpaid.devices_included).toBe(4);
    expect(unpaid.issues.map((i) => i.kind)).toEqual(['tills', 'addon']);
    // An extra that adds no devices adds none.
    expect(standingOf(input({ addons: [{ module_id: 'tables', price_cents: 15_000, period: 'month' }] })).devices_included).toBe(4);
  });

  it('suggests a notice that says only what the issues say, and nothing with no issues', () => {
    expect(suggestedNotice([])).toBe('');
    const s = standingOf(input({ tills: 5, account: account({ paid_until: '2026-11-30' }), connected: [{ module_id: 'tables', title: 'Столи' }] }));
    expect(suggestedNotice(s.issues)).toBe(
      'Каса працює понад оплачений тариф: оплату прострочено з 01.12.2026; у роботі 5 пристроїв (5 кас), а тариф розрахований на 4; модуль «Столи» не входить у тариф. Будь ласка, зв’яжіться з підтримкою.'
    );
    // Too many facts for one line of a till: the first ones whole, never half a sentence.
    const many = standingOf(
      input({ connected: Array.from({ length: 12 }, (_, i) => ({ module_id: `m${i}`, title: `Дуже довга назва модуля номер ${i}` })) })
    );
    const text = suggestedNotice(many.issues);
    expect(text.length).toBeLessThanOrEqual(STORE_NOTICE_MAX);
    expect(text.endsWith('Будь ласка, зв’яжіться з підтримкою.')).toBe(true);
    expect(issuesLine(many.issues)).toMatch(/ · і ще 9$/);
  });

  it('takes a notice back only once none of what it was sent for is left', () => {
    const late = standingOf(input({ account: account({ paid_until: '2026-11-30' }) })).issues;
    const all = standingOf(input({ tills: 5, account: account({ paid_until: '2026-11-30' }), connected: [{ module_id: 'tables', title: 'Столи' }] })).issues;
    expect(all.map(issueKey)).toEqual(['overdue', 'tills', 'addon:tables']);
    // The operator's own word — sent with nothing to be over — is never outlived.
    expect(noticeOutlived([], [])).toBe(false);
    expect(noticeOutlived([], late)).toBe(false);
    // Sent for the late payment: it stays while the payment is late, and goes once it is not.
    expect(noticeOutlived(['overdue'], late)).toBe(false);
    expect(noticeOutlived(['overdue'], [])).toBe(true);
    // Sent for two things: one of them still there is reason enough to stay.
    expect(noticeOutlived(['overdue', 'tills'], all.filter((i) => i.kind === 'tills'))).toBe(false);
    // An issue it was not sent for does not keep it.
    expect(noticeOutlived(['overdue'], all.filter((i) => i.kind !== 'overdue'))).toBe(true);
    expect(noticeOutlived(['addon:tables'], standingOf(input({ connected: [{ module_id: 'debts', title: 'Борги' }] })).issues)).toBe(true);
  });

  it('reads a calendar day, refusing one that does not exist', () => {
    expect(dayOf(' 2026-02-28 ')).toBe('2026-02-28');
    for (const bad of ['2026-02-30', '2026-13-01', '01.12.2026', '2026-1-1', '', null, 20261201]) expect(dayOf(bad)).toBeNull();
    expect(daysBetween('2026-12-01', '2026-12-31')).toBe(30);
    expect(daysBetween('2026-12-31', '2026-12-01')).toBe(-30);
    // The night the clocks go back has 25 hours; a day is still a day.
    expect(daysBetween('2026-10-24', '2026-10-26')).toBe(2);
    expect(uaDay('2026-11-30')).toBe('30.11.2026');
  });

  it('shows the owner every notice and the staff only one meant for them', () => {
    expect(noticeVisibleTo('owner', 'owner')).toBe(true);
    expect(noticeVisibleTo('owner', 'seller')).toBe(false);
    expect(noticeVisibleTo('owner', 'marketer')).toBe(false);
    expect(noticeVisibleTo('staff', 'seller')).toBe(true);
    expect(noticeVisibleTo('staff', 'marketer')).toBe(true);
  });

  it('sums only clients that work, and counts a notice wherever it hangs', () => {
    const row = (over: Partial<BillingRow>): BillingRow => ({
      store_id: 1,
      name: 'A',
      slug: 'a',
      status: 'live',
      measured: true,
      account: {
        plan: 'external-prro',
        plan_title: 'Каса + Checkbox',
        price_cents: 20_000,
        tills_included: 4,
        paid_until: null,
        launch_free: false,
        launch_until: null,
        note: null,
        created_at: '',
      },
      addons: [],
      unbilled: [],
      usage: { tills: 1, tablets: 0 },
      state: 'paid',
      monthly_cents: 20_000,
      recurring_cents: 20_000,
      days_left: 20,
      launch_over: false,
      launch_once: [],
      issues: [],
      notice: null,
      suggested_notice: '',
      ...over,
    });
    const issue = (kind: 'overdue' | 'tills') => ({ kind, text: '', hint: '' });
    const notice = { text: 'x', audience: 'owner' as const, created_at: '' };
    expect(
      summarize([
        row({}),
        row({ state: 'overdue', issues: [issue('overdue')], notice }),
        row({ state: 'due_soon', issues: [issue('tills')] }),
        row({ account: null, state: 'untracked', monthly_cents: 0 }),
        row({ state: 'free', monthly_cents: 0, notice }),
        // In the free launch: nothing charged now, what follows it summed apart, its end within a week.
        row({
          state: 'launch',
          monthly_cents: 0,
          recurring_cents: 35_000,
          days_left: 3,
          launch_once: [{ module_id: 'debts', title: 'Борги', price_cents: 40_000 }],
        }),
        row({ state: 'launch', monthly_cents: 0, recurring_cents: 20_000, days_left: null }),
        // A demo is in no sum — but a notice hung on it is still a notice.
        row({ measured: false, status: 'demo', state: 'overdue', issues: [issue('overdue')], notice }),
      ])
    ).toEqual({
      mrr_cents: 60_000,
      tracked: 6,
      untracked: 1,
      paying: 3,
      overdue: 1,
      due_soon: 1,
      launch: 2,
      launch_ending: 1,
      launch_recurring_cents: 55_000,
      launch_once: 1,
      over: 1,
      notices: 3,
      stale_notices: 1,
    });
  });

  it('keeps the tariffs’ prices, the extras’ prices and «Роздача»’s devices equal to what the site prints', () => {
    const facts = fs.readFileSync(path.resolve(__dirname, '../../site/src/lib/productFacts.ts'), 'utf8');
    // The site's add-ons — id, price, period — against the price list the
    // migrations seed: 127's first three, then 150's two of track СК (СК7).
    // An id may carry a hyphen (`store-group`), so the patterns take one.
    const site = [...facts.matchAll(/id: '([\w-]+)',\s*name: [^\n]+\n\s*price: (\d+),\s*period: '(month|once)'/g)].map((m) => [m[1], Number(m[2]) * 100, m[3]]);
    expect(site.map(([id]) => id)).toEqual(['tables', 'debts', 'pass', 'store-group', 'remote-kitchen']);
    const seeded = ['127_pos_store_billing.sql', '150_pos_billing_group_prices.sql'].flatMap((file) => {
      const seed = fs.readFileSync(path.resolve(__dirname, `../../migrations/${file}`), 'utf8');
      return [...seed.matchAll(/\('([\w-]+)', (\d+), '(month|once)'\)/g)].map((m) => [m[1], Number(m[2]), m[3]]);
    });
    expect(seeded).toEqual(site);
    expect(ADDON_EXTRA_DEVICES).toEqual({ pass: Number(/const PASS_EXTRA_DEVICES = (\d+);/.exec(facts)?.[1]) });
    const base = Number(/const BASE_PLAN_PRICE = (\d+);/.exec(facts)?.[1]);
    expect(base).toBeGreaterThan(0);
    for (const id of ['external-prro', 'cashalot-prro'] as const) {
      expect(BILLING_PLANS.find((p) => p.id === id)?.price_cents).toBe(base * 100);
    }
    expect(DEFAULT_TILLS_INCLUDED).toBe(Number(/perStoreRegisters: (\d+),/.exec(facts)?.[1]));
  });
});

describe.skipIf(!hasDb)('the operator’s ledger', () => {
  const PASSWORD = 'correct-horse-battery-staple';
  const ID = `zz-bill-${Date.now().toString(36)}`;
  const TITLE = 'Проба Білінгу';
  const IP = '203.0.113.127';
  const NOTE = 'СЕКРЕТНА-НОТАТКА-БІЛІНГУ';

  let app: FastifyInstance;
  let store: TestStore;
  let other: TestStore;
  let token = '';

  const call = (method: 'GET' | 'PUT' | 'POST' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url: `/api/pos/super${url}`, headers: { 'x-pos-super-token': token, 'x-real-ip': IP }, ...(payload ? { payload } : {}) });
  const billingOf = async (storeId: number) => (await call('GET', `/stores/${storeId}/billing`)).json();
  const me = async (who: string) => (await app.inject({ method: 'GET', url: '/api/pos/me', headers: auth(who) })).json();
  const dayFrom = async (shift: number): Promise<string> =>
    String(
      (await pool.query(`SELECT to_char((NOW() AT TIME ZONE 'Europe/Kyiv')::date + $1::int, 'YYYY-MM-DD') AS d`, [shift])).rows[0].d
    );
  const addTills = async (storeId: number, n: number, shell = 'cashier') => {
    for (let i = 0; i < n; i += 1) {
      await pool.query(`INSERT INTO pos_devices (store_id, device_key, shell) VALUES ($1, $2, $3)`, [storeId, `bill-${shell}-${Date.now()}-${i}`, shell]);
    }
  };

  beforeAll(async () => {
    process.env.POS_SUPER_PASSWORD = PASSWORD;
    await applyPosMigrations();
    app = await buildPosTestApp();
    store = await createTestStore('bill_a');
    other = await createTestStore('bill_b');
    const login = await app.inject({ method: 'POST', url: '/api/pos/super/login', headers: { 'x-real-ip': IP }, payload: { password: PASSWORD } });
    token = login.json().token;
    await pool.query(
      `INSERT INTO pos_module_catalog (id, title, route_path, nav) VALUES ($1, $2, '/zz-bill', '[]'::jsonb)`,
      [ID, TITLE]
    );
    await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [
      store.storeId,
      JSON.stringify({ [ID]: { url: `https://the-live.shop/api/modules/${ID}/94.0.1/remote-entry.js`, title: TITLE, routePath: '/zz-bill', nav: [] } }),
    ]);
  }, 120000);

  afterAll(async () => {
    await pool.query(`DELETE FROM pos_billing_addon_prices WHERE module_id = $1`, [ID]);
    await pool.query(`DELETE FROM pos_module_catalog WHERE id = $1`, [ID]);
    await pool.query(`DELETE FROM pos_super_audit WHERE ip = $1`, [IP]);
    await pool.query(`DELETE FROM pos_super_login_attempts WHERE ip = $1`, [IP]);
    await app?.close();
    for (const s of [store, other]) await dropTestStore(s?.storeId);
    delete process.env.POS_SUPER_PASSWORD;
    await pool.end();
  });

  it('is the super admin’s alone', async () => {
    for (const [method, url] of [
      ['GET', '/billing'],
      ['GET', `/stores/${store.storeId}/billing`],
      ['PUT', `/stores/${store.storeId}/billing`],
      ['PUT', `/stores/${store.storeId}/notice`],
    ] as const) {
      const res = await app.inject({ method, url: `/api/pos/super${url}`, headers: auth(store.ownerToken), payload: {} });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it('seeds the extras the site prices, once — «Роздача» with its four devices', async () => {
    const prices = (await call('GET', '/billing')).json().prices as Array<{ module_id: string; price_cents: number; period: string; extra_devices: number }>;
    expect(prices.find((p) => p.module_id === 'tables')).toMatchObject({ period: 'month', extra_devices: 0 });
    expect(prices.find((p) => p.module_id === 'debts')).toMatchObject({ period: 'once', extra_devices: 0 });
    expect(prices.find((p) => p.module_id === 'pass')).toMatchObject({ period: 'month', extra_devices: 4 });
  });

  it('measures nothing for a store whose account is not kept', async () => {
    await call('PUT', `/billing/addons/${ID}`, { price_cents: 12_300, period: 'month' });
    await addTills(store.storeId, 6);
    const b = await billingOf(store.storeId);
    expect(b).toMatchObject({ store_id: store.storeId, account: null, state: 'untracked', issues: [], unbilled: [], usage: { tills: 6, tablets: 0 } });
    expect(b.suggested_notice).toBe('');
    // …and an extra or a payment has no account to go to.
    expect((await call('PUT', `/stores/${store.storeId}/billing/addons/${ID}`, {})).statusCode).toBe(409);
    expect((await call('POST', `/stores/${store.storeId}/billing/payments`, { amount_cents: 100 })).statusCode).toBe(409);
  });

  it('starts an account at the tariff’s own price and counts what the store is over', async () => {
    // An account that pays from the first day: no free launch (a new account has one unless told otherwise).
    const res = await call('PUT', `/stores/${store.storeId}/billing`, { plan: 'external-prro', note: NOTE, launch_free: false });
    expect(res.statusCode, res.body).toBe(200);
    const b = res.json();
    expect(b.account).toMatchObject({
      plan: 'external-prro',
      plan_title: 'Каса + Checkbox',
      price_cents: 20_000,
      tills_included: 4,
      paid_until: null,
      launch_free: false,
      launch_until: null,
      note: NOTE,
    });
    expect(b.state).toBe('undated');
    expect(b.monthly_cents).toBe(20_000);
    expect(b.issues.map((i: { kind: string }) => i.kind)).toEqual(['tills', 'addon']);
    expect(b.unbilled).toEqual([{ module_id: ID, title: TITLE, price_cents: 12_300, period: 'month', extra_devices: 0 }]);
    expect(b.suggested_notice).toContain(`модуль «${TITLE}» не входить у тариф`);
    expect(b.notice_lifted).toBe(false);
    // A copy with no licence notice due: the operator's notice is what a store sees.
    expect(b.licence_notice).toBe(false);
  });

  it('refuses a tariff, a price or a day it cannot read, changing nothing', async () => {
    for (const bad of [
      { plan: 'gold' },
      // «Період запуску» is no tariff any more: the launch is a flag on the account (Д21).
      { plan: 'launch' },
      { price_cents: -1 },
      { price_cents: 12.5 },
      { tills_included: 0 },
      { paid_until: '2026-02-30' },
      { launch_free: 'yes' },
      { launch_until: '2026-13-01' },
      { note: 5 },
    ]) {
      const res = await call('PUT', `/stores/${store.storeId}/billing`, bad);
      expect(res.statusCode, JSON.stringify(bad)).toBe(400);
      expect(res.json().error).toMatch(/[а-яіїє]/i);
    }
    expect((await billingOf(store.storeId)).account).toMatchObject({ plan: 'external-prro', price_cents: 20_000, tills_included: 4 });
    expect((await call('PUT', '/stores/999999999/billing', { plan: 'external-prro' })).statusCode).toBe(404);
    expect((await call('GET', '/stores/999999999/billing')).statusCode).toBe(404);
  });

  it('keeps an agreed price when only another field changes, and takes the new tariff’s price with a new tariff', async () => {
    await call('PUT', `/stores/${store.storeId}/billing`, { price_cents: 17_500 });
    expect((await call('PUT', `/stores/${store.storeId}/billing`, { tills_included: 4 })).json().account.price_cents).toBe(17_500);
    // Naming the tariff the store is already on is not a new tariff: the agreed price stays.
    expect((await call('PUT', `/stores/${store.storeId}/billing`, { plan: 'external-prro', note: NOTE })).json().account.price_cents).toBe(17_500);
    expect((await call('PUT', `/stores/${store.storeId}/billing`, { plan: 'cashalot-prro' })).json().account.price_cents).toBe(20_000);
    // «Своя домовленість» has no listed price: the one on the account stays.
    expect((await call('PUT', `/stores/${store.storeId}/billing`, { plan: 'custom' })).json().account.price_cents).toBe(20_000);
    await call('PUT', `/stores/${store.storeId}/billing`, { plan: 'external-prro' });
  });

  it('puts an extra on the account at the list’s price — and a later price change does not move it', async () => {
    const res = await call('PUT', `/stores/${store.storeId}/billing/addons/${ID}`, {});
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().addons).toEqual([
      { module_id: ID, title: TITLE, price_cents: 12_300, period: 'month', extra_devices: 0, connected: true, added_on: expect.any(String), settled: null },
    ]);
    expect(res.json().monthly_cents).toBe(32_300);
    expect(res.json().issues.map((i: { kind: string }) => i.kind)).toEqual(['tills']);

    await call('PUT', `/billing/addons/${ID}`, { price_cents: 99_900, period: 'month' });
    expect((await billingOf(store.storeId)).addons[0].price_cents).toBe(12_300);
    // A new price that does not say how it is paid keeps how it is paid: a single payment stays single.
    await call('PUT', `/billing/addons/${ID}`, { price_cents: 99_900, period: 'once' });
    const repriced = (await call('PUT', `/billing/addons/${ID}`, { price_cents: 88_800 })).json().prices as Array<{ module_id: string }>;
    expect(repriced.find((p) => p.module_id === ID)).toMatchObject({ price_cents: 88_800, period: 'once' });
    await call('PUT', `/billing/addons/${ID}`, { price_cents: 99_900, period: 'month' });
    // A module the list does not price needs a price of its own.
    expect((await call('PUT', `/stores/${store.storeId}/billing/addons/no-such-module`, {})).statusCode).toBe(400);
    expect((await call('PUT', '/billing/addons/no-such-module', { price_cents: 100 })).statusCode).toBe(404);
  });

  it('counts tablets as well as desktop tills against what the account includes, and only the ones at work', async () => {
    await addTills(store.storeId, 3, 'tablet');
    let b = await billingOf(store.storeId);
    expect(b.usage).toEqual({ tills: 6, tablets: 3 });
    expect(b.issues).toEqual([expect.objectContaining({ kind: 'tills', text: 'пристроїв у роботі 9 (6 кас, 3 планшети), у тарифі 4' })]);
    // A till nobody has seen for over a month is not at work.
    await pool.query(
      `UPDATE pos_devices SET last_seen_at = NOW() - INTERVAL '40 days'
        WHERE id IN (SELECT id FROM pos_devices WHERE store_id = $1 AND shell = 'cashier' ORDER BY id LIMIT 5)`,
      [store.storeId]
    );
    b = await billingOf(store.storeId);
    expect(b.usage).toEqual({ tills: 1, tablets: 3 });
    // One till and three tablets are the four the tariff includes.
    expect(b.issues).toEqual([]);
  });

  it('«Роздача» on the account widens the tariff by four devices, and taking it off narrows it again', async () => {
    const passTitle = String((await pool.query(`SELECT title FROM pos_module_catalog WHERE id = 'pass'`)).rows[0]?.title ?? 'pass');
    await addTills(store.storeId, 5, 'tablet');
    let b = await billingOf(store.storeId);
    expect(b).toMatchObject({ usage: { tills: 1, tablets: 8 }, devices_included: 4 });
    expect(b.issues.map((i: { kind: string }) => i.kind)).toEqual(['tills']);

    const added = await call('PUT', `/stores/${store.storeId}/billing/addons/pass`, {});
    expect(added.statusCode, added.body).toBe(200);
    b = added.json();
    expect(b.devices_included).toBe(8);
    expect(b.addons.find((a: { module_id: string }) => a.module_id === 'pass')).toMatchObject({ price_cents: 10_000, period: 'month', extra_devices: 4 });
    expect(b.issues).toEqual([
      expect.objectContaining({ kind: 'tills', text: `пристроїв у роботі 9 (1 каса, 8 планшетів), у тарифі 8 (4 + 4 з «${passTitle}»)` }),
    ]);
    // A phone nobody has seen for a month: eight devices, the eight the account covers.
    await pool.query(
      `UPDATE pos_devices SET last_seen_at = NOW() - INTERVAL '40 days'
        WHERE id IN (SELECT id FROM pos_devices WHERE store_id = $1 AND shell = 'tablet' AND last_seen_at > NOW() - INTERVAL '1 day' ORDER BY id LIMIT 1)`,
      [store.storeId]
    );
    expect((await billingOf(store.storeId)).issues).toEqual([]);

    // Off the account, and back to four — the four extra phones are put away for the cases below.
    b = (await call('DELETE', `/stores/${store.storeId}/billing/addons/pass`)).json();
    expect(b.devices_included).toBe(4);
    expect(b.issues.map((i: { kind: string }) => i.kind)).toEqual(['tills']);
    await pool.query(
      `UPDATE pos_devices SET last_seen_at = NOW() - INTERVAL '40 days'
        WHERE id IN (SELECT id FROM pos_devices WHERE store_id = $1 AND shell = 'tablet' AND last_seen_at > NOW() - INTERVAL '1 day' ORDER BY id DESC LIMIT 4)`,
      [store.storeId]
    );
    expect((await billingOf(store.storeId))).toMatchObject({ usage: { tills: 1, tablets: 3 }, issues: [] });
  });

  it('writes a payment down and moves «paid until» with it', async () => {
    const [today, tomorrow, monthOn] = [await dayFrom(0), await dayFrom(1), await dayFrom(30)];
    for (const bad of [{ amount_cents: 0 }, { amount_cents: 100, paid_on: tomorrow }, { amount_cents: 100, method: 'barter' }, { amount_cents: 100, paid_until: 'soon' }]) {
      expect((await call('POST', `/stores/${store.storeId}/billing/payments`, bad)).statusCode, JSON.stringify(bad)).toBe(400);
    }
    const res = await call('POST', `/stores/${store.storeId}/billing/payments`, { amount_cents: 32_300, paid_until: monthOn, method: 'transfer', note: 'рахунок 14' });
    expect(res.statusCode, res.body).toBe(201);
    const b = res.json();
    expect(b.account.paid_until).toBe(monthOn);
    expect(b.state).toBe('paid');
    expect(b.days_left).toBe(30);
    expect(b.payments).toEqual([
      expect.objectContaining({ id: b.payment_id, amount_cents: 32_300, paid_on: today, paid_until: monthOn, method: 'transfer', note: 'рахунок 14' }),
    ]);
  });

  it('deleting a payment puts the old day back only while the account still shows the day it gave', async () => {
    const [monthOn, twoMonths, threeMonths] = [await dayFrom(30), await dayFrom(60), await dayFrom(90)];
    const second = (await call('POST', `/stores/${store.storeId}/billing/payments`, { amount_cents: 100, paid_until: twoMonths })).json();
    const undone = await call('DELETE', `/stores/${store.storeId}/billing/payments/${second.payment_id}`);
    expect(undone.statusCode, undone.body).toBe(200);
    expect(undone.json()).toMatchObject({ paid_until_change: 'restored', account: { paid_until: monthOn } });
    expect(undone.json().payments).toHaveLength(1);

    // The operator set another day since: a deleted payment does not take it away.
    const third = (await call('POST', `/stores/${store.storeId}/billing/payments`, { amount_cents: 100, paid_until: twoMonths })).json();
    await call('PUT', `/stores/${store.storeId}/billing`, { paid_until: threeMonths });
    const kept = (await call('DELETE', `/stores/${store.storeId}/billing/payments/${third.payment_id}`)).json();
    expect(kept).toMatchObject({ paid_until_change: 'kept', account: { paid_until: threeMonths } });
    // A payment for something paid once moves no day.
    const once = (await call('POST', `/stores/${store.storeId}/billing/payments`, { amount_cents: 40_000 })).json();
    expect(once.account.paid_until).toBe(threeMonths);
    expect((await call('DELETE', `/stores/${store.storeId}/billing/payments/${once.payment_id}`)).json().paid_until_change).toBe('none');
    // Another store's payment is not this store's to delete.
    expect((await call('DELETE', `/stores/${other.storeId}/billing/payments/${undone.json().payments[0].id}`)).statusCode).toBe(404);
    await call('PUT', `/stores/${store.storeId}/billing`, { paid_until: monthOn });
  });

  it('deleting payments out of order never puts back a day that a deleted payment gave', async () => {
    const [monthOn, twoMonths, threeMonths] = [await dayFrom(30), await dayFrom(60), await dayFrom(90)];
    const pay = async (until: string) =>
      (await call('POST', `/stores/${store.storeId}/billing/payments`, { amount_cents: 100, paid_until: until })).json().payment_id as number;
    const drop = async (id: number) => (await call('DELETE', `/stores/${store.storeId}/billing/payments/${id}`)).json();
    // A moves the day from monthOn to twoMonths, B from twoMonths to threeMonths.
    const [a, b] = [await pay(twoMonths), await pay(threeMonths)];
    // A was mistyped and goes first: the account shows B's day, which stays.
    expect(await drop(a)).toMatchObject({ paid_until_change: 'kept', account: { paid_until: threeMonths } });
    // Then B: the day goes back to where it was before A — never to A's day, A being gone.
    expect(await drop(b)).toMatchObject({ paid_until_change: 'restored', account: { paid_until: monthOn } });
  });

  it('shows the store the operator’s notice — the owner alone, or everybody — and nothing else changes', async () => {
    expect((await me(store.ownerToken)).store.license_notice).toBeNull();

    for (const bad of [{}, { text: '   ' }, { text: 'x'.repeat(STORE_NOTICE_MAX + 1) }, { text: 'ок', audience: 'guests' }]) {
      const res = await call('PUT', `/stores/${store.storeId}/notice`, bad);
      expect(res.statusCode, JSON.stringify(bad)).toBe(400);
    }
    expect((await call('PUT', '/stores/999999999/notice', { text: 'ок' })).statusCode).toBe(404);

    const set = await call('PUT', `/stores/${store.storeId}/notice`, { text: '  Оплату прострочено.\nЗверніться до підтримки.  ' });
    expect(set.statusCode, set.body).toBe(200);
    // One paragraph of plain text, whatever was typed.
    expect(set.json().notice).toMatchObject({ text: 'Оплату прострочено. Зверніться до підтримки.', audience: 'owner' });
    expect((await me(store.ownerToken)).store.license_notice).toEqual({ text: 'Оплату прострочено. Зверніться до підтримки.' });
    expect((await me(store.sellerToken)).store.license_notice).toBeNull();
    // Another store is told nothing.
    expect((await me(other.ownerToken)).store.license_notice).toBeNull();

    await call('PUT', `/stores/${store.storeId}/notice`, { text: 'Оплату прострочено.', audience: 'staff' });
    expect((await me(store.sellerToken)).store.license_notice).toEqual({ text: 'Оплату прострочено.' });
    // A sign-in carries it too: a till that starts without a network shows what its login brought.
    const login = await app.inject({ method: 'POST', url: '/api/pos/auth/staff/pin', payload: { store_slug: store.slug, pin: store.sellerPin } });
    expect(login.statusCode, login.body).toBe(200);
    expect(login.json().store.license_notice).toEqual({ text: 'Оплату прострочено.' });

    // The notice is text: the store with it sells and reads exactly as before.
    const catalog = await app.inject({ method: 'GET', url: '/api/pos/catalog', headers: auth(store.sellerToken) });
    expect(catalog.statusCode).toBe(200);

    // Rewording it without saying who sees it keeps who sees it.
    const reworded = await call('PUT', `/stores/${store.storeId}/notice`, { text: 'Оплату прострочено!' });
    expect(reworded.json().notice).toMatchObject({ text: 'Оплату прострочено!', audience: 'staff' });
    expect((await me(store.sellerToken)).store.license_notice).toEqual({ text: 'Оплату прострочено!' });

    const cleared = await call('DELETE', `/stores/${store.storeId}/notice`);
    expect(cleared.json().notice).toBeNull();
    expect((await me(store.sellerToken)).store.license_notice).toBeNull();
  });

  it('takes the notice back by itself once none of what it was sent for is left', async () => {
    const [yesterday, monthOn, twoMonths] = [await dayFrom(-1), await dayFrom(30), await dayFrom(60)];
    const notice = async (text: string) => (await call('PUT', `/stores/${store.storeId}/notice`, { text })).json().notice;
    const payUntil = async (until: string) =>
      (await call('POST', `/stores/${store.storeId}/billing/payments`, { amount_cents: 32_300, paid_until: until })).json();

    await call('PUT', `/stores/${store.storeId}/billing`, { paid_until: yesterday });
    const overdue = await billingOf(store.storeId);
    expect(overdue.state).toBe('overdue');
    // The notice remembers what the store was over as it was sent.
    expect(await notice(overdue.suggested_notice)).toMatchObject({ issue_keys: ['overdue'] });
    expect((await me(store.ownerToken)).store.license_notice?.text).toContain('оплату прострочено з');

    const paid = await payUntil(monthOn);
    expect(paid).toMatchObject({ state: 'paid', issues: [], notice: null, notice_lifted: true });
    expect((await me(store.ownerToken)).store.license_notice).toBeNull();

    // A notice sent to a store that is over nothing is the operator's own word: no write takes it —
    // not even a payment that ends a late payment which came after it.
    expect(await notice('Подзвоніть нам, будь ласка.')).toMatchObject({ issue_keys: [] });
    expect((await call('PUT', `/stores/${store.storeId}/billing`, { tills_included: 4 })).json()).toMatchObject({ notice_lifted: false });
    await call('PUT', `/stores/${store.storeId}/billing`, { paid_until: yesterday });
    const ownWord = await payUntil(monthOn);
    expect(ownWord).toMatchObject({ issues: [], notice_lifted: false, notice: { text: 'Подзвоніть нам, будь ласка.' } });

    // Sent for a late payment AND two devices too many: paying stays silent about the devices,
    // so the notice stays; once the devices are gone too, the next write takes it back.
    await addTills(store.storeId, 2, 'tablet');
    await call('PUT', `/stores/${store.storeId}/billing`, { paid_until: yesterday });
    const both = await billingOf(store.storeId);
    expect(both.issues.map((i: { kind: string }) => i.kind)).toEqual(['overdue', 'tills']);
    expect(await notice(both.suggested_notice)).toMatchObject({ issue_keys: ['overdue', 'tills'] });
    expect(await payUntil(twoMonths)).toMatchObject({ notice_lifted: false, issues: [expect.objectContaining({ kind: 'tills' })] });
    await pool.query(
      `UPDATE pos_devices SET last_seen_at = NOW() - INTERVAL '40 days'
        WHERE id IN (SELECT id FROM pos_devices WHERE store_id = $1 AND shell = 'tablet' AND last_seen_at > NOW() - INTERVAL '1 day' ORDER BY id DESC LIMIT 2)`,
      [store.storeId]
    );
    expect((await call('PUT', `/stores/${store.storeId}/billing`, { paid_until: monthOn })).json()).toMatchObject({
      issues: [],
      notice: null,
      notice_lifted: true,
    });
  });

  it('never shows the ledger to the store it is about', async () => {
    for (const url of ['/api/pos/me', '/api/pos/store']) {
      const res = await app.inject({ method: 'GET', url, headers: auth(store.ownerToken) });
      expect(res.statusCode).toBe(200);
      expect(res.body).not.toContain(NOTE);
      expect(res.body).not.toContain('paid_until');
      expect(res.body).not.toContain('price_cents');
    }
    const login = await app.inject({
      method: 'POST',
      url: '/api/pos/auth/owner/login',
      payload: { login: store.ownerLogin, password: store.ownerPassword },
    });
    expect(login.statusCode).toBe(200);
    expect(login.body).not.toContain(NOTE);
  });

  it('lists every store with its standing, and puts a store that is over its account on the overview', async () => {
    const yesterday = await dayFrom(-1);
    await call('PUT', `/stores/${store.storeId}/billing`, { paid_until: yesterday });
    const page = (await call('GET', '/billing')).json();
    const mine = page.stores.find((s: { store_id: number }) => s.store_id === store.storeId);
    expect(mine).toMatchObject({ slug: store.slug, status: 'live', measured: true, state: 'overdue', monthly_cents: 32_300 });
    expect(page.stores.find((s: { store_id: number }) => s.store_id === other.storeId)).toMatchObject({ account: null, state: 'untracked' });
    expect(page.summary.overdue).toBeGreaterThanOrEqual(1);
    expect(page.summary.mrr_cents).toBeGreaterThanOrEqual(32_300);
    expect(page.summary.untracked).toBeGreaterThanOrEqual(1);
    expect(page.plans.map((p: { id: string }) => p.id)).toEqual(['external-prro', 'cashalot-prro', 'custom']);
    expect(page.licence_notice).toBe(false);
    expect(page.defaults).toMatchObject({ tills_included: 4, due_soon_days: 7 });

    const overview = (await call('GET', '/overview')).json();
    expect(overview.billing).toMatchObject({ overdue: page.summary.overdue, mrr_cents: page.summary.mrr_cents });
    expect(overview.attention.find((a: { store_id: number; kind: string }) => a.store_id === store.storeId && a.kind === 'billing')).toMatchObject({
      tone: 'warn',
      text: expect.stringContaining('оплату прострочено на 1 день'),
    });
    // A store whose account is not kept is on nobody's list.
    expect(overview.attention.some((a: { store_id: number; kind: string }) => a.store_id === other.storeId && a.kind === 'billing')).toBe(false);
  });

  it('journals what a write changed in the ledger, and no route of it is missing from the journal', async () => {
    const journal = (await call('GET', `/audit?group=billing&store_id=${store.storeId}&limit=100`)).json();
    const actions = new Set(journal.items.map((i: { action: string }) => i.action));
    for (const action of ['billing.account', 'billing.addon', 'billing.payment', 'billing.payment_delete', 'billing.notice', 'billing.notice_clear']) {
      expect(actions.has(action), action).toBe(true);
    }
    const payment = journal.items.find((i: { action: string; changes: Array<{ field: string }> }) => i.action === 'billing.payment' && i.changes.some((c) => c.field === 'notice'));
    // The payment that left the store over nothing: the day moved, a payment was added, the notice went.
    expect(payment.changes.map((c: { field: string }) => c.field).sort()).toEqual(['billing_paid_until', 'notice', 'notice_audience', 'payments', 'payments_total']);
    expect(payment.changes.find((c: { field: string }) => c.field === 'notice').to).toBeNull();
    const priced = (await call('GET', `/audit?group=billing&module_id=${ID}&limit=100`)).json();
    expect(priced.items.some((i: { action: string }) => i.action === 'billing.price')).toBe(true);
  });

  it('stops keeping an account without forgetting the money that was taken, or the notice the store was shown', async () => {
    const before = await billingOf(store.storeId);
    expect(before.payments.length).toBeGreaterThan(0);
    // The store is late (the case above leaves it so) and is told: no longer measuring it is not its having paid.
    expect(before.state).toBe('overdue');
    await call('PUT', `/stores/${store.storeId}/notice`, { text: before.suggested_notice });
    const res = await call('DELETE', `/stores/${store.storeId}/billing`);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ account: null, state: 'untracked', addons: [], issues: [], notice_lifted: false });
    expect(res.json().notice?.text).toBe(before.suggested_notice);
    expect(res.json().payments).toHaveLength(before.payments.length);
    await call('DELETE', `/stores/${store.storeId}/notice`);
    // A module that is no longer a paid extra makes nobody «over».
    await call('PUT', `/stores/${store.storeId}/billing`, { plan: 'custom', price_cents: 0, launch_free: false });
    expect((await billingOf(store.storeId)).unbilled).toHaveLength(1);
    const prices = (await call('DELETE', `/billing/addons/${ID}`)).json().prices as Array<{ module_id: string }>;
    expect(prices.some((p) => p.module_id === ID)).toBe(false);
    expect((await billingOf(store.storeId))).toMatchObject({ unbilled: [], issues: [], state: 'free' });
  });

  it('opens a new account in a free launch on the tariff of the store’s own ПРРО, and charges nothing while it runs (Д21, Д22)', async () => {
    await pool.query(`INSERT INTO pos_fiscal_settings (store_id, enabled, provider) VALUES ($1, TRUE, 'cashalot')`, [other.storeId]);
    const opened = (await call('PUT', `/stores/${other.storeId}/billing`, {})).json();
    expect(opened.account).toMatchObject({ plan: 'cashalot-prro', price_cents: 20_000, launch_free: true, launch_until: null });
    expect(opened).toMatchObject({ state: 'launch', monthly_cents: 0, recurring_cents: 20_000, days_left: null });

    const until = await dayFrom(10);
    expect((await call('PUT', `/stores/${other.storeId}/billing`, { launch_until: until })).json()).toMatchObject({
      account: { launch_free: true, launch_until: until },
      state: 'launch',
      days_left: 10,
    });
    // «Роздача» at a price of this store's own: nothing — and still its four devices.
    const pass = (await call('PUT', `/stores/${other.storeId}/billing/addons/pass`, { price_cents: 0 })).json();
    expect(pass.addons.find((a: { module_id: string }) => a.module_id === 'pass')).toMatchObject({ price_cents: 0, period: 'month', settled: null });
    expect(pass).toMatchObject({ recurring_cents: 20_000, devices_included: 8 });
    // «Борги» paid once: free during the launch, waiting for the owner's decision.
    const debts = (await call('PUT', `/stores/${other.storeId}/billing/addons/debts`, {})).json();
    expect(debts.launch_once).toEqual([expect.objectContaining({ module_id: 'debts', price_cents: 40_000 })]);

    const page = (await call('GET', '/billing')).json();
    expect(page.summary.launch).toBeGreaterThanOrEqual(1);
    expect(page.summary.launch_recurring_cents).toBeGreaterThanOrEqual(20_000);
    expect(page.summary.launch_once).toBeGreaterThanOrEqual(1);
  });

  it('writes the owner’s decision on a one-time extra down, with its money when they pay', async () => {
    for (const [moduleId, body, status] of [
      ['debts', { outcome: 'maybe' }, 400],
      ['debts', { outcome: 'paid', method: 'barter' }, 400],
      // A monthly extra is paid with the tariff: there is nothing to decide on it.
      ['pass', { outcome: 'paid' }, 400],
      ['tables', { outcome: 'paid' }, 404],
    ] as const) {
      expect((await call('POST', `/stores/${other.storeId}/billing/addons/${moduleId}/settle`, body)).statusCode, `${moduleId} ${JSON.stringify(body)}`).toBe(status);
    }
    const paid = (await call('POST', `/stores/${other.storeId}/billing/addons/debts/settle`, { outcome: 'paid', method: 'cash' })).json();
    expect(paid.addons.find((a: { module_id: string }) => a.module_id === 'debts').settled).toBe('paid');
    expect(paid.launch_once).toEqual([]);
    expect(paid.payments[0]).toMatchObject({ amount_cents: 40_000, paid_until: null, method: 'cash', note: expect.stringContaining('разово') });
    // A payment for a one-time extra moves no «paid until».
    expect(paid.account.paid_until).toBeNull();
    expect((await call('POST', `/stores/${other.storeId}/billing/addons/debts/settle`, { outcome: 'waived' })).statusCode).toBe(409);
    // Taking the decision back leaves the money where it is.
    const undone = (await call('POST', `/stores/${other.storeId}/billing/addons/debts/settle`, { outcome: null })).json();
    expect(undone.addons.find((a: { module_id: string }) => a.module_id === 'debts').settled).toBeNull();
    expect(undone.payments).toHaveLength(paid.payments.length);
    expect(undone.launch_once).toHaveLength(1);
    const waived = (await call('POST', `/stores/${other.storeId}/billing/addons/debts/settle`, { outcome: 'waived' })).json();
    expect(waived.addons.find((a: { module_id: string }) => a.module_id === 'debts').settled).toBe('waived');
    expect(waived.payments).toHaveLength(paid.payments.length);

    const journal = (await call('GET', `/audit?group=billing&store_id=${other.storeId}&limit=100`)).json();
    const settle = journal.items.find((i: { action: string }) => i.action === 'billing.addon_settle');
    expect(settle.changes.map((c: { field: string }) => c.field)).toContain('addon_settled:debts');
    expect(journal.items.find((i: { action: string }) => i.action === 'billing.account').changes.map((c: { field: string }) => c.field)).toContain('billing_launch');
  });

  it('after the launch the store is late from the day after it, and turning the launch off forgets its day', async () => {
    const over = (await call('PUT', `/stores/${other.storeId}/billing`, { launch_until: await dayFrom(-3) })).json();
    expect(over).toMatchObject({ state: 'overdue', monthly_cents: 20_000, launch_over: true });
    expect(over.issues[0].text).toMatch(/оплату прострочено на 3 дні \(безкоштовний запуск до /);
    const off = (await call('PUT', `/stores/${other.storeId}/billing`, { launch_free: false, launch_until: await dayFrom(30) })).json();
    expect(off.account).toMatchObject({ launch_free: false, launch_until: null });
    expect(off.state).toBe('undated');
  });
});
