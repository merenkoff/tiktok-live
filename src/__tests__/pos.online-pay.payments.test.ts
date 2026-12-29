// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.online-pay.payments.test.ts — paying an online order by
// card, phases ОП2-Б and ОП2-В (TechDocs/POS_ONLINE_PAYMENT.md §15.3).
//
// What these tests hold:
//   - «Оплатити» gives the form for LiqPay's page: one live attempt (the same
//     `ref`), 30 minutes from each press — the reserve too — five presses an
//     order, the same press answered the same;
//   - a notification is trusted only when signed with the store's key and
//     naming its public key, and is applied once: `success` twice is one sale;
//   - a real payment sells the order by «Сайт» — one card payment of what
//     LiqPay took — and its receipt follows; a refused ПРРО never undoes the
//     sale, the cron registers it later;
//   - test keys only mark the attempt paid (ОП-Д13);
//   - with the receipt at handover (ОП-Д19) the payment sells nothing, the
//     goods stay held, and the till's sale of the order is that card payment
//     whatever the till sent;
//   - money we did not ask for sells nothing; a paid order that had closed is
//     sold and marked; the payer's personal fields never reach the journal;
//   - «Сайт» is nobody in «Співробітники»;
//   - and what the review of #635 found (§15.11): a second paid attempt waits
//     for the owner, a desktop's offline sale keeps what it printed, a
//     retried press of a sold order gives no form, a refused press uses up
//     no store window, a notification signed with keys the owner replaced
//     marks the attempt, an untrusted message keeps no body and has a cap,
//     the receipt cron takes the longest-untried first and only «Сайт»'s
//     sales, and an expired attempt has no deadline;
//   - ОП2-В: the reconcile hears from LiqPay what it did not say (`try_again`,
//     a lost `success`) and closes an attempt only after asking, so an order
//     expires only after its attempt did; keys other than the attempt's are
//     never asked with, and a silent LiqPay leaves the owner a mark; a payment
//     that needs the owner is on «Потребують уваги» with its sentence until
//     «Зрозуміло»; a payment taken for handover and not sold for days is too;
//     the till refuses to refund, exchange or void a receipt the site's card
//     paid; a till sale the ПРРО undid gives the card payment back to the
//     order's next sale.
// LiqPay is the real adapter with signed bodies made here — no network.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'crypto';
import { pool } from '../db.js';
import { generateSecretsKey } from '../pos/core/secrets.js';
import { eventOf, liqpayProvider } from '../pos/acquiring/providers/liqpay/index.js';
import { decodeData, encodeData, sign } from '../pos/acquiring/providers/liqpay/client.js';
import {
  fiscalizePaidSales,
  HANDOVER_ATTENTION_DAYS,
  reconcilePayments,
  MAX_STORE_PRESSES,
  MAX_UNTRUSTED_ROWS,
  resetPaymentLimits,
  resetUntrustedRows,
  settleReceiptJobs,
} from '../pos/acquiring/payments.service.js';
import { expireOnlineOrders, resetOnlineOrderLimits } from '../pos/online-store/orders.service.js';
import { voidSale } from '../pos/sales.service.js';
import { registerProvider, resetProviders } from '../pos/fiscal/providers/index.js';
import { resetRuntime } from '../pos/fiscal/runtime.js';
import { resetRateLimiter } from '../pos/fiscal/rateLimit.js';
import { updateFiscalSettings } from '../pos/fiscal/settings.service.js';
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
import { FakeFiscalProvider } from './helpers/fake-fiscal-provider.js';
import { AcquiringError } from '../pos/acquiring/errors.js';

const SETTINGS = '/api/pos/online-pay/settings';
const NOTIFY = '/api/pos/public/acquiring/liqpay/notify';
const CITY = 'db5c88f5-391c-11dd-90d9-001a92567626';
const WAREHOUSE = '1ec09d88-e1c2-11e3-8c4a-0050568002cf';
const REAL_PUB = 'i12345678901';
const REAL_PRIV = 'REALPRIVATEKEYREALPRIVATEKEYREALPRIVATEKEY0001';
const TEST_PUB = 'sandbox_i00000000001';
const TEST_PRIV = 'sandbox_PRIVATEKEYPRIVATEKEYPRIVATEKEYPRIVATEKEY01';
const PRICE = 45000;

describe.skipIf(!hasDb)('card payment on the website — paying an order (ОП2-Б)', () => {
  let app: FastifyInstance;
  let store: TestStore;
  let product: TestProduct;
  let fake: FakeFiscalProvider;
  let previousKey: string | undefined;
  let keys = { pub: REAL_PUB, priv: REAL_PRIV };
  let payTest: string | null = null;

  const owner = () => auth(store.ownerToken);

  async function cardReady(pair: { pub: string; priv: string }, patch: Record<string, unknown> = {}) {
    keys = pair;
    vi.spyOn(liqpayProvider, 'probe').mockResolvedValue();
    const save = (payload: Record<string, unknown>) =>
      app.inject({ method: 'PATCH', url: SETTINGS, headers: owner(), payload });
    expect((await save({ public_key: pair.pub, private_key: pair.priv })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `${SETTINGS}/check`, headers: owner(), payload: {} })).statusCode).toBe(200);
    const on = await save({ enabled: true, ...patch });
    expect(on.statusCode).toBe(200);
    payTest = on.json().test_token ?? null;
  }

  const headers = () => (payTest ? { 'x-shop-pay-test': payTest } : {});

  async function placeOrder(): Promise<string> {
    const uuid = randomUUID();
    const res = await app.inject({
      method: 'POST',
      url: `/api/pos/public/shop/${store.slug}/orders`,
      headers: headers(),
      payload: {
        client_uuid: uuid,
        buyer: { name: 'Олена Коваль', phone: '067 123 45 67' },
        delivery: { method: 'np_warehouse', city_ref: CITY, city_name: 'Малин', warehouse_ref: WAREHOUSE, warehouse_name: 'Відділення №1' },
        payment: 'card_online',
        items: [{ variant_id: product.variantId, quantity: 1 }],
      },
    });
    expect(res.statusCode, res.body).toBe(201);
    return uuid;
  }

  const pay = (uuid: string, press = randomUUID()) =>
    app.inject({
      method: 'POST',
      url: `/api/pos/public/shop/${store.slug}/orders/${uuid}/pay`,
      headers: headers(),
      payload: { client_uuid: press },
    });

  const buyerOrder = async (uuid: string) =>
    (await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}/orders/${uuid}`, headers: headers() })).json();

  /** LiqPay's notification about `ref`, signed with `priv` (the store's own by default). */
  function notification(ref: string, fields: Record<string, unknown> = {}, priv = keys.priv) {
    const data = encodeData({
      public_key: keys.pub,
      order_id: ref,
      status: 'success',
      amount: (PRICE / 100).toFixed(2),
      currency: 'UAH',
      payment_id: 777000 + Math.floor(Math.random() * 1000),
      paytype: 'card',
      sender_card_mask2: '424242*42',
      ip: '203.0.113.7',
      sender_first_name: 'Олена',
      sender_last_name: 'Коваль',
      sender_phone: '380671234567',
      ...fields,
    });
    return new URLSearchParams({ data, signature: sign(priv, data) }).toString();
  }

  const notify = (body: string) =>
    app.inject({
      method: 'POST',
      url: NOTIFY,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: body,
    });

  const orderRow = async (uuid: string) =>
    (await pool.query(`SELECT * FROM pos_online_orders WHERE client_uuid = $1`, [uuid])).rows[0];
  const attempts = async (orderId: number) =>
    (await pool.query(`SELECT * FROM pos_online_payments WHERE order_id = $1 ORDER BY id`, [orderId])).rows;
  const salesOf = async (orderId: number) =>
    (
      await pool.query(
        `SELECT s.*, st.display_name, st.service FROM pos_sales s JOIN pos_staff st ON st.id = s.staff_id
          WHERE s.id IN (SELECT sale_id FROM pos_online_orders WHERE id = $1)`,
        [orderId]
      )
    ).rows;

  async function refOf(uuid: string): Promise<string> {
    const form = (await pay(uuid)).json();
    return String(decodeData(form.fields.data)!.order_id);
  }

  const enableFiscal = () =>
    updateFiscalSettings(store.storeId, {
      enabled: true,
      provider: 'checkbox',
      auto_open_shift: true,
      default_tax_code: 'A',
      receipt_source: 'local',
      receipt_width: 32,
      secrets: { licenceKey: 'fake-licence', cashierPin: '0000' },
    });

  beforeAll(async () => {
    await applyPosMigrations();
    previousKey = process.env.POS_SECRETS_KEY;
    process.env.POS_SECRETS_KEY = generateSecretsKey();
    store = await createTestStore('opayb');
    app = await buildPosTestApp();
  }, 120000);

  beforeEach(async () => {
    resetOnlineOrderLimits();
    resetPaymentLimits();
    resetUntrustedRows();
    fake = new FakeFiscalProvider();
    registerProvider(fake);
    resetRuntime();
    resetRateLimiter();
    await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [
      store.storeId,
      JSON.stringify({
        'online-store': { url: 'https://example.test/remote-entry.js' },
        'online-pay': { url: 'https://example.test/remote-entry.js' },
      }),
    ]);
    await pool.query(`DELETE FROM pos_acquiring_settings WHERE store_id = $1`, [store.storeId]);
    await pool.query(`DELETE FROM pos_fiscal_settings WHERE store_id = $1`, [store.storeId]);
    await pool.query(
      `INSERT INTO pos_online_store (store_id, enabled, payment_methods, prepay_details, delivery_methods)
       VALUES ($1, TRUE, ARRAY['card_online', 'cod_np'], NULL, ARRAY['np_warehouse'])
       ON CONFLICT (store_id) DO UPDATE SET enabled = TRUE, payment_methods = EXCLUDED.payment_methods,
         prepay_details = NULL, delivery_methods = EXCLUDED.delivery_methods, hold_minutes = 1440`,
      [store.storeId]
    );
    product = await seedProduct(store.storeId, { priceCents: PRICE, quantity: 20 });
    payTest = null;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetProviders();
    resetRuntime();
  });

  afterAll(async () => {
    await app?.close();
    if (store) await dropTestStore(store.storeId);
    if (previousKey === undefined) delete process.env.POS_SECRETS_KEY;
    else process.env.POS_SECRETS_KEY = previousKey;
  });

  it('gives the form for LiqPay, one live attempt, 30 minutes from each press, five presses', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    // A card order holds its goods for the half hour the buyer has to pay.
    const hold = new Date(order.reserved_until).getTime() - Date.now();
    expect(hold).toBeGreaterThan(29 * 60_000);
    expect(hold).toBeLessThanOrEqual(30 * 60_000 + 1000);

    const press = randomUUID();
    const first = await pay(uuid, press);
    expect(first.statusCode, first.body).toBe(200);
    const form = first.json();
    expect(form.method).toBe('POST');
    expect(form.action).toMatch(/liqpay\.ua\/api\/3\/checkout$/);
    expect(form.form_origin).toMatch(/liqpay\.ua$/);
    expect(form.fields.signature).toBe(sign(REAL_PRIV, form.fields.data));
    const data = decodeData(form.fields.data)!;
    expect(data.amount).toBe('450.00');
    expect(data.public_key).toBe(REAL_PUB);
    expect(String(data.server_url)).toMatch(/\/api\/pos\/public\/acquiring\/liqpay\/notify$/);
    expect(String(data.result_url)).toMatch(new RegExp(`/order/${uuid}\\?paid=1$`));
    expect(String(data.description)).toMatch(/^Замовлення І-\d+, /);
    expect(data).not.toHaveProperty('rro_info');

    // The same press (a network retry) is the same form and counts once.
    expect((await pay(uuid, press)).json().fields).toEqual(form.fields);
    // Another press: the same attempt, the clock and the reserve renewed.
    const again = (await pay(uuid)).json();
    expect(decodeData(again.fields.data)!.order_id).toBe(data.order_id);
    expect(new Date((await orderRow(uuid)).reserved_until).toISOString()).toBe(again.expires_at);
    expect(await attempts(order.id)).toHaveLength(1);

    for (let i = 0; i < 3; i += 1) expect((await pay(uuid)).statusCode).toBe(200);
    const sixth = await pay(uuid);
    expect(sixth.statusCode).toBe(409);
    expect(sixth.json().code).toBe('too_many_tries');
  });

  it('answers 404 without the module, and refuses an order paid some other way', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    await pool.query(`UPDATE pos_online_orders SET payment = 'cod_np' WHERE client_uuid = $1`, [uuid]);
    const other = await pay(uuid);
    expect(other.statusCode).toBe(409);
    expect(other.json().code).toBe('not_card');

    await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [
      store.storeId,
      JSON.stringify({ 'online-store': { url: 'https://example.test/remote-entry.js' } }),
    ]);
    expect((await pay(uuid)).statusCode).toBe(404);
    expect((await pay(randomUUID())).statusCode).toBe(404);
  });

  it('trusts only a notification signed with the store\'s key about the store\'s own public key', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);

    expect((await notify(notification(ref, {}, 'WRONGKEYWRONGKEYWRONGKEYWRONGKEY0'))).statusCode).toBe(400);
    expect((await notify(notification(ref, { public_key: 'i99999999999' }))).statusCode).toBe(400);
    expect((await notify('data=&signature=')).statusCode).toBe(400);
    expect((await attempts(order.id))[0].state).toBe('created');
    expect(await salesOf(order.id)).toHaveLength(0);
    const journal = (
      await pool.query(`SELECT outcome, signature FROM pos_online_payment_events WHERE ref = $1 AND source = 'notify'`, [ref])
    ).rows;
    expect(journal.map((r) => r.outcome)).toEqual(['bad_signature', 'bad_signature']);
    // An order_id that is nobody's: recorded, answered, nothing done.
    expect((await notify(notification('op0-unknown'))).statusCode).toBe(200);
  });

  it('sells a paid order once, by «Сайт», as one card payment — and registers its receipt', async () => {
    await enableFiscal();
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);

    const body = notification(ref, { payment_id: 555111 });
    const res = await notify(body);
    expect(res.statusCode).toBe(200);
    // LiqPay sends `success` again after our 200 (§13.7): nothing more.
    expect((await notify(body)).statusCode).toBe(200);
    await settleReceiptJobs();

    const sales = await salesOf(order.id);
    expect(sales).toHaveLength(1);
    expect(sales[0].display_name).toBe('Сайт');
    expect(sales[0].service).toBe('website');
    expect(Number(sales[0].total_cents)).toBe(PRICE);
    expect(Number(sales[0].rounding_cents)).toBe(0);
    const payments = (await pool.query(`SELECT method, amount_cents, provider_ref, means FROM pos_payments WHERE sale_id = $1`, [sales[0].id])).rows;
    expect(payments).toEqual([
      { method: 'card', amount_cents: PRICE, provider_ref: '555111', means: 'internet_acquiring' },
    ]);
    // …and the ПРРО was told so (ОП3): its document names the means.
    const sent = (await pool.query(`SELECT request_payload FROM pos_fiscal_receipts WHERE sale_id = $1 AND doc_type = 'sale'`, [sales[0].id])).rows[0];
    expect(sent.request_payload.payments).toEqual([expect.objectContaining({ method: 'card', means: 'internet_acquiring' })]);

    const [attempt] = await attempts(order.id);
    expect(attempt.state).toBe('paid');
    expect(Number(attempt.sale_id)).toBe(Number(sales[0].id));
    expect(attempt.card_mask).toBe('424242*42');

    const doc = (await pool.query(`SELECT status FROM pos_fiscal_receipts WHERE sale_id = $1 AND doc_type = 'sale'`, [sales[0].id])).rows;
    expect(doc).toEqual([{ status: 'done' }]);
    const view = await buyerOrder(uuid);
    expect(view.card_payment.state).toBe('paid');
    expect(view.card_payment.can_retry).toBe(false);
    expect(view.card_payment.receipt).not.toBeNull();
    expect(view.card_payment.receipt_state).toBe('registered');
    expect((await pay(uuid)).json().code).toBe('already_paid');

    // The payer's name, phone and address are nowhere in our journal.
    const journal = await pool.query(`SELECT data FROM pos_online_payment_events WHERE ref = $1`, [ref]);
    const text = JSON.stringify(journal.rows);
    for (const word of ['203.0.113.7', 'Олена', 'Коваль', '380671234567']) expect(text).not.toContain(word);
    const outcomes = (await pool.query(`SELECT outcome FROM pos_online_payment_events WHERE ref = $1 AND source = 'notify' ORDER BY id`, [ref])).rows;
    expect(outcomes.map((r) => r.outcome)).toEqual(['applied', 'duplicate']);
  });

  it('two notifications at once are one sale', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);
    const body = notification(ref);
    const both = await Promise.all([notify(body), notify(body), notify(body)]);
    expect(both.map((r) => r.statusCode)).toEqual([200, 200, 200]);
    expect(await salesOf(order.id)).toHaveLength(1);
    const sales = await pool.query(`SELECT count(*)::int AS n FROM pos_sales WHERE store_id = $1 AND staff_id IN
      (SELECT id FROM pos_staff WHERE store_id = $1 AND service = 'website') AND id IN
      (SELECT sale_id FROM pos_online_payments WHERE order_id = $2)`, [store.storeId, order.id]);
    expect(sales.rows[0].n).toBe(1);
  });

  it('never undoes a sale for its receipt: a ПРРО that is down now is the cron\'s later', async () => {
    await enableFiscal();
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);

    fake.signInError = 'unavailable';
    expect((await notify(notification(ref))).statusCode).toBe(200);
    await settleReceiptJobs();
    const [sale] = await salesOf(order.id);
    expect(sale.status).not.toBe('voided');
    expect(sale.fiscal_status).toBe('pending');
    expect((await pool.query(`SELECT 1 FROM pos_fiscal_receipts WHERE sale_id = $1`, [sale.id])).rows).toHaveLength(0);

    fake.signInError = null;
    resetRuntime();
    expect(await fiscalizePaidSales({ storeId: store.storeId, graceMs: 0 })).toBe(1);
    const doc = (await pool.query(`SELECT status FROM pos_fiscal_receipts WHERE sale_id = $1 AND doc_type = 'sale'`, [sale.id])).rows;
    expect(doc).toEqual([{ status: 'done' }]);
  });

  it('test keys only mark the attempt paid: no sale, no receipt (ОП-Д13)', async () => {
    await cardReady({ pub: TEST_PUB, priv: TEST_PRIV });
    expect(payTest).toMatch(/^[A-Za-z0-9_-]{24}$/);
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);
    expect((await notify(notification(ref))).statusCode).toBe(200);
    const [attempt] = await attempts(order.id);
    expect(attempt.state).toBe('paid');
    expect(attempt.testing).toBe(true);
    expect((await buyerOrder(uuid)).card_payment).toMatchObject({ state: 'paid', receipt_state: 'none' });
    expect(await salesOf(order.id)).toHaveLength(0);
    expect((await buyerOrder(uuid)).card_payment.state).toBe('paid');
    const card = await app.inject({ method: 'GET', url: `/api/pos/online-orders/${order.id}`, headers: owner() });
    expect(card.json().card).toEqual({ paid: true, testing: true, reversed: false });
  });

  it('with the receipt at handover, a payment sells nothing and the till sells it as that card payment (ОП-Д19)', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV }, { receipt_at: 'handover' });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);
    const listed = async () =>
      (await app.inject({ method: 'GET', url: '/api/pos/online-orders?status=active', headers: owner() }))
        .json()
        .orders.find((o: { id: number }) => o.id === Number(order.id));
    expect((await listed()).card).toEqual({ paid: false, testing: false, reversed: false });
    expect((await notify(notification(ref, { payment_id: 999001 }))).statusCode).toBe(200);
    expect((await listed()).card).toEqual({ paid: true, testing: false, reversed: false });

    expect(await salesOf(order.id)).toHaveLength(0);
    const held = await orderRow(uuid);
    expect(held.reserved_until).toBeNull();
    expect(held.sale_id).toBeNull();

    // The till sends cash (it does not know); the money is LiqPay's.
    const sold = await app.inject({
      method: 'POST',
      url: '/api/pos/sales/complete',
      headers: auth(store.sellerToken),
      payload: { online_order_id: order.id, payments: [{ method: 'cash', amount_cents: 50000 }], cash_rounding: 50 },
    });
    expect(sold.statusCode, sold.body).toBe(201);
    const saleId = Number(sold.json().id);
    const payments = (await pool.query(`SELECT method, amount_cents, provider_ref, means FROM pos_payments WHERE sale_id = $1`, [saleId])).rows;
    expect(payments).toEqual([
      { method: 'card', amount_cents: PRICE, provider_ref: '999001', means: 'internet_acquiring' },
    ]);
    // The till prints from this answer (ОП3).
    expect(sold.json().payments).toEqual([
      expect.objectContaining({ method: 'card', amount_cents: PRICE, means: 'internet_acquiring' }),
    ]);
    expect(Number((await pool.query(`SELECT rounding_cents FROM pos_sales WHERE id = $1`, [saleId])).rows[0].rounding_cents)).toBe(0);
    expect(Number((await attempts(order.id))[0].sale_id)).toBe(saleId);
    // A till with nothing to send may sell it too.
    expect(sold.json().staff_name ?? '').not.toBe('Сайт');
  });

  it('an order whose money went back is not one that waits for a payment (ОП4-В)', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV }, { receipt_at: 'handover' });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);
    expect((await notify(notification(ref, { payment_id: 999002 }))).statusCode).toBe(200);
    // Paid, and sold only when it is handed over: its receipt comes with the goods.
    expect((await buyerOrder(uuid)).card_payment).toMatchObject({ state: 'paid', receipt: null, receipt_state: 'handover' });
    expect((await notify(notification(ref, { payment_id: 999002, status: 'reversed' }))).statusCode).toBe(200);
    const read = await app.inject({ method: 'GET', url: `/api/pos/online-orders/${order.id}`, headers: owner() });
    expect(read.json().card).toEqual({ paid: false, testing: false, reversed: true });
    // …and the site takes no second payment of it.
    expect((await buyerOrder(uuid)).card_payment.can_retry).toBe(false);
  });

  it('promises no receipt where the shop registers none, and says when the order was sold another way (ОП5)', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const paid = await placeOrder();
    const order = await orderRow(paid);
    expect((await buyerOrder(paid)).card_payment.sold).toBe(false);
    expect((await notify(notification(await refOf(paid), { payment_id: 999003 }))).statusCode).toBe(200);
    expect(await salesOf(order.id)).toHaveLength(1);
    // No ПРРО: the sale has no document and never will.
    expect((await buyerOrder(paid)).card_payment).toMatchObject({ state: 'paid', receipt: null, receipt_state: null, sold: true });

    const other = await placeOrder();
    const byTill = await app.inject({
      method: 'POST',
      url: '/api/pos/sales/complete',
      headers: auth(store.sellerToken),
      payload: { online_order_id: (await orderRow(other)).id, payments: [{ method: 'cash', amount_cents: PRICE }] },
    });
    expect(byTill.statusCode, byTill.body).toBe(201);
    expect((await buyerOrder(other)).card_payment).toMatchObject({ state: 'awaiting', can_retry: false, sold: true, receipt_state: null });
  });

  it('money we did not ask for sells nothing and asks the owner', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);
    expect((await notify(notification(ref, { amount: '1.00' }))).statusCode).toBe(200);
    const [attempt] = await attempts(order.id);
    expect(attempt.state).toBe('created');
    expect(attempt.attention).toBe('amount_mismatch');
    expect(await salesOf(order.id)).toHaveLength(0);
  });

  it('a card refused while the page stays open may be tried again at once, on the same attempt (ОП5-А)', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);
    expect((await buyerOrder(uuid)).card_payment.receipt_state).toBeNull();
    // The bank is still checking: nothing to press.
    expect((await notify(notification(ref, { status: 'processing' }))).statusCode).toBe(200);
    expect((await buyerOrder(uuid)).card_payment).toMatchObject({ state: 'pending', decline: null, can_retry: false });
    // What the reconcile hears of a declined card (`try_again` sends no notification).
    await pool.query(`UPDATE pos_online_payments SET decline = 'insufficient_funds' WHERE order_id = $1`, [order.id]);
    expect((await buyerOrder(uuid)).card_payment).toMatchObject({ state: 'pending', decline: 'insufficient_funds', can_retry: true });
    expect(decodeData((await pay(uuid)).json().fields.data)!.order_id).toBe(ref);
    expect(await attempts(order.id)).toHaveLength(1);
  });

  it('a decline is said to the buyer, who may press again for a new attempt', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);
    expect((await notify(notification(ref, { status: 'failure', err_code: 'limit' }))).statusCode).toBe(200);
    const view = await buyerOrder(uuid);
    expect(view.card_payment.state).toBe('failed');
    expect(view.card_payment.can_retry).toBe(true);
    const next = (await pay(uuid)).json();
    expect(decodeData(next.fields.data)!.order_id).not.toBe(ref);
    expect(await attempts(order.id)).toHaveLength(2);
  });

  it('sells an order that closed meanwhile, and marks it — the money is taken (ОП-Д4)', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);
    await pool.query(`UPDATE pos_online_orders SET status = 'expired' WHERE id = $1`, [order.id]);
    expect((await notify(notification(ref))).statusCode).toBe(200);
    const sales = await salesOf(order.id);
    expect(sales).toHaveLength(1);
    const [attempt] = await attempts(order.id);
    expect(attempt.attention).toBe('paid_closed_order');
    expect((await orderRow(uuid)).sold_after_close_at).not.toBeNull();
  });

  it('keeps «Сайт» out of «Співробітники», and nobody can switch it on', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    const ref = await refOf(uuid);
    await notify(notification(ref));
    const site = (await pool.query(`SELECT id FROM pos_staff WHERE store_id = $1 AND service = 'website'`, [store.storeId])).rows[0];
    expect(site).toBeDefined();
    const staff = (await app.inject({ method: 'GET', url: '/api/pos/staff', headers: owner() })).json();
    expect(JSON.stringify(staff)).not.toContain('Сайт');
    await expect(pool.query(`UPDATE pos_staff SET is_active = TRUE WHERE id = $1`, [site.id])).rejects.toThrow();
    await expect(pool.query(`UPDATE pos_staff SET pin_hash = 'x' WHERE id = $1`, [site.id])).rejects.toThrow();
  });
  // ── the review of #635 (§15.11) ────────────────────────────────────

  it('a second paid attempt of one order sells nothing and asks the owner (handover and payment alike)', async () => {
    for (const receiptAt of ['handover', 'payment'] as const) {
      await pool.query(`DELETE FROM pos_acquiring_settings WHERE store_id = $1`, [store.storeId]);
      await cardReady({ pub: REAL_PUB, priv: REAL_PRIV }, { receipt_at: receiptAt });
      const uuid = await placeOrder();
      const order = await orderRow(uuid);
      const first = await refOf(uuid);
      // The card refused first; the buyer pressed again and paid the new one.
      expect((await notify(notification(first, { status: 'failure', err_code: 'limit' }))).statusCode).toBe(200);
      const second = String(decodeData((await pay(uuid)).json().fields.data)!.order_id);
      expect(second).not.toBe(first);
      if (receiptAt === 'handover') {
        expect((await notify(notification(second, { payment_id: 801 }))).statusCode).toBe(200);
      } else {
        // The second one paid but its sale was refused (`sale_refused`): no sale yet.
        await pool.query(
          `UPDATE pos_online_payments SET state = 'paid', paid_at = NOW(), attention = 'sale_refused' WHERE ref = $1`,
          [second]
        );
      }
      // LiqPay then pays the first one too (§13.7 step 7).
      expect((await notify(notification(first, { payment_id: 802 }))).statusCode).toBe(200);

      const rows = await attempts(order.id);
      const late = rows.find((a) => a.ref === first)!;
      expect(late.state).toBe('paid');
      expect(late.attention).toBe('double_paid');
      expect(await salesOf(order.id)).toHaveLength(0);
    }
  });

  it('a desktop\'s offline sale of a paid order keeps what it printed, and asks the owner when that was not the card', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV }, { receipt_at: 'handover' });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);
    expect((await notify(notification(ref, { payment_id: 999002 }))).statusCode).toBe(200);

    const sold = await app.inject({
      method: 'POST',
      url: '/api/pos/sales/complete',
      headers: { ...auth(store.sellerToken), 'x-pos-device-id': 'till-op2b-offline-0001' },
      payload: {
        online_order_id: order.id,
        client_uuid: randomUUID(),
        offline_replay: true,
        payments: [{ method: 'cash', amount_cents: PRICE }],
      },
    });
    expect(sold.statusCode, sold.body).toBe(201);
    const saleId = Number(sold.json().id);
    const payments = (await pool.query(`SELECT method, amount_cents, means FROM pos_payments WHERE sale_id = $1`, [saleId])).rows;
    expect(payments).toEqual([{ method: 'cash', amount_cents: PRICE, means: null }]);
    const [attempt] = await attempts(order.id);
    expect(Number(attempt.sale_id)).toBe(saleId);
    expect(attempt.attention).toBe('offline_sale_payment');
  });

  it('a card taken at the till is never «Інтернет еквайринг», whatever the till says (ОП3)', async () => {
    const sold = await app.inject({
      method: 'POST',
      url: '/api/pos/sales/complete',
      headers: auth(store.sellerToken),
      payload: {
        items: [{ variant_id: product.variantId, quantity: 1 }],
        payments: [{ method: 'card', amount_cents: PRICE, provider_ref: 'terminal-1', means: 'internet_acquiring' }],
      },
    });
    expect(sold.statusCode, sold.body).toBe(201);
    expect(sold.json().payments[0]).not.toHaveProperty('means');
    const { rows } = await pool.query(`SELECT means FROM pos_payments WHERE sale_id = $1`, [sold.json().id]);
    expect(rows).toEqual([{ means: null }]);
  });

  it('a retried press of an order sold meanwhile gives no form', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV }, { receipt_at: 'handover' });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const press = randomUUID();
    expect((await pay(uuid, press)).statusCode).toBe(200);
    const sold = await app.inject({
      method: 'POST',
      url: '/api/pos/sales/complete',
      headers: auth(store.sellerToken),
      payload: { online_order_id: order.id, client_uuid: randomUUID(), payments: [{ method: 'cash', amount_cents: PRICE }] },
    });
    expect(sold.statusCode, sold.body).toBe(201);
    const again = await pay(uuid, press);
    expect(again.statusCode).toBe(409);
    expect(again.json().code).toBe('sold');
  });

  it('a press the acquirer could not answer uses up none of the store\'s window', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    const spy = vi.spyOn(liqpayProvider, 'checkout').mockImplementation(() => {
      throw new AcquiringError('down', 'unavailable');
    });
    for (let i = 0; i < MAX_STORE_PRESSES + 1; i += 1) expect((await pay(uuid)).statusCode).toBe(503);
    spy.mockRestore();
    expect((await pay(uuid)).statusCode).toBe(200);
  });

  it('a notification signed with keys the owner replaced marks the attempt — and moves nothing', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);
    const old = { ...keys };
    await cardReady({ pub: 'i22222222222', priv: 'NEWPRIVATEKEYNEWPRIVATEKEYNEWPRIVATEKEY000002' });
    keys = old;
    expect((await notify(notification(ref))).statusCode).toBe(400);
    const [attempt] = await attempts(order.id);
    expect(attempt.state).toBe('created');
    expect(attempt.attention).toBe('keys_changed');
    expect(await salesOf(order.id)).toHaveLength(0);
    // A forgery naming some other key marks nothing.
    await pool.query(`UPDATE pos_online_payments SET attention = NULL WHERE id = $1`, [attempt.id]);
    keys = { pub: 'i99999999999', priv: old.priv };
    expect((await notify(notification(ref))).statusCode).toBe(400);
    expect((await attempts(order.id))[0].attention).toBeNull();
    // The next press is a new attempt under the new keys, never the old ref.
    keys = { pub: 'i22222222222', priv: 'NEWPRIVATEKEYNEWPRIVATEKEYNEWPRIVATEKEY000002' };
    expect(await refOf(uuid)).not.toBe(ref);
  });

  it('a message we cannot trust keeps no body, and stops being journalled past the cap', async () => {
    const junk = `op0-junk-${randomUUID().slice(0, 8)}-`;
    try {
      for (let i = 0; i < MAX_UNTRUSTED_ROWS + 5; i += 1) {
        expect((await notify(notification(`${junk}${i}`, { filler: 'x'.repeat(2000) }))).statusCode).toBe(200);
      }
      const rows = (await pool.query(`SELECT data FROM pos_online_payment_events WHERE ref LIKE $1`, [`${junk}%`])).rows;
      expect(rows).toHaveLength(MAX_UNTRUSTED_ROWS);
      expect(rows.every((r) => JSON.stringify(r.data) === '{}')).toBe(true);
    } finally {
      await pool.query(`DELETE FROM pos_online_payment_events WHERE ref LIKE $1`, [`${junk}%`]);
    }
  });

  it('the receipt cron takes only «Сайт»\'s sales, the longest-untried first', async () => {
    await enableFiscal();
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);
    fake.signInError = 'unavailable';
    expect((await notify(notification(ref))).statusCode).toBe(200);
    await settleReceiptJobs();
    resetRuntime();
    expect(await fiscalizePaidSales({ storeId: store.storeId, graceMs: 0 })).toBe(0);
    const [tried] = await attempts(order.id);
    expect(tried.receipt_tried_at).not.toBeNull();

    // A till's sale of a paid order at handover is the till's own orphan.
    await pool.query(`DELETE FROM pos_acquiring_settings WHERE store_id = $1`, [store.storeId]);
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV }, { receipt_at: 'handover' });
    const other = await placeOrder();
    const otherOrder = await orderRow(other);
    expect((await notify(notification(await refOf(other)))).statusCode).toBe(200);
    fake.signInError = null;
    resetRuntime();
    const sold = await app.inject({
      method: 'POST',
      url: '/api/pos/sales/complete',
      headers: auth(store.sellerToken),
      payload: { online_order_id: otherOrder.id, client_uuid: randomUUID(), payments: [{ method: 'card', amount_cents: PRICE }] },
    });
    expect(sold.statusCode, sold.body).toBe(201);
    const tillSale = Number(sold.json().id);
    await pool.query(`DELETE FROM pos_fiscal_receipts WHERE sale_id = $1`, [tillSale]);
    await pool.query(`UPDATE pos_sales SET fiscal_status = 'pending' WHERE id = $1`, [tillSale]);
    // Only the website's sale (the older, failed one) is the cron's.
    expect(await fiscalizePaidSales({ storeId: store.storeId, graceMs: 0 })).toBe(1);
    const [till] = await attempts(otherOrder.id);
    expect(till.receipt_tried_at).toBeNull();
    expect((await pool.query(`SELECT 1 FROM pos_fiscal_receipts WHERE sale_id = $1`, [tillSale])).rows).toHaveLength(0);
  });

  it('an attempt out of time has no deadline in the buyer\'s view', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    await refOf(uuid);
    await pool.query(`UPDATE pos_online_payments SET expires_at = NOW() - INTERVAL '1 minute' WHERE order_id = $1`, [order.id]);
    const view = (await buyerOrder(uuid)).card_payment;
    expect(view.state).toBe('expired');
    expect(view.expires_at).toBeNull();
  });

  // ── ОП2-В: the reconcile, expiry, «Потребує уваги», the till's refusal ──

  /** LiqPay's status answer about `ref`, as the adapter reads it. */
  const statusOf = (ref: string, fields: Record<string, unknown> = {}) =>
    eventOf({
      order_id: ref,
      status: 'success',
      amount: (PRICE / 100).toFixed(2),
      currency: 'UAH',
      payment_id: 888000 + Math.floor(Math.random() * 1000),
      ...fields,
    });

  /** Make the order's attempts old enough to be asked about, and (optionally) out of time by `endedMinutesAgo`. */
  async function age(orderId: number, endedMinutesAgo?: number) {
    await pool.query(
      `UPDATE pos_online_payments
          SET created_at = NOW() - INTERVAL '40 minutes', checked_at = NULL,
              expires_at = CASE WHEN $2::int IS NULL THEN expires_at ELSE NOW() - make_interval(mins => $2::int) END
        WHERE order_id = $1`,
      [orderId, endedMinutesAgo ?? null]
    );
    if (endedMinutesAgo !== undefined) {
      await pool.query(`UPDATE pos_online_orders SET reserved_until = NOW() - make_interval(mins => $2::int) WHERE id = $1`, [
        orderId,
        endedMinutesAgo,
      ]);
    }
  }

  it('the reconcile hears `try_again` and a lost `success` from LiqPay itself — and sells once', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);
    const status = vi.spyOn(liqpayProvider, 'status');

    // Too young: LiqPay's own notification comes first.
    expect((await reconcilePayments({ storeId: store.storeId })).checked).toBe(0);
    expect(status).not.toHaveBeenCalled();

    await age(order.id);
    status.mockResolvedValueOnce(statusOf(ref, { status: 'try_again', err_code: 'limit' }));
    expect((await reconcilePayments({ storeId: store.storeId })).applied).toBe(1);
    const view = (await buyerOrder(uuid)).card_payment;
    expect(view.state).toBe('pending');
    expect(view.decline).not.toBeNull();

    // Asked again only after the pause.
    expect((await reconcilePayments({ storeId: store.storeId })).checked).toBe(0);

    await age(order.id);
    status.mockResolvedValueOnce(statusOf(ref, { payment_id: 555123 }));
    const done = await reconcilePayments({ storeId: store.storeId });
    expect(done.sales).toHaveLength(1);
    const sales = await salesOf(order.id);
    expect(sales).toHaveLength(1);
    expect(sales[0].service).toBe('website');
    // The notification that comes after all changes nothing.
    expect((await notify(notification(ref, { payment_id: 555123 }))).statusCode).toBe(200);
    expect(await salesOf(order.id)).toHaveLength(1);
    const events = (await pool.query(`SELECT source, outcome FROM pos_online_payment_events WHERE ref = $1 ORDER BY id`, [ref])).rows;
    expect(events.filter((e) => e.source === 'status').map((e) => e.outcome)).toEqual(['applied', 'applied']);
  });

  it('an attempt out of time closes only after LiqPay was asked, and only then does its order expire', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);
    await age(order.id, 1);

    // The 29th-minute payment whose word comes on the 31st: the order is still new.
    await expireOnlineOrders();
    expect((await orderRow(uuid)).status).toBe('new');
    expect((await notify(notification(ref))).statusCode).toBe(200);
    expect(await salesOf(order.id)).toHaveLength(1);
    expect((await attempts(order.id))[0].attention).toBeNull();

    // Nobody paid: LiqPay knows no payment, the attempt closes, then the order.
    const other = await placeOrder();
    const otherOrder = await orderRow(other);
    await refOf(other);
    await age(otherOrder.id, 10);
    vi.spyOn(liqpayProvider, 'status').mockResolvedValue(null);
    expect((await reconcilePayments({ storeId: store.storeId })).expired).toBe(1);
    const [closed] = await attempts(otherOrder.id);
    expect(closed.state).toBe('expired');
    expect(closed.attention).toBeNull();
    await expireOnlineOrders();
    expect((await orderRow(other)).status).toBe('expired');
  });

  it('never asks LiqPay with keys other than the attempt\'s, nor waits for ever when LiqPay is silent', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    await refOf(uuid);
    await pool.query(`UPDATE pos_online_payments SET public_key = 'i99999999999' WHERE order_id = $1`, [order.id]);
    await age(order.id, 10);
    const status = vi.spyOn(liqpayProvider, 'status').mockRejectedValue(new AcquiringError('down', 'unavailable'));
    expect((await reconcilePayments({ storeId: store.storeId })).expired).toBe(1);
    expect(status).not.toHaveBeenCalled();
    expect((await attempts(order.id))[0]).toMatchObject({ state: 'expired', attention: 'unchecked' });

    // LiqPay down: kept open a while past the end, then closed for the owner to look.
    const next = await placeOrder();
    const nextOrder = await orderRow(next);
    await refOf(next);
    await age(nextOrder.id, 10);
    expect((await reconcilePayments({ storeId: store.storeId })).expired).toBe(0);
    expect((await attempts(nextOrder.id))[0].state).toBe('created');
    await age(nextOrder.id, 3 * 60);
    expect((await reconcilePayments({ storeId: store.storeId })).expired).toBe(1);
    expect((await attempts(nextOrder.id))[0]).toMatchObject({ state: 'expired', attention: 'unchecked' });
  });

  it('puts a payment that needs the owner on «Потребують уваги», with its sentence, until «Зрозуміло»', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);
    expect((await notify(notification(ref, { amount: '1.00' }))).statusCode).toBe(200);

    const list = await app.inject({ method: 'GET', url: '/api/pos/online-orders?status=attention', headers: owner() });
    expect(list.statusCode, list.body).toBe(200);
    const found = list.json().orders.find((o: { id: number }) => o.id === Number(order.id));
    expect(found.payment_attention).toEqual([
      { payment_id: expect.any(Number), code: 'amount_mismatch', text: expect.stringContaining('іншу суму') },
    ]);

    const seen = await app.inject({ method: 'POST', url: `/api/pos/online-orders/${order.id}/attention/seen`, headers: owner() });
    expect(seen.statusCode, seen.body).toBe(200);
    expect(seen.json().payment_attention).toEqual([]);
    const after = (await app.inject({ method: 'GET', url: '/api/pos/online-orders?status=attention', headers: owner() })).json();
    expect(after.orders.some((o: { id: number }) => o.id === Number(order.id))).toBe(false);
    const event = (
      await pool.query(`SELECT details FROM pos_online_order_events WHERE order_id = $1 AND kind = 'attention_seen'`, [order.id])
    ).rows[0];
    expect(event.details.payment_attention).toEqual(['amount_mismatch']);
  });

  it('asks the owner about a payment taken on the site that no till sold for days (ОП-Д19)', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV }, { receipt_at: 'handover' });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);
    expect((await notify(notification(ref))).statusCode).toBe(200);
    await reconcilePayments({ storeId: store.storeId });
    expect((await attempts(order.id))[0].attention).toBeNull();
    await pool.query(
      `UPDATE pos_online_payments SET paid_at = NOW() - make_interval(days => $2) WHERE order_id = $1`,
      [order.id, HANDOVER_ATTENTION_DAYS + 1]
    );
    await reconcilePayments({ storeId: store.storeId });
    expect((await attempts(order.id))[0].attention).toBe('handover_waiting');
  });

  it('the till neither refunds, exchanges nor voids a receipt paid by card on the site', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    const ref = await refOf(uuid);
    expect((await notify(notification(ref))).statusCode).toBe(200);
    const saleId = Number((await orderRow(uuid)).sale_id);
    const item = (await pool.query(`SELECT id FROM pos_sale_items WHERE sale_id = $1`, [saleId])).rows[0];
    const seller = auth(store.sellerToken);

    const refund = await app.inject({
      method: 'POST',
      url: `/api/pos/sales/${saleId}/refunds`,
      headers: seller,
      payload: { items: [{ sale_item_id: item.id, quantity: 1 }], method: 'card', client_uuid: randomUUID() },
    });
    const exchange = await app.inject({
      method: 'POST',
      url: `/api/pos/sales/${saleId}/exchange`,
      headers: seller,
      payload: { refund: { items: [{ sale_item_id: item.id, quantity: 1 }], client_uuid: randomUUID() }, sale: { client_uuid: randomUUID() } },
    });
    const voided = await app.inject({ method: 'POST', url: `/api/pos/sales/${saleId}/void`, headers: seller });
    for (const res of [refund, exchange, voided]) {
      expect(res.statusCode, res.body).toBe(409);
      expect(res.json().code).toBe('online_payment');
      expect(res.json().error).toContain('карткою на сайті');
    }
    const sale = (await pool.query(`SELECT status, refunded_cents FROM pos_sales WHERE id = $1`, [saleId])).rows[0];
    expect(sale.status).toBe('completed');
    expect(Number(sale.refunded_cents)).toBe(0);
  });

  it('a till sale at handover the ПРРО undid frees the card payment for the next sale, the goods still held', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV }, { receipt_at: 'handover' });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);
    expect((await notify(notification(ref, { payment_id: 999777 }))).statusCode).toBe(200);
    const sell = () =>
      app.inject({
        method: 'POST',
        url: '/api/pos/sales/complete',
        headers: auth(store.sellerToken),
        payload: { online_order_id: order.id, client_uuid: randomUUID(), payments: [] },
      });
    const first = await sell();
    expect(first.statusCode, first.body).toBe(201);
    // The path a refused ПРРO document takes (`abortSale`): the sale is voided.
    await voidSale({ storeId: store.storeId, saleId: Number(first.json().id), staffId: store.sellerId });
    expect((await attempts(order.id))[0].sale_id).toBeNull();
    const held = await orderRow(uuid);
    expect(held.sale_id).toBeNull();
    expect(held.reserved_until).toBeNull();

    const second = await sell();
    expect(second.statusCode, second.body).toBe(201);
    const payments = (await pool.query(`SELECT method, provider_ref FROM pos_payments WHERE sale_id = $1`, [second.json().id])).rows;
    expect(payments).toEqual([{ method: 'card', provider_ref: '999777' }]);
  });
  // ── the review of #638 (§15.13) ────────────────────────────────────

  it('keeps an attempt open while LiqPay says the payment is still in progress, and its order held', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);
    await age(order.id, 10);
    const status = vi.spyOn(liqpayProvider, 'status').mockResolvedValue(statusOf(ref, { status: '3ds_verify' }));
    expect((await reconcilePayments({ storeId: store.storeId })).expired).toBe(0);
    expect((await attempts(order.id))[0].state).toBe('pending');
    await expireOnlineOrders();
    expect((await orderRow(uuid)).status).toBe('new');

    // The bank says yes: sold, from the reconcile alone.
    await age(order.id, 12);
    status.mockResolvedValue(statusOf(ref, { payment_id: 777123 }));
    expect((await reconcilePayments({ storeId: store.storeId })).sales).toHaveLength(1);
    expect(await salesOf(order.id)).toHaveLength(1);

    // Still «in progress» hours past its end: closed for the owner to look.
    const other = await placeOrder();
    const otherOrder = await orderRow(other);
    const otherRef = await refOf(other);
    await age(otherOrder.id, 3 * 60);
    status.mockResolvedValue(statusOf(otherRef, { status: 'processing' }));
    expect((await reconcilePayments({ storeId: store.storeId })).expired).toBe(1);
    expect((await attempts(otherOrder.id))[0]).toMatchObject({ state: 'expired', attention: 'unchecked' });
  });

  it('keeps asking LiqPay about a closed attempt, so a payment whose notification was lost is found', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);
    await age(order.id, 10);
    const status = vi.spyOn(liqpayProvider, 'status').mockResolvedValue(null);
    expect((await reconcilePayments({ storeId: store.storeId })).expired).toBe(1);
    expect((await attempts(order.id))[0].state).toBe('expired');

    // LiqPay approved after all; its `success` never came.
    await age(order.id, 20);
    status.mockResolvedValue(statusOf(ref, { payment_id: 777456 }));
    const found = await reconcilePayments({ storeId: store.storeId });
    expect(found.applied).toBe(1);
    expect((await attempts(order.id))[0].state).toBe('paid');
    expect(await salesOf(order.id)).toHaveLength(1);

    // Long past the watch: no longer asked.
    const other = await placeOrder();
    const otherOrder = await orderRow(other);
    await refOf(other);
    await pool.query(`UPDATE pos_online_payments SET state = 'expired' WHERE order_id = $1`, [otherOrder.id]);
    await age(otherOrder.id, 3 * 60);
    status.mockClear();
    await reconcilePayments({ storeId: store.storeId });
    expect(status).not.toHaveBeenCalled();
  });

  it('does not expire an order whose card was declined a moment ago — LiqPay\'s page still takes the card', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);
    expect((await notify(notification(ref, { status: 'failure', err_code: 'limit' }))).statusCode).toBe(200);
    await age(order.id, 2);
    await expireOnlineOrders();
    expect((await orderRow(uuid)).status).toBe('new');
    expect((await notify(notification(ref, { payment_id: 777789 }))).statusCode).toBe(200);
    expect(await salesOf(order.id)).toHaveLength(1);
    expect((await attempts(order.id))[0].attention).toBeNull();

    // Past the watch the order expires as before.
    const other = await placeOrder();
    const otherOrder = await orderRow(other);
    const otherRef = await refOf(other);
    expect((await notify(notification(otherRef, { status: 'failure', err_code: 'limit' }))).statusCode).toBe(200);
    await age(otherOrder.id, 20);
    await expireOnlineOrders();
    expect((await orderRow(other)).status).toBe('expired');
  });

  it('an offline card sale without the attempt\'s reference is the till\'s own: marked, and the till may return it', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV }, { receipt_at: 'handover' });
    const uuid = await placeOrder();
    const order = await orderRow(uuid);
    const ref = await refOf(uuid);
    expect((await notify(notification(ref, { payment_id: 999003 }))).statusCode).toBe(200);
    const sold = await app.inject({
      method: 'POST',
      url: '/api/pos/sales/complete',
      headers: { ...auth(store.sellerToken), 'x-pos-device-id': 'till-op2v-offline-0001' },
      payload: {
        online_order_id: order.id,
        client_uuid: randomUUID(),
        offline_replay: true,
        payments: [{ method: 'card', amount_cents: PRICE }],
      },
    });
    expect(sold.statusCode, sold.body).toBe(201);
    expect(sold.json().payments[0]).not.toHaveProperty('means');
    expect((await attempts(order.id))[0].attention).toBe('offline_sale_payment');
    const voided = await app.inject({ method: 'POST', url: `/api/pos/sales/${sold.json().id}/void`, headers: auth(store.sellerToken) });
    expect(voided.json().code).not.toBe('online_payment');
  });

  it('one attempt that cannot be reconciled stops neither the others nor the handover marks', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV }, { receipt_at: 'handover' });
    const bad = await placeOrder();
    const badOrder = await orderRow(bad);
    const badRef = await refOf(bad);
    const good = await placeOrder();
    const goodOrder = await orderRow(good);
    const goodRef = await refOf(good);
    await age(badOrder.id);
    await age(goodOrder.id);
    const paid = await placeOrder();
    const paidOrder = await orderRow(paid);
    expect((await notify(notification(await refOf(paid)))).statusCode).toBe(200);
    await pool.query(
      `UPDATE pos_online_payments SET paid_at = NOW() - make_interval(days => $2) WHERE order_id = $1`,
      [paidOrder.id, HANDOVER_ATTENTION_DAYS + 1]
    );
    vi.spyOn(liqpayProvider, 'status').mockImplementation(async (_ctx, ref) => {
      if (ref === badRef) {
        // An answer that breaks applying it.
        return {
          ref,
          get state(): never {
            throw new Error('broken answer');
          },
        } as never;
      }
      return statusOf(goodRef, { status: 'try_again', err_code: 'limit' });
    });
    const result = await reconcilePayments({ storeId: store.storeId });
    expect(result.applied).toBe(1);
    expect((await attempts(goodOrder.id))[0].state).toBe('pending');
    expect((await attempts(paidOrder.id))[0].attention).toBe('handover_waiting');
  });
});
