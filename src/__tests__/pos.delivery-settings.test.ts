// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.delivery-settings.test.ts — «Доставка», phase ДС1.
//
// A store's own Nova Poshta key and sender, shared by the broadcast and the
// website. What these tests hold:
//   - the key never comes back on the wire, and is stored encrypted;
//   - a store that runs neither `tiktok-live` nor `online-store` sees nothing;
//   - the owner writes, a seller only reads the address book;
//   - an existing broadcast key moves onto its store once, never over a key
//     the store already has, and `user_settings` is left as it was;
//   - the broadcast reads the store's key first and falls back to its own;
//   - an edit on the broadcast's settings follows onto the store until ДС2.
// Nova Poshta itself is `axios.post`, stubbed — no network.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import axios, { AxiosError } from 'axios';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { logger } from '../logger.js';
import { generateSecretsKey } from '../pos/core/secrets.js';
import {
  copyLiveNovaPoshtaKeys,
  liveNovaPoshtaCredentials,
  novaPoshtaKey,
} from '../pos/delivery/settings.service.js';
import { clearDirectoryCacheForTests } from '../pos/delivery/directory.js';
import {
  applyLiveMigrations,
  applyPosMigrations,
  auth,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  hasDb,
  type TestStore,
} from './helpers/pos-fixtures.js';

const SETTINGS = '/api/pos/delivery/settings';
const SAVE = '/api/pos/delivery/novaposhta';
const CHECK = '/api/pos/delivery/novaposhta/check';
const CITIES = '/api/pos/delivery/novaposhta/cities';
const WAREHOUSES = '/api/pos/delivery/novaposhta/warehouses';
const CITY_REF = 'db5c88f5-391c-11dd-90d9-001a92567626';
const SENDER_REF = '6e9acced-d072-11e3-95eb-0050568046cd';
const KEY = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

type Answer = { success: boolean; data: unknown[]; errors?: string[] };

/** Stub Nova Poshta: one answer per `modelName.calledMethod`, every call recorded. */
function stubNovaPoshta(answers: Record<string, Answer>) {
  const calls: Array<{ method: string; apiKey: string; props: Record<string, unknown> }> = [];
  const spy = vi.spyOn(axios, 'post').mockImplementation(async (_url: unknown, body: any) => {
    const method = `${body.modelName}.${body.calledMethod}`;
    calls.push({ method, apiKey: body.apiKey, props: body.methodProperties });
    const answer = answers[method];
    if (!answer) throw new Error(`unexpected Nova Poshta call ${method}`);
    return { data: answer };
  });
  return { calls, spy };
}

describe.skipIf(!hasDb)('«Доставка» — the store\'s Nova Poshta account (ДС1)', () => {
  let app: FastifyInstance;
  let store: TestStore;
  let bare: TestStore;
  let previousKey: string | undefined;

  async function connect(storeId: number, moduleId: string | null) {
    await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [
      storeId,
      JSON.stringify(moduleId ? { [moduleId]: { url: 'https://example.test/remote-entry.js' } } : {}),
    ]);
  }

  async function storedRow(storeId: number) {
    const { rows } = await pool.query(
      `SELECT secrets_encrypted, sender FROM pos_delivery_settings WHERE store_id = $1 AND carrier = 'novaposhta'`,
      [storeId]
    );
    return rows[0] ?? null;
  }

  beforeAll(async () => {
    await applyPosMigrations();
    await applyLiveMigrations();
    previousKey = process.env.POS_SECRETS_KEY;
    process.env.POS_SECRETS_KEY = generateSecretsKey();
    store = await createTestStore('dlv');
    bare = await createTestStore('dlvb');
    app = await buildPosTestApp();
  }, 120000);

  beforeEach(async () => {
    await connect(store.storeId, 'tiktok-live');
    await connect(bare.storeId, null);
    await pool.query(`DELETE FROM pos_delivery_settings WHERE store_id = ANY($1)`, [
      [store.storeId, bare.storeId],
    ]);
    clearDirectoryCacheForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await app?.close();
    if (store) await dropTestStore(store.storeId);
    if (bare) await dropTestStore(bare.storeId);
    if (previousKey === undefined) delete process.env.POS_SECRETS_KEY;
    else process.env.POS_SECRETS_KEY = previousKey;
  });

  it('answers 404 to a store that runs neither tiktok-live nor online-store', async () => {
    for (const [method, url] of [
      ['GET', SETTINGS],
      ['PUT', SAVE],
      ['POST', CHECK],
    ] as const) {
      const res = await app.inject({ method, url, headers: auth(bare.ownerToken), payload: {} });
      expect(res.statusCode, `${method} ${url}`).toBe(404);
    }
    const cities = await app.inject({ method: 'GET', url: `${CITIES}?q=мал`, headers: auth(bare.sellerToken) });
    expect(cities.statusCode).toBe(404);
  });

  it('opens for online-store exactly as for tiktok-live', async () => {
    await connect(store.storeId, 'online-store');
    const res = await app.inject({ method: 'GET', url: SETTINGS, headers: auth(store.ownerToken) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ novaposhta: { secrets_set: false, sender: {} } });
  });

  it('saves the key encrypted and never returns it', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: SAVE,
      headers: auth(store.ownerToken),
      payload: { api_key: ` ${KEY} `, sender: { name: 'ФОП Іваненко', city_ref: CITY_REF, city_name: 'Малин' } },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(KEY);
    expect(res.json()).toEqual({
      novaposhta: {
        secrets_set: true,
        sender: { name: 'ФОП Іваненко', city_ref: CITY_REF, city_name: 'Малин' },
      },
    });

    const row = await storedRow(store.storeId);
    expect(Buffer.isBuffer(row.secrets_encrypted)).toBe(true);
    expect(row.secrets_encrypted.toString('utf-8')).not.toContain(KEY);
    expect(await novaPoshtaKey(store.storeId)).toBe(KEY);

    const view = await app.inject({ method: 'GET', url: SETTINGS, headers: auth(store.ownerToken) });
    expect(view.body).not.toContain(KEY);
  });

  it('keeps the key on «***» and on a sender-only save, clears it on null', async () => {
    await app.inject({ method: 'PUT', url: SAVE, headers: auth(store.ownerToken), payload: { api_key: KEY } });

    await app.inject({ method: 'PUT', url: SAVE, headers: auth(store.ownerToken), payload: { api_key: '***' } });
    expect(await novaPoshtaKey(store.storeId)).toBe(KEY);

    const named = await app.inject({
      method: 'PUT',
      url: SAVE,
      headers: auth(store.ownerToken),
      payload: { sender: { name: 'Магазин' } },
    });
    expect(named.json().novaposhta).toEqual({ secrets_set: true, sender: { name: 'Магазин' } });
    expect(await novaPoshtaKey(store.storeId)).toBe(KEY);

    const cleared = await app.inject({
      method: 'PUT',
      url: SAVE,
      headers: auth(store.ownerToken),
      payload: { api_key: null },
    });
    expect(cleared.json().novaposhta).toEqual({ secrets_set: false, sender: { name: 'Магазин' } });
    expect(await novaPoshtaKey(store.storeId)).toBeNull();

    // The contract is a tick on the sender: kept when true, dropped when false.
    const contract = await app.inject({
      method: 'PUT',
      url: SAVE,
      headers: auth(store.ownerToken),
      payload: { sender: { name: 'Магазин', payment_control: true } },
    });
    expect(contract.json().novaposhta.sender).toEqual({ name: 'Магазин', payment_control: true });
    const none = await app.inject({
      method: 'PUT',
      url: SAVE,
      headers: auth(store.ownerToken),
      payload: { sender: { name: 'Магазин', payment_control: false } },
    });
    expect(none.json().novaposhta.sender).toEqual({ name: 'Магазин' });
  });

  it('refuses a malformed sender or key in words, writing nothing', async () => {
    for (const payload of [
      { sender: { colour: 'red' } },
      { sender: { city_ref: 'Малин' } },
      { sender: { phone: 'call me' } },
      { sender: { payment_control: 'так' } },
      { sender: 'Магазин' },
      { api_key: 'two words' },
      { api_key: 42 },
    ]) {
      const res = await app.inject({ method: 'PUT', url: SAVE, headers: auth(store.ownerToken), payload });
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      expect(typeof res.json().error).toBe('string');
    }
    expect(await storedRow(store.storeId)).toBeNull();
  });

  it('says 503 rather than storing a key in clear when the server has no secrets key', async () => {
    const key = process.env.POS_SECRETS_KEY;
    delete process.env.POS_SECRETS_KEY;
    try {
      const res = await app.inject({
        method: 'PUT',
        url: SAVE,
        headers: auth(store.ownerToken),
        payload: { api_key: KEY },
      });
      expect(res.statusCode).toBe(503);
      expect(await storedRow(store.storeId)).toBeNull();
    } finally {
      process.env.POS_SECRETS_KEY = key;
    }
  });

  it('keeps the account to the owner: a seller reads the address book only', async () => {
    const read = await app.inject({ method: 'GET', url: SETTINGS, headers: auth(store.sellerToken) });
    expect(read.statusCode).toBe(403);
    const save = await app.inject({
      method: 'PUT',
      url: SAVE,
      headers: auth(store.sellerToken),
      payload: { api_key: KEY },
    });
    expect(save.statusCode).toBe(403);
    expect(await storedRow(store.storeId)).toBeNull();
  });

  it('answers the address book through the store\'s key, cached, never without one', async () => {
    const none = await app.inject({ method: 'GET', url: `${CITIES}?q=мал`, headers: auth(store.sellerToken) });
    expect(none.statusCode).toBe(409);
    expect(none.json().code).toBe('novaposhta_not_configured');

    await app.inject({ method: 'PUT', url: SAVE, headers: auth(store.ownerToken), payload: { api_key: KEY } });
    const { calls } = stubNovaPoshta({
      'Address.searchSettlements': {
        success: true,
        data: [
          {
            Addresses: [
              { Present: 'м. Малин, Житомирська обл.', DeliveryCity: CITY_REF, Warehouses: 7 },
              { Present: 'с. Без доставки', DeliveryCity: '', Warehouses: 0 },
            ],
          },
        ],
      },
      'Address.getWarehouses': {
        success: true,
        data: [
          { Ref: '11111111-1111-1111-1111-111111111111', Number: '1', Description: 'Відділення №1', CategoryOfWarehouse: 'Branch' },
          { Ref: '22222222-2222-2222-2222-222222222222', Number: '2', Description: 'Поштомат №2', CategoryOfWarehouse: 'Postomat' },
        ],
      },
    });

    const cities = await app.inject({ method: 'GET', url: `${CITIES}?q=%20МАЛ%20`, headers: auth(store.sellerToken) });
    expect(cities.statusCode).toBe(200);
    expect(cities.json()).toEqual({
      cities: [{ ref: CITY_REF, name: 'м. Малин, Житомирська обл.', warehouses: 7 }],
    });
    expect(calls[0]).toMatchObject({ method: 'Address.searchSettlements', apiKey: KEY });

    // The same words, spelt differently: one call to Nova Poshta, not two.
    await app.inject({ method: 'GET', url: `${CITIES}?q=мал`, headers: auth(store.sellerToken) });
    expect(calls.filter((c) => c.method === 'Address.searchSettlements')).toHaveLength(1);

    const short = await app.inject({ method: 'GET', url: `${CITIES}?q=м`, headers: auth(store.sellerToken) });
    expect(short.json()).toEqual({ cities: [] });

    const lockers = await app.inject({
      method: 'GET',
      url: `${WAREHOUSES}?city=${CITY_REF}&kind=postomat`,
      headers: auth(store.sellerToken),
    });
    expect(lockers.json().warehouses).toEqual([
      { ref: '22222222-2222-2222-2222-222222222222', number: '2', name: 'Поштомат №2', kind: 'postomat' },
    ]);

    const badCity = await app.inject({ method: 'GET', url: `${WAREHOUSES}?city=Малин`, headers: auth(store.sellerToken) });
    expect(badCity.statusCode).toBe(400);
  });

  it('proves a key by listing the account\'s senders, and says Nova Poshta\'s refusal in words', async () => {
    stubNovaPoshta({
      'Counterparty.getCounterparties': {
        success: true,
        data: [{ Ref: SENDER_REF, Description: 'Іваненко Олена' }],
      },
      'Counterparty.getCounterpartyContactPersons': {
        success: true,
        data: [{ Ref: '33333333-3333-3333-3333-333333333333', Description: 'Іваненко Олена', Phones: '380501112233' }],
      },
    });
    const ok = await app.inject({ method: 'POST', url: CHECK, headers: auth(store.ownerToken), payload: { api_key: KEY } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({
      ok: true,
      senders: [
        {
          ref: SENDER_REF,
          name: 'Іваненко Олена',
          contacts: [{ ref: '33333333-3333-3333-3333-333333333333', name: 'Іваненко Олена', phone: '380501112233' }],
        },
      ],
    });
    // A typed key is only tried, never stored.
    expect(await storedRow(store.storeId)).toBeNull();

    vi.restoreAllMocks();
    stubNovaPoshta({
      'Counterparty.getCounterparties': { success: false, data: [], errors: ['API key expired'] },
    });
    const refused = await app.inject({ method: 'POST', url: CHECK, headers: auth(store.ownerToken), payload: { api_key: KEY } });
    expect(refused.statusCode).toBe(502);
    expect(refused.json().error).toContain('API key expired');

    const nothing = await app.inject({ method: 'POST', url: CHECK, headers: auth(store.ownerToken), payload: {} });
    expect(nothing.statusCode).toBe(409);
  });

  it('never writes the key to a log, whatever Nova Poshta\'s failure carries', async () => {
    const logged: unknown[] = [];
    for (const level of ['error', 'warn', 'info'] as const) {
      vi.spyOn(logger, level).mockImplementation(((...args: unknown[]) => {
        logged.push(args);
        return logger;
      }) as never);
    }
    // What axios throws on a timeout: its `config.data` is the request body — with the key in it.
    vi.spyOn(axios, 'post').mockRejectedValue(
      new AxiosError('timeout of 10000ms exceeded', 'ECONNABORTED', { data: JSON.stringify({ apiKey: KEY }) } as never)
    );
    const res = await app.inject({ method: 'POST', url: CHECK, headers: auth(store.ownerToken), payload: { api_key: KEY } });
    expect(res.statusCode).toBe(502);
    expect(res.json().error).toContain('timeout');
    expect(logged.length).toBeGreaterThan(0);
    expect(JSON.stringify(logged)).not.toContain(KEY);
  });

  it('checks the stored key when the form sends the mask «***»', async () => {
    await app.inject({ method: 'PUT', url: SAVE, headers: auth(store.ownerToken), payload: { api_key: KEY } });
    const { calls } = stubNovaPoshta({ 'Counterparty.getCounterparties': { success: true, data: [] } });
    const res = await app.inject({ method: 'POST', url: CHECK, headers: auth(store.ownerToken), payload: { api_key: '***' } });
    expect(res.statusCode).toBe(200);
    expect(calls[0].apiKey).toBe(KEY);
  });

  it('finds parcel lockers past the first page of a big city\'s branches', async () => {
    await app.inject({ method: 'PUT', url: SAVE, headers: auth(store.ownerToken), payload: { api_key: KEY } });
    const pages: string[] = [];
    const ref = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
    vi.spyOn(axios, 'post').mockImplementation(async (_url: unknown, body: any) => {
      pages.push(body.methodProperties.Page);
      const page = Number(body.methodProperties.Page);
      const data =
        page === 1
          ? Array.from({ length: 500 }, (_, i) => ({ Ref: ref(i + 1), Number: String(i + 1), Description: `Відділення №${i + 1}`, CategoryOfWarehouse: 'Branch' }))
          : [1, 2, 3].map((i) => ({ Ref: ref(1000 + i), Number: String(1000 + i), Description: `Поштомат №${1000 + i}`, CategoryOfWarehouse: 'Postomat' }));
      return { data: { success: true, data } };
    });
    const res = await app.inject({
      method: 'GET',
      url: `${WAREHOUSES}?city=${CITY_REF}&kind=postomat`,
      headers: auth(store.sellerToken),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().warehouses.map((w: { number: string }) => w.number)).toEqual(['1001', '1002', '1003']);
    expect(pages).toEqual(['1', '2']);
  });

  describe('the broadcast\'s key', () => {
    let nickname: string;
    let userId: number;

    beforeEach(async () => {
      nickname = `t_dlv_${store.storeId}_${Date.now()}`;
      await pool.query(`UPDATE pos_stores SET live_tiktok_username = $2 WHERE id = $1`, [store.storeId, ` ${nickname} `]);
      const user = await pool.query(
        `INSERT INTO users (tiktok_username, is_active, subscription_level) VALUES ($1, true, 'free') RETURNING id`,
        [nickname]
      );
      userId = Number(user.rows[0].id);
      await pool.query(
        `INSERT INTO user_settings (user_id, novaposhta_api_key, novaposhta_merchant_name) VALUES ($1, $2, $3)`,
        [userId, 'live-key', 'Ефірний магазин']
      );
    });

    afterEach(async () => {
      await pool.query(`UPDATE pos_stores SET live_tiktok_username = NULL WHERE id = ANY($1)`, [[store.storeId, bare.storeId]]);
      await pool.query(`DELETE FROM users WHERE id = $1`, [userId]);
    });

    const liveRow = async () =>
      (await pool.query(`SELECT novaposhta_api_key, novaposhta_merchant_name FROM user_settings WHERE user_id = $1`, [userId]))
        .rows[0] as { novaposhta_api_key: string | null; novaposhta_merchant_name: string | null };

    it('clearing the key in «Доставка» clears the broadcast\'s own copy too — a removed key never goes on working', async () => {
      await copyLiveNovaPoshtaKeys([store.storeId]);
      expect(await novaPoshtaKey(store.storeId)).toBe('live-key');
      const res = await app.inject({ method: 'PUT', url: SAVE, headers: auth(store.ownerToken), payload: { api_key: null } });
      expect(res.statusCode).toBe(200);
      expect(await novaPoshtaKey(store.storeId)).toBeNull();
      expect((await liveRow()).novaposhta_api_key).toBeNull();
      expect((await liveNovaPoshtaCredentials(userId, await liveRow())).novaposhta_api_key).toBeNull();
    });

    it('a copy that cannot follow an edit is dropped, so the broadcast reads the key just saved', async () => {
      await app.inject({ method: 'PUT', url: SAVE, headers: auth(store.ownerToken), payload: { api_key: KEY } });
      const secrets = process.env.POS_SECRETS_KEY;
      delete process.env.POS_SECRETS_KEY;
      try {
        const res = await app.inject({
          method: 'PUT',
          url: '/api/pos/live/settings',
          headers: auth(store.ownerToken),
          payload: { novaposhta_api_key: 'new-live-key' },
        });
        expect(res.statusCode).toBe(200);
      } finally {
        process.env.POS_SECRETS_KEY = secrets;
      }
      // The stale store key would have won; it is gone, and the fallback is the fresh one.
      expect(await novaPoshtaKey(store.storeId)).toBeNull();
      expect((await liveNovaPoshtaCredentials(userId, await liveRow())).novaposhta_api_key).toBe('new-live-key');
    });

    it('follows what the broadcast\'s settings accepted, not a stricter rule of its own', async () => {
      // `saveUserSettings` keeps a key with a stray inner space; the store's copy must not refuse it and stay old.
      await app.inject({ method: 'PUT', url: SAVE, headers: auth(store.ownerToken), payload: { api_key: KEY } });
      await app.inject({
        method: 'PUT',
        url: '/api/pos/live/settings',
        headers: auth(store.ownerToken),
        payload: { novaposhta_api_key: 'new live key' },
      });
      expect(await novaPoshtaKey(store.storeId)).toBe('new live key');
    });

    it('an edit reaches every store that broadcasts as this account, so none is left with an old key', async () => {
      await pool.query(`UPDATE pos_stores SET live_tiktok_username = $2 WHERE id = $1`, [bare.storeId, nickname]);
      await app.inject({ method: 'PUT', url: SAVE, headers: auth(store.ownerToken), payload: { api_key: KEY } });
      await app.inject({
        method: 'PUT',
        url: '/api/pos/live/settings',
        headers: auth(store.ownerToken),
        payload: { novaposhta_api_key: 'new-live-key' },
      });
      expect(await novaPoshtaKey(store.storeId)).toBe('new-live-key');
      expect(await novaPoshtaKey(bare.storeId)).toBe('new-live-key');
    });

    it('moves onto its store once, never over a key the store has, leaving user_settings alone', async () => {
      // Only this file's stores: the database is shared with every other test file.
      expect(await copyLiveNovaPoshtaKeys([store.storeId])).toBe(1);
      expect(await novaPoshtaKey(store.storeId)).toBe('live-key');
      expect((await storedRow(store.storeId)).sender).toEqual({ name: 'Ефірний магазин' });

      await pool.query(`UPDATE user_settings SET novaposhta_api_key = 'changed-later' WHERE user_id = $1`, [userId]);
      await copyLiveNovaPoshtaKeys([store.storeId]);
      expect(await novaPoshtaKey(store.storeId)).toBe('live-key');

      const { rows } = await pool.query(`SELECT novaposhta_api_key FROM user_settings WHERE user_id = $1`, [userId]);
      expect(rows[0].novaposhta_api_key).toBe('changed-later');
    });

    it('is the store\'s first, the broadcast\'s own when the store has none', async () => {
      const fallback = { novaposhta_api_key: 'live-key', novaposhta_merchant_name: 'Ефірний магазин' };
      expect(await liveNovaPoshtaCredentials(userId, fallback)).toEqual(fallback);

      await app.inject({
        method: 'PUT',
        url: SAVE,
        headers: auth(store.ownerToken),
        payload: { api_key: KEY, sender: { name: 'Магазин' } },
      });
      expect(await liveNovaPoshtaCredentials(userId, fallback)).toEqual({
        novaposhta_api_key: KEY,
        novaposhta_merchant_name: 'Магазин',
      });
    });

    it('follows an edit made on the broadcast\'s own settings', async () => {
      await app.inject({
        method: 'PUT',
        url: SAVE,
        headers: auth(store.ownerToken),
        payload: { api_key: KEY, sender: { name: 'Старе', city_ref: CITY_REF } },
      });
      const res = await app.inject({
        method: 'PUT',
        url: '/api/pos/live/settings',
        headers: auth(store.ownerToken),
        payload: { novaposhta_api_key: 'new-live-key', novaposhta_merchant_name: 'Нове' },
      });
      expect(res.statusCode).toBe(200);
      expect(await novaPoshtaKey(store.storeId)).toBe('new-live-key');
      // The name changes; the rest of the sender stays.
      expect((await storedRow(store.storeId)).sender).toEqual({ name: 'Нове', city_ref: CITY_REF });

      await app.inject({
        method: 'PUT',
        url: '/api/pos/live/settings',
        headers: auth(store.ownerToken),
        payload: { novaposhta_api_key: null },
      });
      expect(await novaPoshtaKey(store.storeId)).toBeNull();
    });
  });
});
