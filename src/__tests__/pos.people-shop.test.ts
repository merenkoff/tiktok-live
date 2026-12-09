// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: see LICENSE for the contact.

// src/__tests__/pos.people-shop.test.ts — the guest's mark on the online
// store's storefront (src/pos/people-share/shop-guest.ts, migration pos_shop_guest_mark): the
// shop description says whether to mark; the trip out is signed for this guest
// and the way back keeps the pair; a browsing page is one row, a cart or an
// order never; an order carries the mark; the people export sends opens and
// orders under it, with the transport site's id; nothing at all for a store
// that does not share, a crawler or a guest id that is not ours.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import 'dotenv/config';
import { randomUUID } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import {
  applyPosMigrations,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  hasDb,
  seedProduct,
  type TestStore,
} from './helpers/pos-fixtures.js';
import { resetOnlineOrderLimits } from '../pos/online-store/orders.service.js';
import { PREVIEW_AGENT_RE } from '../pos/menu-opens.service.js';
import { resetPeopleShareCache } from '../pos/people-share/guest-cookie.js';
import { hopToken, hopTokenValid } from '../pos/people-share/hop.js';
import { BATCH, SOURCES, type PeopleEvent } from '../pos/people-share/export.js';
import { peopleShareOf } from '../pos/people-share/super.routes.js';
import {
  LINK_LIMIT_PER_STORE,
  OPEN_LIMIT_PER_GUEST,
  SHOP_GUEST_HEADER,
  SHOP_PAGES,
  resetShopGuestLimits,
  shopGuestLink,
  shopGuestOpen,
} from '../pos/people-share/shop-guest.js';

const PHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const GUEST = 'gShopGuestAAAAAAAAAAAAAA';
const OTHER = 'gShopOtherAAAAAAAAAAAAAA';
const LIMITED = 'gShopLimitedAAAAAAAAAAA';
const MENU_ONLY = 'gShopMenuOnlyAAAAAAAAAA';
const WEB_A = '0f4c2a8e-aaaa-bbbb-cccc-111122223333';
const WEB_B = '7b1d9e02-dddd-eeee-ffff-444455556666';
const SECRET = 'shop-secret';
const CITY = 'db5c88f5-391c-11dd-90d9-001a92567626';
const WAREHOUSE = '1ec09d88-e1c2-11e3-8c4a-0050568002cf';

describe.skipIf(!hasDb)('storefront guest — the mark, the trip and the people base', () => {
  let app: FastifyInstance;
  let shares: TestStore;
  let quiet: TestStore;
  const saved = { hop: process.env.PEOPLE_HOP_URL, secret: process.env.PEOPLE_INGEST_SECRET };

  const post = (slug: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method: 'POST', url: `/api/pos/public/shop/${slug}${path}`, payload: body as object, headers });
  const hop = (body: unknown, slug = shares.slug) => post(slug, '/guest/hop', body);
  const link = (body: unknown, slug = shares.slug) => post(slug, '/guest/link', body);
  const open = (body: unknown, slug = shares.slug) => post(slug, '/guest/open', body);
  const pairOf = async (guestId: string) =>
    (await pool.query(`SELECT web_id FROM pos_people_guest_web WHERE guest_id = $1`, [guestId])).rows.map((r) => r.web_id);
  const opensOf = async (storeId: number) =>
    (await pool.query(`SELECT guest_id, page, product_id, tag FROM pos_shop_opens WHERE store_id = $1 ORDER BY id`, [storeId])).rows;

  const orderBody = (variantId: number, extra: Record<string, unknown> = {}) => ({
    client_uuid: randomUUID(),
    buyer: { name: 'Олена Коваль', phone: '067 123 45 67' },
    delivery: { method: 'np_warehouse', city_ref: CITY, city_name: 'Малин', warehouse_ref: WAREHOUSE, warehouse_name: 'Відділення №1' },
    payment: 'cod_np',
    items: [{ variant_id: variantId, quantity: 1 }],
    ...extra,
  });
  const place = (slug: string, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
    post(slug, '/orders', body, headers);
  const guestOfOrder = async (uuid: unknown) =>
    (await pool.query(`SELECT guest_id FROM pos_online_orders WHERE client_uuid = $1`, [uuid])).rows[0]?.guest_id ?? null;

  /** One source read directly from just before this store's first row: the sender keeps one cursor per source for every store, and running it here would move the cursor another test file is watching. */
  async function eventsOf(name: 'shop_opens' | 'online_orders', table: string, store: TestStore): Promise<PeopleEvent[]> {
    const source = SOURCES.find((s) => s.name === name)!;
    const first = await pool.query(`SELECT COALESCE(MIN(id), 1) - 1 AS before FROM ${table} WHERE store_id = $1`, [store.storeId]);
    const rows = await pool.query(source.sql, [Number(first.rows[0].before), BATCH]);
    return rows.rows.map(source.event).filter((e): e is PeopleEvent => e !== null && e.place.id === store.slug);
  }

  beforeAll(async () => {
    process.env.PEOPLE_HOP_URL = 'https://malin.test/hop.html';
    process.env.PEOPLE_INGEST_SECRET = SECRET;
    await applyPosMigrations();
    app = await buildPosTestApp();
    shares = await createTestStore('pshop');
    quiet = await createTestStore('pshop2');
    for (const store of [shares, quiet]) {
      await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [
        store.storeId,
        JSON.stringify({ 'online-store': { url: 'https://example.test/remote-entry.js' } }),
      ]);
      await pool.query(
        `INSERT INTO pos_online_store (store_id, enabled, payment_methods, prepay_details)
         VALUES ($1, TRUE, ARRAY['cod_np', 'iban_bank'], 'UA00 0000 0000 0000')
         ON CONFLICT (store_id) DO UPDATE SET enabled = TRUE, payment_methods = EXCLUDED.payment_methods,
           prepay_details = EXCLUDED.prepay_details, hold_minutes = 1440,
           delivery_methods = ARRAY['np_warehouse'], title = NULL`,
        [store.storeId]
      );
    }
    // The store has shared its guests for an hour: orders and opens since then go.
    await pool.query(`UPDATE pos_stores SET people_share = TRUE, people_share_at = NOW() - INTERVAL '1 hour', people_city = 'Malyn' WHERE id = $1`, [
      shares.storeId,
    ]);
    await pool.query(`DELETE FROM pos_people_guest_web WHERE guest_id = ANY($1::text[])`, [[GUEST, OTHER]]);
    resetPeopleShareCache();
  }, 120000);

  beforeEach(() => {
    resetShopGuestLimits();
    resetOnlineOrderLimits();
  });

  afterAll(async () => {
    await app?.close();
    for (const store of [shares, quiet]) if (store) await dropTestStore(store.storeId);
    await pool.query(`DELETE FROM pos_people_guest_web WHERE guest_id = ANY($1::text[])`, [[GUEST, OTHER]]);
    for (const [key, value] of [
      ['PEOPLE_HOP_URL', saved.hop],
      ['PEOPLE_INGEST_SECRET', saved.secret],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await pool.end();
  });

  it('tells the storefront whether to put the mark on its guests', async () => {
    const on = await app.inject({ method: 'GET', url: `/api/pos/public/shop/${shares.slug}` });
    expect(on.statusCode).toBe(200);
    expect(on.json().guest_mark).toBe(true);
    const off = await app.inject({ method: 'GET', url: `/api/pos/public/shop/${quiet.slug}` });
    expect(off.statusCode).toBe(200);
    expect(off.json().guest_mark).toBe(false);
  });

  it('sends a guest out through the hop page with a token signed for them alone', async () => {
    const nowS = Math.floor(Date.now() / 1000);
    const res = await hop({ guest_id: GUEST, ua: PHONE_UA });
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json()).sort()).toEqual(['token', 'url']);
    expect(res.json().url).toBe('https://malin.test/hop.html');
    expect(hopTokenValid(SECRET, GUEST, res.json().token, nowS)).toBe(true);
    expect(hopTokenValid(SECRET, OTHER, res.json().token, nowS)).toBe(false);

    // A preview, a crawler, a guest id that is not ours: no trip, and nothing said about why.
    for (const body of [
      { guest_id: GUEST, ua: 'TelegramBot (like TwitterBot)' },
      { guest_id: GUEST, ua: 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)' },
      { guest_id: GUEST, ua: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' },
      { guest_id: 'not-a-guest', ua: PHONE_UA },
      { guest_id: 'gshort', ua: PHONE_UA },
      { ua: PHONE_UA },
      {},
    ]) {
      expect((await hop(body)).statusCode, JSON.stringify(body)).toBe(204);
    }
    // A store that does not share its guests.
    expect((await hop({ guest_id: GUEST, ua: PHONE_UA }, quiet.slug)).statusCode).toBe(204);
    // No hop page or no secret on this server.
    const url = process.env.PEOPLE_HOP_URL;
    delete process.env.PEOPLE_HOP_URL;
    try {
      expect((await hop({ guest_id: GUEST, ua: PHONE_UA })).statusCode).toBe(204);
    } finally {
      process.env.PEOPLE_HOP_URL = url;
    }
    // No store: the one 404 of every storefront route.
    const missing = await hop({ guest_id: GUEST, ua: PHONE_UA }, 'no-such-store-xyz');
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ error: 'Магазин не знайдено' });
  });

  it('keeps the pair a trip back brought — only with this guest’s fresh token and a real id', async () => {
    const nowS = Math.floor(Date.now() / 1000);
    const token = hopToken(SECRET, GUEST, nowS);

    // Not this guest's token, a token that is ten minutes old, a made-up one, no token, no id, a bad id: nothing is linked.
    for (const body of [
      { guest_id: OTHER, token, web_id: WEB_A },
      { guest_id: GUEST, token: hopToken(SECRET, GUEST, nowS - 700), web_id: WEB_A },
      { guest_id: GUEST, token: hopToken('another-secret', GUEST, nowS), web_id: WEB_A },
      { guest_id: GUEST, token: 'garbage', web_id: WEB_A },
      { guest_id: GUEST, web_id: WEB_A },
      { guest_id: GUEST, token },
      { guest_id: GUEST, token, web_id: 'x' },
      { guest_id: GUEST, token, web_id: 'has spaces and <tags> in it' },
      { guest_id: 'not-a-guest', token, web_id: WEB_A },
    ]) {
      const res = await link(body);
      expect(res.statusCode, JSON.stringify(body)).toBe(200);
      expect(res.json()).toEqual({ linked: false });
    }
    expect(await pairOf(GUEST)).toEqual([]);
    expect(await pairOf(OTHER)).toEqual([]);

    expect((await link({ guest_id: GUEST, token, web_id: WEB_A })).json()).toEqual({ linked: true });
    expect(await pairOf(GUEST)).toEqual([WEB_A]);

    // The transport site's storage was cleared since: the pair follows the id the browser has now.
    expect((await link({ guest_id: GUEST, token, web_id: WEB_B })).json()).toEqual({ linked: true });
    expect(await pairOf(GUEST)).toEqual([WEB_B]);
    expect((await link({ guest_id: GUEST, token, web_id: WEB_B })).json()).toEqual({ linked: true });
    expect(await pairOf(GUEST)).toEqual([WEB_B]);

    // A store that does not share links nobody.
    expect((await link({ guest_id: OTHER, token: hopToken(SECRET, OTHER, nowS), web_id: WEB_A }, quiet.slug)).statusCode).toBe(204);
    expect(await pairOf(OTHER)).toEqual([]);
    expect((await link({ guest_id: GUEST, token, web_id: WEB_A }, 'no-such-store-xyz')).statusCode).toBe(404);
  });

  it('lets one store link only so many browsers in a minute, whatever tokens it is shown', async () => {
    const token = hopToken(SECRET, GUEST, Math.floor(Date.now() / 1000));
    const body = { guest_id: GUEST, token, web_id: WEB_B };
    const answers: Array<boolean | null> = [];
    for (let i = 0; i < LINK_LIMIT_PER_STORE + 3; i += 1) answers.push(await shopGuestLink(shares.storeId, body));
    expect(answers.filter((a) => a === true)).toHaveLength(LINK_LIMIT_PER_STORE);
    expect(answers.slice(LINK_LIMIT_PER_STORE)).toEqual([false, false, false]);
    // A token that is not valid costs the store nothing of its minute.
    expect(await shopGuestLink(shares.storeId, { ...body, token: 'garbage' })).toBe(false);
    expect(await pairOf(GUEST)).toEqual([WEB_B]);
    // Another store has a minute of its own.
    expect(await shopGuestLink(quiet.storeId, body)).toBeNull();
  });

  it('writes one row for a page a guest browses, and none for a cart, an order, a crawler or a stranger', async () => {
    const dress = await seedProduct(shares.storeId, { name: 'Сукня «Ромашка»', quantity: 3 });
    const foreign = await seedProduct(quiet.storeId, { name: 'Чужа сукня', quantity: 3 });
    const before = (await opensOf(shares.storeId)).length;

    for (const body of [
      { page: 'home' },
      { page: 'category', tag: 'utm-spring' },
      { page: 'product', product_id: dress.productId },
      { page: 'product', product_id: String(dress.productId) },
      { page: 'search' },
      { page: 'info' },
    ]) {
      const res = await open({ guest_id: GUEST, ua: PHONE_UA, ...body });
      expect(res.statusCode, JSON.stringify(body)).toBe(204);
      expect(res.body).toBe('');
    }
    const rows = (await opensOf(shares.storeId)).slice(before);
    expect(rows.map((r) => r.page)).toEqual(['home', 'category', 'product', 'product', 'search', 'info']);
    expect(rows.every((r) => r.guest_id === GUEST)).toBe(true);
    expect(rows.map((r) => (r.product_id == null ? null : Number(r.product_id)))).toEqual([
      null,
      null,
      dress.productId,
      dress.productId,
      null,
      null,
    ]);
    expect(rows.map((r) => r.tag)).toEqual([null, 'utm-spring', null, null, null, null]);

    // Never the cart, the checkout or an order; a product page names its product; no crawler, no id that is not ours.
    const refused = [
      { guest_id: GUEST, ua: PHONE_UA, page: 'cart' },
      { guest_id: GUEST, ua: PHONE_UA, page: 'checkout' },
      { guest_id: GUEST, ua: PHONE_UA, page: 'order' },
      { guest_id: GUEST, ua: PHONE_UA, page: '' },
      { guest_id: GUEST, ua: PHONE_UA },
      { guest_id: GUEST, ua: PHONE_UA, page: 'product' },
      { guest_id: GUEST, ua: PHONE_UA, page: 'product', product_id: 'abc' },
      { guest_id: GUEST, ua: PHONE_UA, page: 'product', product_id: -4 },
      { guest_id: GUEST, ua: 'TelegramBot (like TwitterBot)', page: 'home' },
      { guest_id: GUEST, ua: 'Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/120.0 Safari/537.36', page: 'home' },
      { guest_id: 'not-a-guest', ua: PHONE_UA, page: 'home' },
      { ua: PHONE_UA, page: 'home' },
    ];
    for (const body of refused) expect((await open(body)).statusCode, JSON.stringify(body)).toBe(204);
    expect((await opensOf(shares.storeId)).length).toBe(before + 6);

    // A store that does not share writes nothing; no store is the 404.
    expect((await open({ guest_id: GUEST, ua: PHONE_UA, page: 'home' }, quiet.slug)).statusCode).toBe(204);
    expect(await opensOf(quiet.storeId)).toEqual([]);
    expect((await open({ guest_id: GUEST, ua: PHONE_UA, page: 'home' }, 'no-such-store-xyz')).statusCode).toBe(404);

    // The open of a product that is another store's stands, but names no product; a tag that is no label is dropped.
    await open({ guest_id: OTHER, ua: PHONE_UA, page: 'product', product_id: foreign.productId });
    await open({ guest_id: OTHER, ua: PHONE_UA, page: 'home', tag: '<script>alert(1)</script>' });
    const others = (await opensOf(shares.storeId)).filter((r) => r.guest_id === OTHER);
    expect(others.map((r) => [r.page, r.product_id, r.tag])).toEqual([
      ['product', null, null],
      ['home', null, null],
    ]);

    // The table says what the storefront may send, and no more.
    for (const page of SHOP_PAGES) {
      await pool.query(`INSERT INTO pos_shop_opens (store_id, guest_id, page) VALUES ($1, $2, $3)`, [shares.storeId, LIMITED, page]);
    }
    await expect(
      pool.query(`INSERT INTO pos_shop_opens (store_id, guest_id, page) VALUES ($1, $2, 'cart')`, [shares.storeId, LIMITED])
    ).rejects.toThrow();
    await pool.query(`DELETE FROM pos_shop_opens WHERE guest_id = $1`, [LIMITED]);
  });

  it('lets one guest mark open only so many pages in a minute, and no other guest pay for it', async () => {
    const now = Date.now();
    const wrote: boolean[] = [];
    for (let i = 0; i < OPEN_LIMIT_PER_GUEST + 5; i += 1) {
      wrote.push(await shopGuestOpen(shares.storeId, { guest_id: LIMITED, ua: PHONE_UA, page: 'home' }, now));
    }
    expect(wrote.filter(Boolean)).toHaveLength(OPEN_LIMIT_PER_GUEST);
    expect(wrote.slice(OPEN_LIMIT_PER_GUEST)).toEqual([false, false, false, false, false]);
    expect(await shopGuestOpen(shares.storeId, { guest_id: GUEST, ua: PHONE_UA, page: 'home' }, now)).toBe(true);
    expect(await shopGuestOpen(shares.storeId, { guest_id: LIMITED, ua: PHONE_UA, page: 'home' }, now + 61_000)).toBe(true);
  });

  it('puts the mark on an order only for a store that shares, only a guest id of ours, and never changes it', async () => {
    const coat = await seedProduct(shares.storeId, { name: 'Куртка', priceCents: 150000, quantity: 20 });
    const coatQuiet = await seedProduct(quiet.storeId, { name: 'Куртка', priceCents: 150000, quantity: 20 });

    const marked = orderBody(coat.variantId);
    expect((await place(shares.slug, marked, { [SHOP_GUEST_HEADER]: GUEST })).statusCode).toBe(201);
    expect(await guestOfOrder(marked.client_uuid)).toBe(GUEST);

    // The same order again, from another browser's mark: the same order, the first mark.
    const again = await place(shares.slug, marked, { [SHOP_GUEST_HEADER]: OTHER });
    expect(again.statusCode).toBe(200);
    expect(await guestOfOrder(marked.client_uuid)).toBe(GUEST);

    const buyer = { name: 'Інна Б', phone: '0501112233' };
    const plain = orderBody(coat.variantId, { buyer });
    expect((await place(shares.slug, plain)).statusCode).toBe(201);
    expect(await guestOfOrder(plain.client_uuid)).toBeNull();

    const junk = orderBody(coat.variantId, { buyer });
    expect((await place(shares.slug, junk, { [SHOP_GUEST_HEADER]: 'not-a-guest-id' })).statusCode).toBe(201);
    expect(await guestOfOrder(junk.client_uuid)).toBeNull();

    // A store that does not share keeps no mark, whatever the relay says.
    const foreignOrder = orderBody(coatQuiet.variantId);
    expect((await place(quiet.slug, foreignOrder, { [SHOP_GUEST_HEADER]: GUEST })).statusCode).toBe(201);
    expect(await guestOfOrder(foreignOrder.client_uuid)).toBeNull();
  });

  it('sends the opens and the order under the mark, with the transport site’s id', async () => {
    // The sender leaves the last 30 seconds alone; the rows are made older.
    await pool.query(`UPDATE pos_shop_opens SET opened_at = NOW() - INTERVAL '2 minutes' WHERE store_id = $1`, [shares.storeId]);
    await pool.query(`UPDATE pos_online_orders SET created_at = NOW() - INTERVAL '2 minutes' WHERE store_id = $1`, [shares.storeId]);

    const opens = await eventsOf('shop_opens', 'pos_shop_opens', shares);
    const mine = opens.filter((e) => e.guestId === GUEST);
    // The limit test's page opens are the guest's too; the first six are the ones above, in order.
    expect(mine.slice(0, 6).map((e) => e.kind)).toEqual(['store_open', 'store_open', 'product_open', 'product_open', 'store_open', 'store_open']);
    expect(mine.slice(0, 6).filter((e) => e.kind === 'product_open').every((e) => e.detail?.product === 'Сукня «Ромашка»')).toBe(true);
    expect(mine[1].detail?.tag).toBe('utm-spring');
    expect(mine[0].detail?.product).toBeUndefined();
    expect(mine.every((e) => e.webId === WEB_B)).toBe(true);
    expect(mine.every((e) => /^ls:sopen:\d+$/.test(e.id))).toBe(true);
    expect(opens.filter((e) => e.guestId === OTHER).every((e) => e.webId === undefined)).toBe(true);
    expect(opens.filter((e) => e.guestId === OTHER).map((e) => e.kind)).toEqual(['product_open', 'store_open']);
    // A product that is not the store's gives the open, and no product name.
    expect(opens.find((e) => e.guestId === OTHER && e.kind === 'product_open')?.detail?.product).toBeUndefined();

    const orders = await eventsOf('online_orders', 'pos_online_orders', shares);
    const byMark = orders.filter((e) => e.guestId === GUEST);
    expect(byMark).toHaveLength(1);
    expect(byMark[0]).toMatchObject({ kind: 'online_order', phone: '380671234567', name: 'Олена Коваль', webId: WEB_B });
    expect(byMark[0].detail).toMatchObject({ total_cents: 150000 });
    // The orders without a mark stay what they were: the till's customer, or the order by itself.
    const rest = orders.filter((e) => e.guestId !== GUEST);
    expect(rest.length).toBeGreaterThan(0);
    expect(rest.every((e) => /^(cust|order):\d+$/.test(e.guestId) && e.webId === undefined)).toBe(true);
  });

  it('counts the storefront’s guests next to the menu’s, a guest of both once', async () => {
    // GUEST, OTHER and LIMITED opened pages; nobody has opened the menu.
    expect((await peopleShareOf(shares.storeId))?.guests_30d).toBe(3);
    await pool.query(`INSERT INTO pos_menu_opens (store_id, via, page, guest_id) VALUES ($1, 'token', 'menu', $2)`, [shares.storeId, GUEST]);
    expect((await peopleShareOf(shares.storeId))?.guests_30d).toBe(3);
    await pool.query(`INSERT INTO pos_menu_opens (store_id, via, page, guest_id) VALUES ($1, 'token', 'menu', $2)`, [shares.storeId, MENU_ONLY]);
    expect((await peopleShareOf(shares.storeId))?.guests_30d).toBe(4);
    expect((await peopleShareOf(quiet.storeId))?.guests_30d).toBe(0);
  });
});

// The storefront has no code in common with the API: it keeps its own copy of
// the crawler list and of the page names. Where `shop/` is part of the tree
// (the public mirror has none) the copies are held to the API's.
describe('storefront guest — the copies the storefront keeps', () => {
  const shopGuest = join(process.cwd(), 'shop', 'src', 'guest.ts');

  it.skipIf(!existsSync(shopGuest))('uses the menu’s own list of crawlers and previews, word for word', () => {
    expect(readFileSync(shopGuest, 'utf8')).toContain(PREVIEW_AGENT_RE.source);
  });

  it.skipIf(!existsSync(shopGuest))('browses the pages the API takes and no others', () => {
    const source = readFileSync(shopGuest, 'utf8');
    for (const page of SHOP_PAGES) expect(source).toContain(`'${page}'`);
  });
});
