// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.sale-code.test.ts — a variant's «код продажу» (track ІМ,
// phase ІМ1, migration 134).
//
// What these tests hold:
//   - the code is stored folded: upper case, a Cyrillic letter that looks like
//     a Latin one read as the Latin one, no spaces or dashes; anything else in
//     words;
//   - it is unique among the store's ACTIVE variants, refused in words with the
//     code named; an archived variant gives it back, and bringing that one back
//     while the code is taken is refused in words too;
//   - the till's catalogue carries it and finds a variant by it whole;
//   - «Наступний» reads the series out of the active codes;
//   - the menu journal records it.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { normalizeSaleCode, SaleCodeError } from '../pos/sale-code.js';
import {
  applyPosMigrations,
  auth,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  hasDb,
  seedProduct,
  setEnabledModules,
  type TestStore,
} from './helpers/pos-fixtures.js';

describe('normalizeSaleCode', () => {
  it('folds what a buyer could type for the code she heard', () => {
    expect(normalizeSaleCode('a12')).toBe('A12');
    expect(normalizeSaleCode('А12')).toBe('A12'); // Cyrillic А
    expect(normalizeSaleCode(' к-7 ')).toBe('K7'); // Cyrillic к
    expect(normalizeSaleCode('Б 7')).toBe('Б7'); // nothing Latin looks like Б
    expect(normalizeSaleCode('ТХ.05')).toBe('TX05');
    expect(normalizeSaleCode('12')).toBe('12');
  });

  it('reads an empty code as none and refuses one that cannot be a code, in words', () => {
    expect(normalizeSaleCode('')).toBeNull();
    expect(normalizeSaleCode('  - ')).toBeNull();
    expect(normalizeSaleCode(null)).toBeNull();
    expect(() => normalizeSaleCode('A12!')).toThrow(SaleCodeError);
    expect(() => normalizeSaleCode('ABCDEFGHIJKLM')).toThrow(/не довше 12/);
    expect(() => normalizeSaleCode(12)).toThrow(/текстом/);
  });
});

describe.skipIf(!hasDb)('a variant\'s «код продажу» (ІМ1)', () => {
  let app: FastifyInstance;
  let store: TestStore;

  const patchVariant = (id: number, payload: Record<string, unknown>) =>
    app.inject({ method: 'PATCH', url: `/api/pos/variants/${id}`, headers: auth(store.ownerToken), payload });
  const catalog = async (q: string) =>
    (
      await app.inject({
        method: 'GET',
        url: `/api/pos/catalog?q=${encodeURIComponent(q)}`,
        headers: auth(store.sellerToken),
      })
    ).json() as Array<{ variant_id: number; sale_code: string | null }>;

  beforeAll(async () => {
    await applyPosMigrations();
    app = await buildPosTestApp();
    store = await createTestStore('salecode');
    await setEnabledModules(store.storeId, ['products', 'catalog-checkout']);
  }, 120000);

  afterAll(async () => {
    await app?.close();
    await dropTestStore(store?.storeId);
  });

  it('stores the folded code, refuses a taken one in words and gives an archived one back', async () => {
    const dress = await seedProduct(store.storeId, { name: 'Сукня біла' });
    const coat = await seedProduct(store.storeId, { name: 'Пальто' });

    const set = await patchVariant(dress.variantId, { sale_code: 'а12' });
    expect(set.statusCode, set.body).toBe(200);
    const stored = await pool.query(`SELECT sale_code FROM pos_variants WHERE id = $1`, [dress.variantId]);
    expect(stored.rows[0].sale_code).toBe('A12');

    const bad = await patchVariant(coat.variantId, { sale_code: 'A12?' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatch(/лише літери й цифри/);

    const taken = await patchVariant(coat.variantId, { sale_code: 'A-12' });
    expect(taken.statusCode).toBe(409);
    expect(taken.json().error).toBe('Код продажу «A12» вже є в магазині');

    // Archiving the dress gives the code back for the coat …
    await pool.query(`UPDATE pos_products SET is_active = FALSE WHERE id = $1`, [dress.productId]);
    await pool.query(`UPDATE pos_variants SET is_active = FALSE WHERE id = $1`, [dress.variantId]);
    expect((await patchVariant(coat.variantId, { sale_code: 'A12' })).statusCode).toBe(200);

    // … and bringing the dress back while the coat holds it says which code.
    const restored = await app.inject({
      method: 'POST',
      url: `/api/pos/products/${dress.productId}/restore`,
      headers: auth(store.ownerToken),
    });
    expect(restored.statusCode).toBe(409);
    expect(restored.json().error).toBe('Код продажу «A12» вже є в магазині');

    // An empty code clears it.
    expect((await patchVariant(coat.variantId, { sale_code: '' })).statusCode).toBe(200);
    const cleared = await pool.query(`SELECT sale_code FROM pos_variants WHERE id = $1`, [coat.variantId]);
    expect(cleared.rows[0].sale_code).toBeNull();
  });

  it('carries the code to the till and finds a variant by it whole, however it was typed', async () => {
    const skirt = await seedProduct(store.storeId, { name: 'Спідниця' });
    await patchVariant(skirt.variantId, { sale_code: 'K7' });
    const other = await seedProduct(store.storeId, { name: 'Блузка' });
    await patchVariant(other.variantId, { sale_code: 'K70' });

    const byCyrillic = await catalog('к7');
    expect(byCyrillic.map((r) => r.variant_id)).toEqual([skirt.variantId]);
    expect(byCyrillic[0]!.sale_code).toBe('K7');
    expect((await catalog('K70')).map((r) => r.variant_id)).toEqual([other.variantId]);
  });

  it('suggests the next code from the active ones and records the code in the menu journal', async () => {
    const a = await seedProduct(store.storeId, { name: 'Шорти' });
    const b = await seedProduct(store.storeId, { name: 'Кофта' });
    await patchVariant(a.variantId, { sale_code: 'L3' });
    await patchVariant(b.variantId, { sale_code: 'L9' });

    const res = await app.inject({
      method: 'GET',
      url: '/api/pos/variants/sale-code-series',
      headers: auth(store.ownerToken),
    });
    expect(res.statusCode).toBe(200);
    const series = (res.json().series as Array<{ prefix: string; next: string }>).find((s) => s.prefix === 'L');
    expect(series?.next).toBe('L10');

    const seller = await app.inject({
      method: 'GET',
      url: '/api/pos/variants/sale-code-series',
      headers: auth(store.sellerToken),
    });
    expect(seller.statusCode).toBe(403);

    const journal = await pool.query(
      `SELECT changes FROM pos_menu_changes WHERE store_id = $1 AND entity_id = $2 ORDER BY id DESC LIMIT 1`,
      [store.storeId, b.productId]
    );
    expect(JSON.stringify(journal.rows[0]?.changes ?? [])).toContain('sale_code');
  });
});
