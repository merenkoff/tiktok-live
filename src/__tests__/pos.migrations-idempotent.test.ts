// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * The whole migration list, applied more than once.
 *
 * This is not a style preference. `Dockerfile` starts the service with
 * `node dist/pos/migrate.js && node dist/index.js`, and `migrate.ts` keeps no
 * tracking table: every file in `POS_MIGRATIONS` is re-applied on **every**
 * container start, and the API comes up only if that exits 0. So a migration
 * that drops a column an earlier one reads does not break the deploy that ships
 * it — it breaks the next restart, with the service simply never coming back.
 *
 * That is exactly what registering `036_pos_drop_variant_size_color.sql` would
 * have done: `035` backfills `attributes` from `pos_variants.size`, `036` drops
 * the column, and the second boot dies on `column "size" does not exist`. `007`
 * had the quieter half of the same bug — `ADD COLUMN IF NOT EXISTS` resurrected
 * the placeholder pair `036` had just dropped, so every boot left two more
 * `attisdropped` entries behind against Postgres's ceiling of 1600 columns per
 * table, and rebuilt an index `035` immediately replaced.
 *
 * Runs against its own scratch database rather than the shared test one: the
 * point is a *fresh* schema built from nothing and then re-applied, and
 * `ALTER TABLE` storms against the database the other suites are using is what
 * `vitest.global-setup.ts` exists to avoid.
 */

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { POS_MIGRATIONS, readMigration } from '../pos/migrations.js';
import { hasDb } from './helpers/pos-fixtures.js';
import { applyAllMigrations as applyAll, canCreateDatabase, poolFor } from './helpers/scratch-db.js';

const PROBE_DB = 'pos_migrations_probe';

const canCreate = hasDb ? await canCreateDatabase() : false;

async function liveColumns(probe: Pool, table: string, names: string[]): Promise<string[]> {
  const r = await probe.query(
    `SELECT attname FROM pg_attribute
      WHERE attrelid = $1::regclass AND attname = ANY($2) AND NOT attisdropped`,
    [table, names]
  );
  return r.rows.map((row) => row.attname as string);
}

async function droppedAttributeCount(probe: Pool, table: string): Promise<number> {
  const r = await probe.query(
    `SELECT count(*)::int AS n FROM pg_attribute WHERE attrelid = $1::regclass AND attisdropped`,
    [table]
  );
  return r.rows[0].n as number;
}

describe.skipIf(!hasDb || !canCreate)('POS migrations, applied the way the runner applies them', () => {
  let probe: Pool;

  beforeAll(async () => {
    const admin = poolFor('postgres');
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${PROBE_DB}`);
      await admin.query(`CREATE DATABASE ${PROBE_DB}`);
    } finally {
      await admin.end();
    }
    probe = poolFor(PROBE_DB);
  });

  afterAll(async () => {
    await probe?.end();
    const admin = poolFor('postgres');
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${PROBE_DB}`);
    } finally {
      await admin.end();
    }
  });

  it('builds the schema from nothing', async () => {
    await applyAll(probe);
    const tables = await probe.query(
      `SELECT count(*)::int AS n FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name LIKE 'pos\\_%'`
    );
    expect(tables.rows[0].n).toBeGreaterThan(30);
  });

  it('applies the whole list again — this is what every container start does', async () => {
    // The assertion is that this does not throw. Before the guards in 007/035/036
    // it threw `035_pos_variant_attributes.sql: column "size" does not exist`.
    await expect(applyAll(probe)).resolves.toBeUndefined();
  });

  it('has really dropped the clothing-shaped columns', async () => {
    expect(await liveColumns(probe, 'pos_variants', ['size', 'color'])).toEqual([]);
    expect(
      await liveColumns(probe, 'pos_stock_document_lines', ['placeholder_size', 'placeholder_color'])
    ).toEqual([]);
    // What replaced them is there, so this is a drop and not a failed migration.
    expect(await liveColumns(probe, 'pos_variants', ['attributes', 'label', 'unit'])).toHaveLength(3);
  });

  it('does not resurrect them, one dead column pair per boot', async () => {
    // 007 adds the pair, 036 drops it: on a fresh database that happens exactly
    // once. `DROP COLUMN` only marks the entry `attisdropped`, so an unguarded
    // re-add would push this number up by two on every restart.
    const before = await droppedAttributeCount(probe, 'pos_stock_document_lines');
    await applyAll(probe);
    expect(await droppedAttributeCount(probe, 'pos_stock_document_lines')).toBe(before);
    expect(before).toBe(2);
  });

  it('keeps the card-keyed placeholder index (065) and neither of its two predecessors', async () => {
    // 007 → 035 → 065 each replaced the key; the two older creates are guarded
    // by their successor's marker column, so a restart does not create an old
    // index only for the next file to drop it again.
    const idx = await probe.query(
      `SELECT indexname FROM pg_indexes
        WHERE indexname IN ('idx_pos_stock_doc_lines_placeholder_uniq',
                            'idx_pos_stock_doc_lines_placeholder_attr_uniq',
                            'idx_pos_stock_doc_lines_placeholder_key_uniq')`
    );
    expect(idx.rows.map((r) => r.indexname)).toEqual(['idx_pos_stock_doc_lines_placeholder_key_uniq']);
  });

  it('comes up again with a guest order the kitchen already took (068 `sent`)', async () => {
    // 058 runs before 068 on every boot and drops + re-adds the status CHECK.
    // With 058's original list the second boot after the first auto-sent order
    // died on `check constraint "pos_guest_orders_status_check" … is violated`.
    const store = await probe.query(`INSERT INTO pos_stores (name, slug) VALUES ('Probe', 'probe-sent') RETURNING id`);
    const storeId = store.rows[0].id;
    const hall = await probe.query(`INSERT INTO pos_halls (store_id, name) VALUES ($1, 'Зал') RETURNING id`, [storeId]);
    const table = await probe.query(`INSERT INTO pos_tables (store_id, hall_id, name) VALUES ($1, $2, '1') RETURNING id`, [
      storeId,
      hall.rows[0].id,
    ]);
    await probe.query(
      `INSERT INTO pos_guest_orders (store_id, table_id, client_uuid, status, expires_at)
       VALUES ($1, $2, gen_random_uuid(), 'sent', NOW() + INTERVAL '30 minutes')`,
      [storeId, table.rows[0].id]
    );
    await expect(applyAll(probe)).resolves.toBeUndefined();
  });

  it('comes up again with goods given «під запис» (073), even on a demo store it rebuilds', async () => {
    // Two ways 073 could kill the next boot. The movement reason `credit` lives
    // in 006's CHECK, which 006 drops and re-adds on every start — a list there
    // without `credit` fails once a single handover exists. And a demo
    // migration that rebuilds its catalogue deletes the variants a debt line
    // points at, so it must clear the store's debt rows first (behind a guard,
    // because on a fresh database 073 has not run yet when 039 does).
    const flowers = await probe.query(`SELECT id FROM pos_stores WHERE slug = 'demo-flowers'`);
    const storeId = flowers.rows[0].id;
    const staffId = (await probe.query(`SELECT id FROM pos_staff WHERE store_id = $1 LIMIT 1`, [storeId])).rows[0].id;
    const variant = (
      await probe.query(
        `SELECT v.id FROM pos_variants v JOIN pos_products p ON p.id = v.product_id
          WHERE v.store_id = $1 AND p.kind = 'simple' ORDER BY v.id LIMIT 1`,
        [storeId]
      )
    ).rows[0].id;
    const customer = await probe.query(
      `INSERT INTO pos_customers (store_id, name, phone, credit_limit_cents)
       VALUES ($1, 'Боржник', '+380670000001', 100000) RETURNING id`,
      [storeId]
    );
    const customerId = customer.rows[0].id;
    const entry = await probe.query(
      `INSERT INTO pos_debt_entries (store_id, customer_id, kind, amount_cents, staff_id)
       VALUES ($1, $2, 'issue', 6000, $3) RETURNING id`,
      [storeId, customerId, staffId]
    );
    const item = await probe.query(
      `INSERT INTO pos_debt_items
         (store_id, customer_id, entry_id, variant_id, quantity, unit, product_name, variant_label,
          unit_price_cents, line_total_cents)
       VALUES ($1, $2, $3, $4, 1, 'шт', 'Троянда', '', 6000, 6000) RETURNING id`,
      [storeId, customerId, entry.rows[0].id, variant]
    );
    await probe.query(
      `INSERT INTO pos_debt_item_components (store_id, debt_item_id, component_variant_id, quantity_per_unit)
       VALUES ($1, $2, $3, 1)`,
      [storeId, item.rows[0].id, variant]
    );
    await probe.query(
      `INSERT INTO pos_debt_entry_lines (store_id, entry_id, debt_item_id, quantity, amount_cents)
       VALUES ($1, $2, $3, 1, 6000)`,
      [storeId, entry.rows[0].id, item.rows[0].id]
    );
    await probe.query(
      `INSERT INTO pos_stock_movements (store_id, variant_id, delta, reason, staff_id, reference_type, reference_id)
       VALUES ($1, $2, -1, 'credit', $3, 'debt_issue', $4)`,
      [storeId, variant, staffId, entry.rows[0].id]
    );

    // A plain restart: the `credit` movement must not trip 006's CHECK.
    await expect(applyAll(probe)).resolves.toBeUndefined();
    // A restart that rebuilds the demo: the debt goes with the catalogue, the customer stays.
    await probe.query(`DELETE FROM pos_demo_seed WHERE slug = 'demo-flowers'`);
    await expect(applyAll(probe)).resolves.toBeUndefined();
    const left = await probe.query(
      `SELECT (SELECT count(*) FROM pos_debt_entries WHERE store_id = $1)::int AS entries,
              (SELECT count(*) FROM pos_debt_items WHERE store_id = $1)::int AS items,
              (SELECT count(*) FROM pos_customers WHERE id = $2)::int AS customers`,
      [storeId, customerId]
    );
    expect(left.rows[0]).toEqual({ entries: 0, items: 0, customers: 1 });
  });

  it('comes up again with a store group’s stock transfer (149): its document types and its movement reason', async () => {
    // The two types live in 038's CHECK and the reason in 006's, both re-added
    // on every boot: a list there without them fails the first restart after
    // the first transfer.
    const stores = await probe.query(
      `INSERT INTO pos_stores (name, slug) VALUES ('Кухня', 'probe-transfer-a'), ('Парк', 'probe-transfer-b') RETURNING id`
    );
    const [from, to] = stores.rows.map((r) => r.id);
    const staff = await probe.query(
      `INSERT INTO pos_staff (store_id, display_name, role) VALUES ($1, 'Власник', 'owner'), ($2, 'Власник', 'owner') RETURNING id`,
      [from, to]
    );
    const [staffA, staffB] = staff.rows.map((r) => r.id);
    const variantOf = async (storeId: unknown) => {
      const product = await probe.query(`INSERT INTO pos_products (store_id, name) VALUES ($1, 'Борошно') RETURNING id`, [storeId]);
      const variant = await probe.query(
        `INSERT INTO pos_variants (store_id, product_id, unit, price_cents) VALUES ($1, $2, 'г', 0) RETURNING id`,
        [storeId, product.rows[0].id]
      );
      return variant.rows[0].id;
    };
    const [variantA, variantB] = [await variantOf(from), await variantOf(to)];
    const docs = await probe.query(
      `INSERT INTO pos_stock_documents (store_id, type, status, doc_number, created_by)
       VALUES ($1, 'transfer_out', 'posted', 'ПМ-2026-00001', $3), ($2, 'transfer_in', 'posted', 'ПМ-2026-00001', $4)
       RETURNING id`,
      [from, to, staffA, staffB]
    );
    const [outId, inId] = docs.rows.map((r) => r.id);
    await probe.query(
      `INSERT INTO pos_stock_movements (store_id, variant_id, delta, reason, staff_id, reference_type, reference_id)
       VALUES ($1, $2, -100, 'transfer', $3, 'stock_document', $4), ($5, $6, 100, 'transfer', $7, 'stock_document', $8)`,
      [from, variantA, staffA, outId, to, variantB, staffB, inId]
    );
    const transfer = await probe.query(
      `INSERT INTO pos_stock_transfers (from_store_id, to_store_id, out_document_id, in_document_id, client_uuid)
       VALUES ($1, $2, $3, $4, gen_random_uuid()) RETURNING id`,
      [from, to, outId, inId]
    );
    await probe.query(
      `INSERT INTO pos_stock_transfer_lines (transfer_id, line_no, from_variant_id, to_variant_id, quantity)
       VALUES ($1, 1, $2, $3, 100)`,
      [transfer.rows[0].id, variantA, variantB]
    );
    await expect(applyAll(probe)).resolves.toBeUndefined();
  });

  it('switches «Шабля»’s short menu address on once (080), and an owner’s «off» survives the next boot', async () => {
    // The boot before 080: no column yet, and the store has never published its menu.
    await probe.query(`ALTER TABLE pos_stores DROP COLUMN public_menu_slug_enabled`);
    await probe.query(`INSERT INTO pos_stores (name, slug, vertical) VALUES ('Шабля', 'shablya', 'cafe')`);
    const read = async () =>
      (
        await probe.query(
          `SELECT public_menu_slug_enabled AS short, public_menu_enabled AS menu, public_menu_token AS token
             FROM pos_stores WHERE slug = 'shablya'`
        )
      ).rows[0];

    await expect(applyAll(probe)).resolves.toBeUndefined();
    const first = await read();
    expect(first).toMatchObject({ short: true, menu: true });
    expect(first.token).toMatch(/^[0-9a-f]{32}$/);
    // Nobody else was touched.
    const others = await probe.query(`SELECT count(*)::int AS n FROM pos_stores WHERE public_menu_slug_enabled`);
    expect(others.rows[0].n).toBe(1);

    await probe.query(`UPDATE pos_stores SET public_menu_slug_enabled = FALSE WHERE slug = 'shablya'`);
    await expect(applyAll(probe)).resolves.toBeUndefined();
    expect(await read()).toEqual({ short: false, menu: true, token: first.token });
  });

  it('fills «Шабля»’s email, Instagram and Google card once (082), and a field the owner cleared stays cleared', async () => {
    // The boot before 082: none of the five columns yet. The store row is the
    // one the 080 case inserted, or a fresh one on a run of this test alone.
    await probe.query(
      `ALTER TABLE pos_stores DROP COLUMN public_email, DROP COLUMN public_instagram, DROP COLUMN public_facebook,
                              DROP COLUMN public_tiktok, DROP COLUMN public_google_url`
    );
    await probe.query(
      `INSERT INTO pos_stores (name, slug, vertical) VALUES ('Шабля', 'shablya', 'cafe') ON CONFLICT (slug) DO NOTHING`
    );
    const read = async () =>
      (
        await probe.query(
          `SELECT public_email AS email, public_instagram AS instagram, public_facebook AS facebook,
                  public_tiktok AS tiktok, public_google_url AS google
             FROM pos_stores WHERE slug = 'shablya'`
        )
      ).rows[0];

    await expect(applyAll(probe)).resolves.toBeUndefined();
    expect(await read()).toEqual({
      email: 'shablya.ads@gmail.com',
      instagram: 'shablya.cafe',
      facebook: null,
      tiktok: null,
      google: 'https://share.google/49kQb5FHbjSlkT7q6',
    });
    // Nobody else was touched (the demo cafés are not in this scratch database's seed of stores).
    const others = await probe.query(
      `SELECT count(*)::int AS n FROM pos_stores WHERE public_google_url IS NOT NULL AND slug <> 'shablya'`
    );
    expect(others.rows[0].n).toBe(0);

    await probe.query(`UPDATE pos_stores SET public_instagram = NULL WHERE slug = 'shablya'`);
    await expect(applyAll(probe)).resolves.toBeUndefined();
    expect((await read()).instagram).toBeNull();
  });

  it('fills «Шабля»’s cork fee once (083), and an owner’s «off» survives the next boot', async () => {
    await probe.query(`ALTER TABLE pos_stores DROP COLUMN public_corkage`);
    await probe.query(
      `INSERT INTO pos_stores (name, slug, vertical) VALUES ('Шабля', 'shablya', 'cafe') ON CONFLICT (slug) DO NOTHING`
    );
    const read = async () =>
      (await probe.query(`SELECT public_corkage AS corkage FROM pos_stores WHERE slug = 'shablya'`)).rows[0].corkage;

    await expect(applyAll(probe)).resolves.toBeUndefined();
    const first = await read();
    expect(first).toMatchObject({ fee_cents: 10000, min_food_cents: 70000 });
    expect(first.note).toContain('корковий збір рахується автоматично');
    expect(first.note.split('\n')).toHaveLength(3);
    const others = await probe.query(`SELECT count(*)::int AS n FROM pos_stores WHERE public_corkage IS NOT NULL`);
    expect(others.rows[0].n).toBe(1);
    const column = await probe.query(
      `SELECT column_default FROM information_schema.columns WHERE table_name = 'pos_products' AND column_name = 'menu_hidden'`
    );
    expect(column.rows[0].column_default).toBe('false');

    await probe.query(`UPDATE pos_stores SET public_corkage = NULL WHERE slug = 'shablya'`);
    await expect(applyAll(probe)).resolves.toBeUndefined();
    expect(await read()).toBeNull();
  });

  it('marks «Шабля»’s «Бограч» as spicy once (086), and a label the owner took off stays off', async () => {
    await probe.query(`ALTER TABLE pos_products DROP COLUMN menu_labels`);
    await probe.query(
      `INSERT INTO pos_stores (name, slug, vertical) VALUES ('Шабля', 'shablya', 'cafe') ON CONFLICT (slug) DO NOTHING`
    );
    await probe.query(
      `INSERT INTO pos_products (store_id, name)
       SELECT id, d.name FROM pos_stores, (VALUES ('Бограч'), ('Борщ')) AS d(name) WHERE slug = 'shablya'`
    );
    const read = async () =>
      (
        await probe.query(
          `SELECT p.name, p.menu_labels AS labels FROM pos_products p JOIN pos_stores s ON s.id = p.store_id
            WHERE s.slug = 'shablya' ORDER BY p.name`
        )
      ).rows;

    await expect(applyAll(probe)).resolves.toBeUndefined();
    expect(await read()).toEqual([
      { name: 'Бограч', labels: ['spicy'] },
      { name: 'Борщ', labels: [] },
    ]);
    const column = await probe.query(
      `SELECT column_default, is_nullable FROM information_schema.columns
        WHERE table_name = 'pos_products' AND column_name = 'menu_labels'`
    );
    expect(column.rows[0]).toEqual({ column_default: "'{}'::text[]", is_nullable: 'NO' });

    await probe.query(`UPDATE pos_products SET menu_labels = '{}' WHERE name = 'Бограч'`);
    await expect(applyAll(probe)).resolves.toBeUndefined();
    expect((await read()).find((r) => r.name === 'Бограч')!.labels).toEqual([]);
  });

  it('prints «Evelin»’s refund act on the receipt roll once (114), and an owner’s «off» survives the next boot', async () => {
    // The boot before 114: no column yet.
    await probe.query(`ALTER TABLE pos_stores DROP COLUMN refund_act_on_receipt_printer`);
    await probe.query(
      `INSERT INTO pos_stores (name, slug, vertical) VALUES ('Evelin', 'evelin', 'clothing'), ('Інша', 'evelin-2', 'clothing')`
    );
    const read = async () =>
      (
        await probe.query(
          `SELECT slug, refund_act_on_receipt_printer AS roll FROM pos_stores WHERE slug IN ('evelin', 'evelin-2') ORDER BY slug`
        )
      ).rows;

    await expect(applyAll(probe)).resolves.toBeUndefined();
    expect(await read()).toEqual([
      { slug: 'evelin', roll: true },
      { slug: 'evelin-2', roll: false },
    ]);
    const on = await probe.query(`SELECT count(*)::int AS n FROM pos_stores WHERE refund_act_on_receipt_printer`);
    expect(on.rows[0].n).toBe(1);

    await probe.query(`UPDATE pos_stores SET refund_act_on_receipt_printer = FALSE WHERE slug = 'evelin'`);
    await expect(applyAll(probe)).resolves.toBeUndefined();
    expect((await read())[0]).toEqual({ slug: 'evelin', roll: false });
  });

  it('fills one shop’s seller, offer and hidden goods once (158), from its own ПРРО, and leaves other shops alone', async () => {
    await probe.query(`ALTER TABLE pos_online_store DROP COLUMN seller, DROP COLUMN offer, DROP COLUMN complete_only`);
    const { rows: shops } = await probe.query(`SELECT id, slug FROM pos_stores WHERE slug IN ('evelin', 'evelin-2') ORDER BY slug`);
    expect(shops).toHaveLength(2);
    const [mine, other] = shops.map((s) => s.id);
    for (const id of [mine, other]) {
      await probe.query(`INSERT INTO pos_online_store (store_id, enabled, texts) VALUES ($1, TRUE, $2::jsonb)`, [
        id,
        JSON.stringify({ delivery: 'Працюємо:\n* пн–пт', payment: 'Готівка  або картка' }),
      ]);
      await probe.query(`INSERT INTO pos_fiscal_settings (store_id, requisites) VALUES ($1, $2::jsonb)`, [
        id,
        JSON.stringify({ organization: { name: 'Коваль Олена Іванівна', edrpou: '1234567890' } }),
      ]);
    }
    // Two of the listed cards and one that is not, in the shop; a listed number cannot belong to another shop.
    await probe.query(
      `INSERT INTO pos_products (id, store_id, name, description, image_url) OVERRIDING SYSTEM VALUE
       VALUES (1613, $1, 'Кофта', NULL, NULL), (332, $1, 'Ромпер', NULL, '/pos-uploads/r.jpg'), (900001, $1, 'Сукня', 'Літня', '/pos-uploads/s.jpg'),
              (1487, $1, 'Боді', 'Сірий меланжевий бодік з довгим рукавом.', '/pos-uploads/b.jpg'),
              (1614, $2, 'Кофта', NULL, NULL)
       ON CONFLICT (id) DO UPDATE SET store_id = EXCLUDED.store_id, name = EXCLUDED.name, description = EXCLUDED.description, online_hidden = FALSE`,
      [mine, other]
    );
    const read = async (id: unknown) =>
      (await probe.query(`SELECT seller, offer, complete_only FROM pos_online_store WHERE store_id = $1`, [id])).rows[0];
    const hidden = async () =>
      (await probe.query(`SELECT id::int FROM pos_products WHERE store_id IN ($1, $2) AND online_hidden ORDER BY id`, [mine, other])).rows.map((r) => r.id);

    await expect(applyAll(probe)).resolves.toBeUndefined();
    const filled = await read(mine);
    expect(filled.seller).toEqual({ name: 'ФОП Коваль Олена Іванівна', tax_id: '1234567890' });
    expect(filled.offer).toMatch(/^Редакція від/);
    // The seller's own data live in their row, never in the offer's text.
    expect(filled.offer).not.toMatch(/\d{8,}/);
    expect(filled.complete_only).toBe(true);
    expect(await read(other)).toEqual({ seller: {}, offer: null, complete_only: false });
    expect(await hidden()).toEqual([1613]);
    const romper = await probe.query(`SELECT description, online_name FROM pos_products WHERE id = 332`);
    expect(romper.rows[0].description).toMatch(/зірочках/);

    const body = await probe.query(`SELECT description FROM pos_products WHERE id = 1487`);
    expect(body.rows[0].description).toBe('Сіре меланжеве боді з довгим рукавом.');
    const { rows: words } = await probe.query(`SELECT store_id, texts FROM pos_online_store WHERE store_id IN ($1, $2)`, [mine, other]);
    expect(words.find((w) => w.store_id === mine).texts).toEqual({ delivery: 'Працюємо:\n— пн–пт', payment: 'Готівка  або картка' });
    expect(words.find((w) => w.store_id === other).texts.delivery).toBe('Працюємо:\n* пн–пт');

    // The owner's word stands on every later boot.
    await probe.query(`UPDATE pos_products SET online_hidden = FALSE WHERE id = 1613`);
    await probe.query(`UPDATE pos_online_store SET complete_only = FALSE, offer = NULL, seller = '{}' WHERE store_id = $1`, [mine]);
    await expect(applyAll(probe)).resolves.toBeUndefined();
    expect(await read(mine)).toEqual({ seller: {}, offer: null, complete_only: false });
    expect(await hidden()).toEqual([]);
  });

  it('fills the module catalog once (120) from the releases the stores run, and the operator’s edits survive the next boot', async () => {
    // The boot before 120: no catalog yet, and stores that already run modules.
    // 121's journal of rollouts refers to the releases, so it goes first; it is
    // created again by the same pass that re-creates the catalog.
    await probe.query(`DROP TABLE pos_module_rollout_stores`);
    await probe.query(`DROP TABLE pos_module_rollouts`);
    await probe.query(`DROP TABLE pos_module_catalog`);
    await probe.query(`DROP TABLE pos_module_releases`);
    const entry = (url: string) => ({ url, title: 'X', routePath: '/x', nav: [{ label: 'X', location: 'cashier-primary', order: 1 }] });
    const jsd = (id: string, v: string) => `https://cdn.jsdelivr.net/gh/o/r@module-${id}-v${v}/${id}/remote-entry.js`;
    const own = (id: string, v: string, host = 'the-live.shop') => `https://${host}/api/modules/${id}/${v}/remote-entry.js`;
    const stores: Array<[string, Record<string, unknown>]> = [
      // Both kinds of address, and a bare-URL override of a bundled module (never a release of the catalog).
      ['cat-a', { tables: entry(own('tables', '2.9.3')), stocktake: entry(jsd('stocktake', '2.8.0')), stock: jsd('stock', '2.9.1') }],
      // An older release, the same version at another address, a pre-release and a development address.
      [
        'cat-b',
        {
          tables: entry(own('tables', '2.10.0')),
          stocktake: entry(jsd('stocktake', '2.8.0').replace('/o/r@', '/other/r@')),
          debts: entry(jsd('debts', '2.7.0-beta.1')),
          pass: entry('http://localhost:5013/remote-entry.js'),
        },
      ],
      // An address that names ANOTHER module's release is not this module's.
      ['cat-c', { tables: entry(own('tables', '2.8.0')), 'remote-kitchen': entry(own('tables', '9.9.9')) }],
    ];
    for (const [slug, remotes] of stores) {
      await probe.query(`INSERT INTO pos_stores (name, slug, module_remotes) VALUES ($1, $1, $2::jsonb)`, [slug, JSON.stringify(remotes)]);
    }

    await expect(applyAll(probe)).resolves.toBeUndefined();

    const releases = await probe.query(
      `SELECT module_id, version, source FROM pos_module_releases ORDER BY module_id, string_to_array(version, '.')::int[]`
    );
    expect(releases.rows).toEqual([
      { module_id: 'stocktake', version: '2.8.0', source: 'stores' },
      { module_id: 'tables', version: '2.8.0', source: 'stores' },
      { module_id: 'tables', version: '2.9.3', source: 'stores' },
      { module_id: 'tables', version: '2.10.0', source: 'stores' },
    ]);
    const current = async () =>
      (
        await probe.query(
          `SELECT c.id, c.title, r.version
             FROM pos_module_catalog c LEFT JOIN pos_module_releases r ON r.id = c.current_release_id
            ORDER BY c.sort_order`
        )
      ).rows;
    const seeded = await current();
    expect(seeded.map((r) => r.id)).toEqual([
      'vertical-cafe',
      'vertical-flowers',
      'vertical-grocery',
      'tables',
      'pass',
      'remote-kitchen',
      'debts',
      'stocktake',
      'tiktok-live',
      'fiscal-checkbox',
      'fiscal-cashalot',
    ]);
    // 2.10.0 is newer than 2.9.3 — compared as numbers, not as text.
    expect(seeded.find((r) => r.id === 'tables')).toMatchObject({ title: 'Столи', version: '2.10.0' });
    expect(seeded.find((r) => r.id === 'stocktake')!.version).toBe('2.8.0');
    expect(seeded.find((r) => r.id === 'debts')!.version).toBeNull();
    expect(seeded.find((r) => r.id === 'remote-kitchen')!.version).toBeNull();

    // The operator renames a module, picks an older release and retires another: all three stay.
    await probe.query(
      `UPDATE pos_module_catalog SET title = 'Зали й столи',
              current_release_id = (SELECT id FROM pos_module_releases WHERE module_id = 'tables' AND version = '2.9.3')
        WHERE id = 'tables'`
    );
    await probe.query(`DELETE FROM pos_module_catalog WHERE id = 'tiktok-live'`);
    await expect(applyAll(probe)).resolves.toBeUndefined();
    const after = await current();
    expect(after.find((r) => r.id === 'tables')).toMatchObject({ title: 'Зали й столи', version: '2.9.3' });
    expect(after.some((r) => r.id === 'tiktok-live')).toBe(false);
    expect((await probe.query(`SELECT count(*)::int AS n FROM pos_module_releases`)).rows[0].n).toBe(4);
  });
});

/**
 * A constraint that two files add by the same name is re-added by BOTH on every
 * boot, the earlier one first. If a later file widens it and the earlier one is
 * left alone, the earlier one narrows it back — harmless on an empty table, a
 * boot that never comes up once a row uses the new value (058/068 `sent`). So
 * every file that adds a constraint by a given name must add the same thing.
 */
describe('constraints added by more than one migration', () => {
  it('are added identically by each of them', () => {
    const statements = new Map<string, Map<string, string>>();
    for (const file of POS_MIGRATIONS) {
      const sql = readMigration(file).replace(/--[^\n]*/g, '');
      for (const match of sql.matchAll(/ADD\s+CONSTRAINT\s+(\w+)([^;]*);/gi)) {
        const name = match[1]!;
        const body = match[2]!.replace(/\s+/g, ' ').trim();
        if (!statements.has(name)) statements.set(name, new Map());
        statements.get(name)!.set(file, body);
      }
    }
    const shared = [...statements].filter(([, byFile]) => byFile.size > 1);
    expect(shared.map(([name]) => name)).toContain('pos_guest_orders_status_check');
    for (const [name, byFile] of shared) {
      expect(new Set(byFile.values()).size, `${name} in ${[...byFile.keys()].join(', ')}`).toBe(1);
    }
  });
});
