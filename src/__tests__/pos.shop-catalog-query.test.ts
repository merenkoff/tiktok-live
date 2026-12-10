// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.shop-catalog-query.test.ts
//
// The storefront's catalogue query, pure (catalog-query.ts, track ПШ phase
// ПШ4-А): reading a request, sizes on the till's ladder, categories from
// several folders, the owner's ticks, the order — sold-out last, newest
// first — and the facets a page draws its filters from. A request with none of
// the new parameters must keep today's order by name; the database half is
// pos.online-store.test.ts.

import { describe, expect, it } from 'vitest';
import {
  CatalogQueryError,
  itemsOf,
  parseCatalogQuery,
  pickCatalogPage,
  shopLabelsOf,
  sizeValues,
  tagTree,
  type CatalogRow,
} from '../pos/online-store/catalog-query.js';

describe('parseCatalogQuery', () => {
  it('reads nothing as today’s request: by name, no filters, page 1', () => {
    expect(parseCatalogQuery({})).toEqual({
      sort: 'name', sizes: [], priceMin: null, priceMax: null, tags: [], label: null, sale: false, available: false, page: 1,
    });
  });

  it('takes a value or a repeated one, tidies sizes and swaps a reversed price', () => {
    const q = parseCatalogQuery({
      sort: 'new', size: ['74', '98/104', 'M', '74'], tag: ['3', '5'], label: 'hit',
      price_min: '700', price_max: '200', sale: '1', available: 'true', page: '2',
    });
    expect(q).toEqual({
      sort: 'new', sizes: ['74', '98-104', 'm'], priceMin: 200, priceMax: 700, tags: [3, 5],
      label: 'hit', sale: true, available: true, page: 2,
    });
    expect(parseCatalogQuery({ tag: '7' }).tags).toEqual([7]);
  });

  it('refuses in words what it cannot read', () => {
    const bad: Array<[Record<string, unknown>, string]> = [
      [{ sort: 'popular' }, 'Некоректне сортування'],
      [{ tag: 'x' }, 'Некоректна категорія'],
      [{ tag: '0' }, 'Некоректна категорія'],
      [{ label: 'vegan' }, 'Некоректна позначка'],
      [{ price_min: '-5' }, 'Некоректна ціна'],
      [{ price_max: '12.5' }, 'Некоректна ціна'],
      [{ sale: 'yes' }, 'Некоректне значення «розпродаж»'],
      [{ page: '0' }, 'Некоректна сторінка'],
      [{ size: 'x'.repeat(31) }, 'Некоректний розмір'],
    ];
    for (const [query, message] of bad) {
      expect(() => parseCatalogQuery(query)).toThrow(CatalogQueryError);
      expect(() => parseCatalogQuery(query)).toThrow(message);
    }
  });
});

describe('sizes on the ladder', () => {
  it('reads a height, a pair, months and years onto the rungs they cover', () => {
    expect(sizeValues('74')).toEqual(['74']);
    expect(sizeValues('68-74')).toEqual(['68', '74']);
    expect(sizeValues('98/104')).toEqual(['98', '104']);
    expect(sizeValues('6–9 міс')).toEqual(['74']);
    expect(sizeValues('0–3 міс')).toEqual(['56', '62']);
    expect(sizeValues('3–4 роки')).toEqual(['104']);
  });

  it('takes the next rung up for a height between two, keeps a size off the ladder as itself, and none for none', () => {
    expect(sizeValues('100')).toEqual(['104']);
    expect(sizeValues('M')).toEqual(['m']);
    expect(sizeValues('4')).toEqual(['4']); // a bare digit could be an age, a height or a shoe
    expect(sizeValues(null)).toEqual([]);
    expect(sizeValues('  ')).toEqual([]);
  });
});

describe('shopLabelsOf', () => {
  it('passes only the three site ticks, in their order — never a café’s dish labels', () => {
    expect(shopLabelsOf(['recommended', 'spicy', 'new', 'vegan', 'hit'])).toEqual(['new', 'hit', 'recommended']);
    expect(shopLabelsOf(null)).toEqual([]);
  });
});

// ── the page ─────────────────────────────────────────────────────────────────

let day = 0;
const at = () => new Date(Date.UTC(2026, 11, 1 + day++)).toISOString();

/** One variant row; products come in the order of their rows (by name, as the SQL reads them). */
function row(id: number, created: string, size: string | null, price: number, free: number, extra: Partial<CatalogRow> = {}): CatalogRow {
  return { product_id: id, created_at: created, menu_labels: [], size, price_cents: price * 100, compare_at_cents: null, free, ...extra };
}

// «Боді» (oldest, 74 and 80 in stock), «Комбінезон» (98-104, sold out),
// «Сукня» (newest, 6–9 міс, a markdown, «Хіт»), «Чоловічок» (68-74 and an «M»
// off the ladder, «Новинка»).
const BODY = at();
const OVERALL = at();
const CHOLOVICHOK = at();
const DRESS = at();
const ROWS: CatalogRow[] = [
  row(1, BODY, '74', 250, 2),
  row(1, BODY, '80', 250, 0),
  row(1, BODY, '86', 250, 1),
  row(2, OVERALL, '98-104', 900, 0),
  row(3, DRESS, '6–9 міс', 450, 1, { compare_at_cents: 60000, menu_labels: ['hit', 'spicy'] }),
  row(4, CHOLOVICHOK, '68-74', 320, 3, { menu_labels: ['new'] }),
  row(4, CHOLOVICHOK, 'M', 360, 1, { menu_labels: ['new'] }),
];
// Tags: folder «Сезон» (10) with «Літо» (11) and «Осінь» (12); folder «Вік» (20) with «1 рік» (21).
const TREE = tagTree([
  { id: 10, parent_id: null }, { id: 11, parent_id: 10 }, { id: 12, parent_id: 10 },
  { id: 20, parent_id: null }, { id: 21, parent_id: 20 },
]);
const TAGS = new Map([[1, [11, 21]], [2, [12]], [3, [11]], [4, [12, 21]]]);
const ITEMS = itemsOf(ROWS, TAGS);

const page = (query: Record<string, unknown>) => pickCatalogPage(ITEMS, parseCatalogQuery(query), TREE, { variantCount: ROWS.length });

describe('pickCatalogPage', () => {
  it('keeps today’s order by name, sold-out where it falls, when no order is asked', () => {
    expect(page({}).ids).toEqual([1, 2, 3, 4]);
  });

  it('puts the newest first and what is sold out last', () => {
    expect(page({ sort: 'new' }).ids).toEqual([3, 4, 1, 2]);
  });

  it('orders by the cheapest size in stock, sold-out last either way', () => {
    expect(page({ sort: 'price_asc' }).ids).toEqual([1, 4, 3, 2]);
    expect(page({ sort: 'price_desc' }).ids).toEqual([3, 4, 1, 2]);
  });

  it('finds a size only in stock, through the ladder', () => {
    expect(page({ size: '74' }).ids).toEqual([1, 3, 4]); // «74», «6–9 міс», «68-74»
    expect(page({ size: '80' }).ids).toEqual([]); // the «80» is sold out
    expect(page({ size: '104' }).ids).toEqual([]); // «98-104» is sold out
    expect(page({ size: 'M' }).ids).toEqual([4]);
    expect(page({ size: ['68', '86'] }).ids).toEqual([1, 4]);
  });

  it('asks the size and the price of one and the same variant', () => {
    // «Чоловічок» has 68-74 at 320 and M at 360: «M up to 340» is no one.
    expect(page({ size: 'M', price_max: '340' }).ids).toEqual([]);
    expect(page({ size: 'M', price_min: '350' }).ids).toEqual([4]);
    expect(page({ price_min: '300', price_max: '500' }).ids).toEqual([3, 4]);
  });

  it('takes any category within a folder and every folder named', () => {
    expect(page({ tag: ['11', '12'] }).ids).toEqual([1, 2, 3, 4]); // Літо or Осінь
    expect(page({ tag: ['11', '21'] }).ids).toEqual([1]); // Літо and 1 рік
    expect(page({ tag: '10' }).ids).toEqual([1, 2, 3, 4]); // a folder means everything under it
    expect(page({ tag: '999' }).ids).toEqual([]); // not the store's
  });

  it('filters by the owner’s tick, a markdown, and what is in stock', () => {
    expect(page({ label: 'new' }).ids).toEqual([4]);
    expect(page({ label: 'hit' }).ids).toEqual([3]);
    expect(page({ sale: '1' }).ids).toEqual([3]);
    expect(page({ available: '1' }).ids).toEqual([1, 3, 4]);
  });

  it('counts each filter without its own choice, products not pieces, a chosen size kept at 0', () => {
    const { facets, total } = page({ size: '74', tag: '11' });
    expect(total).toBe(2);
    expect(facets!.sizes).toEqual([
      { value: '74', label: '74', hint: '6–9 міс', count: 2 },
      { value: '86', label: '86', hint: '12–18 міс', count: 1 },
    ]);
    expect(page({ size: '104' }).facets!.sizes.find((s) => s.value === '104')).toEqual({
      value: '104', label: '104', hint: expect.any(String), count: 0,
    });
    const all = page({}).facets!;
    expect(all.sizes.map((s) => s.label)).toEqual(['68', '74', '86', 'M']); // a size off the ladder last, as written
    expect(all.price).toEqual({ min: 250, max: 900 });
    expect(all.labels).toEqual({ new: 1, hit: 1, recommended: 0 });
    expect(all.sale).toBe(1);
  });

  it('gives each card the price it is ordered by: the cheapest in stock, or the one that answers the size and price asked', () => {
    const plain = page({});
    expect(plain.prices.get(1)).toEqual({ cents: 25000, compare_at_cents: null, from: false });
    expect(plain.prices.get(2)).toEqual({ cents: 90000, compare_at_cents: null, from: false }); // sold out: its own price
    expect(plain.prices.get(3)).toEqual({ cents: 45000, compare_at_cents: 60000, from: false });
    expect(plain.prices.get(4)).toEqual({ cents: 32000, compare_at_cents: null, from: true }); // 320 and 360
    // «M» only: the card says the M's price, not «від 320».
    expect(page({ size: 'M' }).prices.get(4)).toEqual({ cents: 36000, compare_at_cents: null, from: false });

    // «Сукня»: 68 at 120 and 74 at 400; «Боді»: 74 at 300. Size 74, cheapest first:
    // the dress is 400 there, so the bodysuit leads and the dress's card says 400.
    const rows = [row(50, BODY, '68', 120, 1), row(50, BODY, '74', 400, 1), row(51, BODY, '74', 300, 1)];
    const q = (query: Record<string, unknown>) =>
      pickCatalogPage(itemsOf(rows, new Map()), parseCatalogQuery(query), TREE, { variantCount: rows.length });
    expect(q({ sort: 'price_asc' }).ids).toEqual([50, 51]);
    const sized = q({ sort: 'price_asc', size: '74' });
    expect(sized.ids).toEqual([51, 50]);
    expect(sized.prices.get(50)).toEqual({ cents: 40000, compare_at_cents: null, from: false });
    expect(sized.facets!.price).toEqual({ min: 300, max: 400 });
    // A cheap size sold out never sets the price of a card that has one in stock.
    const soldCheap = [row(60, BODY, '68', 120, 0), row(60, BODY, '74', 350, 1)];
    const one = pickCatalogPage(itemsOf(soldCheap, new Map()), parseCatalogQuery({}), TREE, { variantCount: 2 });
    expect(one.prices.get(60)).toEqual({ cents: 35000, compare_at_cents: null, from: false });
  });

  it('cuts pages of 48 and has no facets for a store too large to count them', () => {
    const many = Array.from({ length: 50 }, (_, k) => row(100 + k, BODY, '74', 100, 1));
    const big = pickCatalogPage(itemsOf(many, new Map()), parseCatalogQuery({ page: '2' }), TREE, { variantCount: 20_001 });
    expect(big.ids).toEqual([148, 149]);
    expect([big.total, big.pages]).toEqual([50, 2]);
    expect(big.facets).toBeNull();
  });
});
