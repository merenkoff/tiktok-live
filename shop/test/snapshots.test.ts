// Every page of the base template as HTML files (track ПШ, ПШ1-А): taken before
// the template mechanism went in, so a change that moves a byte of a store's page
// shows up here as a diff to read — not as a surprise on a buyer's phone. And the
// pages of the one store that draws with its own template, «Evelin», the same way.
//
// `npx vitest run test/snapshots.test.ts -u` rewrites them; a rewrite belongs in
// its own commit with the reason in its message. The files' fingerprints
// (`assets.ts`) are read back to their plain names before comparing.

import { describe, expect, it } from 'vitest';
import { buildServer } from '../src/server.js';
import { StorefrontApi } from '../src/api.js';
import { DRESS, NO_TEMPLATES, SHOP, fakeApi } from './fixtures.js';
import type { CatalogApplied, Shop, ShopProduct } from '../src/types.js';

const CONFIG = { apiBase: 'https://api.example.test', publicBase: 'https://shop.example.test', port: 0 };
const UUID = '0b3f2c2e-8f0b-4c55-9d7a-1a2b3c4d5e6f';
const TOKEN = 'Abc_def-0123456789xyzQRS';

/** A product the owner ticked «Новинка» and «Хіт». */
const TICKED: ShopProduct = { ...DRESS, id: 9, name: 'Боді «Зайчик»', labels: ['new', 'hit'] };

const ANSWERS = {
  '/api/pos/public/shop/evelin/catalog?tag=1': { status: 200, body: { products: [DRESS], page: 1, pages: 1, total: 1 } },
  '/api/pos/public/shop/evelin/catalog?q=%D1%81%D1%83%D0%BA%D0%BD%D1%8F': {
    status: 200,
    body: { products: [DRESS], page: 1, pages: 1, total: 1 },
  },
  [`/api/pos/public/shop/evelin/orders/${UUID}`]: {
    status: 200,
    body: {
      client_uuid: UUID,
      number: 'І-12',
      status: 'shipped',
      status_text: 'відправлене',
      created_at: '2026-12-01T10:00:00Z',
      hold_until: null,
      total_cents: 138000,
      payment: 'iban_bank',
      prepay_details: 'UA21 3223 1300 0002 6007 2335 6600 1\nФОП Коваль',
      delivery: { method: 'np_warehouse', city_name: 'Малин', warehouse_name: 'Відділення №1' },
      ttn: '20450000000123',
      items: [{ name: 'Сукня', label: '98-104', quantity: 2, unit_price_cents: 69000 }],
    },
  },
  [`/api/pos/public/shop/evelin/live/${TOKEN}`]: {
    status: 200,
    body: {
      buyer: { name: 'Мама <Оля>' },
      items: [
        {
          claim_id: 11, product_id: 7, variant_id: 70, name: DRESS.name, label: '98', quantity: 2,
          price_cents: 69000, compare_at_cents: 89000, image_url: '/pos-uploads/dress.jpg', thumb_url: '/pos-uploads/dress.t.webp',
        },
      ],
      total_cents: 138000,
      live: false,
      hold_until: '2026-12-04T18:10:00.000Z',
      waitlist: [{ name: 'Кофта', label: '104', position: 2 }],
      orders: [],
    },
  },
  '/api/pos/public/shop/evelin/live-verify': { status: 200, body: { live: true } },
  // ПШ4-А: what an API that sorts and filters answers the «Evelin» pages.
  '/api/pos/public/shop/evelin/catalog?sort=new': { status: 200, body: listing([TICKED, DRESS], {}) },
  // Shelves ask for goods in stock; «Рекомендуємо» has twelve, so its «Усі 12 товарів» shows.
  '/api/pos/public/shop/evelin/catalog?sort=new&label=recommended&available=1': {
    status: 200,
    body: { ...listing(four(TICKED), { label: 'recommended', available: true }), total: 12, pages: 1 },
  },
  '/api/pos/public/shop/evelin/catalog?sort=new&label=hit&available=1': {
    status: 200,
    body: listing(four(TICKED).slice(0, 3), { label: 'hit', available: true }),
  },
  '/api/pos/public/shop/evelin/catalog?sort=new&sale=1&available=1': { status: 200, body: listing([], { sale: true, available: true }) },
  '/api/pos/public/shop/evelin/catalog?tag=2&sort=new&available=1': {
    status: 200,
    body: listing([DRESS, { ...DRESS, id: 10, name: 'Сукня «Весна»' }], { tag: [2], available: true }),
  },
  '/api/pos/public/shop/evelin/catalog?tag=1&sort=price_asc&size=74&available=1': {
    status: 200,
    body: listing([DRESS], { sort: 'price_asc', size: ['74'], tag: [1], available: true }),
  },
};


function four(product: ShopProduct): ShopProduct[] {
  return [0, 1, 2, 3].map((k) => ({ ...product, id: product.id * 10 + k }));
}

/** A catalogue answer with what the API understood and its facets (ПШ4-А). */
function listing(products: ShopProduct[], applied: Partial<CatalogApplied>) {
  return {
    products,
    page: 1,
    pages: 1,
    total: products.length,
    applied: { sort: 'new', size: [], price_min: null, price_max: null, tag: [], label: null, sale: false, available: false, ...applied },
    facets: {
      sizes: [
        { value: '68', label: '68', hint: '3–6 міс', count: 3 },
        { value: '74', label: '74', hint: '6–9 міс', count: 2 },
        { value: '80', label: '80', hint: '9–12 міс', count: 0 },
        { value: 'm', label: 'M', hint: null, count: 1 },
      ],
      price: { min: 120, max: 690 },
      labels: { new: 1, hit: 1, recommended: 4 },
      sale: 0,
    },
  };
}

/** A store with no template of its own: the fixtures' store on the base pages. */
function server() {
  const fake = fakeApi(ANSWERS);
  return buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, fake.fetchImpl), templates: NO_TEMPLATES });
}

const PAGES: Array<[string, string, number]> = [
  ['home', '/evelin/', 200],
  ['category', '/evelin/c/1', 200],
  ['search', '/evelin/search?q=%D1%81%D1%83%D0%BA%D0%BD%D1%8F', 200],
  ['product', '/evelin/p/7', 200],
  ['product-sold-out', '/evelin/p/8', 200],
  ['info', '/evelin/info', 200],
  ['cart', '/evelin/cart', 200],
  ['checkout', '/evelin/checkout', 200],
  ['order', `/evelin/order/${UUID}`, 200],
  ['live-cart', `/evelin/l/${TOKEN}`, 200],
  ['live-reserve', '/evelin/live', 200],
  ['missing-product', '/evelin/p/999', 404],
];

describe('the base template, page by page', () => {
  for (const [name, url, status] of PAGES) {
    it(`draws ${name} as it did`, async () => {
      const res = await server().inject({ url });
      expect(res.statusCode, url).toBe(status);
      // A fingerprint changes with every edit of the stylesheet; read back to the
      // plain name, the page must be the very one taken before ПШ1-А.
      const body = res.body.replace(/\/assets\/(shop)\.[0-9a-f]{8}\.(css|js)/g, '/assets/$1.$2');
      await expect(body).toMatchFileSnapshot(`__snapshots__/${name}.html`);
    });
  }
});

// «Evelin» as its buyers get it (track ПШ, ПШ-Д31): the store's
// own template from the real registry. Its files are fingerprinted too; read
// back to plain names. The shop here has every channel filled in, as the real
// one does — the template is about where the channels are and how a page says
// a broadcast is on. Every page carries the night theme's four things (the
// plan's §19): the script in its head, the moon in the header, the wordmark for
// a dark sky and the night's stylesheet — the same page by day and at night.
const WITH_CHANNELS: Shop = {
  ...SHOP,
  tiktok: 'evelin.kids',
  telegram: 'https://t.me/evelin_kids',
  viber: 'https://invite.viber.com/?g2=AQBexample',
};

/** The store on its own template: on air (the fixture's answer) or not. */
function ownServer(live: boolean, shop = WITH_CHANNELS) {
  const fake = fakeApi({
    ...ANSWERS,
    '/api/pos/public/shop/evelin': { status: 200, body: shop },
    '/api/pos/public/shop/evelin/live-verify': { status: 200, body: { live } },
  });
  return buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, fake.fetchImpl), now: () => Date.UTC(2026, 11, 25, 12) });
}

const OWN_PAGES: Array<[string, string, boolean]> = [
  ['home', '/evelin/', false],
  // A broadcast is on: what every page of the store then says.
  ['home-on-air', '/evelin/', true],
  ['product', '/evelin/p/7', false],
  // A category a buyer narrowed (ПШ4-А): the filter form, open, with what they chose.
  ['category-filtered', '/evelin/c/1?sort=price_asc&size=74&available=1', false],
  // Pages the base template draws, in this template's frame: the cart with its note about the broadcast's holds,
  // the checkout while a broadcast is on (a form keeps to itself), «Дякуємо» and «Мої резерви» with their last page.
  ['cart', '/evelin/cart', false],
  ['checkout-on-air', '/evelin/checkout', true],
  ['order', `/evelin/order/${UUID}`, false],
  ['live-reserve', '/evelin/live', false],
];

describe('the «Evelin» template, page by page', () => {
  for (const [name, path, live] of OWN_PAGES) {
    it(`draws ${name}`, async () => {
      const res = await ownServer(live).inject({ url: path });
      expect(res.statusCode).toBe(200);
      const body = res.body.replace(/(\/assets\/[^"' )]+)\.[0-9a-f]{8}\.([a-z0-9]+)/g, '$1.$2');
      await expect(body).toMatchFileSnapshot(`__snapshots__/evelin-${name}.html`);
    });
  }
});

describe('the populated storefront', () => {
  const shop: Shop = { ...WITH_CHANNELS, texts: { ...SHOP.texts, delivery: 'Нова Пошта або самовивіз.' }, storefront: {
    hero: { title: 'Одяг на щодень', intro: 'Оберіть розмір за зростом.' },
    announcement: 'У п’ятницю покажемо нові боді.', about: 'Ми допомагаємо підібрати одяг за зростом.',
    timezone: 'Europe/Kyiv', dispatch_days: [1, 3, 5],
    live: { room: 'demo_second', alternatives: ['demo_shop'], weekly: [{ day: 5, time: '18:30' }] },
  } };
  for (const [name, url] of [['home', '/'], ['on-air', '/'], ['product', '/p/7'], ['info', '/info']]) {
    it(name, async () => {
      const res = await ownServer(name === 'on-air', shop).inject({ url: '/evelin' + url });
      expect(res.statusCode).toBe(200);
      const body = res.body.replace(/(\/assets\/[^"' )]+)\.[0-9a-f]{8}\.([a-z0-9]+)/g, '$1.$2');
      await expect(body.replace(/^ +$/gm, '')).toMatchFileSnapshot(`__snapshots__/evelin-content-${name}.html`);
    });
  }
});
