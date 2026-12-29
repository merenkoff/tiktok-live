// «Evelin Kids» as its buyers get it (track ПШ): the store's own template —
// the look «Казкова шафа» in the variant the owner chose, «Книжка-казка» —
// drawn for everyone by the real registry, with no preview link (ПШ-Д31).
// Held here: that it IS every buyer's page (indexable,
// cached as a public page, no cookie), that the looks which were on offer are
// gone, the two things the owner asked to put in plain sight — where the
// shop's channels are, and that a broadcast is on — and the night theme every
// page carries for the buyer's device to switch on (the plan's §19).

import { describe, expect, it } from 'vitest';
import { StorefrontApi } from '../src/api.js';
import { buildServer } from '../src/server.js';
import { zoneWords } from '../src/templates/evelin/content.js';
import { EVELIN } from '../src/templates/evelin/template.js';
import { BASE_TEMPLATE, REGISTRY, templateFor } from '../src/templates/index.js';
import type { TemplateRegistry } from '../src/templates/types.js';
import type { Shop } from '../src/types.js';
import { DRESS, NO_TEMPLATES, SHOP, fakeApi } from './fixtures.js';

const CONFIG = { apiBase: 'https://api.example.test', publicBase: 'https://shop.example.test', port: 0 };
const API = '/api/pos/public/shop/evelin';
const UUID = '0b3f2c2e-8f0b-4c55-9d7a-1a2b3c4d5e6f';
const TOKEN = 'Abc_def-0123456789xyzQRS';
const TELEGRAM = 'https://t.me/evelin_kids';
const VIBER = 'https://invite.viber.com/?g2=AQBexample';
/** The broadcast's own room in TikTok — where «Дивитися» leads while one is on. */
const ROOM = 'https://www.tiktok.com/@evelin.kids/live';

const WITH_CHANNELS: Shop = { ...SHOP, tiktok: 'evelin.kids', telegram: TELEGRAM, viber: VIBER };
const NO_CHANNELS: Shop = { ...SHOP, tiktok: null, instagram: null, facebook: null, telegram: null, viber: null };

const ORDER = {
  client_uuid: UUID,
  number: 'І-12',
  status: 'new',
  status_text: 'нове',
  created_at: '2026-12-01T10:00:00Z',
  hold_until: null,
  total_cents: 69000,
  payment: 'cod_np',
  prepay_details: null,
  delivery: { method: 'np_warehouse', city_name: 'Малин', warehouse_name: 'Відділення №1' },
  ttn: null,
  items: [{ name: 'Сукня', label: '98-104', quantity: 1, unit_price_cents: 69000 }],
};

/** A broadcast buyer's cart (ЕФ5): one thing held, one in the queue. */
const LIVE_CART = {
  buyer: { name: 'Оля' },
  items: [{ claim_id: 11, product_id: 7, variant_id: 70, name: 'Сукня', label: '98', quantity: 1, price_cents: 69000, compare_at_cents: null, image_url: null, thumb_url: null }],
  total_cents: 69000,
  live: false,
  hold_until: '2026-12-04T18:10:00.000Z',
  waitlist: [{ name: 'Кофта', label: '104', position: 2 }],
  orders: [],
};

/**
 * The store as its buyers get it: a broadcast on, off, or a shop that keeps no
 * reservations at all (`null`). `templates` is left to the real registry unless
 * a test names one.
 */
function app(live: boolean | null, shop: Shop = WITH_CHANNELS, templates?: TemplateRegistry) {
  const fake = fakeApi({
    [API]: { status: 200, body: shop },
    [`${API}/catalog?tag=1&sort=new`]: { status: 200, body: { products: [], page: 1, pages: 1, total: 0 } },
    [`${API}/catalog?page=2&sort=new`]: { status: 200, body: { products: [DRESS], page: 2, pages: 2, total: 49 } },
    [`${API}/orders/${UUID}`]: { status: 200, body: ORDER },
    [`${API}/live/${TOKEN}`]: { status: 200, body: LIVE_CART },
    ...(live === null ? {} : { [`${API}/live-verify`]: { status: 200, body: { live } } }),
  });
  return buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, fake.fetchImpl), templates });
}

const PAGES = ['/evelin/', '/evelin/c/1', '/evelin/p/7', '/evelin/search', '/evelin/info', '/evelin/cart', `/evelin/order/${UUID}`, '/evelin/live'];
const page = async (server: ReturnType<typeof app>, url: string) => (await server.inject({ url })).body;
const BOOK = /<body class="ev ev-kazka ev-v-knyzhka /;

describe('the store draws with its own template', () => {
  it('is registered for every buyer, and once more as the owner’s service view', () => {
    expect(REGISTRY.byStore).toEqual({ evelin: EVELIN });
    // The one look is the store's own template once more. The night theme was a look of its own (`nich`) while only
    // the owner saw it; since buyers got it there is one template, and that look is gone with the others.
    expect(REGISTRY.looks).toEqual({ evelin: { knyzhka: EVELIN } });
    expect(templateFor(REGISTRY, 'evelin')).toBe(EVELIN);
    expect(templateFor(REGISTRY, 'another-store')).toBe(BASE_TEMPLATE);
    expect(EVELIN.id).toBe('evelin');
  });

  it('for a buyer with no link and no cookie: a public page a search engine may index', async () => {
    const server = app(false);
    const home = await server.inject({ url: '/evelin/' });
    expect(home.statusCode).toBe(200);
    expect(home.body).toMatch(BOOK);
    expect(home.body).toContain('<link rel="canonical" href="https://shop.example.test/evelin/">');
    expect(home.body).not.toContain('noindex');
    expect(home.body).not.toContain('look-bar');
    expect(home.body).toContain('<title>Evelin &lt;kids&gt; — магазин дитячого одягу</title>');
    expect(home.body).toContain('<script type="application/ld+json">');
    expect(home.headers['cache-control']).toBe('public, max-age=15');
    expect(home.headers['set-cookie']).toBeUndefined();

    const product = await server.inject({ url: '/evelin/p/7' });
    expect(product.body).toMatch(BOOK);
    expect(product.body).toContain('<link rel="canonical" href="https://shop.example.test/evelin/p/7">');
    expect(product.body).toContain('<meta property="og:image" content="https://api.example.test/pos-uploads/dress.jpg">');
    expect(product.headers['cache-control']).toBe('public, max-age=15');

    const category = await server.inject({ url: '/evelin/c/1' });
    expect(category.body).toContain('<link rel="canonical" href="https://shop.example.test/evelin/c/1">');
    expect((await server.inject({ url: '/evelin/info' })).headers['cache-control']).toBe('public, max-age=60');

    // The buyer's own pages stay out of search and out of every cache, as on the base template.
    for (const url of ['/evelin/cart', '/evelin/checkout', '/evelin/search', `/evelin/order/${UUID}`, `/evelin/l/${TOKEN}`, '/evelin/live']) {
      const res = await server.inject({ url });
      expect(res.statusCode, url).toBe(200);
      expect(res.body, url).toMatch(BOOK);
      expect(res.body, url).toContain('<meta name="robots" content="noindex">');
      expect(res.body, url).not.toContain('rel="canonical"');
      expect(res.headers['cache-control'], url).toBe('no-store');
    }
  });

  it('answers the links of the looks that were on offer as the store itself: no strip, no cookie, no state of its own', async () => {
    const server = app(false);
    for (const gone of ['kazka', 'lihtaryk', 'atelier', 'studio', 'more', 'nich']) {
      const res = await server.inject({ url: `/evelin/?look=${gone}&demo=live`, headers: { cookie: `shop_look=${gone}; shop_demo=live` } });
      expect(res.statusCode, gone).toBe(200);
      expect(res.body, gone).toMatch(BOOK);
      expect(res.body, gone).not.toContain('look-bar');
      // The API says no broadcast is on, and no address or cookie can say otherwise to a buyer.
      expect(res.body, gone).not.toContain('ev-on-air');
      expect(res.body, gone).toContain('<link rel="canonical" href="https://shop.example.test/evelin/">');
      expect(res.headers['set-cookie'], gone).toBeUndefined();
      expect(res.headers['cache-control'], gone).toBe('public, max-age=15');
    }
  });

  it('leaves every other store on the base pages', async () => {
    const fake = fakeApi({ '/api/pos/public/shop/other': { status: 200, body: { ...SHOP, code: 'other', name: 'Other shop' } } });
    const server = buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, fake.fetchImpl) });
    const res = await server.inject({ url: '/other/cart' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<body data-store="other" data-root="/other">');
    expect(res.body).toContain('/assets/theme/other.css');
    expect(res.body).not.toContain('/assets/t/evelin/');
    // And never asks whether that store is on air: only a template's frame does.
    expect(fake.calls.map((c) => c.url)).not.toContain('/api/pos/public/shop/other/live-verify');
  });

  it('draws the pages it has none of its own for as the base ones, in its frame', async () => {
    const main = (body: string) => /<main[^>]*>\n([\s\S]*?)<\/main>/.exec(body)?.[1] ?? '';
    const own = app(null);
    const base = app(null, WITH_CHANNELS, NO_TEMPLATES);
    const urls = ['/evelin/cart', '/evelin/checkout', '/evelin/info', `/evelin/order/${UUID}`, `/evelin/l/${TOKEN}`];
    for (const url of urls) {
      const mine = await own.inject({ url });
      const theirs = await base.inject({ url });
      expect(mine.statusCode, url).toBe(theirs.statusCode);
      expect(mine.headers['cache-control'], url).toBe(theirs.headers['cache-control']);
      expect(main(theirs.body).length, url).toBeGreaterThan(20);
      expect(main(mine.body), url).toBe(main(theirs.body));
      expect(mine.body, url).toMatch(BOOK);
    }
    // Where the shop keeps reservations, two of them get the template's own end — after the base page, never instead of it.
    const keeps = app(false);
    for (const [url, end] of [['/evelin/cart', '<aside class="ev-note ev-note-lyasse">'], ['/evelin/live', '<section class="ev-section ev-steps">']] as const) {
      const mine = main((await keeps.inject({ url })).body);
      const theirs = main((await app(false, WITH_CHANNELS, NO_TEMPLATES).inject({ url })).body);
      expect(mine.startsWith(theirs), url).toBe(true);
      expect(mine.slice(theirs.length), url).toContain(end);
    }
  });

  it('keeps a service view for the owner: the same pages out of search, «as during a broadcast» one tap away', async () => {
    const server = app(false);
    const opened = await server.inject({ url: '/evelin/p/7?look=knyzhka' });
    expect(opened.body).toMatch(BOOK);
    expect(opened.body).toContain('<span>Перегляд «Книжка-казка» — бачите лише ви.</span>');
    expect(opened.body).toContain('<a href="?demo=live">Показати, як під час ефіру</a>');
    expect(opened.body).toContain('<a href="?look=off">Повернутися до сайту</a>');
    expect(opened.body).toContain('<meta name="robots" content="noindex">');
    expect(opened.body).not.toContain('rel="canonical"');
    expect(opened.headers['cache-control']).toBe('private, no-store');
    expect(String(opened.headers['set-cookie'])).toContain('shop_look=knyzhka');
    // The API says no broadcast is on, and the view says the same until asked.
    expect(opened.body).not.toContain('ev-on-air');
    // It is the store's page in everything else, the moon included.
    expect(opened.body.match(/data-theme-toggle/g)).toHaveLength(1);

    // Asked: every page is drawn as it is while a broadcast is on, and the strip offers the way back.
    const shown = await server.inject({ url: '/evelin/p/7?look=knyzhka&demo=live' });
    expect(shown.body).toMatch(/<body class="ev [^"]*\bev-on-air\b/);
    expect(shown.body).toContain(`href="${ROOM}"`);
    expect(shown.body).toContain('<a href="?demo=off">Показати без ефіру</a>');
    const kept = { cookie: 'shop_look=knyzhka; shop_demo=live' };
    for (const url of ['/evelin/', '/evelin/cart', '/evelin/checkout', '/evelin/live']) {
      const res = await server.inject({ url, headers: kept });
      expect(res.body, url).toMatch(/<body class="ev [^"]*\bev-on-air\b/);
      expect(res.body, url).toContain('look-bar ev-preview');
      expect(res.headers['cache-control'], url).toBe('private, no-store');
    }

    // «Повернутися до сайту» ends it: the buyer's page again, and both cookies dropped.
    const left = await server.inject({ url: '/evelin/?look=off', headers: kept });
    expect(left.body).not.toContain('look-bar');
    expect(left.body).not.toContain('ev-on-air');
    expect(String(left.headers['set-cookie'])).toContain('shop_look=;');
    expect(String(left.headers['set-cookie'])).toContain('shop_demo=;');

    // Without the look, «as during a broadcast» cannot be asked for: a buyer's page says only what is.
    const buyer = await server.inject({ url: '/evelin/?demo=live', headers: { cookie: 'shop_demo=live' } });
    expect(buyer.body).not.toContain('ev-on-air');
    expect(buyer.body).not.toContain('look-bar');
    expect(buyer.headers['cache-control']).toBe('public, max-age=15');
  });
});

// The night theme (the plan's §19) is part of the store's template: every page carries a script in the head that
// decides «day or night» on the buyer's device, a moon in the header and the wordmark for a dark sky. The server says
// nothing about the hour — the page is one for everybody and lies in a shared cache.
describe('the night theme, on every page of the store', () => {
  const EVERY_PAGE = [...PAGES, '/evelin/checkout', `/evelin/l/${TOKEN}`, '/evelin/nothing-here'];

  it('gives every buyer the four things of it — the script, the moon, the second wordmark, the stylesheet — and no word about the hour', async () => {
    for (const live of [false, true]) {
      const server = app(live);
      for (const url of EVERY_PAGE) {
        const res = await server.inject({ url });
        const body = res.body;
        expect(body, url).toMatch(BOOK);
        // Two scripts: the theme's, which may not wait, and the shop's own, deferred; the product page has one of its own.
        expect(body.match(/<script src=/g), url).toHaveLength(url.includes('/p/') ? 3 : 2);
        expect(body.match(/<script src="\/assets\/t\/evelin\/theme\.[0-9a-f]{8}\.js"><\/script>/g), url).toHaveLength(1);
        expect(body.match(/<link rel="stylesheet" href="\/assets\/t\/evelin\/kazka-nich\.[0-9a-f]{8}\.css">/g), url).toHaveLength(1);
        expect(body.match(/data-theme-toggle/g), url).toHaveLength(1);
        expect(body.match(/class="ev-wm-night"/g), url).toHaveLength(2);
        // No page is drawn «night» by the server: the class is the device's to set, so one page serves every hour.
        expect(body, url).toContain('<html lang="uk">');
        expect(body, url).not.toContain('ev-night');
        // And it stays a buyer's page: no cookie, nothing private about its cache.
        expect(res.headers['set-cookie'], url).toBeUndefined();
        expect(String(res.headers['cache-control']), url).not.toContain('private');
      }
    }
  });

  it('decides the theme before anything is painted: the script stands in the head, before every stylesheet, and is not deferred', async () => {
    const server = app(false);
    const res = await server.inject({ url: '/evelin/' });
    const body = res.body;
    const head = body.slice(0, body.indexOf('</head>'));
    const script = /<script src="(\/assets\/t\/evelin\/theme\.[0-9a-f]{8}\.js)"><\/script>/.exec(head);
    expect(script, 'the script is in the head, with no defer and no async').not.toBeNull();
    expect(body.match(/theme\.[0-9a-f]{8}\.js/g)).toHaveLength(1);
    expect(head.indexOf(script![0])).toBeLessThan(head.indexOf('<link rel="stylesheet"'));
    // The colour of the browser's bar is there for the script to change.
    expect(head.indexOf('<meta name="theme-color" content="#F7EFE3">')).toBeLessThan(head.indexOf(script![0]));
    expect(head.indexOf('<meta name="theme-color"')).toBeGreaterThan(-1);
    // The night's stylesheet is the last one.
    const sheets = [...head.matchAll(/<link rel="stylesheet" href="\/assets\/([^"]+?)\.[0-9a-f]{8}\.css">/g)].map((m) => m[1]);
    expect(sheets).toEqual(['shop', 't/evelin/evelin', 't/evelin/kazka', 't/evelin/kazka-knyzhka', 't/evelin/kazka-nich']);
    // Both are the store's own files, kept for a year; the policy stays «own scripts only».
    expect(String(res.headers['content-security-policy'])).toContain("script-src 'self';");
    const file = await server.inject({ url: script![1]! });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('text/javascript; charset=utf-8');
    expect(file.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(file.body).toContain("var NIGHT = 'ev-night';");
  });

  it('has the moon beside the menu, hidden until the script shows it, and the wordmark for a dark sky before the day one', async () => {
    const body = await page(app(false), '/evelin/');
    const lead = /<div class="ev-lead">([\s\S]*?)\n    <\/div>\n    <a class="ev-brand"/.exec(body)![1]!;
    expect(lead).toMatch(/<\/details>\n    <button class="ev-icon ev-theme" type="button" data-theme-toggle aria-label="Нічна тема" aria-pressed="false" hidden><svg class="ev-moon"[\s\S]*<svg class="ev-sun"[\s\S]*<\/button>$/);
    // Header and footer: the light wordmark first, then the day one. The stylesheet shows one of the two, and both
    // are lazy — the hidden one is never fetched, by day or at night.
    expect(body).toMatch(
      /<a class="ev-brand" href="\/evelin\/" aria-label="Evelin &lt;kids&gt; — на головну"><img class="ev-wm-night" src="\/assets\/t\/evelin\/brand\/evelin-wordmark-on-dark\.[0-9a-f]{8}\.svg" alt="Evelin &lt;kids&gt;" width="160" height="91" loading="lazy"><img src="\/assets\/t\/evelin\/brand\/evelin-wordmark\.[0-9a-f]{8}\.svg" alt="Evelin &lt;kids&gt;" width="160" height="91" loading="lazy"><\/a>/
    );
    expect(body).toMatch(
      /<div class="ev-foot-brand">\n      <img class="ev-wm-night" src="[^"]+on-dark[^"]+" alt="" width="128" height="73" loading="lazy"><img src="[^"]+evelin-wordmark\.[0-9a-f]{8}\.svg" alt="" width="128" height="73" loading="lazy">/
    );
  });

  it('is no look any more: the link the owner previewed it by draws the store’s page, for him as for a buyer', async () => {
    const server = app(false);
    const buyer = await server.inject({ url: '/evelin/p/7' });
    // His phone still sends yesterday's cookie; neither it nor the address changes a byte or sets anything.
    const old = await server.inject({ url: '/evelin/p/7?look=nich', headers: { cookie: 'shop_look=nich' } });
    expect(old.statusCode).toBe(200);
    expect(old.body).toBe(buyer.body);
    expect(old.body).not.toContain('look-bar');
    expect(old.headers['set-cookie']).toBeUndefined();
    expect(old.headers['cache-control']).toBe('public, max-age=15');
  });
});

describe('a broadcast and the channels, on every page', () => {
  it('says a broadcast is on on every page, with the way into its room', async () => {
    const server = app(true);
    for (const url of PAGES) {
      const body = await page(server, url);
      expect(body, url).toMatch(/<body class="ev [^"]*\bev-on-air\b/);
      expect(body, url).toContain(`href="${ROOM}"`);
    }
  });

  it('says a broadcast without codes just the same, and sends nobody to write a code in it', async () => {
    const at = (body: object) =>
      buildServer({
        config: CONFIG,
        api: new StorefrontApi(CONFIG.apiBase, fakeApi({ [API]: { status: 200, body: WITH_CHANNELS }, [`${API}/live-verify`]: { status: 200, body } }).fetchImpl),
      });
    const server = at({ live: false, on_air: true, codes: true, nick_cart: false });
    for (const url of ['/evelin/', '/evelin/cart', '/evelin/checkout', '/evelin/live']) {
      const body = await page(server, url);
      expect(body, url).toMatch(/<body class="ev [^"]*\bev-on-air\b/);
      expect(body, url).toContain('Зараз ефір у TikTok');
      expect(body, url).toContain(`href="${ROOM}"`);
      expect(body, url).not.toContain('class="ev-air-mine"');
      for (const said of ['Зараз ефіру немає', 'код речі', 'пишете в чаті код', 'код із чотирьох цифр']) expect(body, `${url} ${said}`).not.toContain(said);
    }
    const home = await page(server, '/evelin/');
    expect(home).toContain('Дивитися ефір');
    expect(home).toContain('Показуємо речі наживо.');
    // «Кошик за ніком» opens a cart in any broadcast, so its page is offered.
    expect(await page(at({ live: false, on_air: true, codes: true, nick_cart: true }), '/evelin/')).toContain('class="ev-air-mine"');
    // Every way to the cart off: the broadcast is said, the page that is not there is not offered.
    const closed = at({ live: true, on_air: true, codes: false, nick_cart: false });
    expect(await page(closed, '/evelin/')).toContain('Зараз ефір у TikTok');
    expect(await page(closed, '/evelin/')).not.toContain('href="/evelin/live"');
    // With codes nothing changed, whichever API answers.
    expect(await page(at({ live: true, on_air: true, codes: true, nick_cart: false }), '/evelin/')).toBe(await page(app(true), '/evelin/'));
  });

  it('says nothing is on, and leads into no room, when none is', async () => {
    const server = app(false);
    for (const url of PAGES) {
      const body = await page(server, url);
      expect(body, url).not.toMatch(/<body class="ev [^"]*\bev-on-air\b/);
      expect(body, url).not.toContain(ROOM);
      expect(body, url).not.toContain('Зараз ефір у TikTok');
    }
  });

  it('has the channels on the home page before the goods, and within reach on every other page', async () => {
    const server = app(false);
    const home = await page(server, '/evelin/');
    expect(home.indexOf(TELEGRAM)).toBeGreaterThan(0);
    expect(home.indexOf(TELEGRAM)).toBeLessThan(home.indexOf('id="catalog"'));
    for (const url of ['/evelin/c/1', '/evelin/p/7', '/evelin/cart', '/evelin/info', `/evelin/order/${UUID}`]) {
      const body = await page(server, url);
      expect(body, url).toContain(`href="${TELEGRAM}"`);
      expect(body, url).toContain(`href="${VIBER}"`);
    }
  });

  it('leads to «Мої резерви з ефіру» only where the shop keeps reservations', async () => {
    const keeps = await page(app(false), '/evelin/p/7');
    expect(keeps).toContain('href="/evelin/live"');
    const none = app(null);
    for (const url of ['/evelin/', '/evelin/p/7', '/evelin/cart']) {
      expect(await page(none, url), url).not.toContain('href="/evelin/live"');
    }
  });

  it('keeps the checkout to its form: no block of channels, no note, and a broadcast opens beside it', async () => {
    for (const url of ['/evelin/checkout', `/evelin/l/${TOKEN}`]) {
      const off = await page(app(false), url);
      for (const part of ['ev-before-foot', 'class="ev-note', 'ev-social']) {
        expect(off, `${url} ${part}`).not.toContain(part);
      }
      expect(off, url).toContain('data-checkout');
      // While a broadcast is on, a way into it from a half-filled form opens beside the form, never instead of it.
      const on = await page(app(true), url);
      const ways = on.match(new RegExp(`<a [^>]*href="${ROOM}"[^>]*>`, 'g')) ?? [];
      expect(ways.length, url).toBeGreaterThan(0);
      for (const link of ways) expect(link, url).toContain('target="_blank"');
    }
  });

  it('writes no style into a tag and keeps one heading per page', async () => {
    for (const live of [true, false]) {
      const server = app(live);
      for (const url of [...PAGES, '/evelin/checkout', `/evelin/l/${TOKEN}`, '/evelin/nothing-here']) {
        const body = await page(server, url);
        expect(body, url).not.toMatch(/\sstyle="/);
        expect(body.match(/<h1[\s>]/g) ?? [], `${url} live=${live}`).toHaveLength(1);
      }
    }
  });

  it('draws a shop with no channel and no broadcast without an empty block', async () => {
    const server = app(null, NO_CHANNELS);
    for (const url of PAGES.filter((u) => u !== '/evelin/live')) {
      const res = await server.inject({ url });
      expect(res.statusCode, url).toBe(200);
      for (const part of ['ev-social', 'ev-before-foot', 'ev-community', 'ev-menu-net', 'ev-signoff', 'ev-channels', 'ev-minis', 'class="ev-air"']) {
        expect(res.body, `${url} ${part}`).not.toContain(part);
      }
    }
  });
});

describe('the book', () => {
  it('hangs the bookmark inside the header, calls its menu «Зміст» and opens with the channels as the first chapter', async () => {
    const on = await page(app(true), '/evelin/');
    const header = /<header class="ev-top">[\s\S]*?<\/header>/.exec(on)?.[0] ?? '';
    expect(header).toContain('class="ev-air"');
    expect(header).toContain('aria-label="Зміст"');
    expect(on).toContain('<meta name="theme-color" content="#F7EFE3">');
    expect(on.indexOf('id="community"')).toBeGreaterThan(0);
    expect(on.indexOf('id="community"')).toBeLessThan(on.indexOf('id="catalog"'));
    expect(on).toContain('Ефір іде зараз');
    // The broadcast takes the cover; the shop's own heading stays the page's one `h1`.
    expect(on).toContain('<section class="ev-cover ev-cover-air" aria-label="Ефір">');
    expect(on).toContain('<h1 class="ev-running">Одяг, у якому дитині затишно</h1>');
    const off = await page(app(false), '/evelin/');
    expect(off).toContain('<section class="ev-cover">');
    expect(off).toContain('Зараз ефіру немає');
    expect(off).toContain('Далі буде — в наступному ефірі…');
    // «Зміст» ends with the channels, each with its word.
    const menu = /<nav class="ev-menu-panel"[\s\S]*?<\/nav>/.exec(off)?.[0] ?? '';
    expect(menu).toContain('<span>Telegram — новини</span>');
    expect(menu).toContain('<span>Viber — відгуки</span>');
  });

  it('puts the sizes in stock one tap away above a list, and the buyer’s filters in a form that needs no script', async () => {
    const fake = fakeApi({
      [API]: { status: 200, body: WITH_CHANNELS },
      [`${API}/catalog?tag=1&sort=new`]: {
        status: 200,
        body: {
          products: [DRESS],
          page: 1,
          pages: 1,
          total: 1,
          applied: { sort: 'new', size: [], price_min: null, price_max: null, tag: [1], label: null, sale: false, available: false },
          facets: {
            sizes: [
              { value: '68', label: '68', hint: '3–6 міс', count: 3 },
              { value: '74', label: '74', hint: '6–9 міс', count: 2 },
            ],
            price: { min: 120, max: 690 },
            labels: { new: 0, hit: 0, recommended: 0 },
            sale: 0,
          },
        },
      },
    });
    const server = buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, fake.fetchImpl) });
    const list = (await server.inject({ url: '/evelin/c/1' })).body;
    expect(list).toContain('<nav class="ev-size-tabs" aria-label="Розмір">');
    expect(list).toContain('<a href="/evelin/c/1?size=74">74<small>6–9 міс</small></a>');
    expect(list).toContain('<form class="ev-filter-form" id="ev-filter-panel" method="get" action="/evelin/c/1">');
    // shop.js shuts it below 700 px, where evelin.css makes it a drawer (evelin-theme.test.ts holds that width).
    expect(list).toContain('<details class="ev-filters" data-shut-below="700"');
    expect(list.indexOf('ev-size-tabs')).toBeLessThan(list.indexOf('ev-filter-form'));
  });

  // The owner chose this variant and asked for the first one's «Ми в мережах» at the end of its pages (2026-12-12).
  it('closes every page with «Ми в мережах» as cards, each channel saying what it is', async () => {
    const closing = (body: string) => /<div class="ev-wrap ev-before-foot">[\s\S]*?<\/section><\/div>/.exec(body)?.[0] ?? '';
    const off = app(false);
    for (const url of [...PAGES, '/evelin/nothing-here']) {
      const body = await page(off, url);
      const block = closing(body);
      expect(block, url).toContain('<section class="ev-section ev-social" aria-labelledby="ev-social">');
      expect(body.indexOf(block), url).toBeLessThan(body.indexOf('<footer class="ev-foot">'));
      expect(body.indexOf(block), url).toBeGreaterThan(body.indexOf('</main>'));
      expect(block.match(/class="ev-channel ev-channel-/g) ?? [], url).toHaveLength(4);
      for (const what of ['Ефіри: показуємо речі, ви бронюєте в чаті', 'Група магазину: новини й оголошення', 'Група з відгуками покупців', 'Наша сторінка з фото']) {
        expect(block, `${url} ${what}`).toContain(what);
      }
      expect(block, url).toContain(`href="${TELEGRAM}"`);
      expect(block, url).not.toContain('ev-channel-live');
      expect(block.match(/<p class="ev-signoff">/g) ?? [], url).toHaveLength(1);
      // The channels are listed once at the foot of a page: the footer under the block does not repeat them.
      const footer = /<footer class="ev-foot">[\s\S]*?<\/footer>/.exec(body)?.[0] ?? '';
      expect(footer, url).not.toContain(TELEGRAM);
      expect(footer, url).toContain('href="/evelin/info"');
    }
    // The heading speaks for the page it closes.
    expect(closing(await page(off, '/evelin/c/1'))).toContain('<h2 id="ev-social">Ми в мережах</h2>');
    const order = closing(await page(off, `/evelin/order/${UUID}`));
    expect(order).toContain('<h2 id="ev-social">Залишаймося на зв’язку</h2>');
    expect(order).toContain('От і казці кінець, а хто замовив — молодець!');
    const reserve = await page(off, '/evelin/live');
    expect(closing(reserve)).toContain('<h2 id="ev-social">Щоб не пропустити наступний ефір</h2>');
    expect(reserve).toContain('Як це працює під час ефіру');
    expect(reserve).not.toContain('Підписатися в TikTok');

    // While a broadcast is on, the broadcast's own card says so and leads into the room.
    const on = app(true);
    for (const url of PAGES) {
      const block = closing(await page(on, url));
      expect(block, url).toMatch(new RegExp(`<a class="ev-channel ev-channel-tiktok ev-channel-live" href="${ROOM}"`));
      expect(block, url).toContain('Зараз ефір — заходьте');
    }
    expect(closing(await page(on, '/evelin/p/7'))).toContain('Далі буде — просто зараз, в ефірі');
    expect(closing(await page(on, '/evelin/live'))).toContain('<h2 id="ev-social">Ми в мережах</h2>');
  });
});

describe('what every view of the home page reads', () => {
  it('reads the three shelves once for the pages drawn within a quarter of a minute, then again', async () => {
    let clock = 1_000_000;
    const fake = fakeApi({ [API]: { status: 200, body: WITH_CHANNELS }, [`${API}/live-verify`]: { status: 200, body: { live: false } } });
    const server = buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, fake.fetchImpl, () => clock) });
    const shelves = () => fake.calls.filter((c) => /\/catalog\?.*available=1/.test(c.url)).map((c) => c.url);
    for (let i = 0; i < 3; i++) expect((await server.inject({ url: '/evelin/' })).statusCode).toBe(200);
    // «Рекомендуємо», «Хіти», «Розпродаж»: one read each, however many buyers opened the page.
    expect(shelves()).toHaveLength(3);
    expect(new Set(shelves()).size).toBe(3);
    clock += 15_000;
    await server.inject({ url: '/evelin/' });
    expect(shelves()).toHaveLength(6);
  });

  it('forgets a shelf that failed at once, so the next page asks again', async () => {
    let fail = true;
    const fake = fakeApi({
      [API]: { status: 200, body: WITH_CHANNELS },
      [`${API}/catalog?sort=new&label=hit&available=1`]: () => {
        if (fail) throw new Error('down');
        return undefined as never;
      },
    });
    const server = buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, fake.fetchImpl) });
    expect((await server.inject({ url: '/evelin/' })).statusCode).toBe(200);
    fail = false;
    await server.inject({ url: '/evelin/' });
    expect(fake.calls.filter((c) => c.url.includes('label=hit'))).toHaveLength(2);
  });
});

describe('Evelin product types', () => {
  const shop = {
    ...SHOP,
    categories: [
      ...SHOP.categories,
      { id: 3, parent_id: null, name: 'Тип' },
      { id: 4, parent_id: 3, name: 'Боді' },
      { id: 5, parent_id: null, name: 'Вік' },
      { id: 6, parent_id: 5, name: '2' },
      { id: 8, parent_id: 5, name: '3' },
    ],
  };
  function setup(count = 1, typed = true, sizes: string[] | undefined = ['104', '110', '98']) {
    const answer = (ids: number[], size?: string[]) => ({
      status: 200,
      body: {
        applied: { available: true, size }, total: 24,
        products: ids.map((id) => ({ ...DRESS, id, available: id !== 99 })),
      },
    });
    const fake = fakeApi({
      [API]: { status: 200, body: shop },
      [`${API}/products/7`]: { status: 200, body: { ...DRESS, tag_ids: typed ? [2, 6, 4, 8] : [2, 6] } },
      // DRESS is «98-104» and a sold-out «110».
      [`${API}/catalog?tag=4&sort=new&size=104&size=110&size=98&available=1`]: count < 0
        ? { status: 503, body: {} }
        : answer([7, ...[11, 12, 13, 14].slice(0, count)], sizes),
      [`${API}/catalog?tag=4&sort=new&available=1`]: answer([7, 99, 10, 11, 15, 16, 17, 18, 19, 20, 21]),
      [`${API}/catalog?tag=2&sort=new&available=1`]: answer([10]),
    });
    return buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, fake.fetchImpl) });
  }

  it('puts types before ages only when there are types', async () => {
    const home = await page(setup(), '/evelin/');
    expect(home).toMatch(/Що шукаєте.*ev-types.*Боді.*Вік/s);
    expect(await page(app(false), '/evelin/')).not.toContain('ev-types');
  });

  it('uses the type for navigation, structured data and same-size-first recommendations', async () => {
    const body = await page(setup(), '/evelin/p/7');
    expect(body).toContain('href="/evelin/c/3" aria-current="page"');
    expect(body).toMatch(/BreadcrumbList.*?\/c\/3.*?\/c\/4.*?\/p\/7/s);
    expect(body).toContain('"category":"Боді"');
    const related = body.split('Схожі речі')[1]!;
    expect(related.match(/href="\/evelin\/p\/\d+"/g)).toEqual(
      [11, 10, 15, 16, 17, 18, 19, 20].map((id) => `href="/evelin/p/${id}"`)
    );
    expect(related).toContain('href="/evelin/c/4?available=1">Увесь розділ «Боді» — 24 →');
    // Which of this product's sizes the other one has in stock: its «110» is sold out.
    expect(related).toContain('<small class="muted">Є розмір: 98-104</small>');
    expect(related).not.toContain('98-104, 110');
  });

  it('says nothing of a size outside «Схожі речі»', async () => {
    expect(await page(setup(), '/evelin/')).not.toContain('Є розмір');
  });

  it('takes the type’s goods as they come from an API that does not read a size', async () => {
    const related = (await page(setup(4, true, []), '/evelin/p/7')).split('Схожі речі')[1]!;
    expect(related.match(/\/p\/\d+/g)!.slice(0, 2)).toEqual(['/p/10', '/p/11']);
  });

  it('stops at four matches and drops a failed block without losing the product', async () => {
    const body = await page(setup(4), '/evelin/p/7');
    expect(body).toContain('/p/14"');
    expect(body).not.toContain('/p/10"');
    const failed = await page(setup(-1), '/evelin/p/7');
    expect(failed).toContain('data-product');
    expect(failed).not.toContain('Схожі речі');
  });

  it('keeps first-tag navigation and in-stock suggestions without a type', async () => {
    const body = await page(setup(0, false), '/evelin/p/7');
    expect(body).toContain('href="/evelin/c/1" aria-current="page"');
    expect(body).toContain('/p/10"');
    expect(body).not.toContain('"category":');
  });
});

describe('Evelin product gallery', () => {
  const cover = { url: DRESS.image_url!, color: 'біла', thumb_url: DRESS.thumb_url, image: DRESS.image };
  const wide = {
    url: '/side.jpg', color: 'синя', thumb_url: '/side.t.webp',
    image: {
      url: '/side.jpg', width: 4000, height: 3000,
      sizes: [{ url: '/side.s960.webp', width: 960 }, { url: '/side.jpg', width: 4000 }],
    },
  };
  const pending = { url: '/detail.jpg', color: null, thumb_url: '/detail.t.webp', image: null };

  async function render(images: unknown, overrides = {}, templates?: TemplateRegistry) {
    const fake = fakeApi({
      [`${API}/products/7`]: { status: 200, body: { ...DRESS, images, ...overrides } },
    });
    const api = new StorefrontApi(CONFIG.apiBase, fake.fetchImpl);
    const response = await buildServer({ config: CONFIG, api, templates }).inject({ url: '/evelin/p/7' });
    expect(response.statusCode).toBe(200);
    return response.body;
  }

  it('keeps the old page for a missing, empty, single, invalid or mismatched series', async () => {
    const single = await render(undefined);
    for (const images of [[], [cover], [wide, cover], [null, wide], {}, [cover, cover, { url: 'javascript:x' }]]) {
      expect(await render(images)).toBe(single);
    }
    const blank = { image_url: null, image: null, thumb_url: null };
    expect(await render([cover, wide], blank)).toBe(await render(undefined, blank));
    expect(await render([cover, wide], {}, NO_TEMPLATES)).toBe(await render(undefined, {}, NO_TEMPLATES));
  });

  it('keeps the cover, purchase controls and structured data intact and preloads only the first image', async () => {
    const page = await render([cover, wide, pending]);
    const single = await render(undefined);
    const withoutGallery = (body: string) => body.replace(/<div class="ev-gallery">[\s\S]*?<div class="ev-buy">/, '');
    expect(withoutGallery(page)).toBe(withoutGallery(single));
    expect(page.match(/rel="preload" as="image"/g)).toHaveLength(1);
    expect(page.match(/<img [^>]*fetchpriority="high"/g)).toHaveLength(1);
    expect(page.match(/<figure class="ev-shot"/g)).toHaveLength(3);
    expect(page).toContain('href="#photo-2" aria-label="Фото 2 з 3"');
    expect(page).toContain('Сукня «Ромашка» &lt;script&gt;alert(1)&lt;/script&gt; — Фото 2 з 3');
    expect(page).toContain('loading="lazy" class="ev-wide"');
    expect(page).toContain('side.s960.webp 960w');
    expect(page).not.toContain('side.jpg');
    expect(page).toContain('src="https://api.example.test/detail.t.webp"');
    expect(page).not.toContain('detail.jpg');
    expect(page.indexOf('side.s960.webp')).toBeLessThan(page.indexOf('detail.t.webp'));
    const body = page.replace(/(\/assets\/[^"' )]+)\.[0-9a-f]{8}\.([a-z0-9]+)/g, '$1.$2');
    await expect(body.replace(/[ \t]+$/gm, '')).toMatchFileSnapshot('__snapshots__/evelin-product-gallery.html');
  });

  it('skips invalid and duplicate frames, escapes captions and links to an original only on request', async () => {
    const original = { ...wide, thumb_url: 'javascript:x', image: { ...wide.image, sizes: [wide.image.sizes[1]] } };
    const page = await render([cover, null, { url: 7 }, { url: 'data:x' }, original, wide,
      { ...pending, color: '<b>беж</b>' }, { ...pending, url: CONFIG.apiBase + pending.url }]);
    expect(page.match(/<figure class="ev-shot"/g)).toHaveLength(3);
    expect(page).toContain('href="https://api.example.test/side.jpg"');
    expect(page.match(/side\.jpg/g)).toHaveLength(1);
    expect(page).not.toContain('javascript:x');
    expect(page).toContain('&lt;b&gt;беж&lt;/b&gt;');
    expect(page).not.toContain('<b>беж</b>');
  });

  it('numbers up to eight unique frames and gives the last one a keyboard target', async () => {
    const page = await render([cover, ...Array.from({ length: 9 }, (_, i) => ({ ...pending, url: `/p${i}.jpg` }))]);
    expect(page.match(/<figure class="ev-shot"/g)).toHaveLength(8);
    expect(page).toContain('id="photo-8" tabindex="-1"');
    expect(page).toContain('href="#photo-8" aria-label="Фото 8 з 8"');
  });
});

describe('owner content on the storefront', () => {
  it('says the schedule\'s zone as a buyer says it, and keeps any other zone\'s id', () => {
    expect(zoneWords('Europe/Kyiv')).toBe(', за київським часом');
    expect(zoneWords('Europe/Kiev')).toBe(', за київським часом');
    expect(zoneWords('Europe/Warsaw')).toBe(' (Europe/Warsaw)');
    expect(zoneWords(undefined)).toBe('');
  });

  const content = {
    hero: { title: '<script>dress</script>' }, about: 'Наші речі\n\n<img onerror="bad">',
    announcement: 'Щоп’ятниці <новинки>', dispatch_days: [1, 3, 5], timezone: 'Europe/Kyiv',
    live: { room: 'second', alternatives: ['Main', 'SECOND', '../bad'], weekly: [{ day: 5, time: '18:30' }] },
  };
  const shop = { ...WITH_CHANNELS, storefront: content };
  const selected = 'https://www.tiktok.com/@second/live';

  it('escapes the owner’s words and keeps the catalogue and the exact empty state', async () => {
    const html = await page(app(false, shop), '/evelin/');
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).toContain('<h1>&lt;script&gt;dress&lt;/script&gt;</h1>');
    expect(html).not.toContain('Від перших днів');
    expect(html).toContain('Щоп’ятниці &lt;новинки&gt;');
    expect(html).toContain('<p>Наші речі</p><p>&lt;img onerror=&quot;bad&quot;&gt;</p>');
    expect(html.indexOf('Про нас')).toBeLessThan(html.indexOf('id="catalog"'));
    expect(html).toContain('href="#catalog"');
    for (const url of ['/evelin/', '/evelin/p/7', '/evelin/info']) {
      expect(await page(app(false, { ...WITH_CHANNELS, storefront: {} }), url)).toBe(await page(app(false), url));
      expect(await page(app(false, shop, NO_TEMPLATES), url)).toBe(await page(app(false, WITH_CHANNELS, NO_TEMPLATES), url));
    }
  });

  it('links the TikTok menu entry to the selected room and keeps subscriptions on the profile', async () => {
    for (const live of [true, false, null]) {
      const server = app(live, shop);
      for (const url of ['/evelin/', '/evelin/checkout']) {
        const body = await page(server, url);
        const menu = body.match(/<nav class="ev-menu-panel"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? '';
        const link = menu.split('</a>').find((item) => item.includes('TikTok — ефіри'));
        expect(link, url).toContain(`href="${selected}"`);
        if (url === '/evelin/checkout') expect(link).toContain('target="_blank"');
        if (!live && url === '/evelin/') {
          expect(body).toContain('href="https://www.tiktok.com/@evelin.kids" rel="noopener">Підписатися</a>');
        }
      }
    }
  });

  it('keeps subscriptions separate from live links with or without a verification signal', async () => {
    const off = await page(app(null, shop), '/evelin/');
    expect(off).toContain('href="https://www.tiktok.com/@evelin.kids"');
    expect(off).toContain(selected);
    expect(off).toContain('п’ятниця 18:30');
    expect(off).not.toContain('Ефір іде зараз');
    expect(off).toContain('Резервні акаунти:');
    expect(off).not.toContain('../bad');
    expect(off).not.toContain('@SECOND');
    for (const url of ['/evelin/', '/evelin/p/7', '/evelin/info', '/evelin/cart']) {
      const on = await page(app(true, { ...shop, tiktok: null }), url);
      expect(on).toContain(selected);
      expect(on).toContain(TELEGRAM);
      expect(on).not.toContain(ROOM);
      if (url === '/evelin/') expect(on).toContain('Щоп’ятниці &lt;новинки&gt;');
    }
    const bad = await page(app(true, { ...NO_CHANNELS, storefront: {
      live: { room: 'fake/path', alternatives: ['backup'] },
    } }), '/evelin/');
    expect(bad).not.toContain('fake/path');
    expect(bad).not.toContain('Дивитися ефір');
    expect(bad).toContain('@backup/live');
  });

  it('isolates cached stores across a custom domain, edits and clearing', async () => {
    let time = Date.UTC(2026, 11, 20, 12);
    const now = () => time;
    const record = { status: 200, body: shop as Shop };
    const host = 'kids.example.ua';
    const fake = fakeApi({
      [API]: record,
      ['/api/pos/public/shop-domain/' + host]: { status: 200, body: { host, code: 'evelin', primary_host: null } },
      '/api/pos/public/shop/other': { status: 200, body: { ...SHOP, code: 'other' } },
      '/api/pos/public/shop/other/catalog': { status: 200, body: { products: [], page: 1, pages: 1, total: 0 } },
    });
    const server = buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, fake.fetchImpl, now), now });
    const custom = async () => (await server.inject({ url: '/', headers: { host } })).body;
    expect(await custom()).toContain('Щоп’ятниці');
    const other = await page(server, '/other/');
    expect(other).not.toContain('Щоп’ятниці');
    record.body = { ...shop, storefront: { announcement: 'Зміна' } };
    time += 29_999;
    expect(await page(server, '/evelin/')).toContain('Щоп’ятниці');
    time += 2;
    expect(await custom()).toContain('Зміна');
    expect(await page(server, '/evelin/')).toContain('Зміна');
    record.body = WITH_CHANNELS;
    time += 30_001;
    expect(await custom()).not.toContain('ev-notice');
    expect(await page(server, '/other/')).toBe(other);
    expect(fake.calls.filter(call => call.url === API)).toHaveLength(3);
  });

  it('uses shop midnight through Sunday, DST and a missed live check, and lets a real broadcast win', async () => {
    const storefront = { ...content, live: { ...content.live, cancelled_on: '2026-03-29',
      weekly: [{ day: 1, time: '09:00' }, { day: 7, time: '17:00' }] } };
    let clock = Date.parse('2026-03-28T22:00:00Z');
    const now = () => clock;
    const signal = { status: 503, body: { live: false } };
    const fake = fakeApi({ [API]: { status: 200, body: { ...shop, storefront } }, [API + '/live-verify']: signal });
    const server = buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, fake.fetchImpl, now), now });
    const home = () => page(server, '/evelin/');
    const cancelled = await home();
    expect(cancelled).toContain('Сьогодні ефіру не буде');
    expect(cancelled).not.toContain('17:00');
    expect(cancelled).toContain('понеділок 09:00');
    signal.status = 200;
    signal.body.live = true;
    clock += 16_000;
    const on = await home();
    expect(on).toContain('Ефір іде зараз');
    expect(on).not.toContain('Сьогодні ефіру не буде');
    signal.body.live = false;
    clock = Date.parse('2026-03-29T20:59:59Z');
    expect(await home()).toContain('Сьогодні ефіру не буде');
    clock += 1_000;
    const monday = await home();
    expect(monday).not.toContain('Сьогодні ефіру не буде');
    expect(monday).toContain('неділя 17:00');
  });
});

it('does not infer a cancellation in an unknown timezone or promote a backup without a room', async () => {
  const shop: Shop = { ...NO_CHANNELS, storefront: {
    timezone: 'Unknown', live: { room: null, alternatives: ['backup'], weekly: [{ day: 2, time: '12:15' }], cancelled_on: '2026-12-22' },
  } };
  const html = await page(app(null, shop), '/evelin/');
  expect(html).not.toContain('Сьогодні ефіру не буде');
  expect(html).toContain('вівторок 12:15');
  expect(html).toContain('@backup/live');
  expect(html).not.toContain('Кімната ефіру');
  expect(html).not.toContain('Підписатися');
});

it('keeps default delivery and payment methods alongside dispatch days when there are no rules', async () => {
  const shop: Shop = { ...SHOP, texts: {}, storefront: { dispatch_days: [1, 5] } };
  const html = await page(app(false, shop), '/evelin/info');
  expect(html).toContain('понеділок, п’ятниця');
  expect(html).toContain('Доставка: Нова Пошта');
  expect(html).toContain('Оплата:');
});

describe('the frame and the home page (ПШ6-А, ПШ6-Б)', () => {
  it('says neither «ефір» nor «ефіру немає» when the API did not say which', async () => {
    const answers = { [API]: { status: 200, body: WITH_CHANNELS }, [`${API}/live-verify`]: { status: 503, body: {} } };
    const down = await page(buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, fakeApi(answers).fetchImpl) }), '/evelin/');
    // The read failed, and a shop that keeps no reservations: both are «unknown».
    for (const body of [down, await page(app(null), '/evelin/')]) {
      expect(body).toContain('Ефіри в TikTok');
      expect(body).not.toContain('Зараз ефіру немає');
      expect(body).not.toContain('Ефір іде зараз');
      expect(body).not.toContain('class="ev-status"');
    }
    expect(await page(app(false), '/evelin/')).toContain('Зараз ефіру немає');
  });

  it('carries the announcement once on every page: the home page on its cover, the rest above the page', async () => {
    const server = app(false, { ...WITH_CHANNELS, storefront: { announcement: ' З 31 грудня не <b>відправляємо</b>. ' } });
    const text = '<p class="ev-notice">З 31 грудня не &lt;b&gt;відправляємо&lt;/b&gt;.</p>';
    const bar = `<aside class="wrap ev-news" aria-label="Оголошення">${text}</aside>\n<main class="ev-main wrap">`;
    for (const url of [...PAGES, '/evelin/?page=2', '/evelin/checkout', `/evelin/l/${TOKEN}`, '/evelin/nothing-here']) {
      const body = await page(server, url);
      expect(body.match(/class="ev-notice"/g) ?? [], url).toHaveLength(1);
      if (url === '/evelin/') expect(body).not.toContain('ev-news');
      else expect(body, url).toContain(bar);
    }
    const blank = app(false, { ...WITH_CHANNELS, storefront: { announcement: '  ' } });
    for (const url of ['/evelin/', '/evelin/p/7']) expect(await page(blank, url), url).not.toContain('ev-notice');
  });

  it('gives a page that is not there ways on: the goods, the search and the types the shop has', async () => {
    const categories = [...SHOP.categories, { id: 20, parent_id: null, name: 'Тип' }, { id: 21, parent_id: 20, name: 'Боді' }];
    const server = app(false, { ...WITH_CHANNELS, categories });
    for (const [url, what] of [['/evelin/nothing-here', 'Сторінку не знайдено'], ['/evelin/p/999', 'Товар не знайдено'], ['/evelin/c/999', 'Категорію не знайдено']] as const) {
      const res = await server.inject({ url });
      expect(res.statusCode, url).toBe(404);
      expect(res.body, url).toContain(`<h1>${what}</h1>`);
      expect(res.body, url).toContain('<meta name="robots" content="noindex">');
      expect(res.body, url).toContain('href="/evelin/">На головну магазину</a>');
      expect(res.body, url).toContain('href="/evelin/search">Пошук</a>');
      expect(res.body, url).toContain('<a href="/evelin/c/21"><span class="ev-tile-name">Боді</span></a>');
    }
    // A shop with no such folder gets no empty heading.
    expect(await page(app(false), '/evelin/nothing-here')).not.toContain('Що шукаєте');
  });

  it('has one h1 on every page, the second page of the catalogue included', async () => {
    const server = app(false);
    for (const url of [...PAGES, '/evelin/?page=2', '/evelin/nothing-here']) {
      expect((await page(server, url)).match(/<h1[ >]/g) ?? [], url).toHaveLength(1);
    }
    expect(await page(server, '/evelin/?page=2')).toContain('<h1>Каталог — сторінка 2</h1>');
  });
});
