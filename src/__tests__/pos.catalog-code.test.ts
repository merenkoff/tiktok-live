// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.catalog-code.test.ts
//
// One word read as a code (track ТП, TechDocs/POS_TILL_SEARCH.md), through the
// real `getCatalog({ code })` against Postgres: the same table of cases the
// pure test and the till's offline filter read (`fixtures/catalog-code-cases.json`),
// so the server finds exactly what the till finds without a network.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import cases from './fixtures/catalog-code-cases.json';
import { pool } from '../db.js';
import * as products from '../pos/products.service.js';
import { replaceProductSaleCodes } from '../pos/sale-codes.service.js';
import type { CatalogItem } from '../pos/types.js';
import {
  applyPosMigrations,
  createTestStore,
  dropTestStore,
  hasDb,
  type TestStore,
} from './helpers/pos-fixtures.js';

const RANK = { barcode: 0, article: 1, sale_code: 2, series: 3 } as const;

describe.skipIf(!hasDb)('a code through getCatalog', () => {
  let store: TestStore;
  const keyByVariant = new Map<number, string>();

  beforeAll(async () => {
    await applyPosMigrations();
    store = await createTestStore('ccode');
    for (const item of cases.items) {
      const created = (await products.createProduct(store.storeId, {
        name: item.name,
        variants: [
          {
            attributes: { color: 'сірий', size: item.size },
            sku: item.sku,
            barcode: item.barcode,
            price_cents: 50000,
            quantity: 1,
          },
        ],
      })) as { id: number; variants: Array<{ id: number }> };
      keyByVariant.set(created.variants[0]!.id, item.key);
      if ('sale_code' in item && item.sale_code) {
        await replaceProductSaleCodes(store.storeId, created.id, [{ code: item.sale_code, filter: {} }]);
      }
    }
  }, 120000);

  afterAll(async () => {
    await dropTestStore(store?.storeId);
    await pool.end();
  });

  function described(rows: CatalogItem[]): string[] {
    return rows.map((r) => `${keyByVariant.get(r.variant_id) ?? '?'}:${r.code_match}${r.code_note ? '*' : ''}`);
  }

  it.each(cases.cases)('«$code»$scan → $expect', async ({ code, scan, expect: expected }) => {
    const rows = await products.getCatalog(store.storeId, { code, scan });
    expect([...described(rows)].sort()).toEqual([...expected].sort());
    const ranks = rows.map((r) => RANK[r.code_match!] * 2 + (r.code_note ? 1 : 0));
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });

  it('answers the whole row, the note in words', async () => {
    const [row] = await products.getCatalog(store.storeId, { code: 'n00052' });
    expect(row).toMatchObject({ sku: 'т00052', code_match: 'article', code_note: 'шукаю т00052' });
    expect(row!.price_cents).toBe(50000);
  });

  it('lets a barcode win over a code, and the words search stays as it was', async () => {
    const byBarcode = await products.getCatalog(store.storeId, { barcode: '2900000001640', code: 'т52' });
    expect(byBarcode.map((r) => keyByVariant.get(r.variant_id))).toEqual(['I']);
    expect(byBarcode[0]).not.toHaveProperty('code_match');
    // The words still find fragments — the grid under the strip («Ще схоже»).
    const words = await products.getCatalog(store.storeId, { q: '0000164' });
    expect(words.map((r) => keyByVariant.get(r.variant_id)).sort()).toEqual(['A', 'B', 'I']);
  });

  it('never reads an archived variant or an ingredient as a code', async () => {
    const extra = (await products.createProduct(store.storeId, {
      name: 'Молоко',
      sellable: false,
      variants: [{ attributes: { color: 'білий', size: '1' }, sku: 'т00999', price_cents: 100, quantity: 1 }],
    })) as { variants: Array<{ id: number }> };
    expect(await products.getCatalog(store.storeId, { code: 'т999' })).toEqual([]);
    const counted = await products.getCatalog(store.storeId, { code: 'т999', includeUnsellable: true });
    expect(counted.map((r) => r.variant_id)).toEqual([extra.variants[0]!.id]);
  });
});
