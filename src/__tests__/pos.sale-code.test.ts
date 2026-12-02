// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.sale-code.test.ts — «коди продажу» (track ІМ, phase ІМ1;
// since track ЕФ, phase ЕФ1, a code names a set of variants — migration 138).
//
// What these tests hold:
//   - the code is stored folded: upper case, a Cyrillic letter that looks like
//     a Latin one read as the Latin one, no spaces or dashes; anything else in
//     words;
//   - a product's codes are written whole, each over a set of its variants
//     (the model, a colour, one variant); a filter no active variant matches
//     is refused; a code another product holds is a 409 naming it;
//   - archiving gives the codes back, restoring takes them again or is
//     refused naming the code;
//   - ІМ1's variant field is ignored on write and answered from the codes;
//   - the till's catalogue finds every variant of a code's set, and answers
//     each variant's codes most specific first;
//   - «Наступний» reads the series out of the live codes;
//   - a comment resolves to a variant against what is free now;
//   - the menu journal records the card's codes.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { readMigration } from '../pos/migrations.js';
import { normalizeSaleCode, SaleCodeError } from '../pos/sale-code.js';
import {
  applyPosMigrations,
  auth,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  hasDb,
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

describe.skipIf(!hasDb)('«коди продажу» over sets of variants (ЕФ1)', () => {
  let app: FastifyInstance;
  let store: TestStore;

  const owner = () => auth(store.ownerToken);
  const put = (productId: number, codes: unknown) =>
    app.inject({ method: 'PUT', url: `/api/pos/products/${productId}/sale-codes`, headers: owner(), payload: { codes } });
  const catalog = async (q: string) =>
    (
      await app.inject({ method: 'GET', url: `/api/pos/catalog?q=${encodeURIComponent(q)}`, headers: auth(store.sellerToken) })
    ).json() as Array<{ variant_id: number; sale_code: string | null; sale_codes: string[] }>;
  const resolve = async (q: string) =>
    (await app.inject({ method: 'GET', url: `/api/pos/sale-codes/resolve?q=${encodeURIComponent(q)}`, headers: owner() })).json();

  /** A dress in two colours and three sizes, through the real API. */
  async function dress(name: string, stock: Record<string, number> = {}) {
    const sizes = ['86-92', '98-104', '110-116'];
    const res = await app.inject({
      method: 'POST',
      url: '/api/pos/products',
      headers: owner(),
      payload: {
        name,
        variants: ['біла', 'рожева'].flatMap((color) =>
          sizes.map((size) => ({ attributes: { color, size }, price_cents: 50000 }))
        ),
      },
    });
    expect(res.statusCode, res.body).toBe(201);
    const product = res.json() as { id: number; variants: Array<{ id: number; attributes: { color: string; size: string } }> };
    const byKey = new Map(product.variants.map((v) => [`${v.attributes.color} ${v.attributes.size}`, v.id]));
    for (const [key, qty] of Object.entries(stock)) {
      await pool.query(`UPDATE pos_stock SET quantity = $2 WHERE variant_id = $1`, [byKey.get(key), qty]);
    }
    return { id: product.id, variant: (key: string) => byKey.get(key)! };
  }

  beforeAll(async () => {
    await applyPosMigrations();
    app = await buildPosTestApp();
    store = await createTestStore('salecodes');
    await setEnabledModules(store.storeId, ['products', 'catalog-checkout']);
  }, 120000);

  afterAll(async () => {
    await app?.close();
    await dropTestStore(store?.storeId);
  });

  it('writes a card\'s codes whole over its colours, refuses what names no variant or is taken', async () => {
    const d = await dress('Сукня «Ромашка»');
    const saved = await put(d.id, [
      { code: 'а12', filter: { color: 'біла' } },
      { code: 'A13', filter: { color: 'рожева' } },
    ]);
    expect(saved.statusCode, saved.body).toBe(200);
    const codes = saved.json().codes as Array<{ code: string; variant_ids: number[] }>;
    expect(codes.map((c) => [c.code, c.variant_ids.length])).toEqual([
      ['A12', 3],
      ['A13', 3],
    ]);

    const none = await put(d.id, [{ code: 'A14', filter: { color: 'синя' } }]);
    expect(none.statusCode).toBe(400);
    expect(none.json().error).toMatch(/не підходить жодному варіанту/);

    const twice = await put(d.id, [{ code: 'A12' }, { code: 'а-12', filter: { color: 'біла' } }]);
    expect(twice.statusCode).toBe(400);
    expect(twice.json().error).toMatch(/двічі/);

    const other = await dress('Сукня «Літо»');
    const taken = await put(other.id, [{ code: 'A12' }]);
    expect(taken.statusCode).toBe(409);
    expect(taken.json().error).toBe('Код продажу «A12» вже має товар «Сукня «Ромашка»».');

    // The card reads its codes back, and the journal says what changed.
    const card = await app.inject({ method: 'GET', url: `/api/pos/products/${d.id}/sale-codes`, headers: owner() });
    expect(card.json().codes.map((c: { code: string }) => c.code)).toEqual(['A12', 'A13']);
    const journal = await pool.query(
      `SELECT changes FROM pos_menu_changes WHERE store_id = $1 AND entity_id = $2 ORDER BY id DESC LIMIT 1`,
      [store.storeId, d.id]
    );
    expect(JSON.stringify(journal.rows[0]?.changes ?? [])).toContain('A12 (біла)');

    const seller = await app.inject({ method: 'PUT', url: `/api/pos/products/${d.id}/sale-codes`, headers: auth(store.sellerToken), payload: { codes: [] } });
    expect(seller.statusCode).toBe(403);
  });

  it('finds every variant of a code\'s set at the till, each with its codes most specific first', async () => {
    const d = await dress('Плаття «Хвиля»');
    await put(d.id, [{ code: 'W1' }, { code: 'W2', filter: { color: 'рожева' } }]);
    const all = await catalog('w1');
    expect(all).toHaveLength(6);
    const pink = await catalog('W2');
    expect(pink.map((r) => r.variant_id).sort()).toEqual(
      ['86-92', '98-104', '110-116'].map((s) => d.variant(`рожева ${s}`)).sort()
    );
    expect(pink[0].sale_codes).toEqual(['W2', 'W1']);
    expect(pink[0].sale_code).toBe('W2');
  });

  it('gives the codes back on archive and takes them again on restore, or says which is taken', async () => {
    const d = await dress('Комбінезон');
    await put(d.id, [{ code: 'R5' }]);
    await app.inject({ method: 'POST', url: `/api/pos/products/${d.id}/archive`, headers: owner() });
    const other = await dress('Боді');
    expect((await put(other.id, [{ code: 'R5' }])).statusCode).toBe(200);

    const restored = await app.inject({ method: 'POST', url: `/api/pos/products/${d.id}/restore`, headers: owner() });
    expect(restored.statusCode).toBe(409);
    expect(restored.json().error).toBe('Код продажу «R5» вже є в магазині');

    await put(other.id, []);
    const again = await app.inject({ method: 'POST', url: `/api/pos/products/${d.id}/restore`, headers: owner() });
    expect(again.statusCode).toBe(200);
    expect(again.json().sale_codes).toEqual([{ code: 'R5', filter: {} }]);
  });

  it('ignores ІМ1\'s variant field on write — an older client cannot write a code there', async () => {
    const d = await dress('Шорти');
    const v = d.variant('біла 98-104');
    const res = await app.inject({ method: 'PATCH', url: `/api/pos/variants/${v}`, headers: owner(), payload: { sale_code: 'Z9' } });
    expect(res.statusCode, res.body).toBe(200);
    const row = await pool.query(`SELECT sale_code FROM pos_variants WHERE id = $1`, [v]);
    expect(row.rows[0].sale_code).toBeNull();
    expect((await catalog('Z9')).length).toBe(0);
  });

  it('moves ІМ1\'s variant codes into one-variant rows once, and never again', async () => {
    const d = await dress('Кофта');
    const v = d.variant('рожева 86-92');
    await pool.query(`UPDATE pos_variants SET sale_code = 'M7' WHERE id = $1`, [v]);
    await pool.query(readMigration('138_pos_sale_codes.sql'));
    const moved = await pool.query(`SELECT code, filter FROM pos_sale_codes WHERE product_id = $1`, [d.id]);
    expect(moved.rows).toEqual([{ code: 'M7', filter: { color: 'рожева', size: '86-92' } }]);
    expect((await pool.query(`SELECT sale_code FROM pos_variants WHERE id = $1`, [v])).rows[0].sale_code).toBeNull();

    // The owner deletes it; the next boot does not bring it back.
    await put(d.id, []);
    await pool.query(readMigration('138_pos_sale_codes.sql'));
    expect((await pool.query(`SELECT 1 FROM pos_sale_codes WHERE product_id = $1`, [d.id])).rowCount).toBe(0);
  });

  it('suggests the next code from the live ones', async () => {
    const a = await dress('Спідниця');
    const b = await dress('Блузка');
    await put(a.id, [{ code: 'L3' }]);
    await put(b.id, [{ code: 'L9' }]);
    const res = await app.inject({ method: 'GET', url: '/api/pos/variants/sale-code-series', headers: owner() });
    const series = (res.json().series as Array<{ prefix: string; next: string }>).find((s) => s.prefix === 'L');
    expect(series?.next).toBe('L10');
  });

  it('resolves a comment against what is free now', async () => {
    const d = await dress('Сарафан', { 'біла 98-104': 1, 'біла 110-116': 0 });
    await put(d.id, [{ code: 'S21', filter: { color: 'біла' } }]);

    const held = await resolve('s21 98');
    expect(held.product).toEqual({ id: d.id, name: 'Сарафан' });
    expect(held.resolution).toMatchObject({ status: 'held', variant_id: d.variant('біла 98-104'), quantity: 1 });

    expect((await resolve('S21 110')).resolution).toMatchObject({ status: 'waitlist', variant_id: d.variant('біла 110-116') });
    expect((await resolve('S21')).resolution.status).toBe('needs_size');
    expect((await resolve('S21 140')).resolution.status).toBe('no_such_size');
    expect((await resolve('гарно!')).resolution).toEqual({ status: 'unmatched', reason: 'no_code' });

    const empty = await app.inject({ method: 'GET', url: '/api/pos/sale-codes/resolve?q=', headers: owner() });
    expect(empty.statusCode).toBe(400);
  });
});
