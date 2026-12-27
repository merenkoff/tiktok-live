// The catalogue a list page asks for (track ПШ, ПШ4-А): the buyer's order and
// filters read from the page's own address, what goes to the API, and that a
// store on the base template asks exactly what it always asked.

import { describe, expect, it } from 'vitest';
import { buildServer } from '../src/server.js';
import { StorefrontApi } from '../src/api.js';
import { catalogParams, filterCount, isFiltered, listParams, readListFilters, withApplied } from '../src/catalogQuery.js';
import type { CatalogApplied, ShopPage, ShopProduct } from '../src/types.js';
import { DRESS, NO_TEMPLATES, SHOP, fakeApi } from './fixtures.js';

const CONFIG = { apiBase: 'https://api.example.test', publicBase: 'https://shop.example.test', port: 0 };

describe('readListFilters', () => {
  it('reads the order, sizes, price, categories, a tick, markdowns and «in stock», the template’s order when none is named', () => {
    expect(readListFilters({}, 'new')).toEqual({ sort: 'new', size: [], tag: [], sale: false, available: false });
    expect(
      readListFilters(
        {
          sort: 'price_asc',
          size: ['74', '80', '74'],
          price_min: '700',
          price_max: '200',
          tag: ['3', '5'],
          label: 'hit',
          sale: '1',
          available: '1',
        },
        'new'
      )
    ).toEqual({
      sort: 'price_asc',
      size: ['74', '80'],
      price_min: 200,
      price_max: 700,
      tag: [3, 5],
      label: 'hit',
      sale: true,
      available: true,
    });
  });

  it('drops what is not ours rather than sending it on', () => {
    expect(
      readListFilters(
        {
          sort: 'popular',
          size: ['x'.repeat(31)],
          price_min: '-1',
          price_max: '1e3',
          tag: ['0', 'abc'],
          label: 'vegan',
          sale: 'yes',
          available: 'yes',
        },
        'new'
      )
    ).toEqual({ sort: 'new', size: [], tag: [], sale: false, available: false });
  });

  it('takes the sizes as the API understood them, so a chosen chip is ticked', () => {
    const asked = readListFilters({ size: ['M', '98/104'] }, 'new');
    expect(withApplied(asked, { size: ['m', '98-104'] }).size).toEqual(['m', '98-104']);
    expect(withApplied(asked, undefined)).toBe(asked);
  });
});

describe('what a list page says about its filters', () => {
  const plain = readListFilters({}, 'new');
  const narrowed = readListFilters({ size: ['74', '80'], price_max: '400', available: '1' }, 'new');

  it('counts the filters a buyer set, never the order', () => {
    expect(filterCount(plain)).toBe(0);
    expect(filterCount(readListFilters({ sort: 'price_desc' }, 'new'))).toBe(0);
    expect(filterCount(narrowed)).toBe(4); // two sizes, a price, «in stock»
    expect(filterCount(readListFilters({ label: 'hit', sale: '1' }, 'new'))).toBe(2);
  });

  it('calls a reordered or narrowed page filtered — one not to index', () => {
    expect(isFiltered(plain, 'new')).toBe(false);
    expect(isFiltered(readListFilters({ sort: 'price_desc' }, 'new'), 'new')).toBe(true);
    expect(isFiltered(narrowed, 'new')).toBe(true);
    expect(isFiltered(readListFilters({ sale: '1' }, 'new'), 'new')).toBe(true);
  });

  it('writes the filters back for the pager’s links, leaving the template’s own order out', () => {
    expect(listParams(plain, 'new').toString()).toBe('');
    expect(listParams(narrowed, 'new').toString()).toBe('size=74&size=80&price_max=400&available=1');
    expect(listParams(readListFilters({ sort: 'price_asc' }, 'new'), 'new').toString()).toBe('sort=price_asc');
    expect(listParams(readListFilters({ label: 'hit', sale: '1' }, 'new'), 'new').toString()).toBe('label=hit&sale=1');
  });
});

describe('catalogParams', () => {
  it('keeps the base request’s order of keys and repeats what repeats', () => {
    expect(catalogParams({ tag: 1, page: 2 }).toString()).toBe('tag=1&page=2');
    expect(
      catalogParams({ tag: [1, 3], q: 'боді', sort: 'new', size: ['74', '80'], price_min: 100, label: 'hit', sale: true, available: true }).toString()
    ).toBe(`tag=1&tag=3&q=${encodeURIComponent('боді')}&sort=new&size=74&size=80&price_min=100&label=hit&sale=1&available=1`);
  });
});

/** A shop with a second top folder: «Вік» (3) with «1 рік» (4); «Сукні» (2) sits under «Дівчаткам» (1). */
const SHOP_TWO_FOLDERS = {
  ...SHOP,
  categories: [...SHOP.categories, { id: 3, parent_id: null, name: 'Вік' }, { id: 4, parent_id: 3, name: '1 рік' }],
};

/** A catalogue answer with what the API understood and its facets (ПШ4-А). */
function listing(products: ShopProduct[], applied: Partial<CatalogApplied>, extra: Partial<ShopPage> = {}): ShopPage {
  return {
    products,
    page: 1,
    pages: 1,
    total: products.length,
    applied: { sort: 'new', size: [], price_min: null, price_max: null, tag: [], label: null, sale: false, available: false, ...applied },
    facets: {
      sizes: [
        { value: '74', label: '74', hint: '6–9 міс', count: 2 },
        { value: 'm', label: 'M', hint: null, count: 1 },
      ],
      price: { min: 120, max: 690 },
      labels: { new: 1, hit: 1, recommended: 4 },
      sale: 1,
    },
    ...extra,
  };
}

/** The store as its buyers get it — «Evelin» draws with its own template, whose lists read filters. */
function app(answers: Record<string, { status: number; body: unknown }> = {}, templates?: typeof NO_TEMPLATES) {
  const fake = fakeApi(answers);
  return { server: buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, fake.fetchImpl), templates }), calls: fake.calls };
}
const catalogCalls = (calls: Array<{ url: string }>) => calls.map((c) => c.url).filter((u) => u.includes('/catalog'));
const API = '/api/pos/public/shop/evelin';

describe('what the storefront asks the API', () => {
  it('on the base template, exactly what it always asked — filters in the address are not read', async () => {
    const { server, calls } = app({}, NO_TEMPLATES);
    await server.inject({ url: '/evelin/c/1?sort=price_asc&size=74&available=1' });
    await server.inject({ url: '/evelin/' });
    await server.inject({ url: '/evelin/search?label=hit' });
    expect(catalogCalls(calls)).toEqual([`${API}/catalog?tag=1`, `${API}/catalog`]);
  });

  it('on the «Evelin» template, the buyer’s filters and the newest first; shelves ask for goods in stock', async () => {
    const { server, calls } = app();
    await server.inject({ url: '/evelin/c/1?size=74&price_max=400&available=1' });
    expect(catalogCalls(calls)).toContain(`${API}/catalog?tag=1&sort=new&size=74&price_max=400&available=1`);
    calls.length = 0;
    await server.inject({ url: '/evelin/' });
    const asked = catalogCalls(calls);
    expect(asked).toContain(`${API}/catalog?sort=new`);
    expect(asked).toContain(`${API}/catalog?sort=new&label=recommended&available=1`);
    expect(asked).toContain(`${API}/catalog?sort=new&label=hit&available=1`);
    expect(asked).toContain(`${API}/catalog?sort=new&sale=1&available=1`);
  });

  it('reads no shelves past the home page’s first page', async () => {
    const { server, calls } = app();
    await server.inject({ url: '/evelin/?page=2' });
    expect(catalogCalls(calls)).toEqual([`${API}/catalog?page=2&sort=new`]);
  });

  it('passes on only categories of another folder — one beside the page’s own would widen it — and never more than the API takes', async () => {
    const { server, calls } = app({ [API]: { status: 200, body: SHOP_TWO_FOLDERS } });
    // «Сукні» (2): «Дівчаткам» (1) is its own folder, 999 is not the store's — only «1 рік» (4) narrows.
    await server.inject({ url: '/evelin/c/2?tag=4&tag=1&tag=999' });
    expect(catalogCalls(calls)).toEqual([`${API}/catalog?tag=2&tag=4&sort=new`]);
  });

  it('asks for the page’s own category and at most nineteen more — the API refuses a twenty-first', async () => {
    // Twenty-five categories under «Вік» (3): another folder than «Дівчаткам» (1).
    const ages = Array.from({ length: 25 }, (_, k) => ({ id: 100 + k, parent_id: 3, name: `${k + 1} рік` }));
    const { server, calls } = app({ [API]: { status: 200, body: { ...SHOP_TWO_FOLDERS, categories: [...SHOP_TWO_FOLDERS.categories, ...ages] } } });
    const asked = ages.map((c) => `tag=${c.id}`).join('&');
    await server.inject({ url: `/evelin/c/1?${asked}` });
    const [call] = catalogCalls(calls);
    const tags = new URLSearchParams(call!.split('?')[1]).getAll('tag');
    expect(tags).toHaveLength(20);
    expect(tags[0]).toBe('1');
  });

  it('opens a shelf’s «Усі» as the list of its tick, with no words asked', async () => {
    const { server, calls } = app();
    await server.inject({ url: '/evelin/search?label=hit&available=1' });
    await server.inject({ url: '/evelin/search?sale=1' });
    expect(catalogCalls(calls)).toEqual([`${API}/catalog?sort=new&label=hit&available=1`, `${API}/catalog?sort=new&sale=1`]);
  });

  it('draws no filters and no shelves on an API that does not say what it understood', async () => {
    const { server } = app();
    const page = await server.inject({ url: '/evelin/c/1?size=74' });
    expect(page.statusCode).toBe(200);
    expect(page.body).not.toContain('ev-filters');
    const home = await server.inject({ url: '/evelin/' });
    expect(home.body).not.toContain('ev-shelf');
    expect(home.body).toContain('<h2>Каталог</h2>');
  });
});

describe('what a list page draws', () => {
  it('keeps the buyer’s filters in the pager’s links', async () => {
    const { server } = app({
      [`${API}/catalog?tag=1&sort=price_asc&size=74&available=1`]: {
        status: 200,
        body: listing([DRESS], { sort: 'price_asc', size: ['74'], tag: [1], available: true }, { pages: 3, total: 100 }),
      },
    });
    const res = await server.inject({ url: '/evelin/c/1?sort=price_asc&size=74&available=1' });
    expect(res.body).toContain('href="/evelin/c/1?sort=price_asc&amp;size=74&amp;available=1&amp;page=2"');
  });

  it('ticks a size as the API understood it, and keeps a chosen size the facets do not list', async () => {
    const { server } = app({
      [`${API}/catalog?tag=1&sort=new&size=M&size=200`]: {
        status: 200,
        body: listing([DRESS], { size: ['m', '200'], tag: [1] }),
      },
    });
    const res = await server.inject({ url: '/evelin/c/1?size=M&size=200' });
    expect(res.body).toContain('<input type="checkbox" name="size" value="m" checked><span>M</span>');
    expect(res.body).toContain('<input type="checkbox" name="size" value="200" checked><span>200</span>');
    expect(res.body).toContain('<summary aria-controls="ev-filter-panel">Фільтри (2)</summary>');
  });

  it('shows a category or a tick from the address as a chip to take off, never a hidden filter', async () => {
    const { server } = app({
      [API]: { status: 200, body: SHOP_TWO_FOLDERS },
      [`${API}/catalog?tag=2&tag=4&sort=new&label=new`]: {
        status: 200,
        body: listing([DRESS], { tag: [2, 4], label: 'new' }),
      },
    });
    const res = await server.inject({ url: '/evelin/c/2?tag=4&label=new' });
    expect(res.body).toContain('<input type="checkbox" name="tag" value="4" checked><span>1 рік</span>');
    expect(res.body).toContain('<input type="checkbox" name="label" value="new" checked><span>Новинки</span>');
    expect(res.body).not.toContain('type="hidden" name="tag"');
    expect(res.body).toContain('<summary aria-controls="ev-filter-panel">Фільтри (2)</summary>');
  });

  it('titles a shelf’s whole list as the shelf, keeps its tick through the form and the pager, and does not count it', async () => {
    const { server } = app({
      [`${API}/catalog?sort=new&label=hit&available=1`]: {
        status: 200,
        body: listing([DRESS], { label: 'hit', available: true }, { pages: 2, total: 60 }),
      },
    });
    const res = await server.inject({ url: '/evelin/search?label=hit&available=1' });
    expect(res.body).toContain('<h1>Хіти</h1>');
    expect(res.body).toContain('<input type="hidden" name="label" value="hit">');
    expect(res.body).toContain('<summary aria-controls="ev-filter-panel">Фільтри (1)</summary>'); // «in stock» only
    expect(res.body).toContain('href="/evelin/search?available=1&amp;label=hit&amp;page=2"');
    expect(res.body).toContain('href="/evelin/search?label=hit">Скинути</a>');
  });

  it('keeps a search’s words in the filters and the pager', async () => {
    const { server } = app({
      [`${API}/catalog?q=%D0%B1%D0%BE%D0%B4%D1%96&sort=new&size=74`]: {
        status: 200,
        body: listing([DRESS], { size: ['74'] }, { pages: 2, total: 60 }),
      },
    });
    const res = await server.inject({ url: `/evelin/search?q=${encodeURIComponent('боді')}&size=74` });
    expect(res.body).toContain('<input type="hidden" name="q" value="боді">');
    expect(res.body).toContain(`href="/evelin/search?size=74&amp;q=${encodeURIComponent('боді')}&amp;page=2"`);
  });

  it('prices a card as the list ordered it, not by a sold-out size', async () => {
    const sized: ShopProduct = { ...DRESS, price_from_cents: 12000, list_price: { cents: 40000, compare_at_cents: null, from: false } };
    const { server } = app({
      [`${API}/catalog?tag=1&sort=price_asc&size=74`]: { status: 200, body: listing([sized], { sort: 'price_asc', size: ['74'], tag: [1] }) },
    });
    const res = await server.inject({ url: '/evelin/c/1?sort=price_asc&size=74' });
    expect(res.body).toContain('<span class="ev-price"><span class="price">400 ₴</span></span>');
    expect(res.body).not.toContain('120 ₴</span>');
  });
});
