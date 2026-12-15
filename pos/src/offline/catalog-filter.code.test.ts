// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The offline till reads one word as a code from its snapshot (track ТП):
// `findCode` / `filterCatalog({ code })` against the server's own table of
// cases (`src/__tests__/fixtures/catalog-code-cases.json`).

import { describe, expect, it } from 'vitest';
import cases from '../../../src/__tests__/fixtures/catalog-code-cases.json';
import { makeCatalogItem, makeTag } from '../test/utils';
import { filterCatalog, findCode } from './catalog-filter';
import type { CatalogItem } from '../types';

const ITEMS: CatalogItem[] = cases.items.map((item, i) =>
  makeCatalogItem({
    variant_id: 100 + i,
    product_id: 1 + i,
    product_name: item.name,
    attributes: { size: item.size },
    label: item.size,
    sku: item.sku,
    barcode: item.barcode,
    sale_codes: 'sale_code' in item && item.sale_code ? [item.sale_code] : [],
    tag_ids: i < 5 ? [1] : [2],
  })
);

const KEY = new Map(ITEMS.map((item, i) => [item.variant_id, cases.items[i]!.key]));

function said(rows: CatalogItem[]): string[] {
  return rows.map((r) => `${KEY.get(r.variant_id)}:${r.code_match}${r.code_note ? '*' : ''}`).sort();
}

describe('a code from the snapshot', () => {
  it.each(cases.cases)('«$code»$scan → $expect', ({ code, scan, expect: expected }) => {
    expect(said(filterCatalog(ITEMS, [], { code, scan }))).toEqual([...expected].sort());
  });

  it('leaves the menu’s ingredients out, as the server does', () => {
    const milk = makeCatalogItem({ variant_id: 999, product_id: 999, sku: 'т00999', sellable: false });
    expect(findCode([...ITEMS, milk], [], { code: 'т999' })).toEqual([]);
    expect(findCode([...ITEMS, milk], [], { code: 'т999', include_unsellable: true }).map((r) => r.variant_id)).toEqual([999]);
  });

  it('reads the series in the folder asked for, as the server does', () => {
    const tags = [makeTag({ id: 1 }), makeTag({ id: 2 })];
    // In folder 2 the «т» series is one article (t00052 is Latin), so «т52» is no number there.
    expect(findCode(ITEMS, tags, { code: 'т52', tag_id: 2 })).toEqual([]);
    expect(said(findCode(ITEMS, tags, { code: 'т52', tag_id: 1 }))).toEqual(['D:series']);
  });

  it('puts the rows in catalogue order before ranking them', () => {
    const order = (rows: CatalogItem[]) => [...rows].reverse();
    expect(findCode(ITEMS, [], { code: '52' }, order).map((r) => KEY.get(r.variant_id))).toEqual(['D', 'C']);
  });

  it('lets a barcode win over a code', () => {
    expect(filterCatalog(ITEMS, [], { barcode: '2900000001640', code: 'т52' }).map((r) => KEY.get(r.variant_id))).toEqual(['I']);
  });
});
