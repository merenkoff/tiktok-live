// The storefront (ІМ4): pages read from the storefront API, every value
// escaped, the product's JSON-LD saying «є / немає» per size, the buyer's own
// pages kept out of search, a missing store a 404 that names nobody, a dead
// API a 503, and the order passed on to the API as the browser sent it.

import { describe, expect, it } from 'vitest';
import { StorefrontApi } from '../src/api.js';
import { buildServer } from '../src/server.js';
import { DRESS, fakeApi, SHOP } from './fixtures.js';

const CONFIG = { apiBase: 'https://api.example.test', publicBase: 'https://shop.example.test', port: 0 };

function app(overrides: Parameters<typeof fakeApi>[0] = {}) {
  const fake = fakeApi(overrides);
  const api = new StorefrontApi(CONFIG.apiBase, fake.fetchImpl);
  return { server: buildServer({ config: CONFIG, api }), calls: fake.calls };
}

describe('storefront pages', () => {
  it('draws the home page from the API, escaped, with the store\'s categories and a canonical link', async () => {
    const { server } = app();
    const res = await server.inject({ url: '/evelin/' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.headers['content-security-policy']).toContain("script-src 'self'");
    const page = res.body;
    expect(page).toContain('<h1>Evelin &lt;kids&gt;</h1>');
    expect(page).not.toContain('<script>alert(1)</script>');
    expect(page).toContain('Сукня «Ромашка» &lt;script&gt;');
    expect(page).toContain('<link rel="canonical" href="https://shop.example.test/evelin/">');
    expect(page).toContain('href="/evelin/c/1"');
    expect(page).toContain('https://api.example.test/pos-uploads/dress.t.webp');
    // The markdown shows on the card; the sold-out card says so.
    expect(page).toContain('<s class="old">890 ₴</s>');
    expect(page).toContain('немає в наявності');
  });

  it('redirects the bare store address and answers an unknown store with a 404 that names nobody', async () => {
    const { server, calls } = app();
    expect((await server.inject({ url: '/evelin' })).headers.location).toBe('/evelin/');
    const missing = await server.inject({ url: '/nobody/' });
    expect(missing.statusCode).toBe(404);
    expect(missing.body).toContain('Магазин не знайдено');
    // A malformed code never reaches the API.
    expect((await server.inject({ url: '/..%2Fsecret/' })).statusCode).toBe(404);
    expect(calls.some((c) => c.url.includes('secret'))).toBe(false);
  });

  it('says the store is unavailable, not missing, when the API does not answer', async () => {
    const { server } = app({ '/api/pos/public/shop/evelin': () => { throw new Error('ECONNREFUSED'); } });
    const res = await server.inject({ url: '/evelin/' });
    expect(res.statusCode).toBe(503);
    expect(res.body).toContain('тимчасово недоступний');
  });

  it('draws a product with its sizes, the ladder\'s hint, «немає» greyed and JSON-LD offers per size', async () => {
    const { server } = app();
    const res = await server.inject({ url: '/evelin/p/7' });
    expect(res.statusCode).toBe(200);
    const page = res.body;
    expect(page).toContain('<small>2–4 роки</small>');
    expect(page).toMatch(/value="71"[^>]*disabled/);
    expect(page).toContain('href="/evelin/c/2"');
    const ld = [...page.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
    const product = ld.find((x) => x['@type'] === 'Product');
    expect(product.offers.map((o: { availability: string }) => o.availability)).toEqual([
      'https://schema.org/InStock',
      'https://schema.org/OutOfStock',
    ]);
    expect(product.offers[0]).toMatchObject({ price: '690.00', priceCurrency: 'UAH', sku: '70' });
    // A `</script>` in a name cannot close the JSON-LD block.
    expect(page).not.toMatch(/<script type="application\/ld\+json">[^<]*<\/script>alert/);
    expect(JSON.stringify(product)).toContain(DRESS.name);
    const crumbs = ld.find((x) => x['@type'] === 'BreadcrumbList');
    expect(crumbs.itemListElement.map((i: { name: string }) => i.name)).toEqual([SHOP.name, 'Дівчаткам', 'Сукні', DRESS.name]);
    expect(page).toContain('<meta property="og:image" content="https://api.example.test/pos-uploads/dress.jpg">');
  });

  it('answers a product or a category the store does not have with a 404 inside the store', async () => {
    const { server } = app();
    const product = await server.inject({ url: '/evelin/p/999' });
    expect(product.statusCode).toBe(404);
    expect(product.body).toContain('Товар не знайдено');
    expect(product.body).toContain('Evelin &lt;kids&gt;');
    expect((await server.inject({ url: '/evelin/c/555' })).statusCode).toBe(404);
  });

  it('asks the API for a category with its id, and draws its subcategories', async () => {
    const { server, calls } = app({
      '/api/pos/public/shop/evelin/catalog?tag=1': { status: 200, body: { products: [DRESS], page: 1, pages: 1, total: 1 } },
    });
    const res = await server.inject({ url: '/evelin/c/1' });
    expect(res.statusCode).toBe(200);
    expect(calls.some((c) => c.url === '/api/pos/public/shop/evelin/catalog?tag=1')).toBe(true);
    expect(res.body).toContain('<h1>Дівчаткам</h1>');
    expect(res.body).toContain('href="/evelin/c/2"');
  });

  it('keeps the buyer\'s own pages out of search and never caches them', async () => {
    const { server } = app();
    for (const url of ['/evelin/cart', '/evelin/checkout', '/evelin/search?q=%D1%81%D1%83%D0%BA']) {
      const res = await server.inject({ url });
      expect(res.statusCode, url).toBe(200);
      expect(res.body, url).toContain('<meta name="robots" content="noindex">');
      expect(res.headers['cache-control'], url).toBe('no-store');
    }
    const checkout = (await server.inject({ url: '/evelin/checkout' })).body;
    expect(checkout).toContain('value="np_postomat"');
    expect(checkout).toContain('Неоплачене замовлення тримаємо за вами 24 год');
    expect(checkout).toContain('name="website"');
    const robots = await server.inject({ url: '/robots.txt' });
    expect(robots.body).toContain('Disallow: /*/checkout');
  });

  it('ties payment on receipt to the delivery: by post «накладений платіж», at a pickup «в магазині» (Д21)', async () => {
    const both = app({
      '/api/pos/public/shop/evelin': { status: 200, body: { ...SHOP, payment_methods: ['cod_np', 'pay_on_pickup', 'iban_bank'] } },
    });
    const checkout = (await both.server.inject({ url: '/evelin/checkout' })).body;
    expect(checkout).toMatch(/<label class="radio" data-only="post"><input type="radio" name="payment" value="cod_np"/);
    expect(checkout).toMatch(/<label class="radio" data-only="pickup"><input type="radio" name="payment" value="pay_on_pickup"/);
    expect(checkout).toContain('Оплата при отриманні в магазині');
    expect(checkout).not.toContain('data-pickup-words');

    // A store without the fourth method keeps one option, re-worded at a pickup.
    const legacy = (await app().server.inject({ url: '/evelin/checkout' })).body;
    expect(legacy).toContain('data-pickup-words="Оплата при отриманні в магазині"');
    expect(legacy).not.toContain('data-only=');
  });

  it('shows the buyer\'s order with the prepayment details and the TTN', async () => {
    const uuid = '0b3f2c2e-8f0b-4c55-9d7a-1a2b3c4d5e6f';
    const { server } = app({
      [`/api/pos/public/shop/evelin/orders/${uuid}`]: {
        status: 200,
        body: {
          client_uuid: uuid,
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
    });
    const res = await server.inject({ url: `/evelin/order/${uuid}` });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Дякуємо! Замовлення І-12');
    expect(res.body).toContain('UA21 3223 1300 0002 6007 2335 6600 1<br>ФОП Коваль');
    expect(res.body).toContain('20450000000123');
    expect(res.body).toContain('1 380 ₴');
    expect((await server.inject({ url: '/evelin/order/not-a-uuid' })).statusCode).toBe(404);
  });

  it('lists the store\'s pages in its sitemap by the address buyers see', async () => {
    const { server } = app();
    const res = await server.inject({ url: '/evelin/sitemap.xml' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<loc>https://shop.example.test/evelin/p/7</loc>');
    expect(res.body).toContain('<loc>https://shop.example.test/evelin/c/2</loc>');
  });

  it('builds a sitemap once an hour, not on every request, and names it in robots.txt', async () => {
    const { server, calls } = app();
    expect((await server.inject({ url: '/robots.txt' })).body).not.toContain('Sitemap:');
    await server.inject({ url: '/evelin/sitemap.xml' });
    const reads = calls.filter((c) => c.url.includes('/catalog')).length;
    expect(reads).toBeGreaterThan(0);
    await server.inject({ url: '/evelin/sitemap.xml' });
    expect(calls.filter((c) => c.url.includes('/catalog')).length).toBe(reads);
    expect((await server.inject({ url: '/robots.txt' })).body).toContain(
      'Sitemap: https://shop.example.test/evelin/sitemap.xml'
    );
  });

  it('never takes a path the server uses itself for a store code', async () => {
    const { server, calls } = app();
    for (const url of ['/assets/', '/healthz/', '/api/', '/assets/cart', '/healthz/p/1']) {
      expect((await server.inject({ url })).statusCode, url).toBe(404);
    }
    expect((await server.inject({ url: '/healthz' })).json()).toEqual({ ok: true });
    expect(calls.some((c) => /shop\/(assets|healthz|api)\b/.test(c.url))).toBe(false);
  });

  it('serves the store\'s theme as a stylesheet and the default to anyone else', async () => {
    const { server } = app();
    expect((await server.inject({ url: '/assets/theme/evelin.css' })).body).toContain('--accent:#b5677d');
    expect((await server.inject({ url: '/assets/theme/other.css' })).body).toContain('--accent:#1a73e8');
    expect((await server.inject({ url: '/assets/shop.js' })).headers['content-type']).toContain('javascript');
    expect((await server.inject({ url: '/assets/../package.json' })).statusCode).toBe(404);
  });
});

describe('what the browser asks through the storefront', () => {
  it('passes an order on to the API as sent, with the API\'s own answer and status', async () => {
    const { server, calls } = app({
      '/api/pos/public/shop/evelin/orders': { status: 409, body: { error: 'Сукня «Ромашка» · 110 — немає в наявності', code: 'out_of_stock' } },
    });
    const body = { client_uuid: '0b3f2c2e-8f0b-4c55-9d7a-1a2b3c4d5e6f', items: [{ variant_id: 71, quantity: 1 }], website: '' };
    const res = await server.inject({ method: 'POST', url: '/evelin/api/orders', payload: body });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('out_of_stock');
    const sent = calls.find((c) => c.method === 'POST')!;
    expect(sent.url).toBe('/api/pos/public/shop/evelin/orders');
    expect(JSON.parse(sent.body!)).toEqual(body);
  });

  it('answers 503 in words when the API is gone, so the page keeps the same order key', async () => {
    const { server } = app({ '/api/pos/public/shop/evelin/orders': () => { throw new Error('timeout'); } });
    const res = await server.inject({ method: 'POST', url: '/evelin/api/orders', payload: {} });
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toMatch(/Спробуйте ще раз/);
  });

  it('reads the cart\'s products fresh and names those gone from the site', async () => {
    const { server } = app();
    const res = await server.inject({ url: '/evelin/api/cart?products=7,999,7,x' });
    expect(res.statusCode).toBe(200);
    expect(res.json().products.map((p: { id: number }) => p.id)).toEqual([7]);
    expect(res.json().missing).toEqual([999]);
  });

  it('passes Nova Poshta\'s address book through, query and all', async () => {
    const { server, calls } = app({
      '/api/pos/public/shop/evelin/np/cities': { status: 200, body: { cities: [{ ref: 'r', name: 'Малин', warehouses: 3 }] } },
    });
    const res = await server.inject({ url: '/evelin/api/np/cities?q=%D0%9C%D0%B0%D0%BB' });
    expect(res.json().cities[0].name).toBe('Малин');
    expect(calls.at(-1)!.url).toBe('/api/pos/public/shop/evelin/np/cities?q=%D0%9C%D0%B0%D0%BB');
  });
});
