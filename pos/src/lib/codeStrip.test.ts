// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// What Enter does in the till's search box (track ТП, ТП2): rings only one
// exact, unambiguous hit (ТП-Д1), asks between a size and an article (ТП-Д4),
// asks to choose between two hits, waits for the reading of THIS word.

import { describe, expect, it } from 'vitest';
import { makeCatalogItem } from '../test/utils';
import {
  addedLine,
  cardAction,
  codeCards,
  enterAction,
  enterRow,
  freshCards,
  isCodeWord,
  isShortNumber,
  matchCaption,
  matchParts,
  tileArticleNote,
} from './codeStrip';
import type { CatalogItem } from '../types';

const bodi = makeCatalogItem({
  variant_id: 1,
  product_id: 1,
  product_name: 'Боді «Зайчик»',
  label: '86',
  sku: '0000164',
  code_match: 'article',
});
const dressA = makeCatalogItem({ variant_id: 2, product_id: 2, product_name: 'Сукня', label: '98', sku: 'т00052', code_match: 'series' });
const dressB = makeCatalogItem({ variant_id: 3, product_id: 2, product_name: 'Сукня', label: '104', sku: 'т00053', code_match: 'sale_code' });
const shorts = makeCatalogItem({ variant_id: 4, product_id: 3, product_name: 'Шорти', label: '110', sku: '0000052', code_match: 'series' });

function hits(query: string, rows: CatalogItem[]) {
  return { query, rows };
}

describe('a word in the box', () => {
  it('is one word, not too long', () => {
    expect(isCodeWord('0000164')).toBe(true);
    expect(isCodeWord('  т52 ')).toBe(true);
    expect(isCodeWord('зайчик 86')).toBe(false);
    expect(isCodeWord('')).toBe(false);
    expect(isCodeWord('x'.repeat(65))).toBe(false);
  });

  it('is a short number when it could be a size', () => {
    expect(isShortNumber('164')).toBe(true);
    expect(isShortNumber('7')).toBe(true);
    expect(isShortNumber('1640')).toBe(false);
    expect(isShortNumber('т52')).toBe(false);
  });
});

describe('the strip’s cards', () => {
  it('groups rows by product, the best reading wins the row', () => {
    const cards = codeCards([dressA, dressB, shorts]);
    expect(cards.map((c) => [c.productId, c.variants.length, c.match])).toEqual([
      [2, 2, 'sale_code'],
      [3, 1, 'series'],
    ]);
  });

  it('takes no row an older API sent without saying why', () => {
    const stray = makeCatalogItem({ variant_id: 9, product_id: 9 });
    expect(codeCards([stray, bodi]).map((c) => c.productId)).toEqual([1]);
  });

  it('are only for the word now in the box', () => {
    expect(freshCards('0000164', hits('000016', [bodi]))).toBeNull();
    expect(freshCards(' 0000164 ', hits('0000164', [bodi]))).toHaveLength(1);
    expect(freshCards('0000164', null)).toBeNull();
  });
});

describe('Enter', () => {
  const base = { selected: null };
  /** A grid that answered `query` with the products `ids`. */
  const grid = (query: string | null, ids: number[] = []) => ({ productIds: ids, query });

  it('rings one exact hit', () => {
    expect(enterAction({ ...base, query: '0000164', hits: hits('0000164', [bodi]), grid: grid('0000164') })).toEqual({ kind: 'ring', item: bodi });
  });

  it('waits for the reading of this word, and never rings an older one', () => {
    expect(enterAction({ ...base, query: '0000164', hits: null, grid: grid('0000164') })).toEqual({ kind: 'wait' });
    expect(enterAction({ ...base, query: '0000164', hits: hits('000016', [bodi]), grid: grid('0000164') })).toEqual({ kind: 'wait' });
  });

  it('does nothing for words, an empty box or nothing found', () => {
    expect(enterAction({ ...base, query: 'зайчик 86', hits: null, grid: grid('зайчик 86') })).toEqual({ kind: 'none' });
    expect(enterAction({ ...base, query: '', hits: null, grid: grid('') })).toEqual({ kind: 'none' });
    expect(enterAction({ ...base, query: 'сукня', hits: hits('сукня', []), grid: grid('сукня') })).toEqual({ kind: 'none' });
  });

  it('asks which size when one card has several', () => {
    expect(enterAction({ ...base, query: 'k7', hits: hits('k7', [dressA, dressB]), grid: grid('k7') })).toEqual({
      kind: 'pick',
      variants: [dressA, dressB],
    });
  });

  it('asks to choose between two cards, and takes the one the arrows are on', () => {
    const two = hits('52', [shorts, dressA]);
    expect(enterAction({ ...base, query: '52', hits: two, grid: grid('52') })).toEqual({ kind: 'choose' });
    expect(enterAction({ ...base, query: '52', hits: two, selected: 1, grid: grid('52') })).toEqual({ kind: 'ring', item: dressA });
  });

  it('asks between a size and an article — but a lone reading rings', () => {
    const one = hits('164', [bodi]);
    expect(enterAction({ query: '164', hits: one, grid: grid('164', [5]), selected: null })).toEqual({ kind: 'ambiguous' });
    expect(enterAction({ query: '164', hits: one, grid: grid('164', [5]), selected: 0 })).toEqual({ kind: 'ring', item: bodi });
    // No goods of size 164: the article is the only reading.
    expect(enterAction({ query: '164', hits: one, grid: grid('164'), selected: null })).toEqual({ kind: 'ring', item: bodi });
    // The grid on screen is still the last word's: wait for this one's, never guess.
    expect(enterAction({ query: '164', hits: one, grid: grid('16'), selected: null })).toEqual({ kind: 'wait' });
    expect(enterAction({ query: '164', hits: one, grid: grid(null), selected: null })).toEqual({ kind: 'wait' });
    // Four digits are no size.
    expect(enterAction({ query: '1640', hits: hits('1640', [bodi]), grid: grid('1640', [5, 6, 7]), selected: null })).toEqual({
      kind: 'ring',
      item: bodi,
    });
  });

  it('is no size when the grid holds only the strip’s own product (an article that IS the number)', () => {
    const one = hits('164', [bodi]);
    expect(enterAction({ query: '164', hits: one, grid: grid('164', [1]), selected: null })).toEqual({ kind: 'ring', item: bodi });
    expect(enterAction({ query: '164', hits: one, grid: grid('164', [1, 5]), selected: null })).toEqual({ kind: 'ambiguous' });
  });

  it('does not wait for a grid whose read failed', () => {
    const one = hits('164', [bodi]);
    const failed = { productIds: [5], query: '16', failedFor: '164' };
    expect(enterAction({ query: '164', hits: one, grid: failed, selected: null })).toEqual({ kind: 'ring', item: bodi });
    // A failure of another word changes nothing.
    expect(enterAction({ query: '164', hits: one, grid: { ...failed, failedFor: '16' }, selected: null })).toEqual({ kind: 'wait' });
  });

  it('marks «↵ Додати» only on the row Enter would take now', () => {
    expect(enterRow({ kind: 'ring', item: bodi }, null)).toBe(0);
    expect(enterRow({ kind: 'pick', variants: [dressA, dressB] }, 1)).toBe(1);
    expect(enterRow({ kind: 'wait' }, null)).toBeNull();
    expect(enterRow({ kind: 'ambiguous' }, null)).toBeNull();
    expect(enterRow({ kind: 'choose' }, null)).toBeNull();
  });

  it('a tap on a card does what Enter on it would', () => {
    const [card] = codeCards([dressA, dressB]);
    expect(cardAction(card!)).toEqual({ kind: 'pick', variants: [dressA, dressB] });
  });
});

describe('words on the screen', () => {
  it('say what a card was found by', () => {
    expect(matchCaption(codeCards([bodi])[0]!, '164')).toBe('Артикул 0000164');
    const barcode = makeCatalogItem({ barcode: '2900000001640', code_match: 'barcode' });
    expect(matchCaption(codeCards([barcode])[0]!, '2900000001640')).toBe('Штрихкод 2900000001640');
    expect(matchCaption(codeCards([dressB])[0]!, 'к7')).toBe('Код продажу K7');
    // The code exactly as stored: a Cyrillic and a Latin series stay apart.
    expect(matchParts(codeCards([dressA])[0]!, 'т52')).toEqual({ label: 'Артикул', code: 'т00052' });
  });

  it('say what went into the receipt', () => {
    expect(addedLine(bodi)).toBe('Додано: Боді «Зайчик» · 86 (арт. 0000164)');
    expect(addedLine(makeCatalogItem({ product_name: 'Шапка', label: '', sku: null }))).toBe('Додано: Шапка');
  });

  it('mark a grid tile whose article holds the word, and only while searching one', () => {
    const tile = [makeCatalogItem({ sku: '00001640' })];
    expect(tileArticleNote(tile, '0000164')).toBe('арт. 00001640');
    expect(tileArticleNote(tile, '')).toBeUndefined();
    expect(tileArticleNote(tile, 'зайчик 86')).toBeUndefined();
    expect(tileArticleNote(tile, 'сукня')).toBeUndefined();
    // A short number found the tile by its size, unless the article IS the number.
    expect(tileArticleNote([makeCatalogItem({ sku: '00001640' })], '164')).toBeUndefined();
    expect(tileArticleNote([makeCatalogItem({ sku: '164' })], '164')).toBe('арт. 164');
  });
});
