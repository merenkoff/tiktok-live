// The four variants of «Казкова шафа» (track ПШ): the look is chosen, and each
// variant answers in its own way the two things the owner asked to put in plain
// sight — where the shop's channels are, and that a broadcast is on. Whatever
// the mechanism (a ribbon, a bookmark, a bar with a moon, a lantern), every one
// of them keeps what is checked here.

import { describe, expect, it } from 'vitest';
import { StorefrontApi } from '../src/api.js';
import { buildServer } from '../src/server.js';
import { EVELIN_LOOKS } from '../src/templates/evelin/looks.js';
import { VARIANTS } from '../src/templates/evelin/variants.js';
import type { Shop } from '../src/types.js';
import { SHOP, fakeApi } from './fixtures.js';

const CONFIG = { apiBase: 'https://api.example.test', publicBase: 'https://shop.example.test', port: 0 };
const API = '/api/pos/public/shop/evelin';
const UUID = '0b3f2c2e-8f0b-4c55-9d7a-1a2b3c4d5e6f';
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

/** The store as a variant draws it: a broadcast on, off, or a shop that keeps no reservations at all (`null`). */
function app(live: boolean | null, shop: Shop = WITH_CHANNELS) {
  const fake = fakeApi({
    [API]: { status: 200, body: shop },
    [`${API}/catalog?tag=1&sort=new`]: { status: 200, body: { products: [], page: 1, pages: 1, total: 0 } },
    [`${API}/orders/${UUID}`]: { status: 200, body: ORDER },
    ...(live === null ? {} : { [`${API}/live-verify`]: { status: 200, body: { live } } }),
  });
  return buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, fake.fetchImpl) });
}

const PAGES = ['/evelin/', '/evelin/c/1', '/evelin/p/7', '/evelin/search', '/evelin/info', '/evelin/cart', `/evelin/order/${UUID}`, '/evelin/live'];
const IDS = VARIANTS.map((v) => v.id);
const page = async (server: ReturnType<typeof app>, url: string, look: string) =>
  (await server.inject({ url: `${url}${url.includes('?') ? '&' : '?'}look=${look}` })).body;
/** The page without the strip over a preview — that one is the owner's, not the buyer's. */
const own = (body: string) => body.replace(/<div class="look-bar[\s\S]*?<\/div>\n/, '');

describe('the variants on offer', () => {
  it('are four, the chosen look first under its own address, each with its name and its idea', () => {
    expect(IDS).toEqual(['kazka', 'knyzhka', 'nich', 'lihtaryk']);
    expect(Object.keys(EVELIN_LOOKS)).toEqual(IDS);
    for (const v of VARIANTS) {
      expect(v.title.length, v.id).toBeGreaterThan(3);
      expect(v.idea.length, v.id).toBeGreaterThan(40);
    }
    expect(new Set(VARIANTS.map((v) => v.key)).size).toBe(4);
  });

  it('no longer answer to the looks that were not chosen', async () => {
    const server = app(false);
    for (const gone of ['atelier', 'studio', 'more']) {
      const res = await server.inject({ url: `/evelin/?look=${gone}` });
      expect(res.body, gone).not.toContain('look-bar');
      expect(res.body, gone).not.toContain('class="ev ');
      expect(res.headers['set-cookie'], gone).toBeUndefined();
    }
  });
});

describe.each(IDS)('variant %s', (look) => {
  it('says a broadcast is on on every page, with the way into its room', async () => {
    const server = app(true);
    for (const url of PAGES) {
      const body = own(await page(server, url, look));
      expect(body, url).toMatch(/<body class="ev [^"]*\bev-on-air\b/);
      expect(body, url).toContain(`href="${ROOM}"`);
    }
  });

  it('says nothing is on, and leads into no room, when none is', async () => {
    const server = app(false);
    for (const url of PAGES) {
      const body = own(await page(server, url, look));
      expect(body, url).not.toMatch(/<body class="ev [^"]*\bev-on-air\b/);
      expect(body, url).not.toContain(ROOM);
      expect(body, url).not.toContain('Зараз ефір у TikTok');
    }
  });

  it('has the channels on the home page before the goods, and within reach on every other page', async () => {
    const server = app(false);
    const home = own(await page(server, '/evelin/', look));
    expect(home.indexOf(TELEGRAM)).toBeGreaterThan(0);
    expect(home.indexOf(TELEGRAM)).toBeLessThan(home.indexOf('id="catalog"'));
    for (const url of ['/evelin/c/1', '/evelin/p/7', '/evelin/cart', '/evelin/info', `/evelin/order/${UUID}`]) {
      const body = own(await page(server, url, look));
      expect(body, url).toContain(`href="${TELEGRAM}"`);
      expect(body, url).toContain(`href="${VIBER}"`);
    }
  });

  it('leads to «Мої резерви з ефіру» only where the shop keeps reservations', async () => {
    const keeps = own(await page(app(false), '/evelin/p/7', look));
    expect(keeps).toContain('href="/evelin/live"');
    const none = app(null);
    for (const url of ['/evelin/', '/evelin/p/7', '/evelin/cart']) {
      expect(own(await page(none, url, look)), url).not.toContain('href="/evelin/live"');
    }
  });

  it('keeps the checkout to its form: nothing fixed to the screen, no block of channels', async () => {
    const off = own(await page(app(false), '/evelin/checkout', look));
    for (const part of ['class="ev-bar"', 'class="ev-lamp', 'ev-before-foot', 'class="ev-note']) {
      expect(off, part).not.toContain(part);
    }
    expect(off).toContain('data-checkout');
    // While a broadcast is on, a way into it from a half-filled form opens beside the form, never instead of it.
    const on = own(await page(app(true), '/evelin/checkout', look));
    for (const link of on.match(new RegExp(`<a [^>]*href="${ROOM}"[^>]*>`, 'g')) ?? []) {
      expect(link).toContain('target="_blank"');
    }
  });

  it('writes no style into a tag and keeps one heading per page', async () => {
    for (const live of [true, false]) {
      const server = app(live);
      for (const url of PAGES) {
        const body = own(await page(server, url, look));
        expect(body, url).not.toMatch(/\sstyle="/);
        expect(body.match(/<h1[\s>]/g) ?? [], `${url} live=${live}`).toHaveLength(1);
      }
    }
  });

  it('draws a shop with no channel and no broadcast without an empty block', async () => {
    const server = app(null, NO_CHANNELS);
    for (const url of PAGES.filter((u) => u !== '/evelin/live')) {
      const res = await server.inject({ url: `${url}?look=${look}` });
      expect(res.statusCode, url).toBe(200);
      const body = own(res.body);
      for (const part of ['ev-social', 'ev-stars', 'ev-where', 'ev-community', 'ev-hero-signs', 'ev-menu-net', 'ev-signoff', '<ul class="ev-rows"></ul>']) {
        expect(body, `${url} ${part}`).not.toContain(part);
      }
    }
  });

  it('is shown to its owner with the other three one tap away, and «as during a broadcast» on request', async () => {
    const server = app(false);
    const res = await server.inject({ url: `/evelin/p/7?look=${look}` });
    const bar = /<div class="look-bar[\s\S]*?<\/div>/.exec(res.body)?.[0] ?? '';
    for (const id of IDS) expect(bar).toContain(`href="?look=${id}"`);
    expect(bar).toContain(`href="?look=${look}" aria-current="true"`);
    expect(bar).toContain('href="?demo=live"');
    expect(bar).toContain('href="?look=off"');
    expect(res.body).toContain('<meta name="robots" content="noindex">');

    // The API says no broadcast is on; the preview shows one all the same — and says how to put it away.
    const shown = await server.inject({ url: `/evelin/p/7?look=${look}&demo=live` });
    expect(own(shown.body)).toContain(`href="${ROOM}"`);
    expect(shown.body).toContain('href="?demo=off"');
  });
});

describe('each variant in its own way', () => {
  it('«Казкова шафа»: a ribbon above the header, in the page\'s own flow', async () => {
    const body = own(await page(app(true), '/evelin/c/1', 'kazka'));
    expect(body.indexOf('class="ev-air"')).toBeLessThan(body.indexOf('<header class="ev-top">'));
    expect(body).toContain('class="ev-air-pill"');
    expect(body).toContain('<meta name="theme-color" content="#912C62">');
  });

  it('«Книжка-казка»: the bookmark inside the header, the channels as the first chapter, «Зміст» for a menu', async () => {
    const on = own(await page(app(true), '/evelin/', 'knyzhka'));
    const header = /<header class="ev-top">[\s\S]*?<\/header>/.exec(on)?.[0] ?? '';
    expect(header).toContain('class="ev-air"');
    expect(header).toContain('aria-label="Зміст"');
    expect(on.indexOf('id="community"')).toBeGreaterThan(0);
    expect(on.indexOf('id="community"')).toBeLessThan(on.indexOf('id="catalog"'));
    expect(on).toContain('Ефір іде зараз');
    const off = own(await page(app(false), '/evelin/', 'knyzhka'));
    expect(off).toContain('Зараз ефіру немає');
    expect(off).toContain('Далі буде — в\u00a0наступному ефірі…');
  });

  // The owner chose this variant and asked for the first one's «Ми в мережах» at the end of its pages (2026-12-12).
  it('«Книжка-казка»: «Ми в мережах» closes every page as cards, each channel saying what it is', async () => {
    const closing = (body: string) => /<div class="ev-wrap ev-before-foot">[\s\S]*?<\/section><\/div>/.exec(body)?.[0] ?? '';
    const off = app(false);
    for (const url of PAGES) {
      const body = own(await page(off, url, 'knyzhka'));
      const block = closing(body);
      expect(block, url).toContain('<section class="ev-section ev-social">');
      expect(body.indexOf(block), url).toBeLessThan(body.indexOf('<footer class="ev-foot">'));
      expect(body.indexOf(block), url).toBeGreaterThan(body.indexOf('</main>'));
      expect(block.match(/class="ev-channel ev-channel-/g) ?? [], url).toHaveLength(4);
      for (const what of ['Ефіри: показуємо речі, ви бронюєте в чаті', 'Група магазину: новини й оголошення', 'Група з відгуками покупців', 'Наша сторінка з фото']) {
        expect(block, `${url} ${what}`).toContain(what);
      }
      expect(block, url).toContain(`href="${TELEGRAM}"`);
      expect(block, url).not.toContain('ev-channel-live');
      expect(block.match(/<p class="ev-signoff">/g) ?? [], url).toHaveLength(1);
      // The old row of small links is gone, and nothing lists the channels twice in a row.
      expect(body, url).not.toContain('ev-last');
      expect(body, url).not.toContain('Що далі');
    }
    // The heading speaks for the page it closes.
    expect(closing(own(await page(off, '/evelin/c/1', 'knyzhka')))).toContain('<h2>Ми в мережах</h2>');
    const order = closing(own(await page(off, `/evelin/order/${UUID}`, 'knyzhka')));
    expect(order).toContain('<h2>Залишаймося на зв’язку</h2>');
    expect(order).toContain('От і казці кінець, а\u00a0хто замовив — молодець!');
    const reserve = own(await page(off, '/evelin/live', 'knyzhka'));
    expect(closing(reserve)).toContain('<h2>Щоб не пропустити наступний ефір</h2>');
    expect(reserve).toContain('Як це працює під час ефіру');
    expect(reserve).not.toContain('Підписатися в TikTok');

    // While a broadcast is on, the broadcast's own card says so and leads into the room.
    const on = app(true);
    for (const url of PAGES) {
      const block = closing(own(await page(on, url, 'knyzhka')));
      expect(block, url).toMatch(new RegExp(`<a class="ev-channel ev-channel-tiktok ev-channel-live" href="${ROOM}"`));
      expect(block, url).toContain('Зараз ефір — заходьте');
    }
    expect(closing(own(await page(on, '/evelin/p/7', 'knyzhka')))).toContain('Далі буде — просто зараз, в\u00a0ефірі');
    expect(closing(own(await page(on, '/evelin/live', 'knyzhka')))).toContain('<h2>Ми в мережах</h2>');

    // The checkout keeps to its form.
    expect(closing(own(await page(on, '/evelin/checkout', 'knyzhka')))).toBe('');
  });

  it('«Зоряна колискова»: a bar whose moon is the broadcast, the catalogue in a sheet, the wordmark for a dark ground', async () => {
    const off = own(await page(app(false), '/evelin/p/7', 'nich'));
    expect(off).toContain('<nav class="ev-bar"');
    expect(off).toContain('<details class="ev-tab-sheet ev-tab-air" name="ev-bar">');
    expect(off).toContain('evelin-wordmark-on-dark');
    expect(off).toContain('href="/evelin/c/1"');
    expect(off).toMatch(/class="ev-tab ev-tab-cart" href="\/evelin\/cart">[\s\S]*?data-cart-count/);
    const on = own(await page(app(true), '/evelin/p/7', 'nich'));
    expect(on).toContain('<details class="ev-tab-sheet ev-tab-air is-on" name="ev-bar">');
    expect(on).toContain('class="ev-strip"');
    // The home page opens in the sky instead of with the strip.
    const home = own(await page(app(true), '/evelin/', 'nich'));
    expect(home).toContain('<section class="ev-sky is-on">');
    expect(home).not.toContain('class="ev-strip"');
  });

  it('«Чарівний ліхтарик»: a lantern in the header, lit while a broadcast is on, and one note where the question is', async () => {
    const off = own(await page(app(false), '/evelin/p/7', 'lihtaryk'));
    const header = /<header class="ev-top">[\s\S]*?<\/header>/.exec(off)?.[0] ?? '';
    expect(header).toContain('<details class="ev-lamp">');
    expect(off).toContain('Відгуки покупців збираємо в групі у Viber');
    expect(off.match(/class="ev-note /g) ?? []).toHaveLength(1);
    const on = own(await page(app(true), '/evelin/p/8', 'lihtaryk'));
    expect(on).toContain('<details class="ev-lamp is-on">');
    // A sold-out product: where the next ones are shown — now, in the broadcast.
    expect(on).toContain('Цю річ уже забрали. Зараз ефір у TikTok');
    // Not on a page that is a form.
    expect(own(await page(app(true), '/evelin/live', 'lihtaryk'))).not.toContain('class="ev-lamp');
  });
});
