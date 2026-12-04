// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.live-link.test.ts — path (в) of the broadcast desk (track
// ЕФ, phase ЕФ5, TechDocs/POS_LIVE_DESK.md §15): a buyer's personal link to
// their broadcast cart and the site order it becomes.
//
// What these tests hold:
//   - the desk gets a link only where the storefront is on, the same link every
//     time, and «given» is stamped only when asked;
//   - the public cart shows what holds right now, by the token, and nothing for
//     an unknown token, another store's token or a storefront switched off;
//   - an order takes exactly the claims the page showed — any change is a 409
//     with nothing written — and moves the hold from the claims to the order
//     without the till seeing one more dress free;
//   - a repeated key is the same order, and the desk sees «ordered» and the
//     order's state.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'crypto';
import { pool } from '../db.js';
import { endBroadcast, invalidateLiveCodes, openBroadcast, recordComment } from '../pos/live-desk.service.js';
import { resetOnlineOrderLimits } from '../pos/online-store/orders.service.js';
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

describe.skipIf(!hasDb)('the broadcast buyer’s link and cart (ЕФ5)', () => {
  let app: FastifyInstance;
  let store: TestStore;
  let other: TestStore;
  let dress: number;
  let hat: number;

  const MODULES = {
    'tiktok-live': { url: 'https://example.test/live.js' },
    'online-store': { url: 'https://example.test/shop.js' },
  };

  async function shopOn(storeId: number, on: boolean) {
    await pool.query(
      `INSERT INTO pos_online_store (store_id, enabled, payment_methods, delivery_methods)
       VALUES ($1, $2, ARRAY['cod_np'], ARRAY['np_warehouse'])
       ON CONFLICT (store_id) DO UPDATE SET enabled = EXCLUDED.enabled, hold_minutes = 1440`,
      [storeId, on]
    );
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

  let seq = 0;
  const buyer = () => {
    seq += 1;
    return { tiktok_user_id: `9${seq}100${seq}`, handle: `mama_${seq}`, nickname: `Мама ${seq}` };
  };

  const links = (ids: number[], given = false, token = store.sellerToken) =>
    app.inject({ method: 'POST', url: '/api/pos/live/buyers/links', headers: auth(token), payload: { buyer_ids: ids, given } });

  const cart = (token: string, slug = store.slug) =>
    app.inject({ method: 'GET', url: `/api/pos/public/shop/${slug}/live/${token}` });

  function form(extra: Record<string, unknown> = {}) {
    return {
      client_uuid: randomUUID(),
      buyer: { name: 'Олена Коваль', phone: '067 555 44 33' },
      delivery: { method: 'np_warehouse', city_ref: CITY, city_name: 'Малин', warehouse_ref: WAREHOUSE, warehouse_name: 'Відділення №1' },
      payment: 'cod_np',
      ...extra,
    };
  }

  const place = (token: string, body: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: `/api/pos/public/shop/${store.slug}/live/${token}/orders`, payload: body });

  /** A buyer with held goods: two dresses and a hat, and the token of their link. */
  async function buyerWithCart(broadcastId: number) {
    const b = buyer();
    const first = await recordComment({ storeId: store.storeId, broadcastId, buyer: b, comment: 'A12 x2' });
    const second = await recordComment({ storeId: store.storeId, broadcastId, buyer: b, comment: 'K7' });
    expect(first).toMatchObject({ status: 'held', quantity: 2 });
    expect(second).toMatchObject({ status: 'held', quantity: 1 });
    const res = await links([first!.buyer!.id]);
    expect(res.statusCode).toBe(200);
    const url = res.json().links[0].url as string;
    return { buyerId: first!.buyer!.id, claims: [first!.id, second!.id], token: url.split('/l/')[1] };
  }

  beforeAll(async () => {
    await applyPosMigrations();
    store = await createTestStore('efl');
    other = await createTestStore('eflo');
    app = await buildPosTestApp();
    for (const s of [store, other]) {
      await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [s.storeId, JSON.stringify(MODULES)]);
    }
    dress = (await seedProduct(store.storeId, { name: 'Сукня «Ромашка»', attributes: { color: 'біла', size: '98' }, quantity: 3 })).variantId;
    const hatProduct = await seedProduct(store.storeId, { name: 'Шапка', attributes: { color: 'сіра', size: '52' }, quantity: 1 });
    hat = hatProduct.variantId;
    const dressProduct = (await pool.query(`SELECT product_id FROM pos_variants WHERE id = $1`, [dress])).rows[0].product_id;
    await pool.query(
      `INSERT INTO pos_sale_codes (store_id, product_id, code, filter) VALUES ($1, $2, 'A12', '{}'::jsonb), ($1, $3, 'K7', '{}'::jsonb)`,
      [store.storeId, dressProduct, hatProduct.productId]
    );
    // The hat is not on the website: an order from a broadcast takes it all the same.
    await pool.query(`UPDATE pos_products SET online_hidden = TRUE WHERE id = $1`, [hatProduct.productId]);
    await shopOn(other.storeId, true);
    invalidateLiveCodes(store.storeId);
  }, 120000);

  beforeEach(async () => {
    resetOnlineOrderLimits();
    await shopOn(store.storeId, true);
    await pool.query(`DELETE FROM pos_live_claims WHERE store_id = $1`, [store.storeId]);
    await pool.query(`DELETE FROM pos_live_broadcasts WHERE store_id = $1`, [store.storeId]);
    await pool.query(`DELETE FROM pos_online_orders WHERE store_id = $1`, [store.storeId]);
    await pool.query(`UPDATE pos_stock SET quantity = 3 WHERE variant_id = $1`, [dress]);
    await pool.query(`UPDATE pos_stock SET quantity = 1 WHERE variant_id = $1`, [hat]);
  });

  afterAll(async () => {
    await app?.close();
    if (store) await dropTestStore(store.storeId);
    if (other) await dropTestStore(other.storeId);
  });

  it('gives the desk one link per buyer, only where the storefront is on', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const claim = await recordComment({ storeId: store.storeId, broadcastId: broadcast.id, buyer: buyer(), comment: 'K7' });
    const id = claim!.buyer!.id;

    await shopOn(store.storeId, false);
    const off = await links([id]);
    expect(off.statusCode).toBe(409);
    expect(off.json().code).toBe('shop_off');
    await shopOn(store.storeId, true);

    const first = await links([id]);
    expect(first.statusCode).toBe(200);
    const link = first.json().links[0];
    expect(link.url).toMatch(new RegExp(`^https://shop\\.the-live\\.shop/${store.slug}/l/[A-Za-z0-9_-]{24}$`));
    expect(link.given_at).toBeNull();
    const again = (await links([id], true)).json().links[0];
    expect(again.url).toBe(link.url);
    expect(again.given_at).not.toBeNull();

    // Another store's buyer is left out; a store without the broadcast module is a 404.
    expect((await links([id], false, other.sellerToken)).json().links).toEqual([]);
    await pool.query(`UPDATE pos_stores SET module_remotes = '{}'::jsonb WHERE id = $1`, [other.storeId]);
    expect((await links([id], false, other.sellerToken)).statusCode).toBe(404);
    await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [other.storeId, JSON.stringify(MODULES)]);

    const desk = await app.inject({ method: 'GET', url: '/api/pos/live/desk', headers: auth(store.sellerToken) });
    expect(desk.json()).toMatchObject({ links: true, buyers: [{ id, link: { made: true } }], orders: [] });
    expect(desk.json().buyers[0].link.given_at).not.toBeNull();
  });

  it('shows the buyer what holds now, by the token and nowhere else', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const { token, claims } = await buyerWithCart(broadcast.id);

    const live = await cart(token);
    expect(live.statusCode).toBe(200);
    expect(live.json()).toMatchObject({
      buyer: { name: expect.stringMatching(/^Мама /) },
      live: true,
      hold_until: null,
      total_cents: 30000,
      orders: [],
    });
    expect(live.json().items.map((i: { claim_id: number }) => i.claim_id)).toEqual(claims);
    expect(JSON.stringify(live.json())).not.toMatch(/phone|comment|tiktok_user_id/);

    await endBroadcast(store.storeId, 'stop');
    const after = (await cart(token)).json();
    expect(after.live).toBe(false);
    expect(after.hold_until).not.toBeNull();

    for (const res of [
      await cart('A'.repeat(24)),
      await cart('short'),
      await cart(token, other.slug),
    ]) {
      expect(res.statusCode).toBe(404);
    }
    await shopOn(store.storeId, false);
    expect((await cart(token)).json()).toEqual({ error: 'Магазин не знайдено' });
  });

  it('counts the page opening as the page’s own word', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const { token, buyerId } = await buyerWithCart(broadcast.id);
    await cart(token); // a messenger's preview reads the page: nothing is stamped
    let row = (await pool.query(`SELECT link_opened_at FROM pos_live_buyers WHERE id = $1`, [buyerId])).rows[0];
    expect(row.link_opened_at).toBeNull();
    const seen = await app.inject({ method: 'POST', url: `/api/pos/public/shop/${store.slug}/live/${token}/seen` });
    expect(seen.statusCode).toBe(204);
    row = (await pool.query(`SELECT link_opened_at FROM pos_live_buyers WHERE id = $1`, [buyerId])).rows[0];
    expect(row.link_opened_at).not.toBeNull();
    expect((await app.inject({ method: 'POST', url: `/api/pos/public/shop/${store.slug}/live/${'B'.repeat(24)}/seen` })).statusCode).toBe(404);
  });

  it('orders exactly what the page showed and moves the hold to the order', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const { token, claims, buyerId } = await buyerWithCart(broadcast.id);
    expect(await freeOf(dress)).toBe(1);

    // The page showed only the dresses: nothing is written.
    const stale = await place(token, form({ claim_ids: [claims[0]] }));
    expect(stale.statusCode).toBe(409);
    expect(stale.json().code).toBe('stale_cart');
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM pos_online_orders WHERE store_id = $1`, [store.storeId])).rows[0].n).toBe(0);

    const body = form({ claim_ids: [...claims].reverse() });
    const placed = await place(token, body);
    expect(placed.statusCode).toBe(201);
    expect(placed.json()).toMatchObject({ total_cents: 30000, status: 'new' });
    expect(placed.json().items).toHaveLength(2);

    // The hold moved: the till sees the same, the claims are ordered.
    expect(await freeOf(dress)).toBe(1);
    expect(await freeOf(hat)).toBe(0);
    const { rows } = await pool.query(
      `SELECT c.status, c.online_order_id, o.source, o.live_buyer_id
         FROM pos_live_claims c JOIN pos_online_orders o ON o.id = c.online_order_id
        WHERE c.id = ANY($1::bigint[])`,
      [claims]
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row).toMatchObject({ status: 'ordered', source: 'live', live_buyer_id: String(buyerId) });
    const phone = (await pool.query(`SELECT phone, customer_id FROM pos_live_buyers WHERE id = $1`, [buyerId])).rows[0];
    expect(phone.phone).toBe('380675554433');
    expect(phone.customer_id).not.toBeNull();

    // The same key is the same order; a new one finds nothing held.
    const again = await place(token, body);
    expect(again.statusCode).toBe(200);
    expect(again.json().number).toBe(placed.json().number);
    const empty = await place(token, form({ claim_ids: claims }));
    expect(empty.statusCode).toBe(409);
    expect(empty.json().code).toBe('nothing_held');

    // The page now lists the order; the desk and the shop's card name the broadcast.
    expect((await cart(token)).json()).toMatchObject({ items: [], orders: [{ number: placed.json().number, status_text: 'нове' }] });
    const desk = (await app.inject({ method: 'GET', url: '/api/pos/live/desk', headers: auth(store.sellerToken) })).json();
    expect(desk.orders).toEqual([
      expect.objectContaining({ number: placed.json().number, status: 'new', sold: false, total_cents: 30000 }),
    ]);
    const orderId = rows[0].online_order_id;
    const card = await app.inject({ method: 'GET', url: `/api/pos/online-orders/${orderId}`, headers: auth(store.sellerToken) });
    expect(card.json()).toMatchObject({ source: 'live', live_buyer: { id: buyerId, handle: expect.stringMatching(/^mama_/) } });
  });

  it('refuses another store’s token and a bad form in words, writing nothing', async () => {
    const broadcast = await openBroadcast(store.storeId, null);
    const { token, claims } = await buyerWithCart(broadcast.id);
    const foreign = await app.inject({
      method: 'POST',
      url: `/api/pos/public/shop/${other.slug}/live/${token}/orders`,
      payload: form({ claim_ids: claims }),
    });
    expect(foreign.statusCode).toBe(404);
    const noPhone = await place(token, form({ claim_ids: claims, buyer: { name: 'Олена', phone: '' } }));
    expect(noPhone.statusCode).toBe(400);
    expect(noPhone.json().error).toMatch(/телефон/);
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM pos_live_claims WHERE id = ANY($1::bigint[]) AND status = 'held'`, [claims])).rows[0].n).toBe(2);
  });
});
