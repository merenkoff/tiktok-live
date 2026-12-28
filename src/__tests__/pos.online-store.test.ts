// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.online-store.test.ts — the online store's server (ІМ2).
//
// What these tests hold (TechDocs/POS_ONLINE_STORE.md §11):
//   - a stranger cannot tell «no store» from «no module» from «switched off»;
//   - the storefront is a projection with a fixed key set, «є / немає» only,
//     and shows only what v1 sells;
//   - an order holds its goods (the till sees fewer), a repeat of its uuid is
//     the same order, two buyers of the last dress get one order and one 409;
//   - the phone finds or makes the customer and renames nobody;
//   - the owner sees every reserve, lifts it, takes it back only while free
//     (Д16); a lapsed one returns the goods without the cron;
//   - the sale closes the order at the order's prices, once; a voided sale
//     makes it unsold and holding again.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'crypto';
import { pool } from '../db.js';
import { rm } from 'fs/promises';
import path from 'path';
import sharp from 'sharp';
import { expireOnlineOrders, resetOnlineOrderLimits } from '../pos/online-store/orders.service.js';
import {
  IMAGE_SIZES,
  POS_UPLOADS_DIR,
  saveImageBuffer,
  setUploadSizesForTests,
  sizeNameOf,
  thumbNameOf,
  whenSizesIdle,
} from '../pos/uploads.service.js';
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

describe.skipIf(!hasDb)('online store — storefront, orders and the reserve (ІМ2)', () => {
  let app: FastifyInstance;
  let store: TestStore;
  let bare: TestStore;

  async function connect(storeId: number, on: boolean) {
    await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [
      storeId,
      JSON.stringify(on ? { 'online-store': { url: 'https://example.test/remote-entry.js' } } : {}),
    ]);
  }

  async function enable(storeId: number, patch: Record<string, unknown> = {}) {
    await pool.query(
      `INSERT INTO pos_online_store (store_id, enabled, payment_methods, prepay_details)
       VALUES ($1, TRUE, ARRAY['cod_np', 'iban_bank'], 'UA00 0000 0000 0000')
       ON CONFLICT (store_id) DO UPDATE SET enabled = TRUE, payment_methods = EXCLUDED.payment_methods,
         prepay_details = EXCLUDED.prepay_details, hold_minutes = 1440,
         delivery_methods = ARRAY['np_warehouse'], title = NULL`,
      [storeId]
    );
    if (Object.keys(patch).length) {
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/pos/online-store/settings',
        headers: auth(store.ownerToken),
        payload: patch,
      });
      expect(res.statusCode).toBe(200);
    }
  }

  function order(variantId: number, quantity = 1, extra: Record<string, unknown> = {}) {
    return {
      client_uuid: randomUUID(),
      buyer: { name: 'Олена Коваль', phone: '067 123 45 67' },
      delivery: { method: 'np_warehouse', city_ref: CITY, city_name: 'Малин', warehouse_ref: WAREHOUSE, warehouse_name: 'Відділення №1' },
      payment: 'cod_np',
      items: [{ variant_id: variantId, quantity }],
      ...extra,
    };
  }

  const place = (body: Record<string, unknown>, slug = store.slug) =>
    app.inject({ method: 'POST', url: `/api/pos/public/shop/${slug}/orders`, payload: body });

  async function tillQuantity(variantId: number): Promise<number> {
    const res = await app.inject({ method: 'GET', url: '/api/pos/catalog?snapshot=1', headers: auth(store.sellerToken) });
    const row = (res.json() as Array<{ variant_id: number; quantity: number }>).find((r) => r.variant_id === variantId);
    return row?.quantity ?? -1;
  }

  async function shopVariant(productId: number, variantId: number) {
    const res = await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}/products/${productId}` });
    if (res.statusCode !== 200) return null;
    return (res.json().variants as Array<{ id: number; available: boolean }>).find((v) => v.id === variantId) ?? null;
  }

  async function orderIdOf(uuid: string): Promise<number> {
    const { rows } = await pool.query(`SELECT id FROM pos_online_orders WHERE client_uuid = $1`, [uuid]);
    return Number(rows[0].id);
  }

  beforeAll(async () => {
    await applyPosMigrations();
    store = await createTestStore('ims');
    bare = await createTestStore('imsb');
    app = await buildPosTestApp();
  }, 120000);

  beforeEach(async () => {
    resetOnlineOrderLimits();
    await connect(store.storeId, true);
    await enable(store.storeId);
  });

  afterAll(async () => {
    await app?.close();
    if (store) await dropTestStore(store.storeId);
    if (bare) await dropTestStore(bare.storeId);
  });

  it('answers the same 404 for no store, no module and a storefront switched off', async () => {
    await seedProduct(bare.storeId, { name: 'Сукня' });
    const urls = (slug: string) => [`/api/pos/public/shop/${slug}`, `/api/pos/public/shop/${slug}/catalog`];
    for (const url of [...urls('no-such-store-xyz'), ...urls(bare.slug)]) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(404);
      expect(res.json()).toEqual({ error: 'Магазин не знайдено' });
    }
    // Module on, storefront off.
    await connect(bare.storeId, true);
    for (const url of urls(bare.slug)) expect((await app.inject({ method: 'GET', url })).statusCode).toBe(404);
    // Module off: the shop's own routes are 404 too.
    for (const url of ['/api/pos/online-orders', '/api/pos/online-store/settings']) {
      await connect(bare.storeId, false);
      const res = await app.inject({ method: 'GET', url, headers: auth(bare.ownerToken) });
      expect(res.statusCode, url).toBe(404);
    }
  });

  it('shows a projection with a fixed key set, «є / немає» and only what v1 sells', async () => {
    const dress = await seedProduct(store.storeId, { name: 'Сукня «Ромашка»', priceCents: 69000, quantity: 3, attributes: { size: '98-104', color: 'біла' } });
    await pool.query(`UPDATE pos_variants SET compare_at_cents = 89000, cost_cents = 30000, barcode = '2900000000017', sku = 'R-1' WHERE id = $1`, [dress.variantId]);
    const gone = await seedProduct(store.storeId, { name: 'Сукня «Ромашка» синя', quantity: 0 });
    const hidden = await seedProduct(store.storeId, { name: 'Пакет', quantity: 50 });
    await pool.query(`UPDATE pos_products SET online_hidden = TRUE WHERE id = $1`, [hidden.productId]);
    const archived = await seedProduct(store.storeId, { name: 'Старе', quantity: 5 });
    await pool.query(`UPDATE pos_products SET is_active = FALSE WHERE id = $1`, [archived.productId]);
    const excise = await seedProduct(store.storeId, { name: 'Вино', quantity: 5 });
    await pool.query(`UPDATE pos_products SET fiscal_excise = TRUE, fiscal_uktzed = '2204' WHERE id = $1`, [excise.productId]);

    const page = await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}/catalog?q=ромашка` });
    expect(page.statusCode).toBe(200);
    const body = page.json();
    const names = body.products.map((p: { name: string }) => p.name);
    expect(names).toEqual(['Сукня «Ромашка»', 'Сукня «Ромашка» синя']);

    const all = await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}/catalog` });
    const allNames = all.json().products.map((p: { name: string }) => p.name);
    expect(allNames).not.toContain('Пакет');
    expect(allNames).not.toContain('Старе');
    expect(allNames).not.toContain('Вино');

    const product = body.products[0];
    expect(Object.keys(product).sort()).toEqual(
      ['available', 'description', 'id', 'image', 'image_url', 'labels', 'list_price', 'name', 'price_from_cents', 'tag_ids', 'thumb_url', 'variants'].sort()
    );
    expect(Object.keys(product.list_price).sort()).toEqual(['cents', 'compare_at_cents', 'from']);
    const own = await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}/products/${product.id}` });
    expect(own.json()).not.toHaveProperty('list_price'); // a list's figure, never a product's own answer
    // The article is in a product's own answer only: a buyer names it to the shop.
    expect(own.json().variants[0].sku).toBe('R-1');
    expect(JSON.stringify(own.json())).not.toMatch(/2900000000017|30000|"quantity"|"cost/);
    expect(Object.keys(product.variants[0]).sort()).toEqual(
      ['available', 'color', 'compare_at_cents', 'id', 'label', 'price_cents', 'size', 'size_hint'].sort()
    );
    expect(product.variants[0]).toMatchObject({ price_cents: 69000, compare_at_cents: 89000, available: true, size: '98-104', size_hint: '2–4 роки', color: 'біла' });
    expect(JSON.stringify(body)).not.toMatch(/2900000000017|R-1|30000|"quantity"/);
    expect(body.products[1].available).toBe(false);
    expect((await shopVariant(gone.productId, gone.variantId))?.available).toBe(false);
    expect((await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}/products/${hidden.productId}` })).statusCode).toBe(404);
  });

  it('says who sells and the public offer, both the owner\'s, and refuses half a seller (158)', async () => {
    const url = `/api/pos/public/shop/${store.slug}`;
    const patch = (payload: Record<string, unknown>) =>
      app.inject({ method: 'PATCH', url: '/api/pos/online-store/settings', headers: auth(store.ownerToken), payload });
    try {
      expect((await app.inject({ method: 'GET', url })).json()).toMatchObject({ seller: null, offer: null });
      const offer = 'Ї'.repeat(20000);
      const saved = await patch({ seller: { name: ' ФОП Коваль Олена ', tax_id: '1234567890' }, offer });
      expect(saved.statusCode).toBe(200);
      const shop = (await app.inject({ method: 'GET', url })).json();
      expect(shop.seller).toEqual({ name: 'ФОП Коваль Олена', tax_id: '1234567890', address: null });
      expect(shop.offer).toHaveLength(20000);

      // A save that does not name them keeps them (an older client).
      expect((await patch({ title: 'Крамниця' })).statusCode).toBe(200);
      expect((await app.inject({ method: 'GET', url })).json().seller.name).toBe('ФОП Коваль Олена');

      for (const bad of [
        { seller: { tax_id: '1234567890' } },
        { seller: { name: 'ФОП', tax_id: '123' } },
        { seller: { name: 'ФОП', iban: 'UA' } },
        { seller: 'ФОП' },
        { offer: 'x'.repeat(20001) },
        { complete_only: 'так' },
      ]) {
        const res = await patch(bad);
        expect(res.statusCode, JSON.stringify(bad).slice(0, 60)).toBe(400);
      }
    } finally {
      await patch({ seller: null, offer: null });
    }
    expect((await app.inject({ method: 'GET', url })).json()).toMatchObject({ seller: null, offer: null });
  });

  it('shows only goods with a photo and a description where the owner asked for finished cards (158)', async () => {
    const full = await seedProduct(store.storeId, { name: 'Готова картка' });
    const bareCard = await seedProduct(store.storeId, { name: 'Гола картка' });
    await pool.query(`UPDATE pos_products SET image_url = '/pos-uploads/a.jpg', description = 'Бавовна' WHERE id = $1`, [full.productId]);
    const seen = async (id: number) =>
      (await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}/products/${id}` })).statusCode;
    try {
      expect(await seen(bareCard.productId)).toBe(200);
      await enable(store.storeId, { complete_only: true });
      expect(await seen(full.productId)).toBe(200);
      expect(await seen(bareCard.productId)).toBe(404);
      // Nor can it be ordered from the site.
      expect((await place(order(bareCard.variantId))).statusCode).not.toBe(201);
      // A photo alone is not enough; with words it comes back by itself.
      await pool.query(`UPDATE pos_products SET image_url = '/pos-uploads/b.jpg', description = '  ' WHERE id = $1`, [bareCard.productId]);
      expect(await seen(bareCard.productId)).toBe(404);
      await pool.query(`UPDATE pos_products SET description = 'Вовна' WHERE id = $1`, [bareCard.productId]);
      expect(await seen(bareCard.productId)).toBe(200);
    } finally {
      await pool.query(`UPDATE pos_online_store SET complete_only = FALSE WHERE store_id = $1`, [store.storeId]);
    }
  });

  it('gives a product the photo\'s size and its smaller copies, and null for a picture it does not hold (ПШ1-В)', async () => {
    setUploadSizesForTests(true); // under vitest an upload cuts no sizes unless a test asks
    const photo = await saveImageBuffer(
      await sharp({ create: { width: 2000, height: 2500, channels: 3, background: '#e0b0c0' } }).jpeg().toBuffer()
    );
    try {
      await whenSizesIdle();
      const item = await seedProduct(store.storeId, { name: 'Ромпер «Матроска»', quantity: 1 });
      const other = await seedProduct(store.storeId, { name: 'Ромпер «Демо»', quantity: 1 });
      await pool.query(`UPDATE pos_products SET image_url = $2 WHERE id = $1`, [item.productId, photo.url]);
      await pool.query(`UPDATE pos_products SET image_url = '/demo-clothing/romper.svg' WHERE id = $1`, [other.productId]);

      const res = await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}/products/${item.productId}` });
      expect(res.statusCode).toBe(200);
      const product = res.json();
      expect(product.image).toEqual({
        url: photo.url,
        width: 2000,
        height: 2500,
        sizes: [384, 768, 1280].map((width, k) => ({ url: `/pos-uploads/${sizeNameOf(photo.filename, IMAGE_SIZES[k])}`, width })),
      });
      expect(product.image_url).toBe(photo.url);
    expect(product.images).toEqual([{ url: photo.url, color: null, image: product.image, thumb_url: product.thumb_url }]);

      const demo = await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}/products/${other.productId}` });
      const demoProduct = demo.json();
      expect(demoProduct.image).toBeNull();
      expect(demoProduct.image_url).toBe('/demo-clothing/romper.svg');
      await pool.query(`UPDATE pos_products SET is_active = FALSE WHERE id = ANY($1::bigint[])`, [[item.productId, other.productId]]);
    } finally {
      setUploadSizesForTests(false);
      await whenSizesIdle();
      await Promise.all(
        [photo.filename, thumbNameOf(photo.filename), ...IMAGE_SIZES.map((box) => sizeNameOf(photo.filename, box))].map((f) =>
          rm(path.join(POS_UPLOADS_DIR, f), { force: true })
        )
      );
    }
  });

  it('sorts newest first with sold-out last, filters by a size in stock, a tick and a price, and counts facets (ПШ4-А)', async () => {
    // Words keep the test to its own goods on the file's shared store.
    const mark = 'Каталогтест';
    const made: number[] = [];
    const seed = async (name: string, size: string, price: number, quantity: number, labels: string[], ageDays: number) => {
      const item = await seedProduct(store.storeId, { name: `${mark} ${name}`, priceCents: price * 100, quantity, attributes: { size, color: 'біла' } });
      await pool.query(
        `UPDATE pos_products SET menu_labels = $2::text[], created_at = NOW() - make_interval(days => $3) WHERE id = $1`,
        [item.productId, labels, ageDays]
      );
      made.push(item.productId);
      return item.productId;
    };
    try {
      const body = await seed('Боді', '74', 250, 2, [], 10);
      const overall = await seed('Комбінезон', '98-104', 900, 0, [], 5);
      const dress = await seed('Сукня', '6–9 міс', 450, 1, ['hit', 'spicy'], 1);

      const old = await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}/catalog?q=${encodeURIComponent(mark)}` });
      expect(old.statusCode).toBe(200);
      // No new parameter: today's order by name, and the answer says what it understood.
      expect(old.json().products.map((p: { id: number }) => p.id)).toEqual([body, overall, dress]);
      expect(old.json().applied).toMatchObject({ sort: 'name', size: [], label: null });

      const res = await app.inject({
        method: 'GET',
        url: `/api/pos/public/shop/${store.slug}/catalog?q=${encodeURIComponent(mark)}&sort=new`,
      });
      const page = res.json();
      expect(page.products.map((p: { id: number }) => p.id)).toEqual([dress, body, overall]);
      expect(page.products[0].labels).toEqual(['hit']); // the café's «spicy» never leaves
      expect(page.facets.sizes.map((f: { value: string; count: number }) => [f.value, f.count])).toEqual([['74', 2]]);
      expect(page.facets.sizes[0].hint).toBe('6–9 міс');
      expect(page.facets.price).toEqual({ min: 250, max: 900 });
      expect(page.facets.labels).toEqual({ new: 0, hit: 1, recommended: 0 });

      const sized = await app.inject({
        method: 'GET',
        url: `/api/pos/public/shop/${store.slug}/catalog?q=${encodeURIComponent(mark)}&sort=new&size=74&price_max=300`,
      });
      expect(sized.json().products.map((p: { id: number }) => p.id)).toEqual([body]);
      expect(sized.json().applied).toMatchObject({ sort: 'new', size: ['74'], price_max: 300 });

      const ticked = await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}/catalog?q=${encodeURIComponent(mark)}&label=hit` });
      expect(ticked.json().products.map((p: { id: number }) => p.id)).toEqual([dress]);

      const bad = await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}/catalog?sort=popular` });
      expect(bad.statusCode).toBe(400);
      expect(bad.json().error).toBe('Некоректне сортування');
    } finally {
      await pool.query(`UPDATE pos_products SET is_active = FALSE WHERE id = ANY($1::bigint[])`, [made]);
    }
  });

  it('names the store\'s Telegram and Viber, and lists numbered categories as numbers (ПШ1-Б)', async () => {
    await pool.query(
      `UPDATE pos_stores SET public_telegram = 'https://t.me/+AbCdEfGhIjKlMn', public_viber = 'https://vb.me/kidsshopua' WHERE id = $1`,
      [store.storeId]
    );
    // What this test adds to the file's shared store, taken out again in `finally`.
    const tagIds: number[] = [];
    const productIds: number[] = [];
    try {
      const parent = await pool.query(`INSERT INTO pos_tags (store_id, name) VALUES ($1, 'Розмір') RETURNING id`, [store.storeId]);
      tagIds.push(Number(parent.rows[0].id));
      const sizes = ['104', '110', '50', '56', '98-104'];
      for (const size of sizes) {
        const tag = await pool.query(`INSERT INTO pos_tags (store_id, parent_id, name) VALUES ($1, $2, $3) RETURNING id`, [
          store.storeId,
          parent.rows[0].id,
          size,
        ]);
        tagIds.unshift(Number(tag.rows[0].id));
        const item = await seedProduct(store.storeId, { name: `Боді ${size}`, quantity: 1 });
        productIds.push(item.productId);
        await pool.query(`INSERT INTO pos_product_tags (product_id, tag_id) VALUES ($1, $2)`, [item.productId, tag.rows[0].id]);
      }
      const res = await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}` });
      expect(res.statusCode).toBe(200);
      const shop = res.json();
      expect(shop).toMatchObject({ telegram: 'https://t.me/+AbCdEfGhIjKlMn', viber: 'https://vb.me/kidsshopua' });
      const under = (shop.categories as Array<{ parent_id: number | null; name: string }>)
        .filter((c) => c.parent_id === Number(parent.rows[0].id))
        .map((c) => c.name);
      expect(under).toEqual(['50', '56', '98-104', '104', '110']);

      // A row written past the check reaches no buyer.
      await pool.query(`UPDATE pos_stores SET public_telegram = 'javascript:alert(1)' WHERE id = $1`, [store.storeId]);
      expect((await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}` })).json().telegram).toBeNull();
    } finally {
      await pool.query(`UPDATE pos_stores SET public_telegram = NULL, public_viber = NULL WHERE id = $1`, [store.storeId]);
      // Variants, stock and tag links go with their products (ON DELETE CASCADE); the sizes before «Розмір».
      await pool.query(`DELETE FROM pos_products WHERE id = ANY($1::bigint[])`, [productIds]);
      for (const id of tagIds) await pool.query(`DELETE FROM pos_tags WHERE id = $1`, [id]);
    }
  });

  it('holds the goods of an order, answers a repeat with the same order, and finds the customer by phone', async () => {
    const coat = await seedProduct(store.storeId, { name: 'Куртка', priceCents: 150000, quantity: 2 });
    await pool.query(
      `INSERT INTO pos_customers (store_id, name, phone, discount_percent) VALUES ($1, 'Олена (VIP)', '0671234567', 10)
       ON CONFLICT DO NOTHING`,
      [store.storeId]
    );
    const before = await tillQuantity(coat.variantId);

    const body = order(coat.variantId, 2);
    const first = await place(body);
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({ number: expect.stringMatching(/^І-\d+$/), status: 'new', total_cents: 300000 });
    expect(first.json().hold_until).toBeTruthy();
    expect(first.json()).not.toHaveProperty('buyer_phone');

    const again = await place(body);
    expect(again.statusCode).toBe(200);
    expect(again.json().number).toBe(first.json().number);

    expect(await tillQuantity(coat.variantId)).toBe(before - 2);
    expect((await shopVariant(coat.productId, coat.variantId))?.available).toBe(false);

    // The existing customer, by another spelling of the number, untouched.
    const { rows } = await pool.query(
      `SELECT c.name, c.discount_percent, o.buyer_phone FROM pos_online_orders o JOIN pos_customers c ON c.id = o.customer_id
       WHERE o.client_uuid = $1`,
      [body.client_uuid]
    );
    expect(rows[0]).toMatchObject({ name: 'Олена (VIP)', discount_percent: 10, buyer_phone: '380671234567' });
  });

  it('gives the last dress to one of two buyers and a 409 in words to the other', async () => {
    const last = await seedProduct(store.storeId, { name: 'Остання сукня', quantity: 1 });
    const [a, b] = await Promise.all([place(order(last.variantId)), place({ ...order(last.variantId), buyer: { name: 'Інна Б', phone: '0501112233' } })]);
    const codes = [a.statusCode, b.statusCode].sort();
    expect(codes).toEqual([201, 409]);
    const refused = a.statusCode === 409 ? a : b;
    expect(refused.json()).toMatchObject({ code: 'out_of_stock', variant_id: last.variantId });
    expect(refused.json().error).toContain('Остання сукня');
  });

  it('lets the shop see, lift and take back a reserve (Д16)', async () => {
    const hat = await seedProduct(store.storeId, { name: 'Шапка', quantity: 1 });
    const body = order(hat.variantId);
    expect((await place(body)).statusCode).toBe(201);
    const id = await orderIdOf(body.client_uuid);

    const reserved = await app.inject({ method: 'GET', url: '/api/pos/online-orders/reserved', headers: auth(store.sellerToken) });
    const row = reserved.json().variants.find((v: { variant_id: number }) => v.variant_id === hat.variantId);
    expect(row).toMatchObject({ quantity: 1, orders: [expect.objectContaining({ id, status: 'new' })] });

    const released = await app.inject({ method: 'POST', url: `/api/pos/online-orders/${id}/release`, headers: auth(store.sellerToken) });
    expect(released.statusCode).toBe(200);
    expect(released.json()).toMatchObject({ status: 'new', reserve: { held: false } });
    expect(released.json().reserve.released_at).toBeTruthy();
    expect(await tillQuantity(hat.variantId)).toBe(1);
    expect((await app.inject({ method: 'POST', url: `/api/pos/online-orders/${id}/release`, headers: auth(store.sellerToken) })).statusCode).toBe(409);

    const taken = await app.inject({ method: 'POST', url: `/api/pos/online-orders/${id}/reserve`, headers: auth(store.sellerToken) });
    expect(taken.statusCode).toBe(200);
    expect(taken.json().reserve.held).toBe(true);
    expect(await tillQuantity(hat.variantId)).toBe(0);

    // Lifted, then sold to someone else: it cannot be taken back.
    await app.inject({ method: 'POST', url: `/api/pos/online-orders/${id}/release`, headers: auth(store.sellerToken) });
    const other = order(hat.variantId);
    expect((await place({ ...other, buyer: { name: 'Інший покупець', phone: '0939998877' } })).statusCode).toBe(201);
    const refused = await app.inject({ method: 'POST', url: `/api/pos/online-orders/${id}/reserve`, headers: auth(store.sellerToken) });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toContain('Шапка');

    const events = (await app.inject({ method: 'GET', url: `/api/pos/online-orders/${id}`, headers: auth(store.ownerToken) })).json().events;
    expect(events.map((e: { kind: string }) => e.kind)).toEqual(['created', 'reserve_released', 'reserved', 'reserve_released']);
  });

  it('returns the goods when a hold lapses, before and after the cron, and a cancel releases too', async () => {
    const scarf = await seedProduct(store.storeId, { name: 'Шарф', quantity: 1 });
    const body = order(scarf.variantId);
    await place(body);
    const id = await orderIdOf(body.client_uuid);
    expect(await tillQuantity(scarf.variantId)).toBe(0);

    await pool.query(`UPDATE pos_online_orders SET reserved_until = NOW() - INTERVAL '1 minute' WHERE id = $1`, [id]);
    expect(await tillQuantity(scarf.variantId)).toBe(1);
    expect(await expireOnlineOrders()).toBeGreaterThanOrEqual(1);
    const expired = await app.inject({ method: 'GET', url: `/api/pos/online-orders/${id}`, headers: auth(store.sellerToken) });
    expect(expired.json()).toMatchObject({ status: 'expired', reserve: { held: false } });

    const back = await app.inject({ method: 'POST', url: `/api/pos/online-orders/${id}/reserve`, headers: auth(store.sellerToken) });
    expect(back.json()).toMatchObject({ status: 'new', reserve: { held: true } });

    const cancelled = await app.inject({
      method: 'POST',
      url: `/api/pos/online-orders/${id}/cancel`,
      headers: auth(store.sellerToken),
      payload: { reason: 'Покупець передумав' },
    });
    expect(cancelled.json()).toMatchObject({ status: 'cancelled', cancel_reason: 'Покупець передумав', reserve: { held: false } });
    expect(await tillQuantity(scarf.variantId)).toBe(1);
  });

  it('moves forward only, and ships only a sold order', async () => {
    const socks = await seedProduct(store.storeId, { name: 'Шкарпетки', quantity: 5, priceCents: 9900 });
    const body = order(socks.variantId, 2);
    await place(body);
    const id = await orderIdOf(body.client_uuid);
    const patch = (payload: Record<string, unknown>) =>
      app.inject({ method: 'PATCH', url: `/api/pos/online-orders/${id}`, headers: auth(store.sellerToken), payload });

    const confirmed = await patch({ status: 'confirmed' });
    expect(confirmed.json()).toMatchObject({ status: 'confirmed', reserve: { held: true, until: null } });
    expect((await patch({ status: 'new' })).statusCode).toBe(409);
    const notSold = await patch({ status: 'shipped' });
    expect(notSold.statusCode).toBe(409);
    expect(notSold.json().code).toBe('not_sold');
    expect((await patch({ ttn: '12' })).statusCode).toBe(400);
    expect((await patch({ ttn: '20450000000000' })).json().ttn).toBe('20450000000000');
  });

  it('closes the order with a sale at the order\'s prices, once; a void makes it unsold again', async () => {
    const shirt = await seedProduct(store.storeId, { name: 'Сорочка', quantity: 3, priceCents: 50000 });
    const body = order(shirt.variantId, 2);
    await place(body);
    const id = await orderIdOf(body.client_uuid);
    // The owner reprices the shirt after the order: the buyer still pays 500.
    await pool.query(`UPDATE pos_variants SET price_cents = 70000 WHERE id = $1`, [shirt.variantId]);

    const sell = (extra: Record<string, unknown> = {}) =>
      app.inject({
        method: 'POST',
        url: '/api/pos/sales/complete',
        headers: auth(store.sellerToken),
        payload: { online_order_id: id, client_uuid: randomUUID(), payments: [{ method: 'cash', amount_cents: 100000 }], ...extra },
      });

    const mixed = await sell({ items: [{ variant_id: shirt.variantId, quantity: 1 }] });
    expect(mixed.statusCode).toBe(400);

    const sold = await sell();
    expect(sold.statusCode).toBe(201);
    expect(sold.json().total_cents).toBe(100000);
    const saleId = Number(sold.json().id);

    const after = (await app.inject({ method: 'GET', url: `/api/pos/online-orders/${id}`, headers: auth(store.sellerToken) })).json();
    expect(after).toMatchObject({ sale_id: saleId, reserve: { held: false } });
    expect(after.paid_at).toBeTruthy();
    // Sold: two left the shelf, nothing is held.
    expect(await tillQuantity(shirt.variantId)).toBe(1);
    expect((await sell()).statusCode).toBe(409);

    const voided = await app.inject({ method: 'POST', url: `/api/pos/sales/${saleId}/void`, headers: auth(store.ownerToken) });
    expect(voided.statusCode).toBe(200);
    const unsold = (await app.inject({ method: 'GET', url: `/api/pos/online-orders/${id}`, headers: auth(store.sellerToken) })).json();
    expect(unsold).toMatchObject({ sale_id: null, paid_at: null, reserve: { held: true } });
    expect(await tillQuantity(shirt.variantId)).toBe(1);
  });

  it('lets the shop cancel an order whose receipt was given back whole before it left', async () => {
    const coat = await seedProduct(store.storeId, { name: 'Пальто', quantity: 2, priceCents: 30000 });
    const body = order(coat.variantId, 1);
    await place(body);
    const id = await orderIdOf(body.client_uuid);
    const sold = await app.inject({
      method: 'POST',
      url: '/api/pos/sales/complete',
      headers: auth(store.sellerToken),
      payload: { online_order_id: id, client_uuid: randomUUID(), payments: [{ method: 'cash', amount_cents: 30000 }] },
    });
    expect(sold.statusCode).toBe(201);
    const cancel = () =>
      app.inject({ method: 'POST', url: `/api/pos/online-orders/${id}/cancel`, headers: auth(store.sellerToken), payload: {} });
    // Sold and not given back: the receipt is the way, not the order.
    expect((await cancel()).statusCode).toBe(409);

    const item = sold.json().items[0];
    const refund = await app.inject({
      method: 'POST',
      url: `/api/pos/sales/${sold.json().id}/refunds`,
      headers: auth(store.sellerToken),
      payload: { items: [{ sale_item_id: item.id, quantity: 1 }], method: 'cash', client_uuid: randomUUID() },
    });
    expect(refund.statusCode).toBe(200);
    const cancelled = await cancel();
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json()).toMatchObject({ status: 'cancelled', reserve: { held: false } });
    expect(await tillQuantity(coat.variantId)).toBe(2);
  });

  it('keeps the settings the owner\'s, and refuses a transfer with nowhere to pay', async () => {
    const seller = await app.inject({ method: 'PATCH', url: '/api/pos/online-store/settings', headers: auth(store.sellerToken), payload: { title: 'X' } });
    expect(seller.statusCode).toBe(403);
    const bad = await app.inject({
      method: 'PATCH',
      url: '/api/pos/online-store/settings',
      headers: auth(store.ownerToken),
      payload: { payment_methods: ['card_or_payment_account'], prepay_details: null },
    });
    expect(bad.statusCode).toBe(400);
    const ok = await app.inject({
      method: 'PATCH',
      url: '/api/pos/online-store/settings',
      headers: auth(store.ownerToken),
      payload: { title: 'Evelin kids', delivery_methods: ['np_warehouse', 'pickup'], hold_minutes: 720 },
    });
    expect(ok.json()).toMatchObject({ title: 'Evelin kids', delivery_methods: ['np_warehouse', 'pickup'], hold_minutes: 720, store_code: store.slug });
    const shop = (await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}` })).json();
    expect(shop).toMatchObject({ name: 'Evelin kids', hold_hours: 12, delivery_methods: ['np_warehouse', 'pickup'] });
  });

  it('takes payment in the shop only with a pickup, and reads «накладений платіж» at a pickup as it (Д21)', async () => {
    const patch = (payload: Record<string, unknown>) =>
      app.inject({ method: 'PATCH', url: '/api/pos/online-store/settings', headers: auth(store.ownerToken), payload });
    const noPickup = await patch({ delivery_methods: ['np_warehouse'], payment_methods: ['cod_np', 'pay_on_pickup'] });
    expect(noPickup.statusCode).toBe(400);
    expect(noPickup.json().error).toMatch(/самовивозом/);
    // A Nova Poshta buyer must have something other than «в магазині» to choose.
    const onlyInShop = await patch({ delivery_methods: ['np_warehouse', 'pickup'], payment_methods: ['pay_on_pickup'] });
    expect(onlyInShop.statusCode).toBe(400);
    expect(onlyInShop.json().error).toMatch(/Новою Поштою/);
    const ok = await patch({ delivery_methods: ['np_warehouse', 'pickup'], payment_methods: ['cod_np', 'pay_on_pickup'] });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().payment_methods).toEqual(['cod_np', 'pay_on_pickup']);

    const hat = await seedProduct(store.storeId, { name: 'Капелюх', quantity: 5 });
    const inShop = { ...order(hat.variantId), delivery: { method: 'pickup' }, payment: 'pay_on_pickup' };
    expect((await place(inShop)).statusCode).toBe(201);
    const seen = (await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}/orders/${inShop.client_uuid}` })).json();
    expect(seen).toMatchObject({ payment: 'pay_on_pickup', prepay_details: null, delivery: { method: 'pickup' } });

    const byPost = await place({ ...order(hat.variantId), payment: 'pay_on_pickup' });
    expect(byPost.statusCode).toBe(400);
    expect(byPost.json().error).toMatch(/лише при самовивозі/);

    // An older page that still says «накладений платіж» for a pickup.
    const legacy = { ...order(hat.variantId), delivery: { method: 'pickup' }, payment: 'cod_np' };
    expect((await place(legacy)).statusCode).toBe(201);
    const { rows } = await pool.query(`SELECT payment FROM pos_online_orders WHERE client_uuid = $1`, [legacy.client_uuid]);
    expect(rows[0].payment).toBe('pay_on_pickup');
  });

  it('writes nothing for a bot that filled the hidden field, and says what is wrong in words', async () => {
    const belt = await seedProduct(store.storeId, { name: 'Ремінь', quantity: 5 });
    const body = order(belt.variantId);
    const bot = await place({ ...body, website: 'http://spam' });
    expect(bot.statusCode).toBe(201);
    const { rows } = await pool.query(`SELECT 1 FROM pos_online_orders WHERE client_uuid = $1`, [body.client_uuid]);
    expect(rows).toHaveLength(0);

    const noPhone = await place({ ...order(belt.variantId), buyer: { name: 'Олена', phone: '12' } });
    expect(noPhone.statusCode).toBe(400);
    expect(noPhone.json().error).toMatch(/телефон/);
    const tooMany = await place(order(belt.variantId, 11));
    expect(tooMany.statusCode).toBe(400);
    const pickupOff = await place({ ...order(belt.variantId), delivery: { method: 'pickup' } });
    expect(pickupOff.statusCode).toBe(400);
  });
});
