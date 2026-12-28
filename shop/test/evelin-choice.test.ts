// The product page of the store's template: how it asks «which one» — over the
// ways the till's cards are really filled in — and the page's own script, run
// as it is shipped over a page of plain objects.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { choiceOf, reach, sameColour, sizeValues, unsized } from '../src/templates/evelin/choice.js';
import { StorefrontApi } from '../src/api.js';
import { buildServer } from '../src/server.js';
import type { ShopProduct, ShopVariant } from '../src/types.js';
import { DRESS, fakeApi } from './fixtures.js';

const CONFIG = { apiBase: 'https://api.example.test', publicBase: 'https://shop.example.test', port: 0 };
let id = 0;
const v = (color: string | null, size: string | null, size_hint: string | null = null, available = true): ShopVariant => ({
  id: ++id, label: [color, size].filter(Boolean).join(' / '), color, size, size_hint, price_cents: 25000, compare_at_cents: null, available,
});
const shape = (variants: ShopVariant[]) => {
  const c = choiceOf(variants);
  return { colour: c.colour, groups: c.groups.map((g) => [g.colour, g.variants.map((x) => x.size)]) };
};

async function page(patch: Partial<ShopProduct>): Promise<string> {
  const { fetchImpl } = fakeApi({ '/api/pos/public/shop/evelin/products/7': { status: 200, body: { ...DRESS, ...patch } } });
  const res = await buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, fetchImpl) }).inject({ url: '/evelin/p/7' });
  expect(res.statusCode).toBe(200);
  return res.body;
}

describe('the sizes «Схожі речі» asks for', () => {
  it('names a size as the API’s own filter does', async () => {
    // The API's own code, by address: it is outside this app's `rootDir`.
    const api = (path: string) => import(new URL(`../../src/pos/${path}`, import.meta.url).href);
    const [{ sizeValues: apiSizeValues }, { sizeHint }] = await Promise.all([api('online-store/catalog-query.ts'), api('verticals/sizeLadder.ts')]);
    const sizes = ['50', '52', '56', '62', '98-104', '98–104', '100', '100-102', '56-74', '164', '166', '158-170', '0–3 міс', '3–6 міс', '12–18 міс', '2–4 роки', '3-4 роки', '38', 'M', 'One size', '5 років'];
    for (const size of sizes) expect(sizeValues(v(null, size, sizeHint(size))), size).toEqual(apiSizeValues(size));
    expect(sizeValues(v('білий', null))).toEqual([]);
  });
});

describe('the groups of a product', () => {
  it('says the one colour once and leaves only the sizes to choose', () => {
    expect(shape([v('рожевий', '86'), v('рожевий', '92')])).toEqual({ colour: 'рожевий', groups: [[null, ['86', '92']]] });
    expect(shape([v(null, '86')])).toEqual({ colour: null, groups: [[null, ['86']]] });
  });

  it('keeps a group for each of two colours, the sizes in the till’s order', () => {
    expect(shape([v('блакитний', '80'), v('блакитний', '86'), v('рожевий', '80')])).toEqual({
      colour: null, groups: [['блакитний', ['80', '86']], ['рожевий', ['80']]],
    });
  });

  it('makes one list of a card whose colour is written on some variants only, in the order of the sizes', () => {
    expect(shape([v(null, '92'), v('блакитний', '80'), v('блакитний', '86')])).toEqual({ colour: null, groups: [[null, ['80', '86', '92']]] });
    // A size nobody can place leaves the API's order; a variant with no size stands last.
    expect(shape([v(null, '5 років'), v('рожевий', '80')]).groups).toEqual([[null, ['5 років', '80']]]);
    expect(shape([v('молочний', null), v(null, '92')]).groups).toEqual([[null, ['92', null]]]);
    expect(shape([v('червоний', null), v('червоний', '110')]).groups).toEqual([[null, ['110', null]]]);
  });

  it('never merges one size in two rows: only the colour tells them apart', () => {
    expect(shape([v(null, '92'), v('блакитний', '92')]).groups).toEqual([[null, ['92']], ['блакитний', ['92']]]);
  });

  it('reads the height a size reaches as the till’s ladder does', () => {
    const at = (size: string | null, hint: string | null = null) => reach(v(null, size, hint));
    expect([at('86'), at('98-104'), at('3–6 міс', '≈ 68 см'), at('1–2 роки', '≈ 86–92 см'), at('5 років'), at(null)]).toEqual([86, 104.5, 68, 92, null, null]);
  });

  it('compares a colour with its photo’s past case and spaces, and an empty one with nothing', () => {
    expect(sameColour('Рожевий ', 'рожевий')).toBe(true);
    expect(sameColour('', '')).toBe(false);
    expect(sameColour(null, null)).toBe(false);
  });

  it('does not make up a size the card leaves out', () => {
    const some = choiceOf([v('червоний', null), v('червоний', '110')]).groups[0]!;
    expect(some.variants.map((x) => unsized(x, some))).toEqual([null, 'Розмір не вказано']);
    const lone = choiceOf([v('червоний', null)]).groups[0]!;
    expect(unsized(lone.variants[0]!, lone)).toBe('Єдиний варіант');
  });
});

describe('the product page', () => {
  it('names neither «Інше» nor a colour among the sizes', async () => {
    const body = await page({ variants: [v('червоний', null), v('червоний', '110', '4–5 років'), v('червоний', '122', '6–7 років', false)] });
    expect(body).toContain('<p class="muted">Колір: червоний</p>');
    expect(body.match(/<legend>[^<]*/g)).toEqual(['<legend>Розмір']);
    expect(body).toContain('<span>Розмір не вказано</span>');
    expect(body).not.toContain('<span>червоний</span>');
    expect(body).toMatch(/<label class="chip none">\s*<input[^>]* disabled/);
    expect(body).not.toContain('data-shot');
  });

  it('gives a colour its own photo: a link to it beside the sizes, and what the script needs', async () => {
    const pink = { url: '/pos-uploads/pink.jpg', thumb_url: '/pos-uploads/pink.t.webp', image: null, color: 'Рожева' };
    const body = await page({
      variants: [v('біла', '86'), v('рожева', '86')],
      images: [{ url: DRESS.image_url!, thumb_url: DRESS.thumb_url!, image: DRESS.image!, color: null }, pink],
    });
    expect(body.match(/<legend>[^<]*/g)).toEqual(['<legend>біла', '<legend>рожева']);
    expect(body).toMatch(/<fieldset data-shot="photo-2" data-thumb="[^"]*\/pos-uploads\/pink\.t\.webp">/);
    expect(body).toMatch(/<a class="ev-swatch" href="#photo-2"><img src="[^"]*pink\.t\.webp" alt="Фото: рожева"/);
    expect(body.match(/data-shot=/g)).toHaveLength(1);
  });

  it('names the help’s second column after what it holds', async () => {
    expect(await page({ variants: [v(null, '86', '12–18 міс')] })).toContain('>Приблизно на вік</th>');
    expect(await page({ variants: [v(null, '2–3 роки', '≈ 98 см')] })).toContain('>Приблизно на зріст</th>');
    expect(await page({ variants: [v(null, '86', '12–18 міс'), v(null, '2–3 роки', '≈ 98 см')] })).toContain('>Приблизно відповідає</th>');
  });

  it('keeps the answer to a tap in the bar with the button, where the buyer looks', async () => {
    const bar = (await page({})).match(/<div class="ev-addbar">[\s\S]*?<\/div>/)![0];
    for (const part of ['data-chosen', 'data-avail', 'data-added', 'data-add>', 'role="status"']) expect(bar).toContain(part);
  });

  it('says the shop’s own articles, each size with its own, and nothing where the API or the card has none', async () => {
    const two = await page({ variants: [{ ...v(null, '86'), sku: 'т00057' }, { ...v(null, '92', null, false), sku: ' т00058 ' }] });
    expect(two).toContain('Артикул: <span data-articles>т00057, т00058</span>');
    expect(two.match(/data-article="[^"]*"/g)).toEqual(['data-article="т00057"', 'data-article="т00058"']);
    const four = ['86', '92', '98', '104'].map((size, i) => ({ ...v(null, size), sku: `000${i + 1}` }));
    expect(await page({ variants: four })).toContain('<span data-articles>0001 і ще 3</span>');
    expect(await page({ variants: [{ ...v(null, '86'), sku: '<b>1' }] })).toContain('<span data-articles>&lt;b&gt;1</span>');
    for (const sku of [undefined, null, ' ']) {
      const none = await page({ variants: [{ ...v(null, '86'), sku }] });
      expect(none).not.toContain('Артикул');
      expect(none).not.toContain('data-article');
    }
  });
});

describe('the page’s own script', () => {
  const SCRIPT = readFileSync(join(fileURLToPath(new URL('..', import.meta.url)), 'public/t/evelin/product.js'), 'utf8');

  function open(checked: number | null) {
    const attrs = (all: Record<string, string>) => ({ all, getAttribute: (k: string) => all[k] ?? null, setAttribute: (k: string, x: string) => { all[k] = x; } });
    const heard: Record<string, (event: unknown) => void> = {};
    const focused: number[] = [];
    const shown: unknown[] = [];
    const inputs = [['біла / 86', {}], ['рожева · 86', { 'data-shot': 'photo-2', 'data-thumb': '/pink' }]].map(([label, group], i) => ({
      ...attrs({ 'data-label': label as string, ...(i ? { 'data-article': 'т00058' } : {}) }), closest: () => ({ ...attrs(group as Record<string, string>), scrollIntoView: (how: unknown) => shown.push(how) }), focus: () => focused.push(i),
    }));
    let at = checked;
    const said = { textContent: '' };
    const articles = { textContent: 'т00057, т00058' };
    const reel = { scrollLeft: 0, firstElementChild: { offsetLeft: 16 } };
    const article = attrs({ 'data-image': '/cover' });
    const pick = {
      querySelector: (sel: string) => (sel === '[data-chosen]' ? said : sel.endsWith(':checked') ? (at === null ? null : inputs[at]) : inputs[0]),
      addEventListener: (type: string, run: (event: unknown) => void) => { heard[type] = run; },
    };
    const document = {
      querySelector: (sel: string) => ({ '[data-pick]': pick, '[data-product]': article, '.ev-reel': reel, '[data-articles]': articles })[sel] ?? null,
      getElementById: (key: string) => (key === 'photo-2' ? { offsetLeft: 418 } : null),
    };
    vm.runInNewContext(SCRIPT, { document, window: { addEventListener: (type: string, run: (event: unknown) => void) => { heard[type] = run; } } });
    return {
      said, reel, focused, shown, articles, image: () => article.all['data-image'],
      choose: (i: number) => { at = i; heard.change!({ target: inputs[i] }); },
      restore: (i: number) => { at = i; heard.pageshow!({}); },
      submit: () => heard.submit!({}),
    };
  }

  it('says the choice, moves to the colour’s photo and gives it to the cart; a colour without one goes under the cover', () => {
    const p = open(null);
    expect(p.said.textContent).toBe('');
    p.choose(1);
    expect([p.said.textContent, p.reel.scrollLeft, p.image()]).toEqual(['Обрано: рожева, 86 · ', 402, '/pink']);
    p.choose(0);
    expect([p.said.textContent, p.reel.scrollLeft, p.image()]).toEqual(['Обрано: біла, 86 · ', 402, '/cover']);
  });

  it('narrows the articles to the chosen size’s own; a size without one keeps them all', () => {
    const p = open(null);
    expect(p.articles.textContent).toBe('т00057, т00058');
    p.choose(1);
    expect(p.articles.textContent).toBe('т00058');
    p.choose(0);
    expect(p.articles.textContent).toBe('т00057, т00058');
  });

  it('leads a tap with nothing chosen to the sizes, and stays out of the way of one with a choice', () => {
    const p = open(null);
    p.submit();
    expect(p.focused).toEqual([0]);
    expect(p.shown).toEqual([{ block: 'center' }]);
    p.choose(1);
    p.submit();
    expect(p.focused).toEqual([0]);
  });

  it('knows a choice made before it ran and one the browser put back', () => {
    expect(open(1).image()).toBe('/pink');
    const p = open(null);
    p.restore(1);
    expect(p.said.textContent).toBe('Обрано: рожева, 86 · ');
  });
});
