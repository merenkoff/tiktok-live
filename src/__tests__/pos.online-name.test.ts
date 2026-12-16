// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.online-name.test.ts — a product's own name for the website
// (migration 153, TechDocs/POS_ONLINE_STORE.md).
//
// What these tests hold:
//   - the name belongs to the card: written, left alone by a save that does not
//     name it, cleared with a blank, refused in words when too long;
//   - the TILL never reads it — its catalogue and search, the order the shop
//     packs, the reserve list and the receipt keep the till's name;
//   - a BUYER reads it — the list, the product, the order, the refusal — and
//     finds the goods by either name;
//   - a store that writes nothing there has the website it had before.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'crypto';
import { pool } from '../db.js';
import { resetOnlineOrderLimits } from '../pos/online-store/orders.service.js';
import { normalizeOnlineName, ONLINE_NAME_MAX } from '../pos/online-name.js';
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

describe('the website’s name (pure)', () => {
  it('makes it one line, and a blank one «the till’s name»', () => {
    expect(normalizeOnlineName('  Комбінезон\n «Хмаринка»  ')).toBe('Комбінезон «Хмаринка»');
    for (const blank of [null, undefined, '', '   ', '\n']) expect(normalizeOnlineName(blank)).toBeNull();
    expect(normalizeOnlineName('а'.repeat(ONLINE_NAME_MAX))).toHaveLength(ONLINE_NAME_MAX);
    expect(() => normalizeOnlineName('а'.repeat(ONLINE_NAME_MAX + 1))).toThrow(/Назва для сайту задовга/);
    expect(() => normalizeOnlineName(12)).toThrow(/має бути текстом/);
  });
});

describe.skipIf(!hasDb)('the website’s name (migration 153)', () => {
  let app: FastifyInstance;
  let store: TestStore;

  const TILL = 'Чоловічок фліс';
  const SITE = 'Комбінезон «Хмаринка»';

  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown, token = store.ownerToken) =>
    app.inject({ method, url: `/api/pos${url}`, headers: auth(token), ...(payload ? { payload: payload as object } : {}) });
  const shop = (url: string) => app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}${url}` });
  const find = async (q: string) => (await shop(`/catalog?q=${encodeURIComponent(q)}`)).json().products as Array<{ id: number; name: string }>;

  const place = (variantId: number, quantity = 1, phone = '067 123 45 67') =>
    app.inject({
      method: 'POST',
      url: `/api/pos/public/shop/${store.slug}/orders`,
      payload: {
        client_uuid: randomUUID(),
        buyer: { name: 'Олена Коваль', phone },
        delivery: {
          method: 'np_warehouse',
          city_ref: 'db5c88f5-391c-11dd-90d9-001a92567626',
          city_name: 'Малин',
          warehouse_ref: '1ec09d88-e1c2-11e3-8c4a-0050568002cf',
          warehouse_name: 'Відділення №1',
        },
        payment: 'cod_np',
        items: [{ variant_id: variantId, quantity }],
      },
    });

  beforeAll(async () => {
    await applyPosMigrations();
    store = await createTestStore('onn');
    app = await buildPosTestApp();
    await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [
      store.storeId,
      JSON.stringify({ 'online-store': { url: 'https://example.test/remote-entry.js' } }),
    ]);
    await pool.query(
      `INSERT INTO pos_online_store (store_id, enabled, payment_methods) VALUES ($1, TRUE, ARRAY['cod_np'])`,
      [store.storeId]
    );
  }, 120000);

  beforeEach(() => resetOnlineOrderLimits());

  afterAll(async () => {
    await app?.close();
    await dropTestStore(store?.storeId);
  });

  it('is the card’s own: written, left, cleared, refused in words', async () => {
    const made = await call('POST', '/products', {
      name: 'Боді',
      online_name: '  Боді «Мишеня» ',
      variants: [{ attributes: { size: '74', color: 'білий' }, price_cents: 25000, quantity: 1 }],
    });
    expect(made.statusCode, made.body).toBe(201);
    const id = made.json().id as number;
    expect(made.json()).toMatchObject({ name: 'Боді', online_name: 'Боді «Мишеня»' });

    // A save that does not name it — every till and every tab older than 153 — leaves it.
    const renamed = await call('PATCH', `/products/${id}`, { name: 'Бодік', description: 'З довгим рукавом.' });
    expect(renamed.json()).toMatchObject({ name: 'Бодік', description: 'З довгим рукавом.', online_name: 'Боді «Мишеня»' });

    const long = await call('PATCH', `/products/${id}`, { online_name: 'а'.repeat(ONLINE_NAME_MAX + 1) });
    expect(long.statusCode).toBe(400);
    expect(long.json().error).toContain('Назва для сайту задовга');

    const cleared = await call('PATCH', `/products/${id}`, { online_name: '' });
    expect(cleared.json()).toMatchObject({ name: 'Бодік', online_name: null });

    // It says nothing about the card, so a card waiting for review still waits.
    await pool.query(`UPDATE pos_products SET needs_review = TRUE WHERE id = $1`, [id]);
    expect((await call('PATCH', `/products/${id}`, { online_name: 'Боді' })).json().needs_review).toBe(true);
    await call('POST', `/products/${id}/archive`);
  });

  it('a buyer reads the website’s name everywhere, the shop the till’s', async () => {
    const item = await seedProduct(store.storeId, { name: TILL, priceCents: 90000, quantity: 2, attributes: { size: '74', color: 'білий' } });
    const saved = await call('PATCH', `/products/${item.productId}`, { online_name: SITE, description: 'М’який, на кнопках.' });
    expect(saved.statusCode, saved.body).toBe(200);

    // The till: its own name, and no trace of the other one.
    const till = await call('GET', '/catalog?snapshot=1', undefined, store.sellerToken);
    const row = (till.json() as Array<Record<string, unknown>>).find((r) => r.variant_id === item.variantId)!;
    expect(row.product_name).toBe(TILL);
    expect(till.body).not.toContain('Хмаринка');
    expect((await call('GET', `/catalog?q=${encodeURIComponent('хмаринка')}`, undefined, store.sellerToken)).json()).toEqual([]);

    // The website: found by either name, shown under its own, with the card's «Опис».
    for (const q of ['хмаринка', 'чоловічок']) {
      const [product] = await find(q);
      expect(product, q).toMatchObject({ id: item.productId, name: SITE, description: 'М’який, на кнопках.' });
      expect(JSON.stringify(product)).not.toContain(TILL);
    }
    expect((await shop(`/products/${item.productId}`)).json()).toMatchObject({ name: SITE });

    // The order: the buyer’s copy and the shop’s copy of one line.
    const placed = await place(item.variantId, 1);
    expect(placed.statusCode, placed.body).toBe(201);
    expect(placed.json().items).toEqual([expect.objectContaining({ name: SITE, quantity: 1 })]);
    const uuid = placed.json().client_uuid as string;
    const orderId = Number((await pool.query(`SELECT id FROM pos_online_orders WHERE client_uuid = $1`, [uuid])).rows[0].id);
    const card = await call('GET', `/online-orders/${orderId}`, undefined, store.sellerToken);
    expect(card.json().items).toEqual([expect.objectContaining({ product_name: TILL, online_name: SITE })]);
    const reserved = await call('GET', '/online-orders/reserved', undefined, store.sellerToken);
    expect(reserved.json().variants).toEqual([expect.objectContaining({ variant_id: item.variantId, product_name: TILL })]);

    // More than is left: refused by the name on the page the buyer ordered from.
    const refused = await place(item.variantId, 2, '050 111 22 33');
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toContain(SITE);
    expect(refused.json().error).not.toContain(TILL);

    // Renamed on the website since: the order keeps what its buyer read.
    await call('PATCH', `/products/${item.productId}`, { online_name: 'Комбінезон «Зайчик»' });
    expect((await shop(`/orders/${uuid}`)).json().items[0].name).toBe(SITE);

    // The receipt is rung by the till’s name.
    const sold = await call(
      'POST',
      '/sales/complete',
      { online_order_id: orderId, client_uuid: randomUUID(), payments: [{ method: 'cash', amount_cents: 90000 }] },
      store.sellerToken
    );
    expect(sold.statusCode, sold.body).toBe(201);
    const sale = await call('GET', `/sales/${sold.json().id}`, undefined, store.sellerToken);
    expect(sale.json().items).toEqual([expect.objectContaining({ product_name: TILL })]);
    expect(sale.body).not.toContain('Хмаринка');
    await call('POST', `/products/${item.productId}/archive`);
  });

  it('with nothing written there, the website is the one it was', async () => {
    const plain = await seedProduct(store.storeId, { name: 'Шапка біла', quantity: 1 });
    await pool.query(`UPDATE pos_products SET description = ' В’язана ' WHERE id = $1`, [plain.productId]);
    expect((await shop(`/products/${plain.productId}`)).json()).toMatchObject({ name: 'Шапка біла', description: 'В’язана' });

    const placed = await place(plain.variantId);
    expect(placed.json().items[0].name).toBe('Шапка біла');
    const line = await pool.query(
      `SELECT i.product_name, i.online_name FROM pos_online_order_items i JOIN pos_online_orders o ON o.id = i.order_id
        WHERE o.client_uuid = $1`,
      [placed.json().client_uuid]
    );
    expect(line.rows).toEqual([{ product_name: 'Шапка біла', online_name: null }]);
    await call('POST', `/products/${plain.productId}/archive`);
  });

  it('lists by the name the buyer sees', async () => {
    const mark = 'Порядок';
    const last = await seedProduct(store.storeId, { name: `${mark} А`, quantity: 1 });
    const first = await seedProduct(store.storeId, { name: `${mark} Б`, quantity: 1 });
    await call('PATCH', `/products/${last.productId}`, { online_name: 'Яскрава сукня' });
    await call('PATCH', `/products/${first.productId}`, { online_name: 'Біла сукня' });
    expect((await find(mark)).map((p) => p.name)).toEqual(['Біла сукня', 'Яскрава сукня']);
    // The till keeps its own order.
    const till = await call('GET', `/catalog?q=${encodeURIComponent(mark)}`, undefined, store.sellerToken);
    expect((till.json() as Array<{ product_name: string }>).map((r) => r.product_name)).toEqual([`${mark} А`, `${mark} Б`]);
  });
});
