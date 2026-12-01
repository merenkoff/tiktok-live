// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/helpers/pos-fixtures.ts
//
// Shared setup for the DB-backed POS tests: schema, per-test-file store
// isolation, and a Fastify instance the route tests drive through `inject()`.
//
// Isolation model: every file creates its own `pos_stores` row with a unique
// slug and drops it in `afterAll`. Every POS table is `ON DELETE CASCADE` on
// store_id, so one DELETE removes the whole fixture tree — tests never see each
// other's rows, and re-running against a dirty database is safe.

import 'dotenv/config';
import { clothingVertical, normalizeVariant } from '../../pos/verticals/index.js';
import Fastify, { type FastifyInstance } from 'fastify';
import { pool } from '../../db.js';
import { POS_MIGRATIONS, readMigration } from '../../pos/migrations.js';
import { hashPassword, hashPin } from '../../pos/core/crypto.js';
import { normalizeGtin } from '../../pos/gtin/normalize.js';

/** DB-backed suites `describe.skipIf(!hasDb)` on this. */
export const hasDb = Boolean(process.env.DB_HOST || process.env.DATABASE_URL);

/**
 * Make sure the POS schema is present.
 *
 * `vitest.global-setup.ts` already applied every migration once before any
 * worker started, so this is normally a single cheap probe. It only does the
 * real work when the schema is missing — i.e. when a file is run through a
 * vitest invocation that skipped the global setup.
 */
export async function applyPosMigrations(): Promise<void> {
  // Probe an artifact of the LAST migration in the list, so appending a
  // migration doesn't leave a half-applied schema looking "already done".
  const present = await pool.query(
    `SELECT 1 FROM information_schema.tables WHERE table_name = 'pos_fiscal_offline_codes'`
  );
  if (present.rows.length > 0) return;

  for (const file of POS_MIGRATIONS) {
    await pool.query(readMigration(file));
  }
}

/**
 * Re-apply one POS migration from inside a test — the way every container boot
 * does — on the database the other test files are using at the same moment.
 * Its `ALTER TABLE`s take ACCESS EXCLUSIVE locks while a parallel file's sale
 * holds row locks on the very tables the migration alters, so Postgres may pick
 * the re-run as the victim of a deadlock (40P01, seen in CI on 078). The
 * victim's whole statement batch is rolled back and every migration is
 * idempotent, so running it again is exactly right; anything else is thrown.
 */
export async function reapplyMigration(file: string, attempts = 5): Promise<void> {
  const sql = readMigration(file);
  await retryOnDeadlock(() => pool.query(sql), attempts);
}

/**
 * Run one idempotent statement again when Postgres picked it as the victim of
 * a deadlock (40P01). Which side of a deadlock dies is Postgres's choice — the
 * one whose `deadlock_timeout` ran out first — so BOTH sides of the race above
 * need this: the re-applied migration, and the other file's `dropTestStore`,
 * whose `DELETE FROM pos_stores` cascades through the very tables the
 * migration alters (CI on 2026-11-30 killed the DELETE, not 078). A victim's
 * statement is rolled back whole, so sending it again is exactly right.
 */
async function retryOnDeadlock<T>(run: () => Promise<T>, attempts = 5): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if ((error as { code?: string }).code !== '40P01' || attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50 * attempt));
    }
  }
}

/**
 * Apply `001_create_schema.sql` — the LIVE-automation tables.
 *
 * POS tests never need this; the one exception is the POS→LIVE auth bridge
 * (`src/pos/routes/live.routes.ts`), which mints a token against the `users` /
 * `user_settings` tables. Idempotent (`CREATE TABLE IF NOT EXISTS` throughout),
 * so calling it from the one suite that needs it is safe.
 */
export async function applyLiveMigrations(): Promise<void> {
  // `CREATE TABLE IF NOT EXISTS` is not concurrency-safe against an identical
  // CREATE in another session: both see the table missing, both create it, and
  // the loser gets `duplicate key value violates unique constraint
  // "pg_type_typname_nsp_index"`. Two suites in two workers call this, so they
  // have to take turns. Short and always exclusive — a different lock from the
  // one guarding the drop, because a reader holds that one for its whole run.
  const client = await pool.connect();
  try {
    await client.query(`SELECT pg_advisory_lock($1)`, [LIVE_MIGRATE_LOCK]);
    await client.query(readMigration('001_create_schema.sql'));
  } finally {
    await client.query(`SELECT pg_advisory_unlock($1)`, [LIVE_MIGRATE_LOCK]).catch(() => undefined);
    client.release();
  }
}

/**
 * The LIVE schema is shared, unlike the `pos_*` tables.
 *
 * Every POS suite gets its own store and stays out of everyone's way, but
 * `users` / `user_settings` / `sessions` are one set of tables for the whole
 * database — and `live-schema-repair.test.ts` legitimately DROPs and rebuilds
 * them, because what it tests is the repair of a legacy production schema.
 * With vitest running files in parallel workers, that drop lands in the middle
 * of another file's query and the failure reads `relation "users" does not
 * exist` somewhere that never touched the schema.
 *
 * A Postgres advisory lock says exactly what is true: one writer, many
 * readers. The lock lives on a dedicated connection because advisory locks are
 * per-session, and `pool.query` picks a connection per call.
 */
const LIVE_SCHEMA_LOCK = 8_140_271;
/** Serialises the schema CREATE itself — see `applyLiveMigrations`. */
const LIVE_MIGRATE_LOCK = 8_140_272;

export interface LiveSchemaLease {
  release: () => Promise<void>;
}

async function takeLiveSchemaLock(exclusive: boolean): Promise<LiveSchemaLease> {
  const client = await pool.connect();
  const fn = exclusive ? 'pg_advisory_lock' : 'pg_advisory_lock_shared';
  await client.query(`SELECT ${fn}($1)`, [LIVE_SCHEMA_LOCK]);
  let released = false;
  return {
    release: async () => {
      if (released) return;
      released = true;
      const un = exclusive ? 'pg_advisory_unlock' : 'pg_advisory_unlock_shared';
      // Best effort: the pool may already be closing, and failing a teardown
      // over an unlock would turn a clean run red for no reason.
      await client.query(`SELECT ${un}($1)`, [LIVE_SCHEMA_LOCK]).catch(() => undefined);
      client.release();
    },
  };
}

/** For a suite that READS the LIVE tables. Shared — readers do not block each other. */
export function readLiveSchema(): Promise<LiveSchemaLease> {
  return takeLiveSchemaLock(false);
}

/** For the one suite that DROPS and rebuilds them. Exclusive. */
export function ownLiveSchema(): Promise<LiveSchemaLease> {
  return takeLiveSchemaLock(true);
}

/**
 * Drop cache + lookup-event rows for the given barcodes.
 *
 * The cache key is the canonical GTIN-14 (migration 018), which is not the form
 * a test writes its fixtures in — so deleting by the raw code silently matches
 * nothing and leaves rows behind for the next run. Everything goes through
 * `normalizeGtin` here so tests never have to know the key's shape.
 */
export async function clearGtinCache(...codes: string[]): Promise<void> {
  const keys = codes
    .map((c) => normalizeGtin(c))
    .filter((n): n is Extract<typeof n, { ok: true }> => n.ok)
    .map((n) => n.canonical);
  if (keys.length === 0) return;
  await pool.query(`DELETE FROM pos_gtin_cache WHERE gtin = ANY($1::text[])`, [keys]);
  await pool.query(`DELETE FROM pos_gtin_lookup_events WHERE gtin = ANY($1::text[])`, [keys]);
}

export interface TestStore {
  storeId: number;
  slug: string;
  /** Owner: full access, passes `ensurePosOwner`. */
  ownerId: number;
  ownerToken: string;
  ownerLogin: string;
  ownerPassword: string;
  /** Seller: passes `ensurePosAuth`, 403s on owner-only routes. */
  sellerId: number;
  sellerToken: string;
  sellerPin: string;
}

let seq = 0;

/**
 * Create an isolated store with one owner and one seller, each with a live
 * session token. `prefix` keeps slugs readable when several files run at once;
 * it is truncated because `pos_stores.slug` is VARCHAR(64).
 */
export async function createTestStore(prefix: string): Promise<TestStore> {
  const slug = `${prefix}_${Date.now()}_${seq++}`.slice(0, 60);

  const store = await pool.query(
    `INSERT INTO pos_stores (name, slug) VALUES ($1, $2) RETURNING id`,
    [`Test store ${slug}`, slug]
  );
  const storeId = Number(store.rows[0].id);

  const ownerLogin = `${slug}@test.local`;
  const ownerPassword = 'owner-pw-123';
  const owner = await pool.query(
    `INSERT INTO pos_staff (store_id, role, display_name, login, password_hash)
     VALUES ($1, 'owner', 'Test Owner', $2, $3) RETURNING id`,
    [storeId, ownerLogin, await hashPassword(ownerPassword)]
  );
  const ownerId = Number(owner.rows[0].id);

  const sellerPin = '4321';
  const seller = await pool.query(
    `INSERT INTO pos_staff (store_id, role, display_name, pin_hash)
     VALUES ($1, 'seller', 'Test Seller', $2) RETURNING id`,
    [storeId, await hashPin(sellerPin)]
  );
  const sellerId = Number(seller.rows[0].id);

  return {
    storeId,
    slug,
    ownerId,
    ownerToken: await issueToken(storeId, ownerId),
    ownerLogin,
    ownerPassword,
    sellerId,
    sellerToken: await issueToken(storeId, sellerId),
    sellerPin,
  };
}

/** Insert a session row directly — bypasses login so tests can pick the actor. */
export async function issueToken(
  storeId: number,
  staffId: number,
  opts: { expired?: boolean } = {}
): Promise<string> {
  const token = `test-${storeId}-${staffId}-${Date.now()}-${seq++}`;
  await pool.query(
    `INSERT INTO pos_sessions (store_id, staff_id, token, expires_at)
     VALUES ($1, $2, $3, NOW() + ($4 || ' hours')::interval)`,
    [storeId, staffId, token, opts.expired ? '-1' : '24']
  );
  return token;
}

/**
 * Drop a fixture store and everything under it.
 *
 * Most POS tables cascade on store_id, but the transactional ones deliberately
 * hold their variant/staff with ON DELETE RESTRICT — a sold variant or a
 * cashier with receipts must not be deletable in production. Postgres checks
 * those restrictions while the cascade is still running, so a single
 * `DELETE FROM pos_stores` fails for any store that ever rang up a sale. Clear
 * the documents first, deepest first, then let the cascade do the rest.
 */
export async function dropTestStore(storeId: number | undefined): Promise<void> {
  if (!storeId) return;
  const ordered = [
    // Fiscal ledger first: it holds sales/refunds with ON DELETE RESTRICT.
    'DELETE FROM pos_fiscal_offline_codes WHERE store_id = $1',
    'DELETE FROM pos_fiscal_receipts WHERE store_id = $1',
    'DELETE FROM pos_fiscal_offline_sessions WHERE store_id = $1',
    'DELETE FROM pos_fiscal_shifts WHERE store_id = $1',
    // «Під запис» (073): its lines point at variants and customers with NO
    // ACTION, which Postgres checks mid-cascade, so they go explicitly.
    'DELETE FROM pos_debt_entry_lines WHERE store_id = $1',
    'DELETE FROM pos_debt_item_components WHERE store_id = $1',
    'DELETE FROM pos_debt_items WHERE store_id = $1',
    'DELETE FROM pos_debt_entries WHERE store_id = $1',
    // Remote kitchen (117): a paid line's snapshot points at the kitchen's
    // variants with NO ACTION, and an order belongs to two stores.
    'DELETE FROM pos_remote_order_item_components WHERE store_id = $1',
    `DELETE FROM pos_remote_order_item_components WHERE remote_order_item_id IN (
       SELECT i.id FROM pos_remote_order_items i JOIN pos_remote_orders o ON o.id = i.remote_order_id
        WHERE o.cafe_store_id = $1 OR o.kitchen_store_id = $1)`,
    'DELETE FROM pos_remote_orders WHERE cafe_store_id = $1 OR kitchen_store_id = $1',
    // Open bottles (093): pours point at sale lines, refunds and bills.
    'DELETE FROM pos_bottle_pours WHERE store_id = $1',
    'DELETE FROM pos_refund_items WHERE refund_id IN (SELECT id FROM pos_refunds WHERE store_id = $1)',
    'DELETE FROM pos_refunds WHERE store_id = $1',
    'DELETE FROM pos_sale_item_components WHERE store_id = $1',
    'DELETE FROM pos_sale_items WHERE sale_id IN (SELECT id FROM pos_sales WHERE store_id = $1)',
    'DELETE FROM pos_sales WHERE store_id = $1',
    // Bills before variants and tables (migration 052): a bill line points at
    // a variant with NO ACTION and a bill points at its table with RESTRICT,
    // and Postgres checks both mid-cascade — a bare DELETE FROM pos_stores
    // fails on a store that ever seated anyone.
    'DELETE FROM pos_bill_item_components WHERE store_id = $1',
    'DELETE FROM pos_bill_items WHERE store_id = $1',
    'DELETE FROM pos_bill_rounds WHERE store_id = $1',
    'DELETE FROM pos_bills WHERE store_id = $1',
    'DELETE FROM pos_tables WHERE store_id = $1',
    'DELETE FROM pos_halls WHERE store_id = $1',
    'DELETE FROM pos_product_components WHERE store_id = $1',
    'DELETE FROM pos_stock_document_lines WHERE store_id = $1',
    'DELETE FROM pos_stock_documents WHERE store_id = $1',
    'DELETE FROM pos_stores WHERE id = $1',
  ];
  for (const sql of ordered) {
    // Each DELETE is its own transaction and idempotent: see `retryOnDeadlock`.
    await retryOnDeadlock(() => pool.query(sql, [storeId]));
  }
}

/**
 * Take a store group (migration 128) apart: nothing cascades to a person or a
 * group, so its stores and rows are untied first, then its people and the
 * group go. Stores themselves are `dropTestStore`'s.
 */
export async function dropTestStoreGroup(groupId: number | undefined | null): Promise<void> {
  if (!groupId) return;
  await pool.query(
    `UPDATE pos_staff SET person_id = NULL WHERE person_id IN (SELECT id FROM pos_people WHERE store_group_id = $1)`,
    [groupId]
  );
  await pool.query(`UPDATE pos_stores SET store_group_id = NULL WHERE store_group_id = $1`, [groupId]);
  await pool.query(`DELETE FROM pos_people WHERE store_group_id = $1`, [groupId]);
  await pool.query(`DELETE FROM pos_store_groups WHERE id = $1`, [groupId]);
}

/** Overwrite the store's toggleable module set (null = fall back to defaults). */
export async function setEnabledModules(
  storeId: number,
  modules: string[] | null
): Promise<void> {
  await pool.query(`UPDATE pos_stores SET enabled_modules = $1 WHERE id = $2`, [
    modules,
    storeId,
  ]);
}

export interface TestProduct {
  productId: number;
  variantId: number;
}

/** A minimal sellable product: one variant, `quantity` units in stock. */
export async function seedProduct(
  storeId: number,
  opts: {
    name?: string;
    priceCents?: number;
    quantity?: number;
    barcode?: string | null;
    sku?: string | null;
    /** Vertical attributes; defaults to the clothing pair most suites assume. */
    attributes?: Record<string, string | number>;
    unit?: string;
  } = {}
): Promise<TestProduct> {
  const product = await pool.query(
    `INSERT INTO pos_products (store_id, name) VALUES ($1, $2) RETURNING id`,
    [storeId, opts.name ?? 'Test product']
  );
  const productId = Number(product.rows[0].id);

  // Through the real vertical, so the stored caption is whatever production
  // would have derived — tests never hand-write a label.
  const derived = normalizeVariant(clothingVertical, {
    attributes: opts.attributes ?? { size: 'M', color: 'black' },
    unit: opts.unit,
  });
  const variant = await pool.query(
    `INSERT INTO pos_variants
       (store_id, product_id, attributes, label, unit, sku, barcode, price_cents, cost_cents)
     VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, 0) RETURNING id`,
    [
      storeId,
      productId,
      JSON.stringify(derived.attributes),
      derived.label,
      derived.unit,
      opts.sku ?? null,
      opts.barcode ?? null,
      opts.priceCents ?? 10000,
    ]
  );
  const variantId = Number(variant.rows[0].id);

  await pool.query(
    `INSERT INTO pos_stock (variant_id, store_id, quantity) VALUES ($1, $2, $3)`,
    [variantId, storeId, opts.quantity ?? 10]
  );

  return { productId, variantId };
}

/**
 * A Fastify app carrying the real POS plugin, mounted exactly as `src/index.ts`
 * mounts it. Route tests hit it with `app.inject()` — no socket, no port.
 */
export async function buildPosTestApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  const { registerPosPlugin } = await import('../../pos/pos.plugin.js');
  await registerPosPlugin(app);
  await app.ready();
  return app;
}

/** `Authorization` header for a session token. */
export function auth(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}
