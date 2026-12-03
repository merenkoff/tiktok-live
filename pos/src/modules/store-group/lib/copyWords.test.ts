// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import { chunks, mergeResults } from './copyApi';
import { copyResult, copyRow, sourceProduct } from './copyFixtures';
import { canMakeNew, countsText, linkText, visibleProducts } from './copyWords';

describe('the words of the menu copy', () => {
  it('says what a card will be linked to, and how it was matched', () => {
    const row = copyRow({ status: 'update', target: { id: 9, name: 'Маргарита' }, matched_by: 'sku' });
    expect(linkText(row, 'preview')).toBe('Буде зв’язано з наявною «Маргарита» — той самий артикул');
    expect(linkText(row, 'apply')).toBe('Оновлено «Маргарита» — той самий артикул');
    expect(linkText(copyRow(), 'preview')).toBeNull();
  });

  it('offers «a new card instead» only for a match the server found by itself', () => {
    expect(canMakeNew(copyRow({ status: 'update', matched_by: 'name' }))).toBe(true);
    expect(canMakeNew(copyRow({ status: 'update', matched_by: 'chosen' }))).toBe(false);
    expect(canMakeNew(copyRow({ status: 'create' }))).toBe(false);
    expect(canMakeNew(copyRow({ status: 'skip', matched_by: 'map' }))).toBe(false);
  });

  it('counts what will happen, and what did', () => {
    expect(countsText({ create: 2, update: 1, skip: 0, refuse: 1 }, 'preview')).toBe('2 нові, 1 оновиться, 1 не скопіюється');
    expect(countsText({ create: 5, update: 0, skip: 1, refuse: 0 }, 'apply')).toBe('створено 5, 1 пропущено');
    expect(countsText({ create: 0, update: 0, skip: 0, refuse: 0 }, 'preview')).toBe('Нічого не змінюється');
  });

  it('shows dishes, or ingredients and preps, by name or tag', () => {
    const list = [
      sourceProduct({ id: 1 }),
      sourceProduct({ id: 2, name: 'Тісто', sellable: false, tags: [] }),
      sourceProduct({ id: 3, name: 'Лате', kind: 'simple', tags: ['Кава'] }),
    ];
    expect(visibleProducts(list, 'dishes', '').map((p) => p.id)).toEqual([1, 3]);
    expect(visibleProducts(list, 'ingredients', '').map((p) => p.id)).toEqual([2]);
    expect(visibleProducts(list, 'all', 'кава').map((p) => p.id)).toEqual([3]);
  });

  it('cuts a long choice into parts of 200 and puts the answers back together', () => {
    const ids = Array.from({ length: 450 }, (_, i) => i + 1);
    expect(chunks(ids).map((part) => part.length)).toEqual([200, 200, 50]);
    const merged = mergeResults([
      copyResult({ counts: { create: 1, update: 0, skip: 0, refuse: 0 }, ingredients: ['Тісто'], tags: ['Піца'] }),
      copyResult({
        products: [copyRow({ source_id: 2 })],
        counts: { create: 0, update: 1, skip: 0, refuse: 1 },
        ingredients: ['Тісто', 'Сир'],
      }),
    ]);
    expect(merged?.products.map((p) => p.source_id)).toEqual([1, 2]);
    expect(merged?.counts).toEqual({ create: 1, update: 1, skip: 0, refuse: 1 });
    expect(merged?.ingredients).toEqual(['Тісто', 'Сир']);
    expect(mergeResults([])).toBeNull();
  });
});
