// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The till's copy of `src/pos/searchCode.ts` (track ТП): one word read as a
// code. The cases are the server's own table, read from its file, so the two
// copies cannot drift apart silently; and the two files must stay the same
// apart from their imports.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import cases from '../../../src/__tests__/fixtures/catalog-code-cases.json';
import { codeQuery, orderCodeHits, seriesOf, type CodeMatch } from './searchCode';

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

const ROWS = cases.items.map((item, i) => ({
  key: item.key,
  product_id: i + 1,
  sku: item.sku,
  barcode: item.barcode,
  sale_codes: 'sale_code' in item && item.sale_code ? [item.sale_code] : [],
}));

describe('a word read as a code, on the till', () => {
  const series = seriesOf(ROWS.map((r) => r.sku));

  it('reads the store’s series as the server does', () => {
    expect(series).toEqual(cases.series);
  });

  it.each(cases.cases)('«$code»$scan → $expect', ({ code, scan, expect: expected }) => {
    const read = codeQuery(code, series, { scan });
    const hits = read ? orderCodeHits(ROWS, read) : [];
    const said = hits.map((h) => `${h.key}:${h.code_match}${h.code_note ? '*' : ''}`);
    expect([...said].sort()).toEqual([...expected].sort());
    const ranks = cardRanks(hits);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  it('is the server’s file but for the imports', () => {
    const body = (path: string) =>
      readFileSync(new URL(path, import.meta.url), 'utf8')
        .split('\n')
        .filter((line) => !/^import /.test(line))
        .join('\n')
        .replace(/function saleCodeOf[\s\S]*?\n}\n/, '');
    expect(body('./searchCode.ts')).toBe(body('../../../src/pos/searchCode.ts'));
  });
});
