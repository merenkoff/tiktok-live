// The seller and the public offer on a storefront (migration 158,
// TechDocs/POS_ONLINE_PAYMENT.md §18): said on every page's footer, on /info and
// on the offer's own page — and nothing at all while the owner filled in neither.

import { describe, expect, it } from 'vitest';
import { StorefrontApi } from '../src/api.js';
import { buildServer } from '../src/server.js';
import type { TemplateRegistry } from '../src/templates/types.js';
import type { Shop } from '../src/types.js';
import { NO_TEMPLATES, SHOP, fakeApi } from './fixtures.js';

const CONFIG = { apiBase: 'https://api.example.test', publicBase: 'https://shop.example.test', port: 0 };
const API = '/api/pos/public/shop/evelin';

const WITH: Shop = {
  ...SHOP,
  seller: { name: 'ФОП Коваль <Олена>', tax_id: '1234567890', address: null },
  offer: 'Редакція від 1 грудня.\n\n1. Загальні положення\n\nЦе <b>оферта</b>.\n\n2. Оплата\n\nКарткою.\nАбо готівкою.',
};

async function page(path: string, shop: Shop = WITH, templates?: TemplateRegistry) {
  const fake = fakeApi({
    [API]: { status: 200, body: shop },
    [`${API}/live-verify`]: { status: 200, body: { live: false } },
  });
  const server = buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, fake.fetchImpl), templates });
  const res = await server.inject({ method: 'GET', url: path });
  await server.close();
  return res;
}

for (const [who, templates] of [['the base pages', NO_TEMPLATES], ['«Evelin»', undefined]] as const) {
  describe(`the seller and the offer on ${who}`, () => {
    it('gives the offer a page of its own, with the seller under it', async () => {
      const res = await page('/evelin/offer', WITH, templates);
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain('<h1>Публічна оферта</h1>');
      expect(res.body).toContain('<h2>1. Загальні положення</h2>');
      expect(res.body).toContain('<h2>2. Оплата</h2>');
      expect(res.body).toContain('Карткою.<br>Або готівкою.');
      expect(res.body).toContain('РНОКПП: 1234567890');
      // What the owner typed is text, never markup.
      expect(res.body).not.toContain('<b>оферта</b>');
      expect(res.body).not.toContain('<Олена>');
      expect(res.body).not.toContain('noindex');
    });

    it('names both in the footer, on /info and before the order is confirmed', async () => {
      const info = (await page('/evelin/info', WITH, templates)).body;
      expect(info).toContain('id="seller"');
      expect(info).toContain('РНОКПП: 1234567890');
      const cart = (await page('/evelin/cart', WITH, templates)).body;
      const foot = cart.slice(cart.indexOf('<footer'));
      expect(foot).toContain('Продавець: ФОП Коваль');
      expect(foot).toContain('href="/evelin/offer"');
      // The number is one tap away, not on every page.
      expect(foot).not.toContain('1234567890');
      const checkout = (await page('/evelin/checkout', WITH, templates)).body;
      expect(checkout.indexOf('публічної оферти')).toBeGreaterThan(0);
      expect(checkout.indexOf('публічної оферти')).toBeLessThan(checkout.indexOf('data-submit'));
    });

    it('says nothing and has no such page while the owner filled in neither', async () => {
      expect((await page('/evelin/offer', SHOP, templates)).statusCode).toBe(404);
      for (const path of ['/evelin/info', '/evelin/checkout']) {
        const { body } = await page(path, SHOP, templates);
        expect(body).not.toMatch(/оферт|Продавець|LiqPay|plata by mono/i);
      }
    });
  });
}

describe('card payment on «Evelin»', () => {
  it('says the card is being connected until the storefront may offer it', async () => {
    const soon = (await page('/evelin/info')).body;
    expect(soon).toContain('Підключаємо <strong>plata by mono</strong> (оплата карткою, Apple Pay, Google Pay)');
    const on = (await page('/evelin/info', { ...WITH, payment_methods: ['cod_np', 'card_online'] as unknown as Shop['payment_methods'] })).body;
    expect(on).toContain('<strong>plata by mono</strong> (оплата карткою, Apple Pay, Google Pay)');
    expect(on).not.toMatch(/підключаємо/i);
    // The acquirer that refused the shop is named nowhere, and the brand book's «don'ts» are kept:
    // «monobank» would read as «only their cards».
    for (const body of [soon, on]) expect(body).not.toMatch(/liqpay|monobank/i);
  });
});

it('puts the offer in the sitemap only while there is one', async () => {
  const catalog = { [`${API}/catalog?page=1`]: { status: 200, body: { products: [], page: 1, pages: 1, total: 0 } } };
  for (const [shop, has] of [[WITH, true], [SHOP, false]] as const) {
    const fake = fakeApi({ [API]: { status: 200, body: shop }, ...catalog });
    const server = buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, fake.fetchImpl) });
    const xml = (await server.inject({ method: 'GET', url: '/evelin/sitemap.xml' })).body;
    await server.close();
    expect(xml.includes('/evelin/offer</loc>')).toBe(has);
  }
});
