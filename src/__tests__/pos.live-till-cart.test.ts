// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.live-till-cart.test.ts — the cart made at the till (track
// ЕФ, phase ЕФ10-А, TechDocs/POS_LIVE_DESK.md §21).
//
// What these tests hold:
//   - «Відкласти для покупця» finds the buyer by phone or nick, makes one when
//     there is none, and a phone of one buyer with the nick of another is a
//     409 with nothing written;
//   - the holds carry the price the till agreed, split by the kopeck when a
//     line's sum does not divide, and the site's order takes exactly that sum;
//   - what is not on the shelf is not put aside unless the line asks for the
//     queue, and is named in the answer;
//   - a repeated `client_uuid` answers the first press and puts nothing aside
//     twice;
//   - a till cart holds for the till's own term and a lapse of it does not
//     count toward «лише після оплати»;
//   - the desk changes a hold's price; «Кошики» lists the carts and the buyers
//     that look the same; merging moves holds and the link, the old link still
//     opening the cart;
//   - the buyer's nick on the page is only remembered; «Кошик за ніком» opens
//     a cart by nick only while switched on, asks the phone where there is
//     one, and keeps the phone given where there is none;
//   - a joined buyer still answers for its nick, phone and TikTok id, with the
//     one it was joined into; a nick a buyer wrote about themselves finds
//     nobody for the till; «лише після оплати» survives the joining;
//   - a nick opens a cart by a key of its own — no orders, no name, never the
//     permanent link — that a phone tied since shuts;
//   - the order is refused when the price is not the one the page showed.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'crypto';
import { pool } from '../db.js';
import {
  chooseClaimVariant,
  deskFrameOf,
  expireLiveClaims,
  invalidateLiveCodes,
  liveDeskEvents,
  markBuyer,
  openBroadcast,
  recordComment,
  type LiveDeskEvent,
} from '../pos/live-desk.service.js';
import { readFileSync } from 'fs';
import { runsOf, unitPrices } from '../pos/live-till-price.js';
import { allocateCartDiscount } from '../pos/sales.service.js';
import { resetOnlineOrderLimits } from '../pos/online-store/orders.service.js';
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

const CITY = 'db5c88f5-391c-11dd-90d9-001a92567626';
const WAREHOUSE = '1ec09d88-e1c2-11e3-8c4a-0050568002cf';

describe('the price of a line put aside (pure)', () => {
  it('leaves the card’s price alone when the till did not change it', () => {
    expect(unitPrices(2, 50000, null)).toEqual([null, null]);
    expect(unitPrices(2, 50000, 100000)).toEqual([null, null]);
  });

  it('splits a sum that does not divide by the kopeck, dearer units first', () => {
    expect(unitPrices(3, 50000, 100000)).toEqual([33334, 33333, 33333]);
    expect(runsOf(unitPrices(3, 50000, 100000))).toEqual([
      { quantity: 1, price: 33334 },
      { quantity: 2, price: 33333 },
    ]);
  });

  it('never puts more than ten units into one claim, and the runs add up to the sum', () => {
    const runs = runsOf(unitPrices(23, 100, 2000));
    expect(runs.every((r) => r.quantity <= 10)).toBe(true);
    expect(runs.reduce((sum, r) => sum + r.quantity, 0)).toBe(23);
    expect(runs.reduce((sum, r) => sum + (r.price ?? 0) * r.quantity, 0)).toBe(2000);
  });
});

// ЕФ10-Б: the till sends each line's sum after its share of the cart discount;
// the module computes that share itself, and must give what a sale would.
describe('the cart discount the till shares over its lines', () => {
  const { cases } = JSON.parse(
    readFileSync(new URL('./fixtures/live/cart-discount-cases.json', import.meta.url), 'utf8')
  ) as { cases: Array<{ lines: Array<{ total: number; marked_down: boolean }>; discount: never; shares: number[] }> };
  it.each(cases.map((c, i) => [i, c] as const))('case %i is shared as a sale shares it', (_i, c) => {
    const { lineDiscounts } = allocateCartDiscount(
      c.lines.map((l) => ({ pre_discount_total: l.total, has_product_discount: l.marked_down })),
      c.discount
    );
    expect(lineDiscounts).toEqual(c.shares);
  });
});

describe.skipIf(!hasDb)('the cart made at the till (ЕФ10)', () => {
  let app: FastifyInstance;
  let store: TestStore;
  let other: TestStore;
  let dress: number;
  let hat: number;

  const MODULES = {
    'tiktok-live': { url: 'https://example.test/live.js' },
    'online-store': { url: 'https://example.test/shop.js' },
  };

  async function freeOf(variantId: number): Promise<number> {
    const { rows } = await pool.query(
      `SELECT GREATEST(COALESCE(s.quantity, 0) - COALESCE(r.reserved, 0), 0)::int AS free
         FROM pos_stock s LEFT JOIN pos_stock_reserved r ON r.variant_id = s.variant_id
        WHERE s.variant_id = $1`,
      [variantId]
    );
    return Number(rows[0].free);
  }

  const putAside = (body: Record<string, unknown>, token = store.sellerToken) =>
    app.inject({
      method: 'POST',
      url: '/api/pos/live/carts',
      headers: auth(token),
      payload: { client_uuid: randomUUID(), ...body },
    });

  const carts = () => app.inject({ method: 'GET', url: '/api/pos/live/carts', headers: auth(store.sellerToken) });

  const cartOf = (token: string, slug = store.slug) =>
    app.inject({ method: 'GET', url: `/api/pos/public/shop/${slug}/live/${token}` });

  const tokenOf = (url: string) => url.split('/l/')[1]!;

  function form(extra: Record<string, unknown> = {}) {
    return {
      client_uuid: randomUUID(),
      buyer: { name: 'Олена Коваль', phone: '067 555 44 33' },
      delivery: { method: 'np_warehouse', city_ref: CITY, city_name: 'Малин', warehouse_ref: WAREHOUSE, warehouse_name: 'Відділення №1' },
      payment: 'cod_np',
      ...extra,
    };
  }

  beforeAll(async () => {
    await applyPosMigrations();
    store = await createTestStore('eftc');
    other = await createTestStore('eftco');
    app = await buildPosTestApp();
    for (const s of [store, other]) {
      await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [s.storeId, JSON.stringify(MODULES)]);
      await pool.query(
        `INSERT INTO pos_online_store (store_id, enabled, payment_methods, delivery_methods)
         VALUES ($1, TRUE, ARRAY['cod_np'], ARRAY['np_warehouse'])
         ON CONFLICT (store_id) DO UPDATE SET enabled = TRUE, hold_minutes = 1440`,
        [s.storeId]
      );
    }
    const dressProduct = await seedProduct(store.storeId, {
      name: 'Сукня «Ромашка»',
      attributes: { color: 'біла', size: '98' },
      quantity: 3,
      priceCents: 50000,
    });
    dress = dressProduct.variantId;
    hat = (await seedProduct(store.storeId, { name: 'Шапка', attributes: { color: 'сіра', size: '52' }, quantity: 1, priceCents: 20000 })).variantId;
    await pool.query(`INSERT INTO pos_sale_codes (store_id, product_id, code, filter) VALUES ($1, $2, 'A12', '{}'::jsonb)`, [
      store.storeId,
      dressProduct.productId,
    ]);
    invalidateLiveCodes(store.storeId);
  }, 120000);

  beforeEach(async () => {
    resetOnlineOrderLimits();
    resetLiveVerifyLimitsForTests();
    await pool.query(`DELETE FROM pos_live_claims WHERE store_id = $1`, [store.storeId]);
    await pool.query(`DELETE FROM pos_live_broadcasts WHERE store_id = $1`, [store.storeId]);
    await pool.query(`DELETE FROM pos_online_orders WHERE store_id = $1`, [store.storeId]);
    await pool.query(`DELETE FROM pos_live_cart_requests WHERE store_id = $1`, [store.storeId]);
    await pool.query(`UPDATE pos_live_buyers SET merged_into_id = NULL WHERE store_id = $1`, [store.storeId]);
    await pool.query(`DELETE FROM pos_live_buyers WHERE store_id = $1`, [store.storeId]);
    await pool.query(`DELETE FROM pos_live_settings WHERE store_id = $1`, [store.storeId]);
    await pool.query(`UPDATE pos_stock SET quantity = 3 WHERE variant_id = $1`, [dress]);
    await pool.query(`UPDATE pos_stock SET quantity = 1 WHERE variant_id = $1`, [hat]);
  });

  afterAll(async () => {
    await app?.close();
    if (store) await dropTestStore(store.storeId);
    if (other) await dropTestStore(other.storeId);
  });

  it('puts the till’s cart aside for a new buyer by phone, at the till’s price, and the site orders exactly that', async () => {
    const res = await putAside({
      buyer: { phone: '067 111 22 33', name: 'Оля, Малин' },
      // Three dresses for 1000 ₴ (the broadcast's price), a hat at the card's.
      lines: [
        { variant_id: dress, quantity: 3, total_cents: 100000 },
        { variant_id: hat, quantity: 1 },
      ],
    });
    expect(res.statusCode, res.body).toBe(201);
    const done = res.json();
    expect(done.buyer).toMatchObject({ phone: '380671112233', name: 'Оля, Малин', created: true });
    expect(done.short).toEqual([]);
    expect(done.link.url).toContain('/l/');
    expect(done.claims.map((c: { price_cents: number | null; quantity: number }) => [c.quantity, c.price_cents]).sort()).toEqual(
      [[1, 33334], [1, null], [2, 33333]].sort()
    );
    expect(await freeOf(dress)).toBe(0);
    expect(await freeOf(hat)).toBe(0);

    // A till cart holds for the till's term (3 days by default), not the broadcast's.
    const { rows } = await pool.query(
      `SELECT MIN(expires_at - NOW()) AS left FROM pos_live_claims WHERE buyer_id = $1`,
      [done.buyer.id]
    );
    expect(rows[0].left.days ?? 0).toBeGreaterThanOrEqual(2);

    const token = tokenOf(done.link.url);
    const page = (await cartOf(token)).json();
    expect(page.total_cents).toBe(100000 + 20000);
    expect(page.buyer).toMatchObject({ name: 'Оля, Малин', asks_handle: true, contact_known: true });
    const dressLines = page.items.filter((i: { variant_id: number }) => i.variant_id === dress);
    expect(dressLines.every((i: { compare_at_cents: number }) => i.compare_at_cents === 50000)).toBe(true);

    const placed = await app.inject({
      method: 'POST',
      url: `/api/pos/public/shop/${store.slug}/live/${token}/orders`,
      payload: form({ claim_ids: page.items.map((i: { claim_id: number }) => i.claim_id) }),
    });
    expect(placed.statusCode, placed.body).toBe(201);
    expect(placed.json().total_cents).toBe(120000);
    const { rows: lines } = await pool.query(
      `SELECT variant_id, quantity, unit_price_cents, compare_at_cents FROM pos_online_order_items
        WHERE order_id = (SELECT id FROM pos_online_orders WHERE client_uuid = $1) ORDER BY sort_order`,
      [placed.json().client_uuid]
    );
    expect(lines.map((l) => [Number(l.variant_id), l.quantity, l.unit_price_cents])).toEqual(
      expect.arrayContaining([
        [dress, 1, 33334],
        [dress, 2, 33333],
        [hat, 1, 20000],
      ])
    );
    expect(lines.find((l) => Number(l.variant_id) === dress)!.compare_at_cents).toBe(50000);
    // The hold became the order's reserve: nothing came free in between.
    expect(await freeOf(dress)).toBe(0);

    // The till sells the order at the agreed prices: the receipt is the order's sum.
    const orderId = (await pool.query(`SELECT id FROM pos_online_orders WHERE client_uuid = $1`, [placed.json().client_uuid])).rows[0].id;
    const sold = await app.inject({
      method: 'POST',
      url: '/api/pos/sales/complete',
      headers: auth(store.sellerToken),
      payload: { online_order_id: Number(orderId), client_uuid: randomUUID(), payments: [{ method: 'cash', amount_cents: 120000 }] },
    });
    expect(sold.statusCode, sold.body).toBe(201);
    expect(sold.json().total_cents).toBe(120000);
  });

  it('answers a repeated press with the first one’s holds and puts nothing aside twice', async () => {
    const body = { client_uuid: randomUUID(), buyer: { phone: '0671112234' }, lines: [{ variant_id: dress, quantity: 1 }] };
    const first = await app.inject({ method: 'POST', url: '/api/pos/live/carts', headers: auth(store.sellerToken), payload: body });
    const again = await app.inject({ method: 'POST', url: '/api/pos/live/carts', headers: auth(store.sellerToken), payload: body });
    expect(first.statusCode).toBe(201);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ replay: true });
    expect(again.json().claims.map((c: { id: number }) => c.id)).toEqual(first.json().claims.map((c: { id: number }) => c.id));
    expect(await freeOf(dress)).toBe(2);
  });

  it('puts aside what is free, queues the rest only when asked, and names what it could not', async () => {
    const plain = await putAside({ buyer: { phone: '0671112235' }, lines: [{ variant_id: hat, quantity: 2 }] });
    expect(plain.statusCode, plain.body).toBe(201);
    expect(plain.json().short).toEqual([expect.objectContaining({ variant_id: hat, wanted: 2, held: 1, queued: 0 })]);

    const queued = await putAside({ buyer: { phone: '0671112236' }, lines: [{ variant_id: hat, quantity: 1, queue: true }] });
    expect(queued.statusCode).toBe(201);
    expect(queued.json().claims).toEqual([expect.objectContaining({ status: 'waitlist', source: 'till' })]);

    const none = await putAside({ buyer: { phone: '0671112237' }, lines: [{ variant_id: hat, quantity: 1 }] });
    expect(none.statusCode).toBe(409);
    expect(none.json()).toMatchObject({ code: 'nothing_free' });
    const { rows } = await pool.query(`SELECT COUNT(*)::int AS n FROM pos_live_buyers WHERE store_id = $1 AND phone = '380671112237'`, [
      store.storeId,
    ]);
    expect(rows[0].n).toBe(0);
  });

  it('finds the broadcast’s buyer by nick, and refuses a phone of one buyer with the nick of another', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const seen = await recordComment({
      storeId: store.storeId,
      broadcastId: broadcast.id,
      buyer: { tiktok_user_id: '777001', handle: 'Sofia.mama', nickname: 'Софія' },
      comment: 'A12',
    });
    expect(seen).toMatchObject({ status: 'held' });

    const byNick = await putAside({ buyer: { handle: '@sofia.mama', phone: '0671112238' }, lines: [{ variant_id: hat, quantity: 1 }] });
    expect(byNick.statusCode, byNick.body).toBe(201);
    expect(byNick.json().buyer).toMatchObject({ id: seen!.buyer!.id, created: false, phone: '380671112238' });

    const someone = await putAside({ buyer: { phone: '0671112239' }, lines: [{ variant_id: dress, quantity: 1 }] });
    expect(someone.statusCode).toBe(201);
    const clash = await putAside({ buyer: { phone: '0671112239', handle: 'sofia.mama' }, lines: [{ variant_id: dress, quantity: 1 }] });
    expect(clash.statusCode).toBe(409);
    expect(clash.json()).toMatchObject({ code: 'buyer_conflict' });
    expect(await freeOf(dress)).toBe(1);

    const bad = await putAside({ buyer: {}, lines: [{ variant_id: dress, quantity: 1 }] });
    expect(bad.json()).toMatchObject({ code: 'buyer_required' });
  });

  it('refuses goods the site cannot order and another store’s goods', async () => {
    const foreign = (await seedProduct(other.storeId, { name: 'Чуже', attributes: { size: '1' }, quantity: 5 })).variantId;
    const res = await putAside({ buyer: { phone: '0671112240' }, lines: [{ variant_id: foreign, quantity: 1 }] });
    expect(res.statusCode).toBe(404);
    const product = (await pool.query(`SELECT product_id FROM pos_variants WHERE id = $1`, [hat])).rows[0].product_id;
    const was = (await pool.query(`SELECT stock_mode FROM pos_products WHERE id = $1`, [product])).rows[0].stock_mode;
    await pool.query(`UPDATE pos_products SET kind = 'composite', stock_mode = 'own' WHERE id = $1`, [product]);
    try {
      const comp = await putAside({ buyer: { phone: '0671112240' }, lines: [{ variant_id: hat, quantity: 1 }] });
      expect(comp.statusCode).toBe(409);
      expect(comp.json()).toMatchObject({ code: 'not_orderable' });
    } finally {
      await pool.query(`UPDATE pos_products SET kind = 'simple', stock_mode = $2 WHERE id = $1`, [product, was]);
    }
  });

  it('a till cart that lapses frees the goods and does not count toward «лише після оплати»', async () => {
    await pool.query(
      `INSERT INTO pos_live_settings (store_id, hoarder_lapses) VALUES ($1, 1)
       ON CONFLICT (store_id) DO UPDATE SET hoarder_lapses = 1`,
      [store.storeId]
    );
    const res = await putAside({ buyer: { phone: '0671112241' }, lines: [{ variant_id: dress, quantity: 1 }] });
    const buyerId = res.json().buyer.id;
    await pool.query(`UPDATE pos_live_claims SET expires_at = NOW() - INTERVAL '1 minute' WHERE buyer_id = $1`, [buyerId]);
    await expireLiveClaims();
    const { rows } = await pool.query(`SELECT first_paid FROM pos_live_buyers WHERE id = $1`, [buyerId]);
    expect(rows[0].first_paid).toBe(false);
    expect(await freeOf(dress)).toBe(3);
  });

  it('the desk sets a hold’s price, back to the card’s with null, and never on a closed claim', async () => {
    const res = await putAside({ buyer: { phone: '0671112242' }, lines: [{ variant_id: dress, quantity: 1 }] });
    const claimId = res.json().claims[0].id;
    const price = (body: unknown, id = claimId) =>
      app.inject({ method: 'POST', url: `/api/pos/live/claims/${id}/price`, headers: auth(store.sellerToken), payload: body });
    expect((await price({ price_cents: 45000 })).json()).toMatchObject({ id: claimId, price_cents: 45000 });
    const { rows } = await pool.query(`SELECT price_set_by FROM pos_live_claims WHERE id = $1`, [claimId]);
    expect(rows[0].price_set_by).not.toBeNull();
    expect((await price({ price_cents: null })).json()).toMatchObject({ price_cents: null });
    expect((await price({ price_cents: -1 })).statusCode).toBe(400);
    await pool.query(`UPDATE pos_live_claims SET status = 'cancelled' WHERE id = $1`, [claimId]);
    expect((await price({ price_cents: 1 })).json()).toMatchObject({ code: 'claim_closed' });
  });

  it('«Кошики» lists the carts, suggests the same person, and merging moves holds and keeps the old link', async () => {
    const till = await putAside({ buyer: { phone: '0671112243', name: 'Ірина' }, lines: [{ variant_id: dress, quantity: 1, total_cents: 40000 }] });
    const tillBuyer = till.json().buyer.id;
    const oldToken = tokenOf(till.json().link.url);
    // The buyer names a nick on the cart page — remembered only.
    const named = await app.inject({
      method: 'POST',
      url: `/api/pos/public/shop/${store.slug}/live/${oldToken}/handle`,
      payload: { handle: '@Ira_kids' },
    });
    expect(named.json()).toEqual({ claimed_handle: 'ira_kids' });
    expect((await cartOf(oldToken)).json().buyer.asks_handle).toBe(false);

    const broadcast = await openBroadcast(store.storeId, null);
    const seen = await recordComment({
      storeId: store.storeId,
      broadcastId: broadcast.id,
      buyer: { tiktok_user_id: '888002', handle: 'ira_kids', nickname: 'Іра' },
      comment: 'A12',
    });
    expect(seen).toMatchObject({ status: 'held' });

    const list = (await carts()).json().carts as Array<{ buyer: { id: number }; same_as: Array<{ id: number }>; total_cents: number }>;
    const mine = list.find((c) => c.buyer.id === tillBuyer)!;
    expect(mine.total_cents).toBe(40000);
    expect(mine.same_as.map((s) => s.id)).toEqual([seen!.buyer!.id]);

    const merged = await app.inject({
      method: 'POST',
      url: `/api/pos/live/buyers/${tillBuyer}/merge`,
      headers: auth(store.sellerToken),
      payload: { into: seen!.buyer!.id },
    });
    expect(merged.statusCode, merged.body).toBe(200);
    expect(merged.json().buyer).toMatchObject({ id: seen!.buyer!.id, phone: '380671112243' });
    // The old link opens the joined cart: the till's dress and the broadcast's.
    const page = (await cartOf(oldToken)).json();
    expect(page.items).toHaveLength(2);
    expect(page.total_cents).toBe(40000 + 50000);
    const after = (await carts()).json().carts as Array<{ buyer: { id: number } }>;
    expect(after.map((c) => c.buyer.id)).not.toContain(tillBuyer);

    const twice = await app.inject({
      method: 'POST',
      url: `/api/pos/live/buyers/${tillBuyer}/merge`,
      headers: auth(store.sellerToken),
      payload: { into: seen!.buyer!.id },
    });
    expect(twice.json()).toMatchObject({ code: 'already_merged' });
  });

  it('«Кошик за ніком» opens only while switched on, asks the phone where there is one, keeps the one given where there is none', async () => {
    const byNick = (body: Record<string, unknown>) =>
      app.inject({ method: 'POST', url: `/api/pos/public/shop/${store.slug}/live-cart-by-nick`, payload: body });
    await putAside({ buyer: { handle: 'nick.only' }, lines: [{ variant_id: dress, quantity: 1 }] });
    const second = await putAside({ buyer: { handle: 'with.phone', phone: '0671112244' }, lines: [{ variant_id: hat, quantity: 1 }] });
    expect(second.statusCode, second.body).toBe(201);

    expect((await byNick({ nick: 'nick.only' })).statusCode).toBe(404);
    await pool.query(
      `INSERT INTO pos_live_settings (store_id, nick_cart) VALUES ($1, TRUE)
       ON CONFLICT (store_id) DO UPDATE SET nick_cart = TRUE`,
      [store.storeId]
    );

    const open = await byNick({ nick: '@Nick.Only', phone: '067 999 88 77' });
    expect(open.statusCode, open.body).toBe(200);
    expect(open.json()).toMatchObject({ phone_needed: false });
    expect(open.json().token).toMatch(/^[A-Za-z0-9_-]{24}$/);
    // A day's key says so, so the storefront never keeps it as the device's cart (#675).
    expect(open.json().cart.buyer.day_key).toBe(true);
    const byKey = await app.inject({ url: `/api/pos/public/shop/${store.slug}/live/${open.json().token}` });
    expect(byKey.json().buyer.day_key).toBe(true);
    const { rows } = await pool.query(`SELECT phone FROM pos_live_buyers WHERE store_id = $1 AND lower(handle) = 'nick.only'`, [
      store.storeId,
    ]);
    expect(rows[0].phone).toBe('380679998877');

    const asks = await byNick({ nick: 'with.phone' });
    expect(asks.json()).toMatchObject({ token: null, phone_needed: true });
    expect(asks.json().cart.items).toHaveLength(1);
    expect(asks.json().cart.orders).toEqual([]);
    expect((await byNick({ nick: 'with.phone', phone: '0670000000' })).json()).toMatchObject({ token: null, phone_needed: true });
    expect((await byNick({ nick: 'with.phone', phone: '067 111 22 44' })).json()).toMatchObject({ phone_needed: false });

    expect((await byNick({ nick: 'nobody.here' })).json()).toMatchObject({ code: 'no_cart' });
  });

  const merge = (from: number, into: number) =>
    app.inject({
      method: 'POST',
      url: `/api/pos/live/buyers/${from}/merge`,
      headers: auth(store.sellerToken),
      payload: { into },
    });
  const order = (token: string, payload: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: `/api/pos/public/shop/${store.slug}/live/${token}/orders`, payload });
  const nickCartOn = () =>
    pool.query(
      `INSERT INTO pos_live_settings (store_id, nick_cart) VALUES ($1, TRUE)
       ON CONFLICT (store_id) DO UPDATE SET nick_cart = TRUE`,
      [store.storeId]
    );
  const lookUp = (body: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: `/api/pos/public/shop/${store.slug}/live-cart-by-nick`, payload: body });

  it('a joined buyer answers for its TikTok id, nick and phone with the one it was joined into', async () => {
    const SOFIA = { tiktok_user_id: '777010', handle: 'sofia.join', nickname: 'Софія' };
    const broadcast = await openBroadcast(store.storeId, null);
    const seen = await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: SOFIA, comment: 'A12' });
    const tiktok = seen!.buyer!.id;
    const till = (await putAside({ buyer: { phone: '0671112250' }, lines: [{ variant_id: hat, quantity: 1 }] })).json().buyer.id;
    await pool.query(`UPDATE pos_live_buyers SET phone = '380671112251' WHERE id = $1`, [tiktok]);
    const done = await merge(tiktok, till);
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json().buyer).toMatchObject({ id: till, handle: 'sofia.join', phone: '380671112250' });

    // The next comment of that TikTok account is the joined buyer's.
    const next = await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: SOFIA, comment: 'A12' });
    expect(next!.buyer!.id).toBe(till);
    // So are its nick and its old phone at the till: no third buyer.
    for (const buyer of [{ handle: '@Sofia.Join' }, { phone: '0671112251' }, { handle: 'sofia.join', phone: '0671112251' }]) {
      const again = await putAside({ buyer, lines: [{ variant_id: dress, quantity: 1, queue: true }] });
      expect(again.statusCode, again.body).toBe(201);
      expect(again.json().buyer).toMatchObject({ id: till, created: false });
    }
    // And a mark set by a desk that still shows the old row.
    expect(await markBuyer(store.storeId, tiktok, { first_paid: true })).toMatchObject({ first_paid: true });
    const { rows } = await pool.query(`SELECT id FROM pos_live_buyers WHERE store_id = $1 AND first_paid`, [store.storeId]);
    expect(rows.map((r) => Number(r.id))).toEqual([till]);
  });

  it('a buyer made by nick and joined since is found again, not a second row of the same nick', async () => {
    const byNick = (await putAside({ buyer: { handle: 'only.nick' }, lines: [{ variant_id: dress, quantity: 1 }] })).json().buyer.id;
    const byPhone = (await putAside({ buyer: { phone: '0671112252' }, lines: [{ variant_id: dress, quantity: 1 }] })).json().buyer.id;
    expect((await merge(byNick, byPhone)).statusCode).toBe(200);
    // Even when nothing but TikTok's place in the row still says the nick.
    await pool.query(`UPDATE pos_live_buyers SET handle = NULL WHERE store_id = $1`, [store.storeId]);
    const again = await putAside({ buyer: { handle: 'only.nick' }, lines: [{ variant_id: dress, quantity: 1 }] });
    expect(again.statusCode, again.body).toBe(201);
    expect(again.json().buyer.id).toBe(byPhone);
  });

  it('two tills at once make one buyer, by nick or by phone', async () => {
    for (const buyer of [{ handle: 'both.tills' }, { phone: '0671112253' }]) {
      const both = await Promise.all([1, 2].map(() => putAside({ buyer, lines: [{ variant_id: dress, quantity: 1, queue: true }] })));
      expect(both.map((r) => r.statusCode)).toEqual([201, 201]);
      expect(both[0]!.json().buyer.id).toBe(both[1]!.json().buyer.id);
    }
  });

  it('a nick a buyer wrote about themselves finds nobody for the till; the shop’s own word does', async () => {
    const mine = await putAside({ buyer: { phone: '0671112254' }, lines: [{ variant_id: dress, quantity: 1 }] });
    await app.inject({
      method: 'POST',
      url: `/api/pos/public/shop/${store.slug}/live/${tokenOf(mine.json().link.url)}/handle`,
      payload: { handle: 'famous.nick' },
    });
    const shop = await putAside({ buyer: { handle: 'famous.nick' }, lines: [{ variant_id: dress, quantity: 1 }] });
    expect(shop.json().buyer).toMatchObject({ created: true });
    expect(shop.json().buyer.id).not.toBe(mine.json().buyer.id);
    // «Кошики» still suggests they are one person — the shop decides.
    const list = (await carts()).json().carts as Array<{ buyer: { id: number }; same_as: Array<{ id: number }> }>;
    expect(list.find((c) => c.buyer.id === mine.json().buyer.id)!.same_as.map((x) => x.id)).toEqual([shop.json().buyer.id]);

    const other = await putAside({ buyer: { phone: '0671112255' }, lines: [{ variant_id: hat, quantity: 1 }] });
    const named = await putAside({ buyer: { phone: '0671112255', handle: 'shop.said' }, lines: [{ variant_id: dress, quantity: 1 }] });
    expect(named.json().buyer).toMatchObject({ id: other.json().buyer.id, handle: 'shop.said' });
  });

  it('suggests the till’s nick and the same nick seen in a broadcast later as one person', async () => {
    const till = (await putAside({ buyer: { handle: 'later.seen' }, lines: [{ variant_id: dress, quantity: 1 }] })).json().buyer.id;
    const broadcast = await openBroadcast(store.storeId, null);
    const seen = await recordComment({
      storeId: store.storeId,
      broadcastId: broadcast.id,
      buyer: { tiktok_user_id: '777020', handle: 'Later.Seen', nickname: 'Л' },
      comment: 'A12',
    });
    const list = (await carts()).json().carts as Array<{ buyer: { id: number }; same_as: Array<{ id: number }> }>;
    expect(list.find((c) => c.buyer.id === till)!.same_as.map((x) => x.id)).toEqual([seen!.buyer!.id]);
    expect(list.find((c) => c.buyer.id === seen!.buyer!.id)!.same_as.map((x) => x.id)).toEqual([till]);
  });

  it('«лише після оплати» survives the joining, and leaves what the shop itself put aside', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const seen = await recordComment({
      storeId: store.storeId,
      broadcastId: broadcast.id,
      buyer: { tiktok_user_id: '777030', handle: 'pays.first', nickname: 'П' },
      comment: 'A12',
    });
    const marked = (await putAside({ buyer: { phone: '0671112256' }, lines: [{ variant_id: dress, quantity: 1 }] })).json().buyer.id;
    await markBuyer(store.storeId, marked, { first_paid: true });
    expect(await freeOf(dress)).toBe(1);
    expect((await merge(marked, seen!.buyer!.id)).statusCode).toBe(200);
    const { rows } = await pool.query(`SELECT source, soft, buyer_id FROM pos_live_claims WHERE store_id = $1 ORDER BY source`, [store.storeId]);
    expect(rows.map((r) => [r.source, r.soft, Number(r.buyer_id)])).toEqual([
      ['comment', true, seen!.buyer!.id],
      ['till', false, seen!.buyer!.id],
    ]);
    const buyer = await pool.query(`SELECT first_paid FROM pos_live_buyers WHERE id = $1`, [seen!.buyer!.id]);
    expect(buyer.rows[0].first_paid).toBe(true);
    // The broadcast's hold holds nothing now; the till's still does.
    expect(await freeOf(dress)).toBe(2);
  });

  it('tells the desk’s socket of a broadcast’s claims, never of the till’s', async () => {
    const events: LiveDeskEvent[] = [];
    const listen = (event: LiveDeskEvent) => events.push(event);
    liveDeskEvents.on('change', listen);
    try {
      await putAside({ buyer: { phone: '0671112257' }, lines: [{ variant_id: dress, quantity: 1 }] });
      expect(events.length).toBeGreaterThan(0);
      expect(events.map(deskFrameOf)).toEqual(events.map(() => null));
      events.length = 0;
      const broadcast = await openBroadcast(store.storeId, null);
      await recordComment({
        storeId: store.storeId,
        broadcastId: broadcast.id,
        buyer: { tiktok_user_id: '777040', handle: 'on.air', nickname: 'О' },
        comment: 'A12',
      });
      expect(events.map((e) => deskFrameOf(e)?.type)).toContain('liveClaim');
    } finally {
      liveDeskEvents.off('change', listen);
    }
  });

  it('a price goes with the claim to another size at the same card price, and to nothing else', async () => {
    const product = (await pool.query(`SELECT product_id FROM pos_variants WHERE id = $1`, [dress])).rows[0].product_id;
    const added = await app.inject({
      method: 'POST',
      url: `/api/pos/products/${product}/variants`,
      headers: auth(store.ownerToken),
      payload: { attributes: { color: 'біла', size: '104' }, price_cents: 50000, opening_quantity: 0 },
    });
    expect(added.statusCode, added.body).toBeLessThan(300);
    const { rows } = await pool.query(`SELECT id FROM pos_variants WHERE product_id = $1 AND id <> $2`, [product, dress]);
    const bigger = Number(rows[0].id);
    try {
      await pool.query(`UPDATE pos_stock SET quantity = 0 WHERE variant_id = $1`, [dress]);
      await putAside({ buyer: { phone: '0671112258' }, lines: [{ variant_id: hat, quantity: 1 }] });
      const queued = await putAside({
        buyer: { phone: '0671112259' },
        lines: [{ variant_id: dress, quantity: 1, total_cents: 30000, queue: true }],
      });
      const id = queued.json().claims[0].id;
      expect(await chooseClaimVariant(store.storeId, id, { variant_id: bigger })).toMatchObject({ price_cents: 30000 });
      await pool.query(`UPDATE pos_live_claims SET status = 'waitlist' WHERE id = $1`, [id]);
      expect(await chooseClaimVariant(store.storeId, id, { variant_id: hat })).toMatchObject({ price_cents: null });
    } finally {
      await pool.query(`DELETE FROM pos_live_claims WHERE store_id = $1`, [store.storeId]);
      await pool.query(`DELETE FROM pos_variants WHERE id = $1`, [bigger]);
    }
  });

  it('refuses an order at a price the page did not show', async () => {
    const res = await putAside({ buyer: { phone: '0671112260' }, lines: [{ variant_id: dress, quantity: 1, total_cents: 40000 }] });
    const token = tokenOf(res.json().link.url);
    const page = (await cartOf(token)).json();
    const ids = page.items.map((i: { claim_id: number }) => i.claim_id);
    await app.inject({
      method: 'POST',
      url: `/api/pos/live/claims/${ids[0]}/price`,
      headers: auth(store.sellerToken),
      payload: { price_cents: 48000 },
    });
    const stale = await order(token, form({ claim_ids: ids, shown_total_cents: page.total_cents }));
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ code: 'stale_cart' });
    const again = (await cartOf(token)).json();
    const placed = await order(token, form({ claim_ids: ids, shown_total_cents: again.total_cents }));
    expect(placed.statusCode, placed.body).toBe(201);
    expect(placed.json().total_cents).toBe(48000);
  });

  it('a nick opens the cart by a day’s key: not the link, no orders, shut once another phone is tied', async () => {
    await nickCartOn();
    const res = await putAside({ buyer: { handle: 'key.only', name: 'Оля Приватна' }, lines: [{ variant_id: dress, quantity: 2 }] });
    const link = tokenOf(res.json().link.url);
    const mine = (await lookUp({ nick: 'key.only' })).json().token as string;
    const stranger = (await lookUp({ nick: 'key.only' })).json().token as string;
    expect(new Set([link, mine, stranger]).size).toBe(3);
    const page = (await cartOf(mine)).json();
    expect(page.buyer.name).toBe('@key.only');

    const placed = await order(mine, form({ claim_ids: page.items.map((i: { claim_id: number }) => i.claim_id) }));
    expect(placed.statusCode, placed.body).toBe(201);
    // Whoever only knew the nick is out; the one who ordered sees no address there either.
    expect((await cartOf(stranger)).statusCode).toBe(404);
    expect((await cartOf(mine)).json()).toMatchObject({ items: [], orders: [] });
    expect((await cartOf(link)).json().orders).toHaveLength(1);

    // The next cart is ordered by a key only for the phone it is tied to.
    await putAside({ buyer: { handle: 'key.only' }, lines: [{ variant_id: dress, quantity: 1 }] });
    const next = (await cartOf(mine)).json();
    const ids = next.items.map((i: { claim_id: number }) => i.claim_id);
    const wrong = await order(mine, form({ claim_ids: ids, buyer: { name: 'Хтось Інший', phone: '0670000001' } }));
    expect(wrong.json()).toMatchObject({ code: 'phone_locked' });
    await pool.query(`UPDATE pos_live_nick_keys SET expires_at = NOW() - INTERVAL '1 minute' WHERE token = $1`, [mine]);
    expect((await cartOf(mine)).statusCode).toBe(404);
  });

  it('the broadcast settings carry the till’s term and the nick switch', async () => {
    const put = await app.inject({
      method: 'PUT',
      url: '/api/pos/live/broadcast-settings',
      headers: auth(store.ownerToken),
      payload: { till_hold_minutes: 1440, nick_cart: true },
    });
    expect(put.statusCode, put.body).toBe(200);
    expect(put.json()).toMatchObject({ till_hold_minutes: 1440, nick_cart: true });
    const bad = await app.inject({
      method: 'PUT',
      url: '/api/pos/live/broadcast-settings',
      headers: auth(store.ownerToken),
      payload: { till_hold_minutes: 10 },
    });
    expect(bad.json()).toMatchObject({ code: 'bad_till_hold_minutes' });
  });
});
