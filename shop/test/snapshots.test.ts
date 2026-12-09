// Every page of the base template as HTML files (track ПШ, ПШ1-А): taken before
// the template mechanism went in, so a change that moves a byte of a store's page
// shows up here as a diff to read — not as a surprise on a buyer's phone.
//
// `npx vitest run test/snapshots.test.ts -u` rewrites them; a rewrite belongs in
// its own commit with the reason in its message. The base files' fingerprints
// (`assets.ts`) are read back to their plain names before comparing.

import { describe, expect, it } from 'vitest';
import { buildServer } from '../src/server.js';
import { StorefrontApi } from '../src/api.js';
import { DRESS, fakeApi } from './fixtures.js';

const CONFIG = { apiBase: 'https://api.example.test', publicBase: 'https://shop.example.test', port: 0 };
const UUID = '0b3f2c2e-8f0b-4c55-9d7a-1a2b3c4d5e6f';
const TOKEN = 'Abc_def-0123456789xyzQRS';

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
};

function server() {
  const fake = fakeApi(ANSWERS);
  return buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, fake.fetchImpl) });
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

// The looks of «Evelin Kids» being chosen between (track ПШ3), by `?look=`.
// Their files are fingerprinted too; read back to plain names.
const LOOK_PAGES: Array<[string, string]> = [
  ['home', '/evelin/'],
  ['product', '/evelin/p/7'],
];

describe('the «Evelin Kids» looks, page by page', () => {
  for (const look of ['atelier', 'kazka', 'studio', 'more']) {
    for (const [name, path] of LOOK_PAGES) {
      it(`draws ${look} ${name}`, async () => {
        const res = await server().inject({ url: `${path}?look=${look}` });
        expect(res.statusCode).toBe(200);
        const body = res.body.replace(/(\/assets\/[^"' )]+)\.[0-9a-f]{8}\.([a-z0-9]+)/g, '$1.$2');
        await expect(body).toMatchFileSnapshot(`__snapshots__/evelin-${look}-${name}.html`);
      });
    }
  }
});
