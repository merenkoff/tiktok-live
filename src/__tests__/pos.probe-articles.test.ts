// TEMPORARY — goes with src/pos/probe-articles.ts in the next pull request.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { probeArticles } from '../pos/probe-articles.js';
import { buildPosTestApp, createTestStore, dropTestStore, hasDb } from './helpers/pos-fixtures.js';

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

describe.skipIf(!hasDb)('the article probe', () => {
  let app: FastifyInstance;
  let store: Awaited<ReturnType<typeof createTestStore>>;

  beforeAll(async () => {
    app = await buildPosTestApp();
    store = await createTestStore();
  });
  afterAll(async () => {
    await dropTestStore(store.storeId);
    await app.close();
  });

  it('says an unknown store is unknown and reads nothing else', async () => {
    expect(await probeArticles('no-such-store-anywhere', '0000164')).toEqual([
      { section: 'store', found: false, slug: 'no-such-store-anywhere' },
    ]);
  });

  it('finds an erased article with its author, an archived holder, and the gaps of a series', async () => {
    const o = auth(store.ownerToken);
    const made = await app.inject({
      method: 'POST',
      url: '/api/pos/products',
      headers: o,
      payload: {
        name: 'Сукня зонда',
        variants: [
          { attributes: { size: 'S' }, price_cents: 100, sku: '0000163' },
          { attributes: { size: 'M' }, price_cents: 100, sku: '0000164' },
          { attributes: { size: 'L' }, price_cents: 100, sku: '0000166' },
          { attributes: { size: 'XL' }, price_cents: 100, sku: '0000167' },
        ],
      },
    });
    expect(made.statusCode).toBe(201);
    const bySku = (sku: string) => made.json().variants.find((v: { sku: string }) => v.sku === sku);

    // The stale card of #551: the price and an empty article in one save.
    const erase = await app.inject({
      method: 'PATCH',
      url: `/api/pos/variants/${bySku('0000164').id}`,
      headers: o,
      payload: { price_cents: 200, sku: '' },
    });
    expect(erase.statusCode).toBe(200);
    await app.inject({ method: 'POST', url: `/api/pos/variants/${bySku('0000167').id}/archive`, headers: o });

    const before = await pool.query(`SELECT count(*)::int AS n FROM pos_menu_changes WHERE store_id = $1`, [store.storeId]);
    const lines = await probeArticles(store.slug, '0000164');
    const after = await pool.query(`SELECT count(*)::int AS n FROM pos_menu_changes WHERE store_id = $1`, [store.storeId]);
    expect(after.rows[0].n).toBe(before.rows[0].n);

    const of = (section: string) => lines.filter((l) => l.section === section);
    expect(of('holder')).toEqual([{ section: 'holder', article: '0000164', held: false }]);
    expect(of('journal_article').length).toBeGreaterThan(0);

    const erased = of('erased');
    expect(erased).toHaveLength(1);
    expect(erased[0]).toMatchObject({ article: '0000164', variant: 'M', held_now: false, staff_role: 'owner' });
    expect(erased[0].other_fields).toContain('variant.price_cents');

    expect(of('archived_holder')).toEqual([expect.objectContaining({ sku: '0000167', label: 'XL', name: 'Сукня зонда' })]);

    const series = of('series').find((s) => s.prefix === '' && s.width === 7);
    expect(series).toMatchObject({ from: 163, to: 167, held: 3, missing: ['0000164', '0000165'] });

    expect(of('no_article_summary')[0]).toMatchObject({ without: 1, live_variants: 3 });
    expect(of('no_article')).toEqual([expect.objectContaining({ label: 'M' })]);
  });
});
