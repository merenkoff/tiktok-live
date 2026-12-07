// TEMPORARY — goes with src/pos/probe-articles.ts in the next pull request.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { probeArticles, probeLogLines } from '../pos/probe-articles.js';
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
    // An article retyped as another: the old number is a gap too, with an author.
    const retype = await app.inject({
      method: 'PATCH',
      url: `/api/pos/variants/${bySku('0000166').id}`,
      headers: o,
      payload: { sku: '0000165' },
    });
    expect(retype.statusCode).toBe(200);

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
    expect(erased[0]).not.toHaveProperty('became');

    expect(of('replaced')).toEqual([
      expect.objectContaining({ article: '0000166', became: '0000165', variant: 'L', held_now: false, staff_role: 'owner' }),
    ]);
    expect(of('replaced_summary')).toEqual([{ section: 'replaced_summary', rows: 1 }]);

    expect(of('archived_holder')).toEqual([expect.objectContaining({ sku: '0000167', label: 'XL', name: 'Сукня зонда' })]);

    const series = of('series').find((s) => s.prefix === '' && s.width === 7);
    expect(series).toMatchObject({ from: 163, to: 167, held: 3, missing: ['0000164', '0000166'] });

    expect(of('no_article_summary')[0]).toMatchObject({ without: 1, live_variants: 3 });
    expect(of('no_article')).toEqual([expect.objectContaining({ label: 'M' })]);
  });
});

describe('the article probe in the log', () => {
  const rows = (n: number, section: string) =>
    Array.from({ length: n }, (_, i) => ({ section, article: String(i).padStart(7, '0'), name: 'Сукня' }));

  it('says what the report holds first, then each section’s rows together', () => {
    const texts = probeLogLines([{ section: 'store', found: true, id: 7 }, ...rows(3, 'erased'), ...rows(2, 'no_article')]);
    const parsed = texts.map((t) => JSON.parse(t));
    expect(parsed[0]).toEqual({ section: 'contents', rows: 6, sections: { store: 1, erased: 3, no_article: 2 } });
    expect(parsed.slice(1).map((p) => [p.section, p.part, p.rows.length])).toEqual([
      ['store', 1, 1],
      ['erased', 1, 3],
      ['no_article', 1, 2],
    ]);
    // A row keeps its fields and loses only the section it is filed under.
    expect(parsed[2].rows[0]).toEqual({ article: '0000000', name: 'Сукня' });
  });

  it('keeps the largest report far under a log’s lines-a-second limit, losing no row', () => {
    const lines = [...rows(300, 'erased'), ...rows(300, 'archived_holder'), ...rows(100, 'no_article')];
    const texts = probeLogLines(lines);
    expect(texts.length).toBeLessThan(60);
    const parsed = texts.slice(1).map((t) => JSON.parse(t));
    expect(parsed.reduce((n, p) => n + p.rows.length, 0)).toBe(700);
    expect(parsed.filter((p) => p.section === 'erased').map((p) => p.part)).toEqual(
      Array.from({ length: 12 }, (_, i) => i + 1)
    );
  });

  it('splits a section whose rows are long before a line grows too long', () => {
    const long = Array.from({ length: 4 }, (_, i) => ({ section: 'journal_article', id: i, changes: 'x'.repeat(4000) }));
    const texts = probeLogLines(long);
    expect(texts.slice(1).map((t) => JSON.parse(t).rows.length)).toEqual([1, 1, 1, 1]);
    expect(Math.max(...texts.map((t) => t.length))).toBeLessThan(4200);
  });
});
