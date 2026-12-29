// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.live-air.test.ts — «Зараз ефір» on the store's site for
// ANY broadcast it started (TechDocs/POS_LIVE_DESK.md §16.1).
//
// The real `startUserSession` / `stopUserSession` run here, with TikTok's
// connector and the LIVE schema's own tables (users, sessions) replaced; the
// stores, their codes and the storefront's answer are the real ones.
//
// What these tests hold:
//   - a store without a «код продажу» is said to be on the air, its comments
//     still go the old way (Ф14), no desk opens and no code for the chat is given;
//   - a store with codes answers as it always did, with `on_air` beside;
//   - two stores on one account: no desk for either, and both sites say it;
//   - «Стоп», TikTok's `streamEnd`, the 12-hour cap and a restarted server end it;
//   - a code added mid-broadcast opens the desk at the next start, not before.

import { EventEmitter } from 'events';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

const fake = vi.hoisted(() => ({
  /** The TikTok account each LIVE user broadcasts as. */
  accounts: new Map<number, string>(),
  connections: [] as Array<{ emit: (event: string, data?: unknown) => boolean }>,
  /** TikTok answers «not on air»: the test broadcast the owner runs without TikTok. */
  offline: false,
  nextSession: 1,
  reservations: [] as Array<Record<string, unknown>>,
}));

vi.mock('tiktok-live-connector', () => ({
  WebcastEvent: { CHAT: 'chat', STREAM_END: 'streamEnd' },
  TikTokLiveConnection: class extends EventEmitter {
    constructor() {
      super();
      fake.connections.push(this);
    }
    async connect() {
      if (fake.offline) throw new Error('The requested user is not online');
    }
    async disconnect() {}
  },
}));
vi.mock('../users/users.service.js', () => ({
  getFullUserData: async (id: number) => ({
    user: { id, tiktok_username: fake.accounts.get(id) },
    settings: { tiktok_username: fake.accounts.get(id), reservation_timeout_minutes: 10 },
  }),
}));
vi.mock('../sessions/sessions.service.js', () => ({
  createSession: async (user_id: number) => ({ id: fake.nextSession++, user_id, status: 'running', started_at: new Date() }),
  stopSession: async (id: number) => ({ id }),
  addSessionLog: async () => ({}),
  getSessionLogs: async () => [],
}));
vi.mock('../reservations.js', () => ({
  createReservation: async (input: Record<string, unknown>) => {
    fake.reservations.push(input);
    return { id: fake.reservations.length };
  },
}));
vi.mock('../pos/delivery/settings.service.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  liveNovaPoshtaCredentials: async () => ({ novaposhta_api_key: null, novaposhta_merchant_name: null }),
}));

import { pool } from '../db.js';
import { sessionManager } from '../sessions/sessions.manager.js';
import { startUserSession, stopUserSession } from '../sessions/sessions.startup.js';
import { forgetAirForTests, goOffAir, goOnAir, isOnAir } from '../pos/live-air.js';
import { invalidateLiveCodes, readDesk } from '../pos/live-desk.service.js';
import { BROADCAST_MAX_MINUTES } from '../pos/live-hold.js';
import { resetLiveVerifyLimitsForTests } from '../pos/live-verify.service.js';
import { applyPosMigrations, buildPosTestApp, createTestStore, dropTestStore, hasDb, seedProduct, type TestStore } from './helpers/pos-fixtures.js';

describe('the accounts on the air', () => {
  beforeEach(() => forgetAirForTests());

  it('knows an account from its start to its end, and no other', () => {
    goOnAir(1, ' evelin.kids ');
    expect(isOnAir('evelin.kids')).toBe(true);
    expect(isOnAir('evelin')).toBe(false);
    expect(isOnAir(null)).toBe(false);
    goOffAir(1);
    goOffAir(1);
    expect(isOnAir('evelin.kids')).toBe(false);
  });

  it('takes no account for no broadcast', () => {
    goOnAir(1, '  ');
    expect(isOnAir('')).toBe(false);
    expect(isOnAir('  ')).toBe(false);
  });

  it('ends one session without ending a later one of the same account', () => {
    goOnAir(1, 'evelin.kids');
    goOnAir(2, 'evelin.kids');
    goOffAir(1);
    expect(isOnAir('evelin.kids')).toBe(true);
  });

  it('forgets a «Стоп» nobody pressed at the desk’s own cap', () => {
    const start = Date.now();
    goOnAir(1, 'evelin.kids', start);
    expect(isOnAir('evelin.kids', start + BROADCAST_MAX_MINUTES * 60_000 - 1)).toBe(true);
    expect(isOnAir('evelin.kids', start + BROADCAST_MAX_MINUTES * 60_000)).toBe(false);
  });
});

describe.skipIf(!hasDb)('the site says any broadcast the store started', () => {
  let app: FastifyInstance;
  let coded: TestStore;
  let plain: TestStore;
  let twinA: TestStore;
  let twinB: TestStore;
  let account: Record<'coded' | 'plain' | 'twins', string>;
  /** LIVE user ids of this file's own; the sessions live in this worker's memory. */
  const CODED = 1;
  const PLAIN = 2;
  const TWINS = 3;

  const info = async (store: TestStore) => (await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}/live-verify` })).json();
  const askCode = (store: TestStore) =>
    app.inject({ method: 'POST', url: `/api/pos/public/shop/${store.slug}/live-verify`, payload: { handle: 'mama_ivy', phone: '0675554433' } });
  const addCode = async (store: TestStore, code: string) => {
    const { productId } = await seedProduct(store.storeId, { name: `Сукня ${code}`, attributes: { color: 'біла', size: '98' }, quantity: 3 });
    await pool.query(`INSERT INTO pos_sale_codes (store_id, product_id, code, filter) VALUES ($1, $2, $3, '{}'::jsonb)`, [store.storeId, productId, code]);
    invalidateLiveCodes(store.storeId);
  };
  const say = async (content: string) => {
    fake.connections.at(-1)!.emit('chat', { user: { userId: '7001', displayId: 'mama_ivy', nickname: 'Мама Іра' }, content });
  };

  beforeAll(async () => {
    await applyPosMigrations();
    coded = await createTestStore('airc');
    plain = await createTestStore('airp');
    twinA = await createTestStore('aira');
    twinB = await createTestStore('airb');
    app = await buildPosTestApp();
    account = { coded: `air_c_${coded.storeId}`, plain: `air_p_${plain.storeId}`, twins: `air_t_${twinA.storeId}` };
    fake.accounts.set(CODED, account.coded).set(PLAIN, account.plain).set(TWINS, account.twins);
    const modules = JSON.stringify({ 'tiktok-live': { url: 'https://example.test/live.js' }, 'online-store': { url: 'https://example.test/shop.js' } });
    for (const [store, nick] of [[coded, account.coded], [plain, account.plain], [twinA, account.twins], [twinB, account.twins]] as const) {
      await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb, live_tiktok_username = $3 WHERE id = $1`, [store.storeId, modules, nick]);
      await pool.query(
        `INSERT INTO pos_online_store (store_id, enabled, payment_methods, delivery_methods) VALUES ($1, TRUE, ARRAY['cod_np'], ARRAY['np_warehouse'])
         ON CONFLICT (store_id) DO UPDATE SET enabled = TRUE`,
        [store.storeId]
      );
    }
    await addCode(coded, 'A12');
    await addCode(twinA, 'A12');
    await addCode(twinB, 'A12');
  }, 120000);

  beforeEach(async () => {
    for (const user of sessionManager.getStats().userIds) await stopUserSession(user);
    forgetAirForTests();
    resetLiveVerifyLimitsForTests();
    fake.offline = false;
    fake.reservations.length = 0;
    for (const s of [coded, plain, twinA, twinB]) {
      await pool.query(`DELETE FROM pos_live_verifications WHERE store_id = $1`, [s.storeId]);
      await pool.query(`DELETE FROM pos_live_claims WHERE store_id = $1`, [s.storeId]);
      await pool.query(`DELETE FROM pos_live_broadcasts WHERE store_id = $1`, [s.storeId]);
    }
  });

  afterAll(async () => {
    for (const user of sessionManager.getStats().userIds) await stopUserSession(user);
    await app?.close();
    for (const s of [coded, plain, twinA, twinB]) if (s) await dropTestStore(s.storeId);
  });

  it('a store with codes: on the air and codes read, until «Стоп»', async () => {
    expect(await info(coded)).toMatchObject({ live: false, on_air: false });
    await startUserSession(CODED);
    expect(await info(coded)).toMatchObject({ live: true, on_air: true });
    expect((await askCode(coded)).statusCode).toBe(201);
    // Another store's site hears nothing of it.
    expect(await info(plain)).toMatchObject({ live: false, on_air: false });
    await stopUserSession(CODED);
    expect(await info(coded)).toMatchObject({ live: false, on_air: false });
  });

  it('a store without codes: on the air, the old way for its comments, and no code for the chat', async () => {
    await startUserSession(PLAIN);
    expect(await info(plain)).toMatchObject({ live: false, on_air: true });
    // Nobody reads a code there, so none is given — in words that do not deny the broadcast.
    const refused = await askCode(plain);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ code: 'no_codes' });
    expect(refused.json().error).toContain('Цей ефір іде без кодів');
    // The desk and «Розбір» know no broadcast, and an order goes where it always went (Ф14).
    expect((await readDesk(plain.storeId)).broadcast).toBeNull();
    expect(sessionManager.getSession(PLAIN)?.liveDesk).toBeUndefined();
    await say('A12 98');
    await vi.waitFor(() => expect(fake.reservations).toHaveLength(1));
    expect(fake.reservations[0]).toMatchObject({ userId: PLAIN, tiktokNickname: 'mama_ivy' });
    expect((await readDesk(plain.storeId)).claims).toEqual([]);

    await stopUserSession(PLAIN);
    expect(await info(plain)).toMatchObject({ live: false, on_air: false });
    expect((await askCode(plain)).json()).toMatchObject({ code: 'not_live' });
  });

  it('is on the air from «Почати ефір», TikTok reached or not', async () => {
    fake.offline = true;
    await startUserSession(PLAIN);
    expect(await info(plain)).toMatchObject({ on_air: true });
  });

  it('two stores on one account: a desk for neither, and both sites say it', async () => {
    await startUserSession(TWINS);
    for (const twin of [twinA, twinB]) {
      expect(await info(twin)).toMatchObject({ live: false, on_air: true });
      expect((await readDesk(twin.storeId)).broadcast).toBeNull();
    }
    await stopUserSession(TWINS);
    for (const twin of [twinA, twinB]) expect(await info(twin)).toMatchObject({ on_air: false });
  });

  it('ends with TikTok’s own end of the stream, the session still running', async () => {
    for (const [user, store] of [[PLAIN, plain], [CODED, coded]] as const) {
      await startUserSession(user);
      expect(await info(store)).toMatchObject({ on_air: true });
      fake.connections.at(-1)!.emit('streamEnd');
      await vi.waitFor(async () => expect(await info(store)).toMatchObject({ live: false, on_air: false }));
      expect(sessionManager.isSessionActive(user)).toBe(true);
    }
  });

  it('after a crash says only what the server still knows: the open desk, and nothing for a store without one', async () => {
    await startUserSession(PLAIN);
    await startUserSession(CODED);
    forgetAirForTests();
    expect(await info(plain)).toMatchObject({ on_air: false });
    expect(await info(coded)).toMatchObject({ live: true, on_air: true });
  });

  it('a code added mid-broadcast: still on the air, the desk opens at the next start', async () => {
    try {
      await startUserSession(PLAIN);
      await addCode(plain, 'K7');
      expect(await info(plain)).toMatchObject({ live: false, on_air: true });
      await stopUserSession(PLAIN);
      await startUserSession(PLAIN);
      expect(await info(plain)).toMatchObject({ live: true, on_air: true });
    } finally {
      await pool.query(`DELETE FROM pos_sale_codes WHERE store_id = $1`, [plain.storeId]);
      invalidateLiveCodes(plain.storeId);
    }
  });

  it('says it with every way to the cart switched off, too', async () => {
    await pool.query(`INSERT INTO pos_live_settings (store_id, path_reserves, nick_cart) VALUES ($1, FALSE, FALSE)`, [plain.storeId]);
    try {
      await startUserSession(PLAIN);
      expect(await info(plain)).toEqual({ live: false, on_air: true, codes: false, nick_cart: false });
      expect((await askCode(plain)).statusCode).toBe(404);
    } finally {
      await pool.query(`DELETE FROM pos_live_settings WHERE store_id = $1`, [plain.storeId]);
    }
  });
});
