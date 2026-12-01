// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.super.overview.test.ts — the super admin's «Огляд» and a
// store's 360 card against a real database (TechDocs/POS_SUPER_ADMIN_V2.md,
// СА2): what a store did lately as the list counts it, the operator's own
// status / contact / note, and that none of it ever reaches a store session.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { issueSuperToken } from '../pos/core/superAuth.js';
import {
  applyPosMigrations,
  auth,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  dropTestStoreGroup,
  hasDb,
  type TestStore,
} from './helpers/pos-fixtures.js';

const SUPER_PASSWORD = 'correct-horse-battery-staple';

describe.skipIf(!hasDb)('super admin: overview and the store card', () => {
  let app: FastifyInstance;
  let busy: TestStore;
  let quiet: TestStore;
  let token = '';
  const created: number[] = [];
  let receipt = 0;

  const superGet = (url: string) => app.inject({ method: 'GET', url: `/api/pos/super${url}`, headers: { 'x-pos-super-token': token } });
  const superPatch = (id: number, payload: Record<string, unknown>) =>
    app.inject({ method: 'PATCH', url: `/api/pos/super/stores/${id}`, headers: { 'x-pos-super-token': token }, payload });

  /**
   * A sale `daysAgo` days back on the STORE's calendar, at the same time of
   * day — never `NOW() - INTERVAL`, which on the night the clocks change is
   * not «yesterday».
   */
  async function sale(store: TestStore, daysAgo: number, opts: { cents?: number; status?: string } = {}) {
    receipt += 1;
    await pool.query(
      `INSERT INTO pos_sales (store_id, staff_id, receipt_number, status, subtotal_cents, total_cents, created_at)
       SELECT $1, $2, $3, $4, $5, $5,
              ((NOW() AT TIME ZONE st.timezone) - make_interval(days => $6)) AT TIME ZONE st.timezone
         FROM pos_stores st WHERE st.id = $1`,
      [store.storeId, store.sellerId, `OV-${receipt}`, opts.status ?? 'completed', opts.cents ?? 10000, daysAgo]
    );
  }

  const rowOf = async (id: number) => (superGet('/stores').then((res) => (res.json() as Array<{ id: number }>).find((s) => s.id === id)) as Promise<any>);

  beforeAll(async () => {
    process.env.POS_SUPER_PASSWORD = SUPER_PASSWORD;
    await applyPosMigrations();
    app = await buildPosTestApp();
    busy = await createTestStore('ovbusy');
    quiet = await createTestStore('ovquiet');
    token = issueSuperToken()!.token;

    // «busy»: sells every day — two today, one on each of the 30 days before.
    await sale(busy, 0, { cents: 15000 });
    await sale(busy, 0, { cents: 5000 });
    for (let d = 1; d <= 30; d += 1) await sale(busy, d);
    // A voided sale today counts nowhere.
    await sale(busy, 0, { cents: 99900, status: 'voided' });
    // «quiet»: sold nearly every day for three weeks, then stopped four days ago.
    for (let d = 4; d <= 27; d += 1) await sale(quiet, d);
  }, 120000);

  afterAll(async () => {
    await app?.close();
    for (const id of created) await dropTestStore(id);
    await dropTestStore(busy?.storeId);
    await dropTestStore(quiet?.storeId);
    delete process.env.POS_SUPER_PASSWORD;
  });

  it('is the super admin’s alone', async () => {
    for (const url of ['/overview', `/stores/${busy.storeId}`]) {
      expect((await app.inject({ method: 'GET', url: `/api/pos/super${url}` })).statusCode).toBe(401);
      expect((await app.inject({ method: 'GET', url: `/api/pos/super${url}`, headers: auth(busy.ownerToken) })).statusCode).toBe(401);
    }
  });

  it('counts what a store did lately on the store’s own calendar, and leaves voided sales out', async () => {
    const row = await rowOf(busy.storeId);
    expect(row.status).toBe('live');
    expect(row.activity).toMatchObject({ receipts_today: 2, days_silent: 0, products: 0 });
    // Today's two and the six days before them at this hour or later…
    expect(row.activity.receipts_7d).toBeGreaterThanOrEqual(8);
    expect(row.activity.receipts_7d).toBeLessThanOrEqual(9);
    // …and every sale of the five weeks is in one bucket or the other.
    expect(row.activity.receipts_7d + row.activity.receipts_prev_28d).toBe(32);
    // The voided 999 ₴ is in neither the count nor the money.
    expect(row.activity.turnover_7d_cents).toBeLessThan(99900);
    expect(row.activity.first_sale_at).not.toBeNull();
    expect(row.health).toMatchObject({ band: 'ok', tone: 'ok', attention: false });
    expect(row.fiscal_attention).toEqual({ docs: 0, sessions: 0, shifts: 0 });
  });

  it('notices the store that sold every day and stopped', async () => {
    const row = await rowOf(quiet.storeId);
    expect(row.activity).toMatchObject({ receipts_today: 0, days_silent: 4, receipts_7d: 3 });
    expect(row.health).toEqual({ band: 'cliff', tone: 'danger', reason: 'продавав щодня й мовчить 4 дн.', attention: true });

    const overview = (await superGet('/overview')).json();
    const mine = overview.attention.filter((a: { store_id: number }) => a.store_id === quiet.storeId);
    expect(mine).toEqual([
      { store_id: quiet.storeId, name: expect.any(String), slug: quiet.slug, kind: 'health', tone: 'danger', text: 'продавав щодня й мовчить 4 дн.' },
    ]);
    expect(overview.attention.some((a: { store_id: number }) => a.store_id === busy.storeId)).toBe(false);
    expect(overview.counts.receipts_today).toBeGreaterThanOrEqual(2);
    expect(overview.counts.by_status.live).toBeGreaterThanOrEqual(2);
  });

  it('puts ПРРО work that will not resolve itself on the list', async () => {
    await pool.query(
      `INSERT INTO pos_fiscal_receipts
         (store_id, provider, doc_type, status, attempts, error_code, error_message, total_cents, provider_request_id)
       VALUES ($1, 'checkbox', 'service_in', 'abandoned', 6, 'rejected', 'Каса не відповідає', 0, gen_random_uuid())`,
      [busy.storeId]
    );
    const row = await rowOf(busy.storeId);
    expect(row.fiscal_attention.docs).toBe(1);

    const overview = (await superGet('/overview')).json();
    expect(overview.attention).toContainEqual(
      expect.objectContaining({ store_id: busy.storeId, kind: 'fiscal', tone: 'danger', text: '1 документ ПРРО не зареєстровано' })
    );
    const card = (await superGet(`/stores/${busy.storeId}`)).json();
    expect(card.fiscal.stuck).toEqual([
      expect.objectContaining({ doc_type: 'service_in', error: 'Каса не відповідає', register_no: 1 }),
    ]);
  });

  it('says when two owners name one TikTok account — one broadcast and one Nova Poshta key between them', async () => {
    const account = `ovtt${Date.now()}`;
    let groupId: number | null = null;
    try {
      // The same account as TikTok spells it: case-blind, with or without «@».
      await pool.query(`UPDATE pos_stores SET live_tiktok_username = $2 WHERE id = $1`, [busy.storeId, account]);
      await pool.query(`UPDATE pos_stores SET live_tiktok_username = $2 WHERE id = $1`, [quiet.storeId, ` @${account.toUpperCase()} `]);

      const row = await rowOf(busy.storeId);
      expect(row.tiktok_shared_with).toEqual([{ id: quiet.storeId, name: expect.any(String), same_group: false }]);
      const overview = (await superGet('/overview')).json();
      const clash = overview.attention.find((a: { store_id: number; kind: string }) => a.store_id === busy.storeId && a.kind === 'tiktok');
      expect(clash).toMatchObject({ tone: 'danger' });
      expect(clash.text).toContain(`TikTok @${account}`);
      expect(clash.text).toContain(row.tiktok_shared_with[0].name);
      expect(overview.attention.some((a: { store_id: number; kind: string }) => a.store_id === quiet.storeId && a.kind === 'tiktok')).toBe(true);

      // Two stores of one group are one owner: shown on the row, never an alarm.
      groupId = Number(
        (await pool.query(`INSERT INTO pos_store_groups (name) VALUES ('ovtt') RETURNING id`)).rows[0].id
      );
      await pool.query(`UPDATE pos_stores SET store_group_id = $2 WHERE id = ANY($1)`, [[busy.storeId, quiet.storeId], groupId]);
      expect((await rowOf(busy.storeId)).tiktok_shared_with).toEqual([{ id: quiet.storeId, name: expect.any(String), same_group: true }]);
      const grouped = (await superGet('/overview')).json();
      expect(grouped.attention.some((a: { kind: string; store_id: number }) => a.kind === 'tiktok' && [busy.storeId, quiet.storeId].includes(a.store_id))).toBe(false);
    } finally {
      await pool.query(`UPDATE pos_stores SET live_tiktok_username = NULL WHERE id = ANY($1)`, [[busy.storeId, quiet.storeId]]);
      await dropTestStoreGroup(groupId);
    }
    // An account nobody else names is no one's business.
    expect((await rowOf(busy.storeId)).tiktok_shared_with).toEqual([]);
  });

  it('keeps the operator’s status, contact and note — and an absent field as it was', async () => {
    const first = await superPatch(quiet.storeId, { status: 'paused', contact: '  Олена, +380 67 000 11 22  ', note: 'Ремонт до грудня' });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ status: 'paused', contact: 'Олена, +380 67 000 11 22', note: 'Ремонт до грудня' });
    // A store on pause is not measured, and leaves the list.
    expect(first.json().health).toMatchObject({ band: 'off', reason: 'на паузі', attention: false });
    const overview = (await superGet('/overview')).json();
    expect(overview.attention.some((a: { store_id: number }) => a.store_id === quiet.storeId)).toBe(false);

    const second = await superPatch(quiet.storeId, { status: 'live' });
    expect(second.json()).toMatchObject({ status: 'live', contact: 'Олена, +380 67 000 11 22', note: 'Ремонт до грудня' });
    const cleared = await superPatch(quiet.storeId, { note: '' });
    expect(cleared.json()).toMatchObject({ status: 'live', contact: 'Олена, +380 67 000 11 22', note: null });
  });

  it('refuses a status it does not know, and writes nothing of the same request', async () => {
    const res = await superPatch(quiet.storeId, { status: 'archived', enabled_modules: ['returns'] });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/Статус/);
    expect((await rowOf(quiet.storeId)).status).toBe('live');
    expect((await superPatch(quiet.storeId, { contact: 'x'.repeat(301) })).statusCode).toBe(400);
  });

  it('never shows the operator’s note to the store it is about', async () => {
    await superPatch(busy.storeId, { note: 'СЕКРЕТНА-НОТАТКА-ОПЕРАТОРА', contact: 'ТАЄМНИЙ-КОНТАКТ' });
    for (const url of ['/api/pos/me', '/api/pos/store']) {
      const res = await app.inject({ method: 'GET', url, headers: auth(busy.ownerToken) });
      expect(res.statusCode).toBe(200);
      expect(res.body).not.toContain('СЕКРЕТНА-НОТАТКА-ОПЕРАТОРА');
      expect(res.body).not.toContain('ТАЄМНИЙ-КОНТАКТ');
    }
    const login = await app.inject({
      method: 'POST',
      url: '/api/pos/auth/owner/login',
      payload: { login: busy.ownerLogin, password: busy.ownerPassword },
    });
    // A real login — the address was wrong until 2026-11-30, and a 404 leaks nothing.
    expect(login.statusCode).toBe(200);
    expect(login.body).not.toContain('СЕКРЕТНА-НОТАТКА-ОПЕРАТОРА');
  });

  it('draws a store’s card: its people, its last fortnight and the steps of connecting it', async () => {
    const res = await superGet(`/stores/${busy.storeId}`);
    expect(res.statusCode).toBe(200);
    const card = res.json();
    expect(card.store).toMatchObject({ id: busy.storeId, slug: busy.slug });
    expect(card.timezone).toBe('Europe/Kyiv');

    // The owner with the login support reaches them by; a seller's login stays theirs.
    expect(card.staff).toEqual([
      expect.objectContaining({ role: 'owner', login: busy.ownerLogin, is_active: true }),
      expect.objectContaining({ role: 'seller', login: null, is_active: true }),
    ]);
    expect(card.staff[0].last_login_at).not.toBeNull();

    // Fourteen days, oldest first, every one present; today has the two live sales.
    expect(card.days).toHaveLength(14);
    expect(card.days.at(-1)).toMatchObject({ receipts: 2, turnover_cents: 20000 });
    expect(card.days.slice(0, -1).every((d: { receipts: number }) => d.receipts === 1)).toBe(true);
    expect([...card.days].map((d: { day: string }) => d.day).sort()).toEqual(card.days.map((d: { day: string }) => d.day));

    const steps = Object.fromEntries(card.onboarding.map((s: { id: string; done: boolean }) => [s.id, s.done]));
    expect(steps).toEqual({ catalog: false, staff: true, printer: false, fiscal: false, first_sale: true, steady: true });
    // A boutique has no guests to speak of.
    expect(card.guests).toBeNull();
    expect(card.pin_locked_until).toBeNull();
  });

  it('answers 404 for a store that is not there and 400 for a number that is not one', async () => {
    expect((await superGet('/stores/999999999')).statusCode).toBe(404);
    expect((await superGet('/stores/abc')).statusCode).toBe(400);
  });

  it('opens a new store as a client being connected, in the overview’s own list', async () => {
    const slug = `ov-new-${String(Date.now()).slice(-6)}`;
    const res = await app.inject({
      method: 'POST',
      url: '/api/pos/super/stores',
      headers: { 'x-pos-super-token': token },
      payload: { name: 'Нова кав’ярня', slug, owner_login: `${slug}@test.local`, owner_password: 'new-owner-pass-42' },
    });
    expect(res.statusCode).toBe(201);
    const store = res.json();
    created.push(store.id);
    expect(store.status).toBe('onboarding');
    expect(store.health).toMatchObject({ band: 'setup', attention: false, reason: 'відкрито сьогодні, ще не продавав' });

    const overview = (await superGet('/overview')).json();
    expect(overview.onboarding).toContainEqual(expect.objectContaining({ store_id: store.id, slug, days: 0 }));
    expect(overview.attention.some((a: { store_id: number }) => a.store_id === store.id)).toBe(false);
  });
});
