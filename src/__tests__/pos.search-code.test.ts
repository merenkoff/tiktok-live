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
  MAX_CODE_HITS,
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
    const ranks = hits.map((h) => RANK[h.code_match] * 2 + (h.code_note ? 1 : 0));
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

  it('keeps a card’s variants together and at most twenty rows', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({
      key: String(i),
      product_id: 1 + (i % 3),
      sku: `т${String(100 + i).padStart(5, '0')}`,
      barcode: null,
      sale_codes: ['K9'],
    }));
    const hits = orderCodeHits(many, codeQuery('k9', [])!);
    expect(hits).toHaveLength(MAX_CODE_HITS);
    const cards = hits.map((h) => h.product_id);
    expect(cards).toEqual([...cards].sort((a, b) => a - b));
  });
});
