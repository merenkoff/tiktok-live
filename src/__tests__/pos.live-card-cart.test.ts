// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// ЕФ10-Г (TechDocs/POS_LIVE_DESK.md §21.12): a cart the till put aside is
// paid by card on the site. What this file holds:
//   - the desk and the till know whether the cart offers card payment (for the
//     message's line), on real keys only, with the child cards' switch;
//   - «Кошики» keeps a buyer whose cart became an order, with how the card stands;
//   - an unpaid card order of a broadcast cart gives the goods back to the
//     cart, in the same statement that lapses it — while the hold would still
//     be running; a cash-on-delivery order and a hold already over do not.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'crypto';
import { pool } from '../db.js';
import { generateSecretsKey } from '../pos/core/secrets.js';
import { liqpayProvider } from '../pos/acquiring/providers/liqpay/index.js';
import { resetPaymentLimits } from '../pos/acquiring/payments.service.js';
import { expireOnlineOrders, resetOnlineOrderLimits } from '../pos/online-store/orders.service.js';
import { resetLiveVerifyLimitsForTests } from '../pos/live-verify.service.js';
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

const SETTINGS = '/api/pos/online-pay/settings';
const CITY = 'db5c88f5-391c-11dd-90d9-001a92567626';
const WAREHOUSE = '1ec09d88-e1c2-11e3-8c4a-0050568002cf';
const REAL_PUB = 'i12345678901';
const REAL_PRIV = 'REALPRIVATEKEYREALPRIVATEKEYREALPRIVATEKEY0001';
const TEST_PUB = 'sandbox_i00000000001';
const TEST_PRIV = 'sandbox_PRIVATEKEYPRIVATEKEYPRIVATEKEYPRIVATEKEY01';

describe.skipIf(!hasDb)('card payment of a cart put aside at the till (ЕФ10-Г)', () => {
  let app: FastifyInstance;
  let store: TestStore;
  let dress: number;
  let previousKey: string | undefined;

  const owner = () => auth(store.ownerToken);
  const seller = () => auth(store.sellerToken);

  async function cardReady(pair: { pub: string; priv: string }) {
    vi.spyOn(liqpayProvider, 'probe').mockResolvedValue();
    const save = (payload: Record<string, unknown>) =>
      app.inject({ method: 'PATCH', url: SETTINGS, headers: owner(), payload });
    expect((await save({ public_key: pair.pub, private_key: pair.priv })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `${SETTINGS}/check`, headers: owner(), payload: {} })).statusCode).toBe(200);
    const on = await save({ enabled: true });
    expect(on.statusCode, on.body).toBe(200);
    return (on.json().test_token as string | undefined) ?? null;
  }

  const putAside = (body: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: '/api/pos/live/carts', headers: seller(), payload: { client_uuid: randomUUID(), ...body } });
  const carts = async () => (await app.inject({ method: 'GET', url: '/api/pos/live/carts', headers: seller() })).json();
  const tokenOf = (url: string) => url.split('/l/')[1]!;

  async function orderFromCart(token: string, payment: string, headers: Record<string, string> = {}) {
    const page = (await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}/live/${token}`, headers })).json();
    const res = await app.inject({
      method: 'POST',
      url: `/api/pos/public/shop/${store.slug}/live/${token}/orders`,
      headers,
      payload: {
        client_uuid: randomUUID(),
        buyer: { name: 'Олена Коваль', phone: '067 555 44 33' },
        delivery: { method: 'np_warehouse', city_ref: CITY, city_name: 'Малин', warehouse_ref: WAREHOUSE, warehouse_name: 'Відділення №1' },
        payment,
        claim_ids: page.items.map((i: { claim_id: number }) => i.claim_id),
        shown_total_cents: page.total_cents,
      },
    });
    expect(res.statusCode, res.body).toBe(201);
    return res.json() as { client_uuid: string; number: string };
  }

  async function freeOf(variantId: number): Promise<number> {
    const { rows } = await pool.query(
      `SELECT GREATEST(COALESCE(s.quantity, 0) - COALESCE(r.reserved, 0), 0)::int AS free
         FROM pos_stock s LEFT JOIN pos_stock_reserved r ON r.variant_id = s.variant_id
        WHERE s.variant_id = $1`,
      [variantId]
    );
    return Number(rows[0].free);
  }

  /** The order's reserve runs out now, with no card attempt left open. */
  async function lapse(uuid: string) {
    await pool.query(`UPDATE pos_online_orders SET reserved_until = NOW() - INTERVAL '1 minute' WHERE client_uuid = $1`, [uuid]);
  }

  beforeAll(async () => {
    await applyPosMigrations();
    previousKey = process.env.POS_SECRETS_KEY;
    process.env.POS_SECRETS_KEY = generateSecretsKey();
    store = await createTestStore('eftcard');
    app = await buildPosTestApp();
    dress = (
      await seedProduct(store.storeId, { name: 'Сукня «Ромашка»', attributes: { color: 'біла', size: '98' }, quantity: 2, priceCents: 50000 })
    ).variantId;
  }, 120000);

  beforeEach(async () => {
    vi.restoreAllMocks();
    resetOnlineOrderLimits();
    resetPaymentLimits();
    resetLiveVerifyLimitsForTests();
    await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [
      store.storeId,
      JSON.stringify({
        'tiktok-live': { url: 'https://example.test/live.js' },
        'online-store': { url: 'https://example.test/shop.js' },
        'online-pay': { url: 'https://example.test/pay.js' },
      }),
    ]);
    await pool.query(`DELETE FROM pos_acquiring_settings WHERE store_id = $1`, [store.storeId]);
    await pool.query(
      `INSERT INTO pos_online_store (store_id, enabled, payment_methods, delivery_methods)
       VALUES ($1, TRUE, ARRAY['card_online', 'cod_np'], ARRAY['np_warehouse'])
       ON CONFLICT (store_id) DO UPDATE SET enabled = TRUE, payment_methods = EXCLUDED.payment_methods,
         delivery_methods = EXCLUDED.delivery_methods, hold_minutes = 1440`,
      [store.storeId]
    );
    await pool.query(`DELETE FROM pos_live_claims WHERE store_id = $1`, [store.storeId]);
    await pool.query(`DELETE FROM pos_live_broadcasts WHERE store_id = $1`, [store.storeId]);
    await pool.query(`DELETE FROM pos_online_orders WHERE store_id = $1`, [store.storeId]);
    await pool.query(`DELETE FROM pos_live_cart_requests WHERE store_id = $1`, [store.storeId]);
    await pool.query(`DELETE FROM pos_live_buyers WHERE store_id = $1`, [store.storeId]);
    await pool.query(`UPDATE pos_stock SET quantity = 2 WHERE variant_id = $1`, [dress]);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await app?.close();
    if (store) await dropTestStore(store.storeId);
    if (previousKey === undefined) delete process.env.POS_SECRETS_KEY;
    else process.env.POS_SECRETS_KEY = previousKey;
  });

  it('says card payment is offered only on real keys, with the child cards’ switch', async () => {
    // Not set up: nothing to promise.
    const none = await putAside({ buyer: { phone: '067 111 22 33' }, lines: [{ variant_id: dress, quantity: 1 }] });
    expect(none.json().card_payment).toBeNull();
    expect((await carts()).card_payment).toBeNull();

    // A test pair offers it to the owner's link only — never in a buyer's message.
    await cardReady({ pub: TEST_PUB, priv: TEST_PRIV });
    expect((await carts()).card_payment).toBeNull();

    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    expect((await carts()).card_payment).toEqual({ child_cards: false });
    const desk = (await app.inject({ method: 'GET', url: '/api/pos/live/desk', headers: seller() })).json();
    expect(desk.card_payment).toEqual({ child_cards: false });

    // The store took card payment off its storefront's methods: no promise either.
    await pool.query(`UPDATE pos_online_store SET payment_methods = ARRAY['cod_np'] WHERE store_id = $1`, [store.storeId]);
    expect((await carts()).card_payment).toBeNull();
  });

  it('keeps an ordered cart on «Кошики» with how the card stands, and gives the goods back when the card was not paid', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const done = (await putAside({ buyer: { phone: '067 111 22 33', name: 'Оля' }, lines: [{ variant_id: dress, quantity: 2, total_cents: 80000 }] })).json();
    const token = tokenOf(done.link.url);
    const order = await orderFromCart(token, 'card_online');
    expect(await freeOf(dress)).toBe(0);

    // Nothing held any more, yet the buyer stays on «Кошики» with the order.
    let cart = (await carts()).carts.find((c: { buyer: { id: number } }) => c.buyer.id === done.buyer.id);
    expect(cart.claims.filter((c: { status: string }) => c.status === 'held')).toHaveLength(0);
    expect(cart.orders).toHaveLength(1);
    expect(cart.orders[0]).toMatchObject({ number: order.number, payment: 'card_online', card: 'awaiting', paid: false, status: 'new' });

    // The buyer never paid: the order lapses and the dresses are back in the
    // cart at the agreed price, never free on the shelf in between.
    await lapse(order.client_uuid);
    expect(await expireOnlineOrders()).toBeGreaterThanOrEqual(1);
    expect(await freeOf(dress)).toBe(0);
    cart = (await carts()).carts.find((c: { buyer: { id: number } }) => c.buyer.id === done.buyer.id);
    const held = cart.claims.filter((c: { status: string }) => c.status === 'held');
    expect(held.reduce((sum: number, c: { quantity: number }) => sum + c.quantity, 0)).toBe(2);
    expect(held.every((c: { online_order_id: number | null; price_cents: number }) => c.online_order_id === null && c.price_cents === 40000)).toBe(true);
    expect(cart.orders[0]).toMatchObject({ status: 'expired', card: 'awaiting', paid: false });
    const { rows: events } = await pool.query(
      `SELECT details FROM pos_online_order_events WHERE kind = 'expired'
          AND order_id = (SELECT id FROM pos_online_orders WHERE client_uuid = $1)`,
      [order.client_uuid]
    );
    expect(events[0].details).toEqual({ claims_back: 1, claim_ids: [held[0].id] });

    // And the buyer can order again from the same link.
    const page = (await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}/live/${token}` })).json();
    expect(page.total_cents).toBe(80000);
  });

  // Review of #693: a sale of the lapsed order after all — a card paid late, a
  // till's offline replay — must not leave the goods held in the cart too.
  it('takes the goods back off the cart when the lapsed order is sold after all', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const done = (await putAside({ buyer: { phone: '067 111 22 33' }, lines: [{ variant_id: dress, quantity: 2, total_cents: 80000 }] })).json();
    const order = await orderFromCart(tokenOf(done.link.url), 'card_online');
    await lapse(order.client_uuid);
    await expireOnlineOrders();
    const { rows: back } = await pool.query(`SELECT status FROM pos_live_claims WHERE buyer_id = $1`, [done.buyer.id]);
    expect(back.map((r) => r.status)).toEqual(['held']);

    // The desktop till rang it while offline (Д27): accepted, and the cart lets go.
    const { rows } = await pool.query(`SELECT id FROM pos_online_orders WHERE client_uuid = $1`, [order.client_uuid]);
    const sold = await app.inject({
      method: 'POST',
      url: '/api/pos/sales/complete',
      headers: { ...seller(), 'x-pos-device-id': 'till-ef10g-card-0001' },
      payload: {
        online_order_id: Number(rows[0].id),
        client_uuid: randomUUID(),
        payments: [{ method: 'cash', amount_cents: 80000 }],
        offline_replay: true,
      },
    });
    expect(sold.statusCode, sold.body).toBe(201);
    const { rows: after } = await pool.query(`SELECT status, online_order_id FROM pos_live_claims WHERE buyer_id = $1`, [done.buyer.id]);
    expect(after).toEqual([{ status: 'ordered', online_order_id: rows[0].id }]);
    // Sold: off the shelf, and held by nobody.
    expect(await freeOf(dress)).toBe(0);
    const { rows: stock } = await pool.query(`SELECT quantity FROM pos_stock WHERE variant_id = $1`, [dress]);
    expect(stock[0].quantity).toBe(0);
    const { rows: events } = await pool.query(
      `SELECT details FROM pos_online_order_events WHERE order_id = $1 AND kind = 'sold_after_close'`,
      [rows[0].id]
    );
    expect(events[0].details).toMatchObject({ claims_taken_back: 1 });

    // On «Кошики» the order reads as sold, never «чекає оплати карткою».
    const cart = (await carts()).carts.find((c: { buyer: { id: number } }) => c.buyer.id === done.buyer.id);
    expect(cart.orders[0]).toMatchObject({ card: 'awaiting', sold: true, paid: true });
  });

  it('gives nothing back for cash on delivery, nor a hold whose own end has passed', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const cod = (await putAside({ buyer: { phone: '067 111 22 33' }, lines: [{ variant_id: dress, quantity: 1 }] })).json();
    const codOrder = await orderFromCart(tokenOf(cod.link.url), 'cod_np');
    const late = (await putAside({ buyer: { phone: '067 999 88 77' }, lines: [{ variant_id: dress, quantity: 1 }] })).json();
    const lateOrder = await orderFromCart(tokenOf(late.link.url), 'card_online');
    await pool.query(`UPDATE pos_live_claims SET expires_at = NOW() - INTERVAL '1 minute' WHERE buyer_id = $1`, [late.buyer.id]);

    await lapse(codOrder.client_uuid);
    await lapse(lateOrder.client_uuid);
    expect(await expireOnlineOrders()).toBe(2);
    const { rows } = await pool.query(`SELECT status FROM pos_live_claims WHERE store_id = $1 ORDER BY id`, [store.storeId]);
    expect(rows.map((r) => r.status)).toEqual(['ordered', 'ordered']);
    expect(await freeOf(dress)).toBe(2);
  });

  it('says a card paid is paid on the desk, though no receipt was rung yet', async () => {
    await cardReady({ pub: REAL_PUB, priv: REAL_PRIV });
    const done = (await putAside({ buyer: { phone: '067 111 22 33' }, lines: [{ variant_id: dress, quantity: 1 }] })).json();
    const order = await orderFromCart(tokenOf(done.link.url), 'card_online');
    const { rows } = await pool.query(`SELECT id, total_cents FROM pos_online_orders WHERE client_uuid = $1`, [order.client_uuid]);
    await pool.query(
      `INSERT INTO pos_online_payments (store_id, order_id, provider, ref, client_uuid, amount_cents, testing, state, expires_at, public_key)
       VALUES ($1, $2, 'liqpay', $3, $4, $5, FALSE, 'paid', NOW() + INTERVAL '30 minutes', $6)`,
      [store.storeId, rows[0].id, `op${rows[0].id}-test`, randomUUID(), rows[0].total_cents, REAL_PUB]
    );
    const cart = (await carts()).carts.find((c: { buyer: { id: number } }) => c.buyer.id === done.buyer.id);
    expect(cart.orders[0]).toMatchObject({ card: 'paid', paid: true, sold: false });
  });
});
