// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.online-pay.settings.test.ts — card payment on the
// website, phase ОП2-А (TechDocs/POS_ONLINE_PAYMENT.md §15).
//
// What these tests hold:
//   - nothing answers without the `online-pay` key (and the online store);
//   - the acquirer's keys are stored encrypted and never come back, only a mask;
//   - `testing` is the server's word from the keys, a mixed pair is refused;
//   - card payment switches on only on keys LiqPay accepted, and new keys are unproved;
//   - the ПРРО's offline mode or a second register stops it (ОП-Д14);
//   - `card_online` is chosen only while card payment is ready, and the
//     storefront offers it only then, without rewriting the owner's list;
//   - the payer's personal fields are stripped in one place.
// LiqPay itself is the adapter's `probe`, stubbed — no network.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { generateSecretsKey } from '../pos/core/secrets.js';
import { AcquiringError } from '../pos/acquiring/errors.js';
import { liqpayProvider } from '../pos/acquiring/providers/liqpay/index.js';
import { stripPersonal } from '../pos/acquiring/personal.js';
import {
  acquiringForStore,
  getAcquiringView,
  keysPatch,
  maskPublicKey,
  normalizePrograms,
  saveAcquiring,
} from '../pos/acquiring/settings.service.js';
import {
  applyPosMigrations,
  auth,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  hasDb,
  type TestStore,
} from './helpers/pos-fixtures.js';

const SETTINGS = '/api/pos/online-pay/settings';
const CHECK = '/api/pos/online-pay/settings/check';
const SHOP_SETTINGS = '/api/pos/online-store/settings';
const PUB = 'sandbox_i00000000001';
const PRIV = 'sandbox_PRIVATEKEYPRIVATEKEYPRIVATEKEYPRIVATEKEY01';
const REAL_PUB = 'i12345678901';
const REAL_PRIV = 'REALPRIVATEKEYREALPRIVATEKEYREALPRIVATEKEY0001';

describe('acquiring settings — pure rules', () => {
  it('masks a public key enough to recognise it and never more', () => {
    expect(maskPublicKey(PUB)).toBe('sandbox_i…01');
    expect(maskPublicKey(REAL_PUB)).toBe('i1…01');
    expect(maskPublicKey('ab')).toBe('ab…');
  });

  it('reads the keys of a save as a pair', () => {
    expect(keysPatch({})).toEqual({ kind: 'keep' });
    expect(keysPatch({ public_key: '***', private_key: '***' })).toEqual({ kind: 'keep' });
    expect(keysPatch({ public_key: null, private_key: '' })).toEqual({ kind: 'clear' });
    expect(keysPatch({ public_key: ` ${PUB} `, private_key: PRIV })).toEqual({
      kind: 'set',
      publicKey: PUB,
      privateKey: PRIV,
    });
    expect(() => keysPatch({ public_key: PUB })).toThrow(/пара/);
    expect(() => keysPatch({ public_key: null })).toThrow(/разом/);
    expect(() => keysPatch({ public_key: 'a b', private_key: PRIV })).toThrow(/пробілів/);
  });

  it('takes the MCC note whole and refuses what is not one', () => {
    expect(normalizePrograms({ mcc: '5641', mcc_checked_on: '2026-12-15', note: ' дитячий одяг ' })).toEqual({
      mcc: '5641',
      mcc_checked_on: '2026-12-15',
      note: 'дитячий одяг',
    });
    expect(normalizePrograms(null)).toEqual({});
    expect(() => normalizePrograms({ mcc: '56' })).toThrow(/MCC/);
    expect(() => normalizePrograms({ mcc_checked_on: '15.12.2026' })).toThrow(/РРРР-ММ-ДД/);
    // A day the calendar does not have (Date.parse rolls it over to 3 March).
    expect(() => normalizePrograms({ mcc_checked_on: '2026-02-31' })).toThrow(/справжній день/);
    expect(normalizePrograms({ mcc_checked_on: '2028-02-29' })).toEqual({ mcc_checked_on: '2028-02-29' });
    expect(() => normalizePrograms({ bank: 'Приват' })).toThrow(/Невідоме/);
  });

  it('strips the payer\'s personal fields at any depth, keeping the rest', () => {
    const data = {
      status: 'success',
      ip: '203.0.113.7',
      sender_first_name: 'Ім\'я',
      sender_last_name: 'Прізвище',
      nested: [{ sender_phone: '380000000000', amount: 12.34 }],
    };
    expect(stripPersonal(data)).toEqual({ status: 'success', nested: [{ amount: 12.34 }] });
    expect(data.ip).toBe('203.0.113.7');
  });
});

describe.skipIf(!hasDb)('card payment on the website — settings (ОП2-А)', () => {
  let app: FastifyInstance;
  let store: TestStore;
  let previousKey: string | undefined;

  async function connect(modules: string[]) {
    const remotes = Object.fromEntries(modules.map((id) => [id, { url: 'https://example.test/remote-entry.js' }]));
    await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [
      store.storeId,
      JSON.stringify(remotes),
    ]);
  }

  const owner = () => auth(store.ownerToken);
  const save = (payload: Record<string, unknown>) =>
    app.inject({ method: 'PATCH', url: SETTINGS, headers: owner(), payload });
  const check = () => app.inject({ method: 'POST', url: CHECK, headers: owner(), payload: {} });
  const view = async () => (await app.inject({ method: 'GET', url: SETTINGS, headers: owner() })).json();

  async function ready() {
    vi.spyOn(liqpayProvider, 'probe').mockResolvedValue();
    expect((await save({ public_key: PUB, private_key: PRIV })).statusCode).toBe(200);
    expect((await check()).statusCode).toBe(200);
    expect((await save({ enabled: true })).statusCode).toBe(200);
  }

  /** The storefront's read of the store, as the shop service makes it — with the owner's test link or without. */
  const shopAs = (payTest?: string | null) =>
    app.inject({
      method: 'GET',
      url: `/api/pos/public/shop/${store.slug}`,
      headers: payTest ? { 'x-shop-pay-test': payTest } : {},
    });

  async function openShop(methods: string[]) {
    await pool.query(
      `INSERT INTO pos_online_store (store_id, enabled, payment_methods, prepay_details, delivery_methods)
       VALUES ($1, TRUE, $2::text[], NULL, ARRAY['np_warehouse'])
       ON CONFLICT (store_id) DO UPDATE SET enabled = TRUE, payment_methods = EXCLUDED.payment_methods,
         prepay_details = NULL, delivery_methods = EXCLUDED.delivery_methods`,
      [store.storeId, methods]
    );
  }

  beforeAll(async () => {
    await applyPosMigrations();
    previousKey = process.env.POS_SECRETS_KEY;
    process.env.POS_SECRETS_KEY = generateSecretsKey();
    store = await createTestStore('opay');
    app = await buildPosTestApp();
  }, 120000);

  beforeEach(async () => {
    await connect(['online-store', 'online-pay']);
    await pool.query(`DELETE FROM pos_acquiring_settings WHERE store_id = $1`, [store.storeId]);
    await pool.query(`DELETE FROM pos_fiscal_settings WHERE store_id = $1`, [store.storeId]);
    await pool.query(`DELETE FROM pos_fiscal_registers WHERE store_id = $1`, [store.storeId]);
    await pool.query(`DELETE FROM pos_online_store WHERE store_id = $1`, [store.storeId]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await app?.close();
    if (store) await dropTestStore(store.storeId);
    if (previousKey === undefined) delete process.env.POS_SECRETS_KEY;
    else process.env.POS_SECRETS_KEY = previousKey;
  });

  it('answers 404 without the online-pay key, or without the online store it pays for', async () => {
    for (const modules of [['online-store'], ['online-pay'], []]) {
      await connect(modules);
      for (const [method, url] of [
        ['GET', SETTINGS],
        ['PATCH', SETTINGS],
        ['POST', CHECK],
      ] as const) {
        const res = await app.inject({ method, url, headers: owner(), payload: {} });
        expect(res.statusCode, `${modules.join('+')} ${method} ${url}`).toBe(404);
      }
    }
  });

  it('is the owner\'s alone', async () => {
    for (const [method, url] of [
      ['GET', SETTINGS],
      ['PATCH', SETTINGS],
      ['POST', CHECK],
    ] as const) {
      const res = await app.inject({ method, url, headers: auth(store.sellerToken), payload: {} });
      expect(res.statusCode, `${method} ${url}`).toBe(403);
    }
  });

  it('starts empty and off', async () => {
    expect(await view()).toEqual({
      provider: 'liqpay',
      title: expect.any(String),
      enabled: false,
      secrets_set: false,
      public_key: null,
      testing: false,
      test_token: null,
      checked_at: null,
      receipt_at: 'payment',
      programs: {},
      blocked: null,
      ready: false,
    });
  });

  it('stores the keys encrypted and returns only a mask; testing is read from them', async () => {
    const res = await save({ public_key: PUB, private_key: PRIV });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(PRIV);
    expect(res.body).not.toContain(PUB);
    expect(res.json()).toMatchObject({ secrets_set: true, public_key: 'sandbox_i…01', testing: true, enabled: false });

    const { rows } = await pool.query(
      `SELECT secrets_encrypted, testing FROM pos_acquiring_settings WHERE store_id = $1`,
      [store.storeId]
    );
    expect(Buffer.isBuffer(rows[0].secrets_encrypted)).toBe(true);
    expect(rows[0].secrets_encrypted.toString('utf-8')).not.toContain(PRIV);
    expect(JSON.stringify(await view())).not.toContain(PRIV);

    const real = await save({ public_key: REAL_PUB, private_key: REAL_PRIV });
    expect(real.json()).toMatchObject({ testing: false, public_key: 'i1…01' });

    const mixed = await save({ public_key: PUB, private_key: REAL_PRIV });
    expect(mixed.statusCode).toBe(400);
    expect(mixed.json().error).toMatch(/різних пар/);
    expect((await view()).testing).toBe(false);
  });

  it('switches on only on keys LiqPay accepted', async () => {
    const probe = vi.spyOn(liqpayProvider, 'probe').mockResolvedValue();

    const none = await save({ enabled: true });
    expect(none.statusCode).toBe(409);
    expect(none.json().code).toBe('keys_missing');

    await save({ public_key: PUB, private_key: PRIV });
    const unchecked = await save({ enabled: true });
    expect(unchecked.statusCode).toBe(409);
    expect(unchecked.json().code).toBe('keys_unchecked');

    const checked = await check();
    expect(checked.statusCode).toBe(200);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(probe.mock.calls[0][0]).toEqual({ public_key: PUB, private_key: PRIV });
    expect(checked.json().checked_at).toEqual(expect.any(String));

    const on = await save({ enabled: true });
    expect(on.statusCode).toBe(200);
    expect(on.json()).toMatchObject({ enabled: true, ready: true });
    expect(await acquiringForStore(store.storeId)).toMatchObject({
      creds: { public_key: PUB, private_key: PRIV },
      testing: true,
    });
  });

  it('treats new keys as unproved, and «***» as keeping the proved pair', async () => {
    await ready();
    const kept = await save({ public_key: '***', private_key: '***', programs: { mcc: '5641' } });
    expect(kept.json()).toMatchObject({ enabled: true, ready: true, programs: { mcc: '5641' } });

    const same = await save({ public_key: PUB, private_key: PRIV });
    expect(same.json()).toMatchObject({ enabled: true, ready: true });

    const fresh = await save({ public_key: 'sandbox_i00000000002', private_key: PRIV });
    expect(fresh.json()).toMatchObject({ enabled: false, ready: false, checked_at: null, programs: { mcc: '5641' } });
    expect(await acquiringForStore(store.storeId)).toBeNull();

    const cleared = await save({ public_key: null, private_key: null });
    expect(cleared.json()).toMatchObject({ secrets_set: false, enabled: false, testing: false });
  });

  it('switches off on keys LiqPay refused, and says so when LiqPay is away', async () => {
    await ready();
    vi.spyOn(liqpayProvider, 'probe').mockRejectedValueOnce(new AcquiringError('bad', 'auth_rejected'));
    const refused = await check();
    expect(refused.statusCode).toBe(409);
    expect(refused.json().code).toBe('keys_rejected');
    expect(await view()).toMatchObject({ enabled: false, checked_at: null, ready: false });

    vi.spyOn(liqpayProvider, 'probe').mockRejectedValueOnce(new AcquiringError('down', 'unavailable'));
    const away = await check();
    expect(away.statusCode).toBe(502);
    expect(away.json().code).toBe('acquirer_unavailable');
  });

  it('does not run beside the ПРРО\'s offline mode or a second register (ОП-Д14)', async () => {
    await ready();
    await pool.query(
      `INSERT INTO pos_fiscal_settings (store_id, enabled, provider, offline_mode) VALUES ($1, TRUE, 'checkbox', TRUE)`,
      [store.storeId]
    );
    expect(await view()).toMatchObject({ enabled: true, ready: false, blocked: { code: 'prro_offline_mode' } });
    expect(await acquiringForStore(store.storeId)).toBeNull();
    await save({ enabled: false });
    const offline = await save({ enabled: true });
    expect(offline.statusCode).toBe(409);
    expect(offline.json().code).toBe('prro_offline_mode');

    await pool.query(`DELETE FROM pos_fiscal_settings WHERE store_id = $1`, [store.storeId]);
    await pool.query(
      `INSERT INTO pos_fiscal_registers (store_id, register_no, enabled) VALUES ($1, 2, TRUE)`,
      [store.storeId]
    );
    const second = await save({ enabled: true });
    expect(second.statusCode).toBe(409);
    expect(second.json().code).toBe('second_register');
  });

  it('offers card_online only while card payment is ready, keeping the owner\'s list', async () => {
    await openShop(['cod_np']);
    const early = await app.inject({
      method: 'PATCH',
      url: SHOP_SETTINGS,
      headers: owner(),
      payload: { payment_methods: ['cod_np', 'card_online'] },
    });
    expect(early.statusCode).toBe(400);
    expect(early.json().error).toMatch(/LiqPay/);

    await ready();
    // Card payment needs no transfer details — the buyer pays on LiqPay's page.
    const chosen = await app.inject({
      method: 'PATCH',
      url: SHOP_SETTINGS,
      headers: owner(),
      payload: { payment_methods: ['cod_np', 'card_online'] },
    });
    expect(chosen.statusCode).toBe(200);
    expect(chosen.json().payment_methods).toEqual(['cod_np', 'card_online']);

    const shop = await shopAs((await view()).test_token);
    expect(shop.json().payment_methods).toEqual(['cod_np', 'card_online']);

    await save({ enabled: false });
    const off = await shopAs((await view()).test_token);
    expect(off.json().payment_methods).toEqual(['cod_np']);
    const own = await app.inject({ method: 'GET', url: SHOP_SETTINGS, headers: owner() });
    expect(own.json().payment_methods).toEqual(['cod_np', 'card_online']);
    // …and a save of something else is not refused for the card payment it already has.
    const titled = await app.inject({ method: 'PATCH', url: SHOP_SETTINGS, headers: owner(), payload: { title: 'Сайт' } });
    expect(titled.statusCode).toBe(200);

    const order = await app.inject({
      method: 'POST',
      url: `/api/pos/public/shop/${store.slug}/orders`,
      payload: {
        client_uuid: '0b8f1d2e-3c4a-4b5c-8d6e-7f8091a2b3c4',
        buyer: { name: 'Олена Коваль', phone: '067 123 45 67' },
        delivery: {
          method: 'np_warehouse',
          city_ref: 'db5c88f5-391c-11dd-90d9-001a92567626',
          city_name: 'Малин',
          warehouse_ref: '1ec09d88-e1c2-11e3-8c4a-0050568002cf',
          warehouse_name: 'Відділення №1',
        },
        payment: 'card_online',
        items: [{ variant_id: 1, quantity: 1 }],
      },
    });
    expect(order.statusCode).toBe(400);
    expect(order.json().error).toMatch(/спосіб оплати/);
  });

  // ── the review of #630 ────────────────────────────────────────────────

  it('proves only the keys it sent: keys saved during the check stay unproved', async () => {
    vi.spyOn(liqpayProvider, 'probe').mockImplementationOnce(async () => {
      // The owner saves another pair in another tab while LiqPay answers.
      expect((await save({ public_key: 'sandbox_i00000000002', private_key: PRIV })).statusCode).toBe(200);
    });
    await save({ public_key: PUB, private_key: PRIV });
    const res = await check();
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('keys_changed');
    expect(await view()).toMatchObject({ public_key: 'sandbox_i…02', checked_at: null, ready: false });

    // A rejection of the old pair does not touch the new one either.
    vi.spyOn(liqpayProvider, 'probe').mockImplementationOnce(async () => {
      await save({ public_key: PUB, private_key: PRIV });
      throw new AcquiringError('bad', 'auth_rejected');
    });
    const refused = await check();
    expect(refused.json().code).toBe('keys_changed');
  });

  it('saves under the row\'s lock: a check that took the proof away meanwhile is not written back', async () => {
    await ready();
    const holder = await pool.connect();
    try {
      await holder.query('BEGIN');
      await holder.query(`SELECT 1 FROM pos_acquiring_settings WHERE store_id = $1 FOR UPDATE`, [store.storeId]);
      // A save of the MCC note only, started while the row is held…
      const saving = saveAcquiring(store.storeId, store.ownerId, { programs: { mcc: '5641' } });
      await new Promise((resolve) => setTimeout(resolve, 200));
      // …and LiqPay's refusal lands first.
      await holder.query(
        `UPDATE pos_acquiring_settings SET checked_at = NULL, enabled = false WHERE store_id = $1`,
        [store.storeId]
      );
      await holder.query('COMMIT');
      const after = await saving;
      expect(after).toMatchObject({ enabled: false, checked_at: null, ready: false, programs: { mcc: '5641' } });
    } finally {
      holder.release();
    }
  });

  it('keeps new keys typed with the switch on, switches off and says so', async () => {
    await ready();
    const res = await save({ public_key: 'sandbox_i00000000002', private_key: PRIV, enabled: true });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      public_key: 'sandbox_i…02',
      enabled: false,
      checked_at: null,
      notice: expect.stringMatching(/Нові ключі збережено/),
    });
  });

  it('is ready only with the module connected', async () => {
    await ready();
    expect((await getAcquiringView(store.storeId)).ready).toBe(true);
    await connect(['online-store']);
    expect((await getAcquiringView(store.storeId)).ready).toBe(false);
  });

  it('offers the test keys on the storefront to the test link alone', async () => {
    await openShop(['cod_np', 'card_online']);
    await ready();
    const token = (await view()).test_token as string;
    expect(token).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect((await shopAs()).json().payment_methods).toEqual(['cod_np']);
    expect((await shopAs('A'.repeat(24))).json().payment_methods).toEqual(['cod_np']);
    expect((await shopAs(token)).json().payment_methods).toEqual(['cod_np', 'card_online']);

    // The same pair keeps its link; a new test pair gets a new one; real keys have none.
    await save({ public_key: PUB, private_key: PRIV });
    expect((await view()).test_token).toBe(token);
    await save({ public_key: 'sandbox_i00000000002', private_key: PRIV });
    expect((await view()).test_token).not.toBe(token);
    await save({ public_key: REAL_PUB, private_key: REAL_PRIV });
    expect((await view()).test_token).toBeNull();
  });

  it('offers real keys to every buyer', async () => {
    await openShop(['cod_np', 'card_online']);
    vi.spyOn(liqpayProvider, 'probe').mockResolvedValue();
    await save({ public_key: REAL_PUB, private_key: REAL_PRIV });
    await check();
    await save({ enabled: true });
    expect((await shopAs()).json().payment_methods).toEqual(['cod_np', 'card_online']);
  });

  it('runs beside the ПРРО\'s offline mode when the receipt is the till\'s at handover, never beside a second register', async () => {
    await openShop(['cod_np', 'card_online']);
    await ready();
    const token = (await view()).test_token as string;
    await pool.query(
      `INSERT INTO pos_fiscal_settings (store_id, enabled, provider, offline_mode) VALUES ($1, TRUE, 'checkbox', TRUE)`,
      [store.storeId]
    );
    // Blocked: the storefront stops offering it, the same rule as the owner's `ready`.
    expect((await view()).blocked).toMatchObject({ code: 'prro_offline_mode', text: expect.stringMatching(/при відвантаженні/) });
    expect((await shopAs(token)).json().payment_methods).toEqual(['cod_np']);

    const handover = await save({ receipt_at: 'handover' });
    expect(handover.statusCode).toBe(200);
    expect(handover.json()).toMatchObject({ receipt_at: 'handover', blocked: null, ready: true });
    expect((await shopAs(token)).json().payment_methods).toEqual(['cod_np', 'card_online']);
    expect(await acquiringForStore(store.storeId)).toMatchObject({ receiptAt: 'handover' });

    await save({ enabled: false });
    expect((await save({ enabled: true })).statusCode).toBe(200);
    // Back to the receipt at payment: refused while offline mode is on.
    const back = await save({ receipt_at: 'payment', enabled: true });
    expect(back.statusCode).toBe(409);
    expect(back.json().code).toBe('prro_offline_mode');
    expect((await save({ receipt_at: 'nowhere' })).statusCode).toBe(400);

    await pool.query(
      `INSERT INTO pos_fiscal_registers (store_id, register_no, enabled) VALUES ($1, 2, TRUE)`,
      [store.storeId]
    );
    expect((await view()).blocked).toMatchObject({ code: 'second_register' });
    expect((await shopAs(token)).json().payment_methods).toEqual(['cod_np']);
  });

  it('never lets card payment be the only way a delivery is paid', async () => {
    await openShop(['cod_np']);
    await ready();
    const patch = (payment_methods: string[], delivery_methods?: string[]) =>
      app.inject({
        method: 'PATCH',
        url: SHOP_SETTINGS,
        headers: owner(),
        payload: { payment_methods, ...(delivery_methods ? { delivery_methods } : {}) },
      });

    const alone = await patch(['card_online']);
    expect(alone.statusCode).toBe(400);
    expect(alone.json().error).toMatch(/ще один спосіб оплати/);

    const withPickupPay = await patch(['card_online', 'pay_on_pickup'], ['np_warehouse', 'pickup']);
    expect(withPickupPay.statusCode).toBe(400);
    expect(withPickupPay.json().error).toMatch(/крім картки на сайті/);

    // Pickup alone, paid in the shop or by card: the shop's own way stays.
    expect((await patch(['card_online', 'pay_on_pickup'], ['pickup'])).statusCode).toBe(200);
    expect((await patch(['cod_np', 'card_online'], ['np_warehouse'])).statusCode).toBe(200);
  });
});
