// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * Migration 129: an account on the old «Період запуску» tariff (0 ₴) becomes a
 * free launch with no end date on the tariff the store goes on to (Д21) — once,
 * on the boot that adds `launch_free`, and never again: an account the
 * operator edits afterwards keeps what the operator wrote on every later boot.
 *
 * A scratch database of its own: the change runs only where the column does
 * not exist yet, which the shared test database is long past.
 */

import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { POS_MIGRATIONS, readMigration } from '../pos/migrations.js';
import { hasDb } from './helpers/pos-fixtures.js';
import { applyAllMigrations, canCreateDatabase, createScratchDatabase, dropScratchDatabase } from './helpers/scratch-db.js';

const DB = 'pos_billing_launch_probe';
const canCreate = hasDb ? await canCreateDatabase() : false;
const LAUNCH = '129_pos_store_billing_launch.sql';

describe.skipIf(!hasDb || !canCreate)('migration 129: the free launch becomes a flag on the account', () => {
  let db: Pool;
  const ids: Record<string, number> = {};

  beforeAll(async () => {
    db = await createScratchDatabase(DB);
    // The database as it stood before 129: every file up to it.
    for (const file of POS_MIGRATIONS.slice(0, POS_MIGRATIONS.indexOf(LAUNCH))) await db.query(readMigration(file));

    const store = async (slug: string) =>
      Number((await db.query(`INSERT INTO pos_stores (name, slug) VALUES ($1, $1) RETURNING id`, [slug])).rows[0].id);
    ids.cashalot = await store('probe-cashalot');
    ids.checkbox = await store('probe-checkbox');
    ids.typed = await store('probe-typed');
    ids.paying = await store('probe-paying');
    await db.query(`INSERT INTO pos_fiscal_settings (store_id, enabled, provider) VALUES ($1, TRUE, 'cashalot')`, [ids.cashalot]);
    await db.query(`INSERT INTO pos_fiscal_settings (store_id, enabled, provider) VALUES ($1, TRUE, 'checkbox')`, [ids.checkbox]);
    await db.query(
      `INSERT INTO pos_store_billing (store_id, plan, price_cents) VALUES
         ($1, 'launch', 0), ($2, 'launch', 0), ($3, 'launch', 15000), ($4, 'cashalot-prro', 18000)`,
      [ids.cashalot, ids.checkbox, ids.typed, ids.paying]
    );
  }, 180_000);

  afterAll(async () => {
    await dropScratchDatabase(DB, db);
  });

  const account = async (storeId: number) =>
    (
      await db.query(
        `SELECT plan, price_cents, launch_free, launch_until FROM pos_store_billing WHERE store_id = $1`,
        [storeId]
      )
    ).rows[0];

  it('turns «Період запуску» into a free launch on the tariff the site prints for after it', async () => {
    await db.query(readMigration(LAUNCH));
    expect(await account(ids.cashalot)).toEqual({ plan: 'cashalot-prro', price_cents: 20000, launch_free: true, launch_until: null });
    expect(await account(ids.checkbox)).toEqual({ plan: 'external-prro', price_cents: 20000, launch_free: true, launch_until: null });
    // A price the operator had typed on it stays.
    expect(await account(ids.typed)).toEqual({ plan: 'external-prro', price_cents: 15000, launch_free: true, launch_until: null });
    // An account on a real tariff is not in a launch.
    expect(await account(ids.paying)).toEqual({ plan: 'cashalot-prro', price_cents: 18000, launch_free: false, launch_until: null });
  });

  it('never rewrites an account again: a later boot keeps what the operator wrote', async () => {
    await db.query(`UPDATE pos_store_billing SET launch_free = FALSE WHERE store_id = $1`, [ids.cashalot]);
    // A row that still says 'launch' (written by an older API mid-deploy) is left for the operator, not rewritten on a later boot.
    await db.query(`UPDATE pos_store_billing SET plan = 'launch' WHERE store_id = $1`, [ids.paying]);
    await applyAllMigrations(db);
    expect(await account(ids.cashalot)).toMatchObject({ plan: 'cashalot-prro', launch_free: false });
    expect(await account(ids.paying)).toMatchObject({ plan: 'launch', launch_free: false });
    const settled = await db.query(
      `SELECT count(*)::int AS n FROM information_schema.columns
        WHERE table_name = 'pos_store_billing_addons' AND column_name IN ('settled', 'settled_at')`
    );
    expect(settled.rows[0].n).toBe(2);
  }, 180_000);
});
