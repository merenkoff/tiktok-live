// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { afterEach, describe, expect, it } from 'vitest';
import type { Product } from '../types';
import { forgetCatalogue, freshCatalogue, keepCatalogue, searchSidebar } from './sidebarSearch';

function product(id: number, name: string, patch: Partial<Product> = {}): Product {
  return { id, name, description: null, image_url: null, is_active: true, sellable: true, tag_ids: [], variants: [], ...patch } as Product;
}

const PAGES = [
  { label: 'Товари', to: '/admin/products' },
  { label: 'Техкарти', to: '/admin/tech-cards' },
  { label: 'Склад', to: '/admin/stock' },
];
const PRODUCTS = [
  product(1, 'Латте', { kind: 'composite', stock_mode: 'derived' }),
  product(2, 'Айс-латте'),
  product(3, 'Молоко вівсяне', { sellable: false }),
  product(4, 'Соус демі-глас', { sellable: false, kind: 'composite' }),
  product(5, 'Латте старий', { is_active: false }),
  product(6, 'Склянка'),
];

afterEach(() => forgetCatalogue());

describe('searchSidebar', () => {
  it('finds a dish by name — a name that starts with the query first — and offers its tech card', () => {
    const hits = searchSidebar('лат', PAGES, PRODUCTS, { recipes: true });
    expect(hits.map((h) => h.title)).toEqual(['Латте', 'Айс-латте', 'Латте старий']);
    expect(hits[0]).toMatchObject({ to: '/admin/products/1', hint: 'є рецепт', recipeTo: '/admin/tech-cards?open=1' });
    expect(hits[1].recipeTo).toBeUndefined();
  });

  it('says what a thing is: an ingredient, a prep', () => {
    expect(searchSidebar('молоко', PAGES, PRODUCTS)[0].hint).toBe('інгредієнт');
    expect(searchSidebar('демі', PAGES, PRODUCTS)[0].hint).toBe('заготовка');
  });

  it('finds a section by its menu label, before the products', () => {
    const hits = searchSidebar('скл', PAGES, PRODUCTS);
    expect(hits.map((h) => [h.kind, h.title])).toEqual([
      ['page', 'Склад'],
      ['product', 'Склянка'],
    ]);
  });

  it('offers an archived card after every live one, says so, and opens the archive on it', () => {
    const hits = searchSidebar('латте', PAGES, PRODUCTS, { recipes: true });
    // «Латте старий» starts with the word and «Айс-латте» does not — live goes first all the same.
    expect(hits.map((h) => h.title)).toEqual(['Латте', 'Айс-латте', 'Латте старий']);
    expect(hits[2].hint).toBe('в архіві');
    expect(hits[2].recipeTo).toBeUndefined();
    const to = new URL(hits[2].to, 'https://x');
    expect(to.pathname).toBe('/admin/products');
    expect(to.searchParams.get('tag')).toBe('archived');
    expect(to.searchParams.get('q')).toBe('Латте старий');
    // The live ones fill the list first.
    expect(searchSidebar('латте', PAGES, PRODUCTS, { limit: 2 }).map((h) => h.title)).toEqual(['Латте', 'Айс-латте']);
  });

  describe('by an article or a barcode', () => {
    const v = (id: number, sku: string | null, barcode: string | null, is_active = true) =>
      ({ id, product_id: 0, attributes: {}, label: '', unit: 'шт', sku, barcode, price_cents: 0, is_active }) as unknown as Product['variants'][number];
    const GOODS = [
      product(20, 'Ромпер', { variants: [v(201, '000025', '2900000001022')] }),
      product(21, 'Костюм', { is_active: false, variants: [v(211, '0000102', '2900000000070', false)] }),
      product(22, 'Худі', { variants: [v(221, 'т00060', null), v(222, 'т00061', null, false)] }),
      product(23, 'Боді 0000102-х', { variants: [v(231, '00001020', null)] }),
    ];

    it('puts the card whose whole article was typed first, though it is in the archive, and says so', () => {
      const hits = searchSidebar('0000102', PAGES, GOODS);
      // «Ромпер» only has the digits inside its barcode — that is not a hit.
      expect(hits.map((h) => h.title)).toEqual(['Костюм', 'Боді 0000102-х']);
      expect(hits[0].hint).toBe('арт. 0000102 · в архіві');
      expect(new URL(hits[0].to, 'https://x').searchParams.get('q')).toBe('0000102');
      expect(hits[1]).toMatchObject({ hint: 'арт. 00001020', to: '/admin/products/23' });
    });

    it('finds a live card in any case, by a piece of the article and by a whole barcode', () => {
      expect(searchSidebar('Т00060', PAGES, GOODS)[0]).toMatchObject({ title: 'Худі', hint: 'арт. т00060', to: '/admin/products/22' });
      expect(searchSidebar('0006', PAGES, GOODS).map((h) => h.hint)).toEqual(['арт. т00060']);
      expect(searchSidebar('2900000001022', PAGES, GOODS)[0]).toMatchObject({ title: 'Ромпер', hint: 'арт. 000025' });
      expect(searchSidebar('102', PAGES, GOODS).map((h) => h.title)).toEqual(['Боді 0000102-х']); // by its name
    });

    it('leads to a live card by the article of its archived variant, and says which it is', () => {
      expect(searchSidebar('т00061', PAGES, GOODS)[0]).toMatchObject({ hint: 'арт. т00061 · варіант в архіві', to: '/admin/products/22' });
    });

    it('is off for someone who is shown no articles', () => {
      expect(searchSidebar('т00060', PAGES, GOODS, { codes: false })).toEqual([]);
    });
  });

  it('needs every word, and offers no tech card to someone who may not open them', () => {
    expect(searchSidebar('латте айс', PAGES, PRODUCTS).map((h) => h.title)).toEqual(['Айс-латте']);
    expect(searchSidebar('латте', PAGES, PRODUCTS, { recipes: false })[0].recipeTo).toBeUndefined();
    expect(searchSidebar('  ', PAGES, PRODUCTS)).toEqual([]);
  });

  it('keeps the catalogue a minute', () => {
    expect(freshCatalogue()).toBeNull();
    keepCatalogue(PRODUCTS, 1_000);
    expect(freshCatalogue(30_000)?.fresh).toBe(true);
    expect(freshCatalogue(62_000)).toMatchObject({ fresh: false });
    expect(freshCatalogue(62_000)?.products).toHaveLength(PRODUCTS.length);
  });
});
