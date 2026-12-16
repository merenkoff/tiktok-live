// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.search-code.test.ts
//
// One word read as a code (track ТП, TechDocs/POS_TILL_SEARCH.md §3), the pure
// half: `searchCode.ts`. The cases are `fixtures/catalog-code-cases.json`, the
// one table the Postgres test and the till's two tests read too.

import { describe, expect, it } from 'vitest';
import cases from './fixtures/catalog-code-cases.json';
import {
  codeQuery,
  MAX_CODE_CARDS,
  orderCodeHits,
  seriesOf,
  type CodeMatch,
} from '../pos/searchCode.js';

interface Row {
  key: string;
  product_id: number;
  sku: string;
  barcode: string | null;
  sale_codes: string[];
}

const ROWS: Row[] = cases.items.map((item, i) => ({
  key: item.key,
  product_id: i + 1,
  sku: item.sku,
  barcode: item.barcode,
  sale_codes: 'sale_code' in item && item.sale_code ? [item.sale_code] : [],
}));

const RANK: Record<CodeMatch, number> = { barcode: 0, article: 1, sale_code: 2, series: 3 };

/** Each card's best rank, in the order the cards come — a card is placed by its best row. */
function cardRanks(rows: Array<{ product_id: number; code_match?: CodeMatch; code_note?: string }>): number[] {
  const best = new Map<number, number>();
  for (const r of rows) {
    const rank = RANK[r.code_match!] * 2 + (r.code_note ? 1 : 0);
    best.set(r.product_id, Math.min(best.get(r.product_id) ?? rank, rank));
  }
  return [...best.values()];
}

/** `key:match`, a `*` where a series letter was corrected. */
function described(hits: Array<{ key: string; code_match: CodeMatch; code_note?: string }>): string[] {
  return hits.map((h) => `${h.key}:${h.code_match}${h.code_note ? '*' : ''}`);
}

describe('the store’s article series', () => {
  it('are the prefixes two articles share, lower-cased', () => {
    expect(seriesOf(ROWS.map((r) => r.sku))).toEqual(cases.series);
  });

  it('do not count a lone article, a shape that is no series, or nothing', () => {
    expect(seriesOf(['A1', 'B2', '068-130', null, '', undefined])).toEqual([]);
    expect(seriesOf(['Т001', 'т002'])).toEqual(['т']);
  });
});

describe('a word read as a code', () => {
  const series = seriesOf(ROWS.map((r) => r.sku));

  it.each(cases.cases)('«$code»$scan → $expect', ({ code, scan, expect: expected }) => {
    const read = codeQuery(code, series, { scan });
    const hits = read ? orderCodeHits(ROWS, read) : [];
    expect([...described(hits)].sort()).toEqual([...expected].sort());
    // Best reading first: an exact barcode, a whole article (as typed, then
    // corrected), a code, a number in a series.
    const ranks = cardRanks(hits);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  it('is no code at all when it is not one word', () => {
    expect(codeQuery('зайчик 86', series)).toBeNull();
    expect(codeQuery('', series)).toBeNull();
    expect(codeQuery(null, series)).toBeNull();
    expect(codeQuery('x'.repeat(65), series)).toBeNull();
  });

  it('says what was looked for when a letter was corrected, and only then', () => {
    const read = codeQuery('n00052', series)!;
    expect(orderCodeHits(ROWS, read).map((h) => h.code_note)).toEqual(['шукаю т00052']);
    expect(orderCodeHits(ROWS, codeQuery('т00052', series)!)[0]).not.toHaveProperty('code_note');
  });

  it('keeps each card whole, in the order its variants came, and at most ten cards', () => {
    // A whole model under one code: thirty variants of one card, interleaved
    // with eleven other cards — none of it may be cut in half.
    const big = Array.from({ length: 30 }, (_, i) => ({
      key: `big${i}`,
      product_id: 99,
      sku: `т${String(500 - i).padStart(5, '0')}`,
      barcode: null,
      sale_codes: ['K9'],
    }));
    const small = Array.from({ length: 11 }, (_, i) => ({
      key: `s${i}`,
      product_id: 1 + i,
      sku: `т${String(100 + i).padStart(5, '0')}`,
      barcode: null,
      sale_codes: ['K9'],
    }));
    const rows = [...small.slice(0, 5), ...big, ...small.slice(5)];
    const hits = orderCodeHits(rows, codeQuery('k9', [])!);
    const cards = [...new Set(hits.map((h) => h.product_id))];
    expect(cards).toHaveLength(MAX_CODE_CARDS);
    // Cards of one rank by their best article — never by name.
    expect(cards).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    // A card that made it is there whole and in the order it came.
    const kept = orderCodeHits([...big, ...small.slice(0, 2)], codeQuery('k9', [])!);
    expect(kept.filter((h) => h.product_id === 99).map((h) => h.key)).toEqual(big.map((b) => b.key));
  });

  it('places a card by its best row and keeps its sizes in order, each saying how it matched', () => {
    // One model under the code «K5», whose size 92 also carries «k5» as its
    // article; another card matches by the code alone and comes first in the rows.
    const rows = [
      { key: 'other', product_id: 10, sku: 'Z-1', barcode: null, sale_codes: ['K5'] },
      { key: '86', product_id: 50, sku: 'M-86', barcode: null, sale_codes: ['K5'] },
      { key: '92', product_id: 50, sku: 'K5', barcode: null, sale_codes: ['K5'] },
      { key: '98', product_id: 50, sku: 'M-98', barcode: null, sale_codes: ['K5'] },
    ];
    const hits = orderCodeHits(rows, codeQuery('k5', [])!);
    // `code_match` is the row's own; the card's place is its best row's.
    expect(hits.map((h) => `${h.key}:${h.code_match}`)).toEqual([
      '86:sale_code',
      '92:article',
      '98:sale_code',
      'other:sale_code',
    ]);
    expect(cardRanks(hits)).toEqual([2, 4]);
  });

  it('orders cards of one rank by article, whatever order the rows came in', () => {
    const read = codeQuery('52', series)!;
    const forward = orderCodeHits(ROWS, read).map((h) => h.key);
    const backward = orderCodeHits([...ROWS].reverse(), read).map((h) => h.key);
    expect(forward).toEqual(['C', 'D']);
    expect(backward).toEqual(forward);
  });
});
