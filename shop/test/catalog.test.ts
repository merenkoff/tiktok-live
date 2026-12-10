// The catalogue a list page asks for (track ПШ, ПШ4-А): the buyer's order and
// filters read from the page's own address, what goes to the API, and that a
// store on the base template asks exactly what it always asked.

import { describe, expect, it } from 'vitest';
import { buildServer } from '../src/server.js';
import { StorefrontApi } from '../src/api.js';
import { catalogParams, filterCount, isFiltered, listParams, readListFilters } from '../src/catalogQuery.js';
import { fakeApi } from './fixtures.js';

const CONFIG = { apiBase: 'https://api.example.test', publicBase: 'https://shop.example.test', port: 0 };

describe('readListFilters', () => {
  it('reads the order, sizes, price, categories and «in stock», the template’s order when none is named', () => {
    expect(readListFilters({}, 'new')).toEqual({ sort: 'new', size: [], tag: [], available: false });
    expect(
      readListFilters(
        { sort: 'price_asc', size: ['74', '80', '74'], price_min: '700', price_max: '200', tag: ['3', '5'], available: '1' },
        'new'
      )
    ).toEqual({ sort: 'price_asc', size: ['74', '80'], price_min: 200, price_max: 700, tag: [3, 5], available: true });
  });

  it('drops what is not ours rather than sending it on', () => {
    expect(
      readListFilters({ sort: 'popular', size: ['x'.repeat(31)], price_min: '-1', price_max: '1e3', tag: ['0', 'abc'], available: 'yes' }, 'new')
    ).toEqual({ sort: 'new', size: [], tag: [], available: false });
  });
});

describe('what a list page says about its filters', () => {
  const plain = readListFilters({}, 'new');
  const narrowed = readListFilters({ size: ['74', '80'], price_max: '400', available: '1' }, 'new');

  it('counts the filters a buyer set, never the order', () => {
    expect(filterCount(plain)).toBe(0);
    expect(filterCount(readListFilters({ sort: 'price_desc' }, 'new'))).toBe(0);
    expect(filterCount(narrowed)).toBe(4); // two sizes, a price, «in stock»
  });

  it('calls a reordered or narrowed page filtered — one not to index', () => {
    expect(isFiltered(plain, 'new')).toBe(false);
    expect(isFiltered(readListFilters({ sort: 'price_desc' }, 'new'), 'new')).toBe(true);
    expect(isFiltered(narrowed, 'new')).toBe(true);
  });

  it('writes the filters back for the pager’s links, leaving the template’s own order out', () => {
    expect(listParams(plain, 'new').toString()).toBe('');
    expect(listParams(narrowed, 'new').toString()).toBe('size=74&size=80&price_max=400&available=1');
    expect(listParams(readListFilters({ sort: 'price_asc' }, 'new'), 'new').toString()).toBe('sort=price_asc');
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

describe('what the storefront asks the API', () => {
  function app() {
    const fake = fakeApi();
    return { server: buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, fake.fetchImpl) }), calls: fake.calls };
  }
  const catalogCalls = (calls: Array<{ url: string }>) => calls.map((c) => c.url).filter((u) => u.includes('/catalog'));

  it('on the base template, exactly what it always asked — filters in the address are not read', async () => {
    const { server, calls } = app();
    await server.inject({ url: '/evelin/c/1?sort=price_asc&size=74&available=1' });
    await server.inject({ url: '/evelin/' });
    expect(catalogCalls(calls)).toEqual(['/api/pos/public/shop/evelin/catalog?tag=1', '/api/pos/public/shop/evelin/catalog']);
  });

  it('on the «Evelin» look, the buyer’s filters and the newest first', async () => {
    const { server, calls } = app();
    await server.inject({ url: '/evelin/c/1?size=74&price_max=400&tag=2&available=1&look=atelier' });
    expect(catalogCalls(calls)).toContain('/api/pos/public/shop/evelin/catalog?tag=1&tag=2&sort=new&size=74&price_max=400&available=1');
    calls.length = 0;
    await server.inject({ url: '/evelin/?look=atelier' });
    const asked = catalogCalls(calls);
    expect(asked).toContain('/api/pos/public/shop/evelin/catalog?sort=new');
    expect(asked).toContain('/api/pos/public/shop/evelin/catalog?sort=new&label=recommended');
    expect(asked).toContain('/api/pos/public/shop/evelin/catalog?sort=new&label=hit');
    expect(asked).toContain('/api/pos/public/shop/evelin/catalog?sort=new&sale=1');
  });

  it('draws no filters and no shelves on an API that does not say what it understood', async () => {
    const { server } = app();
    const page = await server.inject({ url: '/evelin/c/1?size=74&look=atelier' });
    expect(page.statusCode).toBe(200);
    expect(page.body).not.toContain('ev-filters');
    const home = await server.inject({ url: '/evelin/?look=atelier' });
    expect(home.body).not.toContain('ev-shelf');
    expect(home.body).toContain('<h2>Каталог</h2>');
  });
});
