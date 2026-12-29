// The storefront (ІМ4): pages read from the storefront API, every value
// escaped, the product's JSON-LD saying «є / немає» per size, the buyer's own
// pages kept out of search, a missing store a 404 that names nobody, a dead
// API a 503, and the order passed on to the API as the browser sent it.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { StorefrontApi } from '../src/api.js';
import { buildServer } from '../src/server.js';
import { DRESS, fakeApi, NO_TEMPLATES, SHOP } from './fixtures.js';

const CONFIG = { apiBase: 'https://api.example.test', publicBase: 'https://shop.example.test', port: 0 };

function app(overrides: Parameters<typeof fakeApi>[0] = {}) {
  const fake = fakeApi(overrides);
  const api = new StorefrontApi(CONFIG.apiBase, fake.fetchImpl);
  return { server: buildServer({ config: CONFIG, api, templates: NO_TEMPLATES }), calls: fake.calls };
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

  it('links the store\'s TikTok, Instagram, Telegram and Viber in the footer, and nothing the API did not build (ПШ1-Б)', async () => {
    const { server } = app({
      '/api/pos/public/shop/evelin': {
        status: 200,
        body: {
          ...SHOP,
          tiktok: 'evelin.kids',
          telegram: 'https://t.me/+AbCdEfGhIjKl',
          viber: 'https://invite.viber.com/?g2=AQBzZ1n2%2Bxyz',
        },
      },
    });
    const page = (await server.inject({ url: '/evelin/' })).body;
    const foot = page.slice(page.indexOf('<footer'));
    expect(foot).toContain('<a href="https://www.tiktok.com/@evelin.kids" rel="noopener">TikTok</a>');
    expect(foot).toContain('<a href="https://instagram.com/evelin.kids" rel="noopener">Instagram</a>');
    expect(foot).toContain('<a href="https://t.me/+AbCdEfGhIjKl" rel="noopener">Telegram</a>');
    expect(foot).toContain('<a href="https://invite.viber.com/?g2=AQBzZ1n2%2Bxyz" rel="noopener">Viber</a>');
    expect(foot.indexOf('TikTok')).toBeLessThan(foot.indexOf('Telegram'));

    // An address the API would never build — another host, another scheme — is no link at all.
    const { server: odd } = app({
      '/api/pos/public/shop/evelin': {
        status: 200,
        body: { ...SHOP, telegram: 'javascript:alert(1)', viber: 'https://evil.example/?g2=x' },
      },
    });
    const oddFoot = (await odd.inject({ url: '/evelin/' })).body.split('<footer')[1]!;
    expect(oddFoot).not.toContain('Telegram');
    expect(oddFoot).not.toContain('Viber');
    expect(oddFoot).not.toContain('javascript:');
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

describe('a store on its own domain (ІМ6)', () => {
  const DOMAIN = '/api/pos/public/shop-domain';
  const withDomain = (primary: string | null, extra: Parameters<typeof fakeApi>[0] = {}) =>
    app({
      [`${DOMAIN}/shop.example.ua`]: { status: 200, body: { code: 'evelin', host: 'shop.example.ua', primary_host: primary } },
      [`${DOMAIN}/www.shop.example.ua`]: { status: 200, body: { code: 'evelin', host: 'www.shop.example.ua', primary_host: primary } },
      '/api/pos/public/shop/evelin': { status: 200, body: { ...SHOP, domain: primary } },
      ...extra,
    });
  const on = (host: string, url: string, extra: Record<string, unknown> = {}) => ({ url, headers: { host }, ...extra });

  it('serves the store at the root of its primary domain, every link and the canonical there', async () => {
    const { server } = withDomain('shop.example.ua');
    const res = await server.inject(on('shop.example.ua', '/'));
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<link rel="canonical" href="https://shop.example.ua/">');
    expect(res.body).toContain('href="/c/1"');
    expect(res.body).toContain('data-root=""');
    expect(res.body).not.toContain('href="/evelin/');
    const product = await server.inject(on('shop.example.ua', '/p/7'));
    expect(product.statusCode).toBe(200);
    expect(product.body).toContain('<link rel="canonical" href="https://shop.example.ua/p/7">');
    // The assets are the same on every host.
    expect((await server.inject(on('shop.example.ua', '/assets/shop.css'))).statusCode).toBe(200);
  });

  it('sends the shared address and the store\'s other domains to the primary one, query and all', async () => {
    const { server } = withDomain('shop.example.ua');
    const shared = await server.inject({ url: '/evelin/p/7?ref=tt' });
    expect(shared.statusCode).toBe(302);
    expect(shared.headers.location).toBe('https://shop.example.ua/p/7?ref=tt');
    const www = await server.inject(on('www.shop.example.ua', '/c/1'));
    expect(www.statusCode).toBe(302);
    expect(www.headers.location).toBe('https://shop.example.ua/c/1');
  });

  it('lets a domain be tried before it is primary: it answers itself, canonical on the shared address', async () => {
    const { server } = withDomain(null);
    const res = await server.inject(on('shop.example.ua', '/p/7'));
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<link rel="canonical" href="https://shop.example.test/evelin/p/7">');
    expect(res.body).toContain('href="/cart"');
    expect((await server.inject({ url: '/evelin/p/7' })).statusCode).toBe(200);
  });

  it('passes the browser\'s calls on for the domain\'s store, never redirecting them', async () => {
    const { server, calls } = withDomain('shop.example.ua', {
      '/api/pos/public/shop/evelin/orders': { status: 201, body: { number: 'І-1' } },
    });
    const order = await server.inject(on('www.shop.example.ua', '/api/orders', { method: 'POST', payload: { a: 1 } }));
    expect(order.statusCode).toBe(201);
    expect(calls.find((c) => c.method === 'POST')!.url).toBe('/api/pos/public/shop/evelin/orders');
    const cart = await server.inject(on('shop.example.ua', '/api/cart?products=7'));
    expect(cart.json().products.map((p: { id: number }) => p.id)).toEqual([7]);
    // The shared address's calls keep working too, after the store moved.
    expect((await server.inject({ url: '/evelin/api/cart?products=7' })).statusCode).toBe(200);
  });

  it('gives a domain its own robots.txt and a sitemap at its canonical address', async () => {
    const { server } = withDomain('shop.example.ua');
    const robots = await server.inject(on('shop.example.ua', '/robots.txt'));
    expect(robots.body).toContain('Disallow: /cart\n');
    expect(robots.body).toContain('Sitemap: https://shop.example.ua/sitemap.xml');
    const sitemap = await server.inject(on('shop.example.ua', '/sitemap.xml'));
    expect(sitemap.statusCode).toBe(200);
    expect(sitemap.body).toContain('<loc>https://shop.example.ua/p/7</loc>');
    expect(sitemap.body).not.toContain('shop.example.test');
    // The shared robots.txt no longer names a store that lives on its own domain.
    await server.inject({ url: '/evelin/sitemap.xml' });
    expect((await server.inject({ url: '/robots.txt' })).body).not.toContain('evelin');
  });

  it('answers an unknown domain with a 404 that names nobody, asks once a minute, and a dead API with 503', async () => {
    const { server, calls } = app();
    const res = await server.inject(on('nobody.example.ua', '/'));
    expect(res.statusCode).toBe(404);
    expect(res.body).toContain('Магазин не знайдено');
    await server.inject(on('nobody.example.ua', '/p/7'));
    expect(calls.filter((c) => c.url === `${DOMAIN}/nobody.example.ua`)).toHaveLength(1);
    expect((await server.inject(on('nobody.example.ua', '/api/cart?products=7'))).statusCode).toBe(404);

    const dead = app({ [`${DOMAIN}/shop.example.ua`]: () => { throw new Error('ECONNREFUSED'); } });
    expect((await dead.server.inject(on('shop.example.ua', '/'))).statusCode).toBe(503);
  });

  it('keeps the internal prefix from being an address on the shared host', async () => {
    const { server, calls } = withDomain('shop.example.ua');
    const res = await server.inject({ url: '/_h/shop.example.ua/' });
    expect(res.statusCode).toBe(404);
    expect(calls.some((c) => c.url.includes('shop-domain'))).toBe(false);
  });
});

describe('which hosts serve every store by path', () => {
  it('is the public base, the named ones, Railway\'s own address and a developer\'s machine', async () => {
    const { readConfig, isSharedHost, hostOf } = await import('../src/config.js');
    const config = readConfig({ SHOP_PUBLIC_BASE: 'https://shop.example.test', SHOP_SHARED_HOSTS: ' Preview.Example.Test ,' });
    expect(isSharedHost(config, 'shop.example.test')).toBe(true);
    expect(isSharedHost(config, 'preview.example.test')).toBe(true);
    expect(isSharedHost(config, 'shop-production.up.railway.app')).toBe(true);
    expect(isSharedHost(config, hostOf('localhost:3010'))).toBe(true);
    expect(isSharedHost(config, hostOf('bad host'))).toBe(true);
    expect(isSharedHost(config, hostOf('Shop.Example.UA:443'))).toBe(false);
  });
});

describe('a category named by a number', () => {
  const ages = {
    ...SHOP,
    categories: [
      { id: 10, parent_id: null, name: 'Вік' },
      { id: 11, parent_id: 10, name: '0' },
      { id: 41, parent_id: 11, name: '3-6 міс' },
    ],
  };

  it('is said with its parent in the title, heading and breadcrumbs, a word stays as it is', async () => {
    const { server } = app({
      '/api/pos/public/shop/evelin': { status: 200, body: ages },
      '/api/pos/public/shop/evelin/catalog': { status: 200, body: { products: [DRESS], page: 1, pages: 1, total: 1 } },
    });
    const zero = (await server.inject({ url: '/evelin/c/11' })).body;
    expect(zero).toContain('<title>Вік: 0 — Evelin &lt;kids&gt;</title>');
    expect(zero).toContain('<h1>Вік: 0</h1>');
    expect(zero).toContain('<span>Вік: 0</span>');
    expect(zero).toContain('"name":"Вік: 0"');
    // The chips under it keep their own names; a name with letters stands alone.
    expect(zero).toContain('>3-6 міс</a>');
    const months = (await server.inject({ url: '/evelin/c/41' })).body;
    expect(months).toContain('<h1>3-6 міс</h1>');
    expect(months).toContain('>Вік: 0</a>');
  });
});

describe('a broadcast buyer\'s personal cart (ЕФ5)', () => {
  const TOKEN = 'Abc_def-0123456789xyzQRS';
  const CART = {
    buyer: { name: 'Мама <Оля>' },
    items: [
      {
        claim_id: 11, product_id: 7, variant_id: 70, name: DRESS.name, label: '98', quantity: 2,
        price_cents: 69000, compare_at_cents: 89000, image_url: '/pos-uploads/dress.jpg', thumb_url: '/pos-uploads/dress.t.webp',
      },
      {
        claim_id: 12, product_id: 9, variant_id: 90, name: 'Шапка', label: '', quantity: 1,
        price_cents: 25000, compare_at_cents: null, image_url: null, thumb_url: null,
      },
    ],
    total_cents: 163000,
    live: false,
    hold_until: '2026-12-04T18:10:00.000Z',
    waitlist: [{ name: 'Кофта', label: '104', position: 2 }],
    orders: [],
  };
  const cartAt = (body: unknown, status = 200) => ({ [`/api/pos/public/shop/evelin/live/${TOKEN}`]: { status, body } });

  it('draws what the buyer holds with the site\'s checkout, naming the holds it shows, kept out of search and caches', async () => {
    const { server } = app(cartAt(CART));
    const res = await server.inject({ url: `/evelin/l/${TOKEN}` });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const page = res.body;
    expect(page).toContain('<meta name="robots" content="noindex">');
    expect(page).not.toContain('rel="canonical"');
    expect(page).toContain('Вітаємо, Мама &lt;Оля&gt;!');
    expect(page).toContain(`data-live-token="${TOKEN}" data-claims="11,12"`);
    expect(page).toContain('<s class="muted">1\u202f780 ₴</s> 1\u202f380 ₴');
    expect(page).not.toContain('data-live-on');
    expect(page).toContain('https://api.example.test/pos-uploads/dress.t.webp');
    expect(page).toContain('<strong>1\u202f630 ₴</strong>');
    expect(page).toContain('Речі тримаємо за вами до 04.12, 20:10.');
    expect(page).toContain('ви 2-і в черзі');
    expect(page).toContain('name="delivery" value="np_warehouse"');
    expect(page).toContain('data-submit');
  });

  it('says so when nothing holds now, with the orders the buyer already placed', async () => {
    const { server } = app(cartAt({
      ...CART,
      items: [],
      total_cents: 0,
      waitlist: [],
      orders: [{ client_uuid: '0b3f2c2e-8f0b-4c55-9d7a-1a2b3c4d5e6f', number: 'І-12', status_text: 'нове', total_cents: 163000, created_at: '2026-12-04T16:00:00.000Z' }],
    }));
    const page = (await server.inject({ url: `/evelin/l/${TOKEN}` })).body;
    expect(page).toContain('усе вже оформлено');
    expect(page).toContain('href="/evelin/order/0b3f2c2e-8f0b-4c55-9d7a-1a2b3c4d5e6f"');
    expect(page).not.toContain('data-checkout');
  });

  it('says which holds end first while the broadcast is on, that more follow, and what the seller settles', async () => {
    const { server } = app(cartAt({
      ...CART,
      live: true,
      hold_until: '2026-12-04T18:10:00.000Z',
      more: true,
      other: [{ name: 'Сукня <архів>', label: '110' }],
    }));
    const page = (await server.inject({ url: `/evelin/l/${TOKEN}` })).body;
    expect(page).toContain('Частину речей тримаємо за вами до 04.12, 20:10, решту — поки йде ефір');
    expect(page).toContain('data-live-more');
    // A broadcast still on: the page picks up new holds by itself (ЕФ6).
    expect(page).toContain('data-live-on');
    expect(page).toContain('Тут перші 2 речей');
    expect(page).toContain('Оформить продавець');
    expect(page).toContain('Сукня &lt;архів&gt;');
    // Only the orderable holds are named for the order.
    expect(page).toContain(`data-live-token="${TOKEN}" data-claims="11,12"`);
  });

  it('tells a buyer whose holds the site cannot order that the seller settles them', async () => {
    const { server } = app(cartAt({ ...CART, items: [], total_cents: 0, waitlist: [], other: [{ name: 'Кофта', label: '' }] }));
    const page = (await server.inject({ url: `/evelin/l/${TOKEN}` })).body;
    expect(page).toContain('Замовити тут зараз нічого: речі нижче продавець оформить сам.');
    expect(page).toContain('Оформить продавець');
    expect(page).not.toContain('data-checkout');
  });

  it('tells a «лише після оплати» buyer nothing is held, and names what someone else took (ЕФ8)', async () => {
    const { server } = app(cartAt({ ...CART, first_paid: true, taken: [{ name: 'Шапка <зимова>', label: '52' }] }));
    const page = (await server.inject({ url: `/evelin/l/${TOKEN}` })).body;
    expect(page).toContain('data-live-first-paid');
    expect(page).toContain('Ці речі за вами не тримаємо');
    expect(page).not.toContain('Речі тримаємо за вами');
    expect(page).toContain('Уже забрали');
    expect(page).toContain('Шапка &lt;зимова&gt;');
    expect(page).toContain('data-checkout');
  });

  it('answers an unknown or malformed token with a 404 inside the store, the malformed one never asked', async () => {
    const { server, calls } = app();
    const unknown = await server.inject({ url: `/evelin/l/${TOKEN}` });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.body).toContain('Посилання не знайдено');
    expect((await server.inject({ url: '/evelin/l/short' })).statusCode).toBe(404);
    expect(calls.some((c) => c.url.includes('/live/short'))).toBe(false);
  });

  it('passes the order and «opened» on to the API for the token', async () => {
    const { server, calls } = app({
      [`/api/pos/public/shop/evelin/live/${TOKEN}/orders`]: { status: 409, body: { error: 'Ваш кошик змінився', code: 'stale_cart' } },
      // The fake cannot answer 204 with a body; any 2xx is «seen».
      [`/api/pos/public/shop/evelin/live/${TOKEN}/seen`]: { status: 200, body: {} },
    });
    const body = { client_uuid: '0b3f2c2e-8f0b-4c55-9d7a-1a2b3c4d5e6f', claim_ids: [11, 12], website: '' };
    const res = await server.inject({ method: 'POST', url: `/evelin/api/live/${TOKEN}/orders`, payload: body });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('stale_cart');
    expect(JSON.parse(calls.find((c) => c.method === 'POST')!.body!)).toEqual(body);
    const seen = await server.inject({ method: 'POST', url: `/evelin/api/live/${TOKEN}/seen` });
    expect(seen.statusCode).toBe(204);
    expect(calls.at(-1)!.url).toBe(`/api/pos/public/shop/evelin/live/${TOKEN}/seen`);
    expect((await server.inject({ method: 'POST', url: '/evelin/api/live/bad/orders', payload: body })).statusCode).toBe(404);
  });

  it('offers «Прибрати» on every line, asked once more and posted by a form of its own (ЕФ9)', async () => {
    const { server } = app(cartAt(CART));
    const page = (await server.inject({ url: `/evelin/l/${TOKEN}` })).body;
    expect(page).toContain('<summary>Прибрати</summary>');
    expect(page).toContain(`<form id="live-remove-11" method="post" action="/evelin/l/${TOKEN}/remove/11" data-live-remove-form hidden></form>`);
    expect(page).toContain('form="live-remove-11">Так, прибрати</button>');
    // Enter in a field presses the checkout's FIRST submit button: it must be the
    // order's, so nothing else in that form may submit it.
    const checkout = /<form class="checkout"[\s\S]*?<\/form>/.exec(page)![0];
    const own = (checkout.match(/<button type="submit"[^>]*>/g) ?? []).filter((b) => !b.includes(' form="'));
    expect(own).toEqual(['<button type="submit" class="btn big" data-submit>']);
    expect(page).toContain(`action="/evelin/l/${TOKEN}/remove/12"`);
  });

  it('removes a hold through the API and goes back to the cart, the form\'s fields never sent on', async () => {
    const { server, calls } = app({
      [`/api/pos/public/shop/evelin/live/${TOKEN}/claims/11/remove`]: { status: 200, body: CART },
      [`/api/pos/public/shop/evelin/live/${TOKEN}/claims/12/remove`]: { status: 409, body: { error: 'Ваш кошик змінився', code: 'stale_cart' } },
    });
    const form = { 'content-type': 'application/x-www-form-urlencoded' };
    const done = await server.inject({ method: 'POST', url: `/evelin/l/${TOKEN}/remove/11`, headers: form, payload: 'name=%D0%9E%D0%BB%D1%8F&phone=0671234567' });
    expect(done.statusCode).toBe(303);
    expect(done.headers.location).toBe(`/evelin/l/${TOKEN}`);
    const sent = calls.find((c) => c.url.endsWith('/claims/11/remove'))!;
    expect(sent.method).toBe('POST');
    expect(sent.body ?? '').not.toContain('0671234567');
    // A hold that already went: back to the cart as it is now.
    const stale = await server.inject({ method: 'POST', url: `/evelin/l/${TOKEN}/remove/12`, headers: form, payload: '' });
    expect(stale.statusCode).toBe(303);
    // A token or a claim that is no such thing is never asked.
    expect((await server.inject({ method: 'POST', url: `/evelin/l/short/remove/11`, headers: form, payload: '' })).statusCode).toBe(404);
    expect((await server.inject({ method: 'POST', url: `/evelin/l/${TOKEN}/remove/abc`, headers: form, payload: '' })).statusCode).toBe(404);
    expect(calls.filter((c) => c.url.includes('/remove')).length).toBe(2);
  });
});

// ЕФ10, Е18–Е20: a cart the shop made at the till — the buyer may name a
// nick, and without a phone is asked to follow the shop's channels.
describe('the cart made at the till', () => {
  const TOKEN = 'Till_cart-0123456789abcd';
  const TILL_CART = {
    buyer: { name: 'Оля', asks_handle: true, contact_known: false },
    items: [
      {
        claim_id: 21, product_id: 7, variant_id: 70, name: 'Сукня', label: '98', quantity: 1,
        price_cents: 60000, compare_at_cents: 69000, image_url: null, thumb_url: null,
      },
    ],
    total_cents: 60000,
    live: false,
    hold_until: '2026-12-30T16:00:00.000Z',
    waitlist: [],
    orders: [],
  };
  const cart = (body: unknown) => ({ [`/api/pos/public/shop/evelin/live/${TOKEN}`]: { status: 200, body } });
  const form = { 'content-type': 'application/x-www-form-urlencoded' };

  it('asks the nick in a form of its own and the channels where there is no phone', async () => {
    const page = (await app(cart(TILL_CART)).server.inject({ url: `/evelin/l/${TOKEN}` })).body;
    expect(page).toContain(`<form class="checkout box live-handle" method="post" action="/evelin/l/${TOKEN}/handle" data-live-handle>`);
    // Never inside the checkout: a nested form would be dropped by the browser.
    expect(page.indexOf('data-live-handle')).toBeGreaterThan(page.indexOf('</form>'));
    expect(page).toContain('data-live-follow');
    expect(page).toContain('href="https://instagram.com/evelin.kids"');
    expect(page).toContain('<s class="muted">690 ₴</s> 600 ₴');
  });

  // Review of #675: a cart opened by nick has a key for a day — the device must
  // not keep it in place of the buyer's own link; and «Зберегти нік» keeps what
  // was typed into the checkout, as «Прибрати» does.
  it('marks a cart opened by a day key, and the script keeps the buyer’s link and the typed form', async () => {
    const own = (await app(cart(TILL_CART)).server.inject({ url: `/evelin/l/${TOKEN}` })).body;
    expect(own).not.toContain('data-live-day-key');
    const day = (await app(cart({ ...TILL_CART, buyer: { ...TILL_CART.buyer, day_key: true } })).server.inject({ url: `/evelin/l/${TOKEN}` })).body;
    expect(day).toContain(`<div data-live data-live-token="${TOKEN}" data-live-day-key>`);
    const script = readFileSync(fileURLToPath(new URL('../public/shop.js', import.meta.url)), 'utf8');
    expect(script).toContain("if (!liveBox.hasAttribute('data-live-day-key')) write(LIVE_CART_KEY, liveToken);");
    expect(script).toContain("document.querySelectorAll('[data-live-remove-form], [data-live-handle]')");
  });

  it('draws neither for a buyer the shop knows, nor the channels for a shop without any', async () => {
    const known = (await app(cart({ ...TILL_CART, buyer: { name: 'Оля', asks_handle: false, contact_known: true } })).server.inject({ url: `/evelin/l/${TOKEN}` })).body;
    expect(known).not.toContain('data-live-handle');
    expect(known).not.toContain('data-live-follow');
    const bare = await app({
      '/api/pos/public/shop/evelin': { status: 200, body: { ...SHOP, instagram: null, telegram: null, viber: null } },
      ...cart(TILL_CART),
    }).server.inject({ url: `/evelin/l/${TOKEN}` });
    expect(bare.body).toContain('data-live-handle');
    expect(bare.body).not.toContain('data-live-follow');
  });

  it('passes the nick on and goes back to the cart, or says the refusal on the cart with what was typed', async () => {
    const saved = app({ ...cart(TILL_CART), [`/api/pos/public/shop/evelin/live/${TOKEN}/handle`]: { status: 200, body: { claimed_handle: 'mama_oli' } } });
    const done = await saved.server.inject({ method: 'POST', url: `/evelin/l/${TOKEN}/handle`, headers: form, payload: 'handle=%40mama_oli' });
    expect(done.statusCode).toBe(303);
    expect(done.headers.location).toBe(`/evelin/l/${TOKEN}?named=1`);
    expect(JSON.parse(saved.calls.find((c) => c.url.endsWith('/handle'))!.body!)).toEqual({ handle: '@mama_oli' });
    const back = await saved.server.inject({ url: `/evelin/l/${TOKEN}?named=1` });
    expect(back.body).toContain('data-live-handle-saved');
    const refused = app({
      ...cart(TILL_CART),
      [`/api/pos/public/shop/evelin/live/${TOKEN}/handle`]: { status: 400, body: { error: 'Нік у TikTok — латинські літери, цифри, крапка й підкреслення.', code: 'bad_handle' } },
    });
    const bad = await refused.server.inject({ method: 'POST', url: `/evelin/l/${TOKEN}/handle`, headers: form, payload: 'handle=%D0%BC%D0%B0%D0%BC%D0%B0' });
    expect(bad.statusCode).toBe(400);
    expect(bad.body).toContain('Нік у TikTok — латинські літери');
    expect(bad.body).toContain('value="мама"');
    expect((await refused.server.inject({ method: 'POST', url: '/evelin/l/short/handle', headers: form, payload: 'handle=x' })).statusCode).toBe(404);
  });
});

// ЕФ10, Е19: «Кошик за ніком» on the reserve page.
describe('the cart by nick', () => {
  const on = { '/api/pos/public/shop/evelin/live-verify': { status: 200, body: { live: false, codes: true, nick_cart: true } } };
  const form = { 'content-type': 'application/x-www-form-urlencoded' };
  const KEY = 'K'.repeat(24);

  it('offers the nick first where the owner switched it on, and no code form when the code is off', async () => {
    const page = (await app(on).server.inject({ url: '/evelin/live' })).body;
    expect(page).toContain('action="/evelin/live/nick" data-nick-form');
    expect(page).toContain('Або кодом у чаті ефіру');
    expect(page.indexOf('data-nick-form')).toBeLessThan(page.indexOf('data-reserve-off'));
    const nickOnly = (await app({ '/api/pos/public/shop/evelin/live-verify': { status: 200, body: { live: true, codes: false, nick_cart: true } } }).server.inject({ url: '/evelin/live' })).body;
    expect(nickOnly).toContain('data-nick-form');
    expect(nickOnly).not.toContain('data-reserve-form');
    expect(nickOnly).not.toContain('Або кодом');
    const older = (await app({ '/api/pos/public/shop/evelin/live-verify': { status: 200, body: { live: true } } }).server.inject({ url: '/evelin/live' })).body;
    expect(older).not.toContain('data-nick-form');
    expect(older).toContain('data-reserve-form');
  });

  it('opens the cart by its day’s key, and keeps what was typed when a phone is needed', async () => {
    const found = app({ ...on, '/api/pos/public/shop/evelin/live-cart-by-nick': { status: 200, body: { token: KEY, phone_needed: false } } });
    const go = await found.server.inject({ method: 'POST', url: '/evelin/live/nick', headers: form, payload: 'nick=%40mama_oli&phone=&website=' });
    expect(go.statusCode).toBe(303);
    expect(go.headers.location).toBe(`/evelin/l/${KEY}`);
    expect(JSON.parse(found.calls.find((c) => c.url.endsWith('/live-cart-by-nick'))!.body!)).toEqual({ nick: '@mama_oli', phone: '', website: '' });
    const locked = app({ ...on, '/api/pos/public/shop/evelin/live-cart-by-nick': { status: 200, body: { token: null, phone_needed: true } } });
    const ask = await locked.server.inject({ method: 'POST', url: '/evelin/live/nick', headers: form, payload: 'nick=mama_oli' });
    expect(ask.statusCode).toBe(200);
    expect(ask.body).toContain('За цим кошиком уже є номер телефону');
    expect(ask.body).toContain('value="mama_oli"');
    expect(ask.body).toContain('required autofocus');
    const other = await locked.server.inject({ method: 'POST', url: '/evelin/live/nick', headers: form, payload: 'nick=mama_oli&phone=0671112233' });
    expect(other.body).toContain('закріплено за іншим номером');
  });

  it('says «no cart» and the limits in the API’s words, and is no page where the owner left it off', async () => {
    const none = app({ ...on, '/api/pos/public/shop/evelin/live-cart-by-nick': { status: 404, body: { error: 'Кошика за цим ніком немає — напишіть нам.', code: 'no_cart' } } });
    const miss = await none.server.inject({ method: 'POST', url: '/evelin/live/nick', headers: form, payload: 'nick=nobody' });
    expect(miss.statusCode).toBe(200);
    expect(miss.body).toContain('Кошика за цим ніком немає');
    const busy = app({ ...on, '/api/pos/public/shop/evelin/live-cart-by-nick': { status: 429, body: { error: 'Забагато спроб для цього ніку — спробуйте за кілька хвилин.' } } });
    expect((await busy.server.inject({ method: 'POST', url: '/evelin/live/nick', headers: form, payload: 'nick=x' })).statusCode).toBe(429);
    const off = app({ '/api/pos/public/shop/evelin/live-verify': { status: 200, body: { live: true, codes: true, nick_cart: false } } });
    expect((await off.server.inject({ method: 'POST', url: '/evelin/live/nick', headers: form, payload: 'nick=x' })).statusCode).toBe(404);
    expect(off.calls.some((c) => c.url.endsWith('/live-cart-by-nick'))).toBe(false);
  });
});

// ЕФ6, path (а): «Мої резерви з ефіру» — the buyer's own code for the chat.
describe('broadcast reservations by code', () => {
  const SECRET = 'S'.repeat(24);
  const info = (live: boolean) => ({ '/api/pos/public/shop/evelin/live-verify': { status: 200, body: { live } } });

  it('draws the form while a broadcast is on, never indexed or cached', async () => {
    const { server } = app(info(true));
    const res = await server.inject({ url: '/evelin/live' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const page = res.body;
    expect(page).toContain('<h1>Мої резерви з ефіру</h1>');
    expect(page).toContain('<meta name="robots" content="noindex">');
    expect(page).not.toContain('rel="canonical"');
    expect(page).toContain('data-reserve-form');
    expect(page).toContain('name="handle"');
    expect(page).toContain('name="website"');
    expect(page).not.toContain('data-reserve-off');
  });

  it('says there is no broadcast now instead of the form, and is a 404 for a store without the module', async () => {
    const off = await app(info(false)).server.inject({ url: '/evelin/live' });
    expect(off.statusCode).toBe(200);
    expect(off.body).toContain('data-reserve-off');
    expect(off.body).not.toContain('data-reserve-form');
    const none = await app().server.inject({ url: '/evelin/live' });
    expect(none.statusCode).toBe(404);
    expect(none.body).toContain('Сторінку не знайдено');
  });

  it('neither denies a broadcast without codes nor offers a code nobody would read in it', async () => {
    const answer = (body: object) => ({ '/api/pos/public/shop/evelin/live-verify': { status: 200, body } });
    const page = (await app(answer({ live: false, on_air: true, codes: true, nick_cart: false })).server.inject({ url: '/evelin/live' })).body;
    expect(page).toContain('data-reserve-no-codes');
    expect(page).toContain('Зараз іде ефір без кодів');
    for (const gone of ['data-reserve-form', 'data-reserve-off', 'Зараз ефіру немає', 'Пишете в чаті ефіру код речі']) expect(page, gone).not.toContain(gone);
    // «Кошик за ніком» needs neither a code nor a broadcast: it stays.
    const nick = (await app(answer({ live: false, on_air: true, codes: true, nick_cart: true })).server.inject({ url: '/evelin/live' })).body;
    expect(nick).toContain('data-nick-form');
    expect(nick).toContain('data-reserve-no-codes');
    expect(nick).not.toContain('Або кодом у чаті ефіру');
    // With codes, the page is what it was.
    const codes = (await app(answer({ live: true, on_air: true, codes: true, nick_cart: false })).server.inject({ url: '/evelin/live' })).body;
    expect(codes).toBe((await app(info(true)).server.inject({ url: '/evelin/live' })).body);
  });

  it('has no reserve page where every way to the cart is off, broadcast or not', async () => {
    for (const on_air of [true, false]) {
      const { server } = app({ '/api/pos/public/shop/evelin/live-verify': { status: 200, body: { live: on_air, on_air, codes: false, nick_cart: false } } });
      expect((await server.inject({ url: '/evelin/live' })).statusCode).toBe(404);
    }
  });

  it('passes the form and the poll on to the API, and checks the secret before asking', async () => {
    const { server, calls } = app({
      ...info(true),
      '/api/pos/public/shop/evelin/live-verify': { status: 201, body: { secret: SECRET, code: '4821', expires_at: '2026-12-08T18:15:00.000Z' } },
      [`/api/pos/public/shop/evelin/live-verify/${SECRET}`]: { status: 200, body: { state: 'pending', code: '4821', mismatch: false, token: null } },
    });
    const body = { handle: '@mama_oli', phone: '0671234567', website: '' };
    const start = await server.inject({ method: 'POST', url: '/evelin/api/live-verify', payload: body });
    expect(start.statusCode).toBe(201);
    expect(start.json()).toMatchObject({ secret: SECRET, code: '4821' });
    expect(calls.at(-1)).toMatchObject({ url: '/api/pos/public/shop/evelin/live-verify', method: 'POST' });
    expect(JSON.parse(calls.at(-1)!.body!)).toEqual(body);
    const read = await server.inject({ url: `/evelin/api/live-verify/${SECRET}` });
    expect(read.statusCode).toBe(200);
    expect(read.headers['cache-control']).toBe('no-store');
    expect(read.json()).toMatchObject({ state: 'pending' });
    const before = calls.length;
    expect((await server.inject({ url: '/evelin/api/live-verify/short' })).statusCode).toBe(404);
    expect(calls.length).toBe(before);
  });

  it('passes the API\'s refusal on in its own words', async () => {
    const { server } = app({
      '/api/pos/public/shop/evelin/live-verify': { status: 409, body: { error: 'Зараз ефіру немає', code: 'not_live' } },
    });
    const res = await server.inject({ method: 'POST', url: '/evelin/api/live-verify', payload: { handle: 'a', phone: '1' } });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'not_live' });
  });
});
