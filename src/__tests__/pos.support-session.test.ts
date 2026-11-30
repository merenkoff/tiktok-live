// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.support-session.test.ts
//
// «Увійти як власник» (TechDocs/POS_SUPER_ADMIN_V2.md, СА9): a thirty-minute
// session of a store's owner for the super admin. What this file holds:
//   - it is given only to the super admin, only for an active owner, only with
//     a reason — and the journal keeps the reason, never the token;
//   - it reads what the owner reads and WRITES only the routes of
//     `core/support.ts` (the sweep walks every route of the plugin);
//   - what the owner of the platform closed stays closed: money, the tax
//     office, the QR-payment requisites, the menu's address;
//   - every write it makes is a row of the journal, with secrets and personal
//     data blotted out, and the store's own records name «Підтримка».

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import {
  SUPPORT_CLOSED_READS,
  SUPPORT_DISPLAY_NAME,
  SUPPORT_FISCAL_FORBIDDEN,
  SUPPORT_FORBIDDEN,
  SUPPORT_JOURNAL_DOWN,
  SUPPORT_QR_FORBIDDEN,
  SUPPORT_SESSION_MINUTES,
  SUPPORT_UNJOURNALLED,
  SUPPORT_WRITES,
  supportFiscalSwitch,
  supportMay,
} from '../pos/core/support.js';
import { issueSuperToken, SUPER_TOKEN_TTL_MS } from '../pos/core/superAuth.js';
import { breakJournalForTests, type AuditRow } from '../pos/super-audit.js';
import {
  applyPosMigrations,
  auth,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  hasDb,
  seedProduct,
  type TestStore,
} from './helpers/pos-fixtures.js';

const PASSWORD = 'correct-horse-battery-staple';
const octet = () => 1 + Math.floor(Math.random() * 250);
const IP = `10.79.${octet()}.${octet()}`;

describe('what a support session may write', () => {
  it('reads everything and writes only what is named', () => {
    expect(supportMay('GET', '/api/pos/sales')).toBe(true);
    expect(supportMay('GET', undefined)).toBe(true);
    // A printer's queue leases what it hands out: not a read.
    expect(supportMay('GET', '/api/pos/sales/print-queue')).toBe(false);
    expect(supportMay('PATCH', '/api/pos/products/:id')).toBe(true);
    expect(supportMay('patch', '/api/pos/fiscal/settings')).toBe(true);
    expect(supportMay('POST', '/api/pos/sales/complete')).toBe(false);
    // A write whose route is unknown is a write nobody allowed.
    expect(supportMay('POST', undefined)).toBe(false);
    expect(supportMay('POST', '/api/pos/something/new')).toBe(false);
    for (const key of SUPPORT_UNJOURNALLED) expect(SUPPORT_WRITES.has(key)).toBe(true);
  });

  it('keeps closed what the owner of the platform closed — money, the tax office, the menu’s address', () => {
    for (const key of [
      'POST /sales/complete',
      'POST /sales/:id/void',
      'POST /sales/:id/refunds',
      'POST /sales/:id/exchange',
      'POST /bills/:id/pay',
      'POST /bills/:id/fire',
      'POST /debts/issue',
      'POST /debts/customers/:id/pay',
      'POST /debts/customers/:id/writeoff',
      'POST /fiscal/shift/open',
      'POST /fiscal/shift/close',
      'POST /fiscal/service',
      'POST /fiscal/x-report',
      'POST /fiscal/register/handover/force',
      'POST /fiscal/offline/lease',
      'POST /qr/invoice',
      'POST /store/public-menu/rotate',
      // A token that would outlive the visit.
      'POST /live/session-token',
    ]) {
      expect(SUPPORT_WRITES.has(key), key).toBe(false);
    }
  });

  it('tells a ПРРО switch from its keys: on/off, provider, offline mode and test mode are the owner’s', () => {
    const stored = { enabled: true, provider: 'cashalot', offline_mode: false, config: { testing: true, taxes: [] } };
    expect(supportFiscalSwitch({ enabled: false }, stored)).toBe('enabled');
    expect(supportFiscalSwitch({ provider: 'checkbox' }, stored)).toBe('provider');
    expect(supportFiscalSwitch({ offline_mode: true }, stored)).toBe('offline_mode');
    // A config that leaves `testing` out turns it off — the adapter reads it so.
    expect(supportFiscalSwitch({ config: { taxes: [] } }, stored)).toBe('testing');
    // Sent back as they are, and the keys, the tax table, the receipt: not switches.
    expect(supportFiscalSwitch({ enabled: true, provider: 'cashalot', offline_mode: false, config: { testing: true, taxes: [1] } }, stored)).toBeNull();
    expect(supportFiscalSwitch({ secrets: { key_pin: 'x' }, default_tax_code: 'А', receipt_width: 48 } as never, stored)).toBeNull();
    // No row yet is ПРРО off.
    expect(supportFiscalSwitch({ enabled: false, provider: null }, null)).toBeNull();
    expect(supportFiscalSwitch({ enabled: true }, null)).toBe('enabled');
  });
});

describe.skipIf(!hasDb)('«Увійти як власник»', () => {
  let app: FastifyInstance;
  let store: TestStore;
  let other: TestStore;
  let superToken = '';

  const superHeaders = () => ({ 'x-pos-super-token': superToken, 'x-real-ip': IP });
  const start = (storeId: number, staffId: number, payload: unknown = { reason: 'Власниця попросила налаштувати меню' }, headers: Record<string, string> = superHeaders()) =>
    app.inject({ method: 'POST', url: `/api/pos/super/stores/${storeId}/staff/${staffId}/support-session`, headers, payload: payload as object });
  const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH', path: string, token: string, payload?: unknown) =>
    app.inject({
      method,
      url: `/api/pos${path}`,
      headers: { ...auth(token), 'x-real-ip': IP },
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  const rows = async (action: string): Promise<AuditRow[]> =>
    (await pool.query(`SELECT * FROM pos_super_audit WHERE ip = $1 AND action = $2 ORDER BY id DESC`, [IP, action])).rows as AuditRow[];
  /** A fresh visit to `store`: its token and its number. */
  const visit = async (): Promise<{ token: string; id: number }> => {
    const res = await start(store.storeId, store.ownerId);
    expect(res.statusCode).toBe(201);
    return { token: res.json().auth.token, id: res.json().support_id };
  };

  beforeAll(async () => {
    process.env.POS_SUPER_PASSWORD = PASSWORD;
    await applyPosMigrations();
    app = await buildPosTestApp();
    store = await createTestStore('sup_a');
    other = await createTestStore('sup_b');
    const login = await app.inject({ method: 'POST', url: '/api/pos/super/login', headers: { 'x-real-ip': IP }, payload: { password: PASSWORD } });
    superToken = login.json().token;
  }, 120000);

  afterAll(async () => {
    await pool.query(`DELETE FROM pos_super_audit WHERE ip = $1`, [IP]);
    await pool.query(`DELETE FROM pos_super_login_attempts WHERE ip = ANY($1)`, [[IP, '10.81.0.3']]);
    await pool.query(`DELETE FROM pos_super_audit WHERE ip = '10.81.0.3'`);
    await app?.close();
    for (const id of [store?.storeId, other?.storeId]) await dropTestStore(id);
    delete process.env.POS_SUPER_PASSWORD;
  });

  it('is the super admin’s to give: for an active owner of that store, with a reason', async () => {
    // Not a store session's, and not nobody's.
    expect((await start(store.storeId, store.ownerId, undefined, {})).statusCode).toBe(401);
    expect((await start(store.storeId, store.ownerId, undefined, auth(store.ownerToken))).statusCode).toBe(401);

    for (const payload of [{}, { reason: '' }, { reason: ' ок ' }, { reason: 42 }]) {
      const refused = await start(store.storeId, store.ownerId, payload);
      expect(refused.statusCode, JSON.stringify(payload)).toBe(400);
      expect(refused.json().error).toContain('Вкажіть причину');
    }
    // A seller is not an owner; another store's owner is not this store's.
    expect((await start(store.storeId, store.sellerId)).statusCode).toBe(404);
    expect((await start(store.storeId, other.ownerId)).statusCode).toBe(404);
    expect((await start(999999999, store.ownerId)).statusCode).toBe(404);
    expect(await rows('support.start')).toEqual([]);

    const before = Date.now();
    const res = await start(store.storeId, store.ownerId, { reason: '  Олена просила подивитись, чому не друкує  ' });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body).toMatchObject({ staff_id: store.ownerId, login: store.ownerLogin });
    expect(body.support_id).toBeGreaterThan(0);
    expect(body.auth.staff).toMatchObject({ id: store.ownerId, role: 'owner', display_name: SUPPORT_DISPLAY_NAME, blocked_sections: [] });
    expect(body.auth.store.id).toBe(store.storeId);
    // Thirty minutes, and the answer says so twice: the session's own expiry and the strip's.
    const expires = new Date(body.auth.expires_at).getTime();
    expect(expires - before).toBeGreaterThan((SUPPORT_SESSION_MINUTES - 1) * 60_000);
    expect(expires - before).toBeLessThan((SUPPORT_SESSION_MINUTES + 1) * 60_000);
    expect(body.auth.support).toMatchObject({ expires_at: body.auth.expires_at });
    // The strip counts down from the server's own clock.
    expect(body.auth.support.seconds_left).toBeGreaterThan((SUPPORT_SESSION_MINUTES - 1) * 60);
    expect(body.auth.support.seconds_left).toBeLessThanOrEqual(SUPPORT_SESSION_MINUTES * 60);

    // The journal keeps the reason and who was entered — never the token.
    const [row] = await rows('support.start');
    expect(row.store_ids.map(Number)).toEqual([store.storeId]);
    expect(row.reason).toBe('Олена просила подивитись, чому не друкує');
    expect(row.details).toMatchObject({ staff_id: store.ownerId, login: store.ownerLogin, support_id: body.support_id, expires_at: body.auth.expires_at });
    // Which super login asked: a fingerprint, never the token.
    expect(row.session).toMatch(/^[0-9a-f]{12}$/);
    expect(JSON.stringify(row)).not.toContain(body.auth.token);
    expect(JSON.stringify(row)).not.toContain(superToken);
  });

  it('is not given when the journal cannot take it — and no write of a visit is made unrecorded', async () => {
    const visits = async () =>
      Number((await pool.query(`SELECT count(*) FROM pos_support_sessions WHERE store_id = $1`, [store.storeId])).rows[0].count);
    const { token } = await visit();
    const before = await visits();
    const name = (await call('GET', '/store', store.ownerToken)).json().name;
    breakJournalForTests(true);
    try {
      expect((await start(store.storeId, store.ownerId)).statusCode).toBe(500);
      expect(await visits()).toBe(before);
      const refused = await call('PATCH', '/store', token, { name: 'Без журналу' });
      expect(refused.statusCode).toBe(503);
      expect(refused.json()).toEqual({ error: SUPPORT_JOURNAL_DOWN, code: 'support_journal' });
      // Reading needs no row.
      expect((await call('GET', '/store', token)).statusCode).toBe(200);
    } finally {
      breakJournalForTests(false);
    }
    expect((await call('GET', '/store', store.ownerToken)).json().name).toBe(name);
  });

  it('never outlives the super login that gave it, and ends with the super password', async () => {
    // A super token with ten minutes left gives a visit of ten minutes, not thirty.
    const short = issueSuperToken(Date.now() - SUPER_TOKEN_TTL_MS + 10 * 60_000)!.token;
    const res = await start(store.storeId, store.ownerId, undefined, { 'x-pos-super-token': short, 'x-real-ip': IP });
    expect(res.statusCode).toBe(201);
    const left = new Date(res.json().auth.expires_at).getTime() - Date.now();
    expect(left).toBeLessThanOrEqual(10 * 60_000);
    expect(left).toBeGreaterThan(9 * 60_000);

    const { token } = await visit();
    expect((await call('GET', '/me', token)).statusCode).toBe(200);
    process.env.POS_SUPER_PASSWORD = `${PASSWORD}-rotated`;
    try {
      // The lost laptop's visit is over the moment the password changes.
      expect((await call('GET', '/me', token)).statusCode).toBe(401);
      // The owner's own session does not care.
      expect((await call('GET', '/me', store.ownerToken)).statusCode).toBe(200);
    } finally {
      process.env.POS_SUPER_PASSWORD = PASSWORD;
    }
    expect((await call('GET', '/me', token)).statusCode).toBe(200);
  });

  it('is the owner’s to read, says what it is at /me, and is never extended', async () => {
    const { token } = await visit();
    const me = await call('GET', '/me', token);
    expect(me.statusCode).toBe(200);
    expect(me.json().support).toMatchObject({ expires_at: me.json().expires_at });
    expect(me.json().staff.display_name).toBe(SUPPORT_DISPLAY_NAME);
    // The owner's reads: the staff list is owner-only.
    expect((await call('GET', '/staff', token)).statusCode).toBe(200);
    expect((await call('GET', '/sales', token)).statusCode).toBe(200);
    // Reading /me twice does not move the end.
    expect((await call('GET', '/me', token)).json().expires_at).toBe(me.json().expires_at);

    // The owner's own session knows nothing of any of it.
    const own = (await call('GET', '/me', store.ownerToken)).json();
    expect(own).not.toHaveProperty('support');
    expect(own.staff.display_name).not.toBe(SUPPORT_DISPLAY_NAME);
    expect(JSON.stringify(own)).not.toContain('Власниця попросила');

    // Out of time is out: the session answers like any expired one.
    await pool.query(`UPDATE pos_sessions SET expires_at = NOW() - INTERVAL '1 second' WHERE token = $1`, [token]);
    expect((await call('GET', '/me', token)).statusCode).toBe(401);
  });

  it('does not pass for the owner signing in: the operator’s dates of «last sign-in» do not move', async () => {
    const card = async () => {
      const res = await app.inject({ method: 'GET', url: `/api/pos/super/stores/${store.storeId}`, headers: superHeaders() });
      const owner = (res.json().staff as Array<{ id: number; last_login_at: string | null }>).find((s) => s.id === store.ownerId);
      return owner?.last_login_at ?? null;
    };
    const list = async () => {
      const res = await app.inject({ method: 'GET', url: '/api/pos/super/stores', headers: superHeaders() });
      return (res.json() as Array<{ id: number; last_login_at: string | null }>).find((s) => s.id === store.storeId)?.last_login_at ?? null;
    };
    const [cardBefore, listBefore] = [await card(), await list()];
    await visit();
    expect(await card()).toBe(cardBefore);
    expect(await list()).toBe(listBefore);
  });

  it('writes what it may, is refused the rest, and every write it makes is in the journal', async () => {
    const { token, id } = await visit();
    const written = async () => (await rows('support.write')).filter((r) => (r.details as { support_id?: number }).support_id === id);

    // A read leaves nothing.
    expect((await call('GET', '/store', token)).statusCode).toBe(200);
    expect(await written()).toEqual([]);

    // The store's settings.
    const renamed = await call('PATCH', '/store', token, { name: 'Кав’ярня після підтримки' });
    expect(renamed.statusCode).toBe(200);
    expect((await call('GET', '/store', store.ownerToken)).json().name).toBe('Кав’ярня після підтримки');

    // A new person with a PIN: allowed — and the PIN is not in the journal.
    const hired = await call('POST', '/staff', token, { display_name: 'Нова касирка', pin: '4826' });
    expect(hired.statusCode).toBeLessThan(300);

    // Money and the tax office: refused in words, and nothing is written.
    for (const [method, path] of [
      ['POST', '/sales/complete'],
      ['POST', '/sales/1/refunds'],
      ['POST', '/bills/1/pay'],
      ['POST', '/debts/customers/1/pay'],
      ['POST', '/fiscal/shift/open'],
      ['POST', '/fiscal/service'],
      ['POST', '/store/public-menu/rotate'],
      ['POST', '/live/session-token'],
      ['POST', '/customers'],
    ] as const) {
      const refused = await call(method, path, token, {});
      expect(refused.statusCode, path).toBe(403);
      expect(refused.json()).toEqual({ error: SUPPORT_FORBIDDEN, code: 'support_forbidden' });
    }
    // …while the owner's own session is asked the real question by the same routes.
    expect((await call('POST', '/customers', store.ownerToken, {})).json().code).not.toBe('support_forbidden');

    const journal = await written();
    expect(journal.map((r) => (r.details as { route: string }).route)).toEqual(['POST /staff', 'PATCH /store']);
    expect(journal[1]).toMatchObject({ store_ids: expect.anything(), ip: IP, reason: null });
    expect(journal[1].store_ids.map(Number)).toEqual([store.storeId]);
    expect(journal[1].details).toMatchObject({ support_id: id, route: 'PATCH /store', body: { name: 'Кав’ярня після підтримки' } });
    expect(journal[0].details).toMatchObject({ body: { display_name: 'Нова касирка', pin: '•••' } });
    expect(JSON.stringify(journal)).not.toContain('4826');
    expect(JSON.stringify(journal)).not.toContain(token);
  });

  it('sees the QR-payment requisites and cannot change where the money goes', async () => {
    const { token } = await visit();
    await pool.query(`UPDATE pos_stores SET qr_iban = 'UA213223130000026007233566001', qr_recipient = 'ФОП Власниця' WHERE id = $1`, [store.storeId]);
    const seen = (await call('GET', '/store', token)).json();
    expect(seen.qr_iban).toBe('UA213223130000026007233566001');

    for (const change of [{ qr_iban: 'UA000000000000000000000000000' }, { qr_recipient: 'Хтось інший' }, { qr_payment_enabled: !seen.qr_payment_enabled }, { qr_iban: null }]) {
      const refused = await call('PATCH', '/store', token, { name: 'Не збережеться', ...change });
      expect(refused.statusCode, JSON.stringify(change)).toBe(403);
      expect(refused.json()).toEqual({ error: SUPPORT_QR_FORBIDDEN, code: 'support_forbidden' });
    }
    // A refused save wrote nothing — and neither did the journal: its row went with it.
    expect(
      (await rows('support.write')).filter((r) => JSON.stringify(r.details).includes('Не збережеться'))
    ).toEqual([]);
    const after = (await call('GET', '/store', store.ownerToken)).json();
    expect(after).toMatchObject({ qr_iban: 'UA213223130000026007233566001', qr_recipient: 'ФОП Власниця', qr_payment_enabled: seen.qr_payment_enabled });
    expect(after.name).not.toBe('Не збережеться');

    // The settings page sends the requisites back with every save: the same values are not a change.
    const same = await call('PATCH', '/store', token, {
      name: 'Збережеться',
      qr_iban: seen.qr_iban,
      qr_recipient: 'ФОП Власниця',
      qr_edrpou: '',
      qr_payment_enabled: seen.qr_payment_enabled,
      qr_payment_mode: seen.qr_payment_mode,
    });
    expect(same.statusCode).toBe(200);
    expect((await call('GET', '/store', store.ownerToken)).json().name).toBe('Збережеться');
    // The owner changes them as before.
    expect((await call('PATCH', '/store', store.ownerToken, { qr_recipient: 'ФОП Нова' })).statusCode).toBe(200);
  });

  it('signs the store’s own records «Підтримка The Live Shop», not the owner’s name', async () => {
    const { token } = await visit();
    const { productId } = await seedProduct(store.storeId, { name: 'Латте для журналу' });
    const patched = await call('PATCH', `/products/${productId}`, token, { name: 'Латте після підтримки' });
    expect(patched.statusCode).toBe(200);
    const journal = (await call('GET', `/menu-changes?entity=product&entity_id=${productId}`, store.ownerToken)).json();
    expect(journal.changes[0]).toMatchObject({ staff_name: SUPPORT_DISPLAY_NAME, staff_role: 'owner' });
  });

  it('sets up the ПРРО’s keys but never switches it on or off', async () => {
    const { token } = await visit();
    for (const change of [{ enabled: true }, { provider: 'checkbox' }, { offline_mode: true }]) {
      const refused = await call('PATCH', '/fiscal/settings', token, change);
      expect(refused.statusCode, JSON.stringify(change)).toBe(403);
      expect(refused.json()).toEqual({ error: SUPPORT_FISCAL_FORBIDDEN, code: 'support_forbidden' });
    }
    const fiscal = (await call('GET', '/fiscal/settings', store.ownerToken)).json();
    expect(fiscal.enabled ?? false).toBe(false);
    // A switch sent back as it is passes the guard (whatever the route then says).
    const same = await call('PATCH', '/fiscal/settings', token, { enabled: fiscal.enabled ?? false });
    expect(same.json().code).not.toBe('support_forbidden');
  });

  it('journals the logins with a PIN it gave, for a day — and not once the owner sets their own', async () => {
    const { token, id } = await visit();
    const hired = await call('POST', '/staff', token, { display_name: 'Касирка з підтримки', pin: '5917' });
    expect(hired.statusCode).toBe(201);
    const staffId = hired.json().id as number;
    const pinLogin = (pin: string) =>
      app.inject({ method: 'POST', url: '/api/pos/auth/staff/pin', headers: { 'x-real-ip': IP }, payload: { store_slug: store.slug, pin } });
    const logins = async () =>
      (await rows('support.pin_login')).filter((r) => (r.details as { staff_id?: number }).staff_id === staffId);

    expect((await pinLogin('5917')).statusCode).toBe(200);
    const [row] = await logins();
    expect(row).toMatchObject({ ip: IP, details: { support_id: id, staff_id: staffId } });
    expect(row.store_ids.map(Number)).toEqual([store.storeId]);
    expect(JSON.stringify(row)).not.toContain('5917');

    // A login the journal cannot take is not given.
    breakJournalForTests(true);
    try {
      expect((await pinLogin('5917')).statusCode).toBe(503);
    } finally {
      breakJournalForTests(false);
    }

    // The owner's own new PIN ends the watch.
    expect((await call('POST', `/staff/${staffId}/pin`, store.ownerToken, { pin: '6038' })).statusCode).toBe(200);
    expect((await pinLogin('6038')).statusCode).toBe(200);
    expect(await logins()).toHaveLength(1);
  });

  it('names «Підтримка The Live Shop» on the stock it moved, in the store’s own history', async () => {
    const { token } = await visit();
    const { variantId } = await seedProduct(store.storeId, { name: 'Молоко для журналу', quantity: 10 });
    expect((await call('POST', '/stock/adjust', token, { variant_id: variantId, delta: 5, note: 'підтримка' })).statusCode).toBeLessThan(300);
    expect((await call('POST', '/stock/adjust', store.ownerToken, { variant_id: variantId, delta: 2, note: 'власник' })).statusCode).toBeLessThan(300);
    const history = (await call('GET', `/stock/reports/movements?variant_id=${variantId}`, store.ownerToken)).json() as Array<{
      delta: number;
      staff_name: string | null;
    }>;
    expect(history.find((m) => m.delta === 5)?.staff_name).toBe(SUPPORT_DISPLAY_NAME);
    expect(history.find((m) => m.delta === 2)?.staff_name).not.toBe(SUPPORT_DISPLAY_NAME);
  });

  it('ends by «Завершити»: the journal says so and the token is dead', async () => {
    const { token, id } = await visit();
    expect((await call('POST', '/auth/logout', token)).statusCode).toBe(200);
    expect((await call('GET', '/me', token)).statusCode).toBe(401);
    const ended = (await rows('support.end')).filter((r) => (r.details as { support_id?: number }).support_id === id);
    expect(ended).toHaveLength(1);
    expect(ended[0].details).toEqual({ support_id: id, route: 'POST /auth/logout' });
    const row = (await pool.query(`SELECT ended_at FROM pos_support_sessions WHERE id = $1`, [id])).rows[0];
    expect(row.ended_at).not.toBeNull();
    // The owner signing out of their own session ends no visit and writes no row.
    const own = await app.inject({ method: 'POST', url: '/api/pos/auth/owner/login', payload: { login: store.ownerLogin, password: store.ownerPassword, store_slug: store.slug } });
    expect(own.statusCode).toBe(200);
    expect((await call('POST', '/auth/logout', own.json().token)).statusCode).toBe(200);
    expect(await rows('support.end')).toHaveLength(1);
  });

  // ── the route sweep ─────────────────────────────────────────────────────

  it('passes the writes of `SUPPORT_WRITES` and no other — on every route of the plugin', async () => {
    const sweep = Fastify({ logger: false });
    const routes: Array<{ method: string; url: string }> = [];
    sweep.addHook('onRoute', (route) => {
      const methods = Array.isArray(route.method) ? route.method : [route.method];
      for (const method of methods) {
        if (method === 'HEAD' || method === 'OPTIONS') continue;
        routes.push({ method, url: route.url });
      }
    });
    const { registerPosPlugin } = await import('../pos/pos.plugin.js');
    await registerPosPlugin(sweep);
    await sweep.ready();
    // A store of its own: the sweep really calls the open writes, with empty bodies.
    const playground = await createTestStore('sup_sweep');
    const res = await start(playground.storeId, playground.ownerId);
    const token: string = res.json().auth.token;

    const registered = new Set<string>();
    const leaks: string[] = [];
    const closedOpen: string[] = [];
    const refusedReads: string[] = [];
    let staffRoutes = 0;
    try {
      for (const { method, url } of routes) {
        if (!url.startsWith('/api/pos/') || url.includes('*')) continue;
        const key = `${method} ${url.slice('/api/pos'.length)}`;
        registered.add(key);
        // Open, and calling it would end the session under test.
        if (key === 'POST /auth/logout') continue;
        const concrete = url.replace(/:[A-Za-z_]+/g, '999999999');
        const send = (bearer?: string) =>
          sweep.inject({
            method: method as 'GET',
            url: concrete,
            // An address of its own: the sweep also knocks on the super admin's door, which counts misses per address.
            headers: { ...(bearer ? auth(bearer) : {}), 'x-real-ip': '10.81.0.3' },
            ...(method === 'GET' || method === 'DELETE' ? {} : { payload: {} }),
          });
        if ((await send()).statusCode !== 401) continue; // not behind a staff login
        const asSeller = (await send(playground.sellerToken)).statusCode;
        if (asSeller === 401 || asSeller === 429) continue; // another kind of login (the super admin's door counts misses)
        staffRoutes++;
        const answer = await send(token);
        const forbidden = answer.statusCode === 403 && answer.json().code === 'support_forbidden';
        if (method === 'GET') {
          if (forbidden) refusedReads.push(key);
          continue;
        }
        if (SUPPORT_WRITES.has(key) && forbidden) closedOpen.push(key);
        if (!SUPPORT_WRITES.has(key) && !forbidden) leaks.push(`${key} → ${answer.statusCode}`);
      }
    } finally {
      await sweep.close();
      await dropTestStore(playground.storeId);
    }
    expect(leaks).toEqual([]);
    expect(closedOpen).toEqual([]);
    expect(refusedReads.sort()).toEqual([...SUPPORT_CLOSED_READS].sort());
    // Every route the list names exists: a renamed route must not leave a dead permission behind.
    expect([...SUPPORT_WRITES, ...SUPPORT_CLOSED_READS].filter((key) => !registered.has(key))).toEqual([]);
    expect(staffRoutes).toBeGreaterThan(150);
  }, 180000);
});
