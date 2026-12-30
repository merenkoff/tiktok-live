// The pages only this template's store has: the size chart, held to the till's
// own ladder, and «Про нас», there only while the owner's text is.

import { describe, expect, it } from 'vitest';
import { StorefrontApi } from '../src/api.js';
import { buildServer } from '../src/server.js';
import { SIZES } from '../src/templates/evelin/extra.js';
import { DRESS, fakeApi, NO_TEMPLATES, SHOP } from './fixtures.js';

const CONFIG = { apiBase: 'https://api.example.test', publicBase: 'https://shop.example.test', port: 0 };
const S = '/api/pos/public/shop/evelin';
const APPLIED = { sort: 'new', size: [] as string[], price_min: null, price_max: null, tag: [], label: null, sale: false, available: false };
const FACETS = { sizes: [{ value: '86', label: '86', hint: '12–18 міс', count: 3 }, { value: 'm', label: 'M', hint: null, count: 9 }], price: null, labels: { new: 0, hit: 0, recommended: 0 }, sale: 0 };
const LIST = { products: [DRESS], page: 1, pages: 1, total: 1, applied: APPLIED, facets: FACETS };
const ABOUT = 'Ми з Малина.\n\nОбираємо речі <самі>.';

function app(answers: Record<string, { status: number; body: unknown }> = {}, base = false) {
  const { fetchImpl, calls } = fakeApi({ [`${S}/catalog`]: { status: 200, body: LIST }, ...answers });
  const server = buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, fetchImpl), ...(base ? { templates: NO_TEMPLATES } : {}) });
  return { calls, get: (url: string) => server.inject({ url: `/evelin${url}` }) };
}
const withAbout = (about: string) => ({ [S]: { status: 200, body: { ...SHOP, storefront: { about } } } });

describe('the size chart', () => {
  it('says the till’s own ladder, every rung in its words', async () => {
    // The till's code, by address: it is outside this app's `rootDir`.
    const { SIZE_LADDER, sizeHint } = await import(new URL('../../src/pos/verticals/sizeLadder.ts', import.meta.url).href);
    expect(SIZES).toEqual(SIZE_LADDER.map(({ cm }: { cm: number }) => [String(cm), sizeHint(String(cm))]));
    expect([sizeHint('3–6 міс'), sizeHint('98-104')]).toEqual(['≈ 68 см', '2–4 роки']);
  });

  it('leads from a size to its goods, and says where there are none', async () => {
    const page = await app().get('/size-chart');
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('<link rel="canonical" href="https://shop.example.test/evelin/size-chart">');
    expect(page.body).toMatch(/<th scope="row">86<\/th><td>12–18 міс<\/td><td><a href="\/evelin\/search\?size=86">3 товари<\/a>/);
    expect(page.body).toMatch(/<th scope="row">164<\/th><td>13–14 років<\/td><td><span class="muted">немає<\/span>/);
  });

  it('stands without the goods when the catalogue does not answer', async () => {
    const page = await app({ [`${S}/catalog`]: { status: 500, body: {} } }).get('/size-chart');
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('<th scope="row">86</th><td>12–18 міс</td></tr>');
    expect(page.body).not.toContain('Зараз є');
  });

  it('opens the goods of a size as a list named by it, the size a filter like any other', async () => {
    const { get, calls } = app({ [`${S}/catalog`]: { status: 200, body: { ...LIST, applied: { ...APPLIED, size: ['86'] } } } });
    const page = (await get('/search?size=86')).body;
    expect(page).toContain('<h1>Розмір 86</h1>');
    expect(page).toContain('noindex');
    expect(page).toContain('/evelin/p/7');
    expect(calls.some((c) => c.url.includes('/catalog') && c.url.includes('size=86'))).toBe(true);
    expect((await get('/search')).body).toContain('<h1>Пошук</h1>');
  });

  it('is a tap away from the menu, the footer and a product’s sizes', async () => {
    const page = (await app().get('/p/7')).body;
    expect(page.match(/href="\/evelin\/size-chart"/g)).toHaveLength(3);
    expect(page).toContain('Уся таблиця розмірів');
  });
});

describe('«Про нас»', () => {
  it('is a page, a link and a line of the sitemap only while the owner’s text is there', async () => {
    for (const about of ['', '  \n']) {
      const without = app(withAbout(about));
      expect((await without.get('/about')).statusCode).toBe(404);
      expect((await without.get('/')).body).not.toContain('/evelin/about');
      expect((await without.get('/sitemap.xml')).body).not.toContain('/about');
    }
    const { get } = app(withAbout(ABOUT));
    const page = await get('/about');
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('<h1>Про нас</h1>');
    expect(page.body).toContain('Обираємо речі &lt;самі&gt;.');
    expect(page.body).toContain('content="Ми з Малина. Обираємо речі &lt;самі&gt;."');
    expect(page.body).toContain(SHOP.address);
    expect(page.body.match(/href="\/evelin\/about"/g)).toHaveLength(2);
    const map = (await get('/sitemap.xml')).body;
    expect(map).toContain('<loc>https://shop.example.test/evelin/about</loc>');
    expect(map).toContain('<loc>https://shop.example.test/evelin/size-chart</loc>');
  });
});

it('a store with no template of its own has neither page', async () => {
  const { get } = app(withAbout(ABOUT), true);
  for (const path of ['/about', '/size-chart']) {
    const page = await get(path);
    expect([page.statusCode, page.body.includes('Сторінку не знайдено')]).toEqual([404, true]);
  }
  expect((await get('/sitemap.xml')).body).not.toMatch(/size-chart|about/);
  expect((await get('/search?size=86')).body).not.toContain('/evelin/p/7');
});
