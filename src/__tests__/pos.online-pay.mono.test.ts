// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.online-pay.mono.test.ts — paying an online order through
// plata by mono (TechDocs/POS_ONLINE_PAYMENT_MONO.md). LiqPay's flow is held by
// pos.online-pay.payments.test.ts; here is only what a page the acquirer opens
// changes:
//   - «Оплатити» gives that page's address, opened after the attempt is
//     recorded, once for a live attempt however many presses come at a time;
//   - a page with little time left, or whose card was refused, is closed for a
//     new one; mono refusing to close it leaves the buyer the same page;
//   - mono opening no page leaves no attempt and uses up no press;
//   - a notification is this attempt's only when signed by mono AND about the
//     invoice we opened — another merchant's own invoice naming our `ref` sells
//     nothing; one that cannot be checked now is answered 503;
//   - a lost notification is found by the reconcile, an unpaid page expires;
//   - a store that moved from LiqPay to mono never checks the old attempt with
//     the new token.
// mono is a fake over `fetch` with real signatures — no network.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'crypto';
import { pool } from '../db.js';
import { generateSecretsKey } from '../pos/core/secrets.js';
import { monoProvider, resetMonoKeys } from '../pos/acquiring/providers/mono/index.js';
import { liqpayProvider } from '../pos/acquiring/providers/liqpay/index.js';
import {
  MAX_PRESSES,
  reconcilePayments,
  resetPaymentLimits,
  resetUntrustedRows,
  settleReceiptJobs,
} from '../pos/acquiring/payments.service.js';
import { resetOnlineOrderLimits } from '../pos/online-store/orders.service.js';
import {
  applyPosMigrations,
  auth,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  hasDb,
  seedProduct,
  type TestProduct,
  type TestStore,
} from './helpers/pos-fixtures.js';
import { FakeMono } from './helpers/fake-mono.js';

const SETTINGS = '/api/pos/online-pay/settings';
const NOTIFY = '/api/pos/public/acquiring/mono/notify';
const PRICE = 45000;

describe.skipIf(!hasDb)('card payment on the website — plata by mono', () => {
  let app: FastifyInstance;
  let store: TestStore;
  let product: TestProduct;
  let mono: FakeMono;
  let previousKey: string | undefined;

  const owner = () => auth(store.ownerToken);
  const save = (payload: Record<string, unknown>) => app.inject({ method: 'PATCH', url: SETTINGS, headers: owner(), payload });

  async function cardReady() {
    expect((await save({ provider: 'mono', token: mono.token, testing: false })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `${SETTINGS}/check`, headers: owner(), payload: {} })).statusCode).toBe(200);
    expect((await save({ enabled: true })).json()).toMatchObject({ enabled: true, ready: true, provider: 'mono' });
  }

  async function placeOrder(): Promise<string> {
    const uuid = randomUUID();
    const res = await app.inject({
      method: 'POST',
      url: `/api/pos/public/shop/${store.slug}/orders`,
      payload: {
        client_uuid: uuid,
        buyer: { name: 'Олена Коваль', phone: '067 123 45 67' },
        delivery: {
          method: 'np_warehouse',
          city_ref: 'db5c88f5-391c-11dd-90d9-001a92567626',
          city_name: 'Малин',
          warehouse_ref: '1ec09d88-e1c2-11e3-8c4a-0050568002cf',
          warehouse_name: 'Відділення №1',
        },
        payment: 'card_online',
        items: [{ variant_id: product.variantId, quantity: 1 }],
      },
    });
    expect(res.statusCode, res.body).toBe(201);
    return uuid;
  }

  const pay = (uuid: string, press = randomUUID()) =>
    app.inject({ method: 'POST', url: `/api/pos/public/shop/${store.slug}/orders/${uuid}/pay`, payload: { client_uuid: press } });
  const buyerOrder = async (uuid: string) =>
    (await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}/orders/${uuid}` })).json();
  const orderRow = async (uuid: string) =>
    (await pool.query(`SELECT * FROM pos_online_orders WHERE client_uuid = $1`, [uuid])).rows[0];
  const attempts = async (uuid: string) =>
    (
      await pool.query(
        `SELECT p.* FROM pos_online_payments p JOIN pos_online_orders o ON o.id = p.order_id
          WHERE o.client_uuid = $1 ORDER BY p.id`,
        [uuid]
      )
    ).rows;
  const minutesLeft = (uuid: string, minutes: number) =>
    pool.query(
      `UPDATE pos_online_payments SET expires_at = NOW() + make_interval(mins => $2)
        WHERE order_id = (SELECT id FROM pos_online_orders WHERE client_uuid = $1) AND state IN ('created', 'pending', 'failed')`,
      [uuid, minutes]
    );

  const post = (message: { raw: Buffer; signature: string }) =>
    app.inject({
      method: 'POST',
      url: NOTIFY,
      headers: { 'content-type': 'application/json', 'x-sign': message.signature },
      payload: message.raw,
    });
  const notify = (invoiceId: string) => post(mono.notification(mono.invoices.get(invoiceId)));

  beforeAll(async () => {
    await applyPosMigrations();
    previousKey = process.env.POS_SECRETS_KEY;
    process.env.POS_SECRETS_KEY = generateSecretsKey();
    store = await createTestStore('opaymono');
    app = await buildPosTestApp();
  }, 120000);

  beforeEach(async () => {
    resetOnlineOrderLimits();
    resetPaymentLimits();
    resetUntrustedRows();
    resetMonoKeys();
    mono = new FakeMono();
    vi.stubGlobal('fetch', mono.fetch);
    await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [
      store.storeId,
      JSON.stringify({
        'online-store': { url: 'https://example.test/remote-entry.js' },
        'online-pay': { url: 'https://example.test/remote-entry.js' },
      }),
    ]);
    await pool.query(`DELETE FROM pos_acquiring_settings WHERE store_id = $1`, [store.storeId]);
    await pool.query(
      `INSERT INTO pos_online_store (store_id, enabled, payment_methods, delivery_methods)
       VALUES ($1, TRUE, ARRAY['card_online', 'cod_np'], ARRAY['np_warehouse'])
       ON CONFLICT (store_id) DO UPDATE SET enabled = TRUE, payment_methods = EXCLUDED.payment_methods,
         delivery_methods = EXCLUDED.delivery_methods`,
      [store.storeId]
    );
    product = await seedProduct(store.storeId, { priceCents: PRICE, quantity: 20 });
  });

  afterEach(async () => {
    await settleReceiptJobs();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    await app?.close();
    if (store) await dropTestStore(store.storeId);
    if (previousKey === undefined) delete process.env.POS_SECRETS_KEY;
    else process.env.POS_SECRETS_KEY = previousKey;
  });

  it('gives mono\'s page, opened once for the live attempt, with the order held to its deadline', async () => {
    await cardReady();
    const uuid = await placeOrder();
    const press = randomUUID();
    const first = await pay(uuid, press);
    expect(first.statusCode, first.body).toBe(200);
    const [attempt] = await attempts(uuid);
    expect(first.json()).toMatchObject({ method: 'GET', fields: {}, action: attempt.page_url, form_origin: 'https://pay.mbnk.biz' });
    expect(first.body).not.toContain(mono.token);
    expect(attempt).toMatchObject({ provider: 'mono', state: 'created', testing: false });
    expect(attempt.public_key).toBe(monoProvider.keyId(mono.creds));
    expect(mono.invoices.get(attempt.provider_payment_id)).toMatchObject({ amount: PRICE, ccy: 980, reference: attempt.ref });
    expect(String(mono.created[0].webHookUrl)).toMatch(/\/api\/pos\/public\/acquiring\/mono\/notify$/);
    expect(String(mono.created[0].redirectUrl)).toMatch(new RegExp(`/order/${uuid}\\?paid=1$`));

    // The same press, another press, three at once: the same page, the same deadline.
    expect((await pay(uuid, press)).json()).toEqual(first.json());
    const more = await Promise.all([pay(uuid), pay(uuid), pay(uuid)]);
    for (const res of more) expect(res.json()).toEqual(first.json());
    expect(mono.created).toHaveLength(1);
    expect(new Date((await orderRow(uuid)).reserved_until).toISOString()).toBe(first.json().expires_at);
    expect((await buyerOrder(uuid)).card_payment).toMatchObject({ state: 'awaiting', can_retry: true });
  });

  it('opens one page for first presses that come together', async () => {
    await cardReady();
    const uuid = await placeOrder();
    const answers = await Promise.all([pay(uuid), pay(uuid), pay(uuid)]);
    expect(new Set(answers.map((a) => a.json().action)).size).toBe(1);
    expect(mono.created).toHaveLength(1);
    expect(await attempts(uuid)).toHaveLength(1);
  });

  it('sells a paid order once by a signed notification about the invoice we opened', async () => {
    await cardReady();
    const uuid = await placeOrder();
    await pay(uuid);
    const id = (await attempts(uuid))[0].provider_payment_id;
    mono.settle(id);
    expect((await notify(id)).statusCode).toBe(200);
    expect((await notify(id)).statusCode).toBe(200);
    const [attempt] = await attempts(uuid);
    expect(attempt).toMatchObject({ state: 'paid', card_mask: '444403******1902', rrn: '060189181768', pay_type: 'pan', attention: null });
    const order = await orderRow(uuid);
    const { rows: payments } = await pool.query(`SELECT method, amount_cents, provider_ref, means FROM pos_payments WHERE sale_id = $1`, [order.sale_id]);
    expect(payments.map((p) => ({ ...p, amount_cents: Number(p.amount_cents) }))).toEqual([
      { method: 'card', amount_cents: PRICE, provider_ref: id, means: 'internet_acquiring' },
    ]);
    expect((await buyerOrder(uuid)).card_payment.state).toBe('paid');
    expect((await pay(uuid)).json().code).toBe('already_paid');

    // The till does not return it, and says where it is returned.
    const refund = await app.inject({
      method: 'POST',
      url: `/api/pos/sales/${order.sale_id}/void`,
      headers: owner(),
    });
    expect(refund.statusCode, refund.body).toBe(409);
    expect(refund.json().error).toMatch(/у бізнес-кабінеті monobank/);
    const card = await app.inject({ method: 'GET', url: `/api/pos/online-orders/${order.id}`, headers: owner() });
    expect(card.json().payments[0]).toMatchObject({ provider: 'mono', refund_at: 'у бізнес-кабінеті monobank' });
  });

  it('lets a buyer who left the page unpaid go back to it: mono writes «created» the moment it opens', async () => {
    await cardReady();
    const uuid = await placeOrder();
    const first = (await pay(uuid)).json();
    const id = (await attempts(uuid))[0].provider_payment_id;
    expect((await notify(id)).statusCode).toBe(200);
    expect((await attempts(uuid))[0]).toMatchObject({ state: 'created', attention: null });
    expect((await buyerOrder(uuid)).card_payment).toMatchObject({ state: 'awaiting', can_retry: true });
    expect((await pay(uuid)).json().action).toBe(first.action);

    // The bank is looking at a payment now: no second one meanwhile, and a late «created» takes nothing back.
    mono.invoices.get(id)!.status = 'processing';
    expect((await notify(id)).statusCode).toBe(200);
    expect((await buyerOrder(uuid)).card_payment).toMatchObject({ state: 'pending', can_retry: false });
    expect((await post(mono.notification({ ...mono.invoices.get(id), status: 'created' }))).statusCode).toBe(200);
    expect((await attempts(uuid))[0].state).toBe('pending');

    mono.settle(id);
    expect((await notify(id)).statusCode).toBe(200);
    expect((await attempts(uuid))[0].state).toBe('paid');
    expect((await orderRow(uuid)).sale_id).not.toBeNull();
  });

  it('trusts neither another key nor another invoice, though mono itself signed it', async () => {
    await cardReady();
    const uuid = await placeOrder();
    await pay(uuid);
    const [attempt] = await attempts(uuid);
    const paid = { ...mono.settle(attempt.provider_payment_id) };

    const forged = mono.notification(paid, new FakeMono().keys.privateKey);
    expect((await post(forged)).statusCode).toBe(400);
    // Somebody's own mono invoice for the same sum, naming our reference and our address: a true signature.
    expect((await post(mono.notification({ ...paid, invoiceId: 'p2_theirs' }))).statusCode).toBe(400);
    expect((await post({ raw: Buffer.from('not json'), signature: 'x' })).statusCode).toBe(400);
    expect((await attempts(uuid))[0]).toMatchObject({ state: 'created', attention: null });
    expect((await orderRow(uuid)).sale_id).toBeNull();

    // Another sum is not this order's money either.
    expect((await post(mono.notification({ ...paid, amount: 100 }))).statusCode).toBe(200);
    expect((await attempts(uuid))[0]).toMatchObject({ state: 'created', attention: 'amount_mismatch' });
  });

  it('answers 503 while mono does not give its key, and takes the message when it comes again', async () => {
    await cardReady();
    const uuid = await placeOrder();
    await pay(uuid);
    const id = (await attempts(uuid))[0].provider_payment_id;
    mono.settle(id);
    mono.failNext = 500;
    expect((await notify(id)).statusCode).toBe(503);
    expect((await attempts(uuid))[0].state).toBe('created');
    expect((await notify(id)).statusCode).toBe(200);
    expect((await attempts(uuid))[0].state).toBe('paid');
  });

  it('leaves nothing of a press mono opened no page for', async () => {
    await cardReady();
    const uuid = await placeOrder();
    for (let i = 0; i < MAX_PRESSES + 1; i += 1) {
      mono.failNext = 500;
      const res = await pay(uuid);
      expect(res.statusCode).toBe(503);
      expect(res.json().code).toBe('card_unavailable');
    }
    expect(await attempts(uuid)).toHaveLength(0);
    expect((await pay(uuid)).statusCode).toBe(200);
  });

  it('closes a page about to run out for a new one with the full time — unless a payment on it has begun', async () => {
    await cardReady();
    const uuid = await placeOrder();
    const first = (await pay(uuid)).json();
    await minutesLeft(uuid, 4);
    const second = (await pay(uuid)).json();
    expect(second.action).not.toBe(first.action);
    expect(new Date(second.expires_at).getTime() - Date.now()).toBeGreaterThan(29 * 60_000);
    let list = await attempts(uuid);
    expect(list.map((a) => a.state)).toEqual(['expired', 'created']);
    expect(mono.invoices.get(list[0].provider_payment_id)!.status).toBe('expired');

    await minutesLeft(uuid, 4);
    mono.invoices.get(list[1].provider_payment_id)!.status = 'processing';
    expect((await pay(uuid)).json().action).toBe(second.action);
    list = await attempts(uuid);
    expect(list).toHaveLength(2);
    expect(mono.created).toHaveLength(2);
  });

  it('after a refused card a press opens a new page', async () => {
    await cardReady();
    const uuid = await placeOrder();
    const first = (await pay(uuid)).json();
    const id = (await attempts(uuid))[0].provider_payment_id;
    mono.settle(id, 'failure', { errCode: '59', paymentInfo: undefined });
    expect((await notify(id)).statusCode).toBe(200);
    expect((await buyerOrder(uuid)).card_payment).toMatchObject({ state: 'failed', decline: 'insufficient_funds', can_retry: true });
    const again = (await pay(uuid)).json();
    expect(again.action).not.toBe(first.action);
    expect((await attempts(uuid)).map((a) => a.state)).toEqual(['failed', 'created']);
  });

  it('the reconcile finds a payment whose notification was lost, and closes a page nobody paid', async () => {
    await cardReady();
    const age = (uuid: string, past = false) =>
      pool.query(
        `UPDATE pos_online_payments SET created_at = NOW() - INTERVAL '40 minutes', checked_at = NULL,
                expires_at = CASE WHEN $2 THEN NOW() - INTERVAL '10 minutes' ELSE expires_at END
          WHERE order_id = (SELECT id FROM pos_online_orders WHERE client_uuid = $1)`,
        [uuid, past]
      );
    const lost = await placeOrder();
    await pay(lost);
    mono.settle((await attempts(lost))[0].provider_payment_id);
    await age(lost);
    const idle = await placeOrder();
    await pay(idle);
    await age(idle, true);

    const result = await reconcilePayments({ storeId: store.storeId });
    expect(result.sales).toHaveLength(1);
    expect((await attempts(lost))[0].state).toBe('paid');
    // Nobody paid: closed quietly, nothing for the owner to look at.
    expect((await attempts(idle))[0]).toMatchObject({ state: 'expired', attention: null });
  });

  it('a store that moved from LiqPay to mono asks nobody about the old attempt', async () => {
    vi.spyOn(liqpayProvider, 'probe').mockResolvedValue();
    const status = vi.spyOn(liqpayProvider, 'status');
    await save({ public_key: 'i12345678901', private_key: 'REALPRIVATEKEYREALPRIVATEKEY0001' });
    await app.inject({ method: 'POST', url: `${SETTINGS}/check`, headers: owner(), payload: {} });
    await save({ enabled: true });
    const uuid = await placeOrder();
    expect((await pay(uuid)).json().method).toBe('POST');
    await cardReady();

    // A new press is a new attempt, through mono; the old form's attempt is closed.
    expect((await pay(uuid)).json().method).toBe('GET');
    expect((await attempts(uuid)).map((a) => [a.provider, a.state])).toEqual([['liqpay', 'expired'], ['mono', 'created']]);

    // Only this order's two: the store's other orders are other tests'.
    await pool.query(
      `UPDATE pos_online_payments SET created_at = NOW() - INTERVAL '40 minutes', checked_at = NULL
        WHERE order_id = (SELECT id FROM pos_online_orders WHERE client_uuid = $1)`,
      [uuid]
    );
    await reconcilePayments({ storeId: store.storeId });
    expect(status).not.toHaveBeenCalled();
    expect(mono.callsTo('/api/merchant/invoice/status')).toHaveLength(1);
  });
});
