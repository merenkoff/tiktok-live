// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.excise.no-fiscal.test.ts
//
// Excise goods in a store that has NO ПРРО (track ДК, decision Д17 as the
// owner revised it on 2026-11-30): the product card asks «Підакцизний»,
// «УКТ ЗЕД», «Марка на кожну одиницю» and «Пляшка за маркою, мл» with the
// register connected or not, because a bar fills its cards before it
// connects one. So the stamps and the open bottles must be the till's own
// bookkeeping, working with nothing fiscal behind them: this is «Шабля» as it
// stood that day — alcohol cards already pointing at a register 2 that is
// not switched on, no keys entered, `pos_fiscal_settings` disabled.

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { createProduct } from '../pos/products.service.js';
import {
  applyPosMigrations,
  auth,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  hasDb,
  type TestStore,
} from './helpers/pos-fixtures.js';

const STAMP_A = 'ANFC015604';
const STAMP_B = 'AICY275034';

describe.skipIf(!hasDb)('POS excise goods without ПРРО', () => {
  let app: FastifyInstance;
  let store: TestStore;
  /** A bottle sold whole, a stamp per unit. */
  let wine = 0;
  /** The ingredient poured by the millilitre, and the portion sold from it. */
  let vodka = 0;
  let shot = 0;

  const product = async (input: Record<string, unknown>) => {
    const made = await createProduct(store.storeId, input as never);
    return Number((made!.variants[0] as { id: number }).id);
  };

  beforeAll(async () => {
    await applyPosMigrations();
    app = await buildPosTestApp();
    store = await createTestStore('rexnofisc');
    await pool.query(`UPDATE pos_stores SET vertical = 'cafe' WHERE id = $1`, [store.storeId]);
    wine = await product({
      name: 'Вино 0,75',
      fiscal_excise: true,
      excise_per_unit: true,
      fiscal_uktzed: '2204210000',
      fiscal_register: 2,
      variants: [{ attributes: {}, price_cents: 40_000, quantity: 20 }],
    });
    vodka = await product({
      name: 'Горілка «Гетьман»',
      sellable: false,
      fiscal_excise: true,
      fiscal_uktzed: '2208601100',
      fiscal_register: 2,
      variants: [{ attributes: {}, unit: 'мл', price_cents: 100, quantity: 5_000, bottle_ml: 500 }],
    });
    shot = await product({
      name: 'Горілка 50',
      kind: 'composite',
      stock_mode: 'derived',
      variants: [{ attributes: {}, price_cents: 9_000, components: [{ component_variant_id: vodka, quantity: 50 }] }],
    });
  }, 120000);

  afterAll(async () => {
    await app?.close();
    await dropTestStore(store?.storeId);
  });

  beforeEach(async () => {
    await pool.query(`DELETE FROM pos_bottle_pours WHERE store_id = $1`, [store.storeId]);
    await pool.query(`DELETE FROM pos_open_bottles WHERE store_id = $1`, [store.storeId]);
    await pool.query(`UPDATE pos_excise_labels SET released_at = NOW() WHERE store_id = $1 AND released_at IS NULL`, [
      store.storeId,
    ]);
  });

  const sell = (
    items: Array<Record<string, unknown>>,
    amount: number,
    openBottles?: Array<{ variant_id: number; excise_label: string }>
  ) =>
    app.inject({
      method: 'POST',
      url: '/api/pos/sales/complete',
      headers: auth(store.sellerToken),
      payload: {
        items,
        payments: [{ method: 'cash', amount_cents: amount }],
        client_uuid: randomUUID(),
        ...(openBottles ? { open_bottles: openBottles } : {}),
      },
    });

  it('has nothing fiscal behind it', async () => {
    const settings = await pool.query(`SELECT enabled FROM pos_fiscal_settings WHERE store_id = $1`, [store.storeId]);
    expect(settings.rows.every((row) => row.enabled === false)).toBe(true);
    const registers = await pool.query(`SELECT 1 FROM pos_fiscal_registers WHERE store_id = $1`, [store.storeId]);
    expect(registers.rows).toHaveLength(0);
  });

  it('tells the session the store pours, so «Пляшки» is drawn', async () => {
    const me = await app.inject({ method: 'GET', url: '/api/pos/me', headers: auth(store.ownerToken) });
    expect(me.statusCode).toBe(200);
    expect(me.json().store.bottles).toBe(true);
  });

  it('sells a whole bottle only with its stamp, once, on one unregistered receipt', async () => {
    const without = await sell([{ variant_id: wine, quantity: 1 }], 40_000);
    expect(without.statusCode).toBe(409);
    expect(without.json()).toMatchObject({ error: 'excise_labels_needed', needed: 1, have: 0 });

    const sold = await sell([{ variant_id: wine, quantity: 1, excise_labels: [STAMP_A] }], 40_000);
    expect(sold.statusCode).toBe(201);
    expect(sold.json().items[0].excise_labels).toEqual([STAMP_A]);
    // Register 2 is named on the card and not switched on: an ordinary sale.
    const row = await pool.query(`SELECT fiscal_status FROM pos_sales WHERE id = $1`, [sold.json().id]);
    expect(row.rows[0].fiscal_status).toBe('none');

    const again = await sell([{ variant_id: wine, quantity: 1, excise_labels: [STAMP_A] }], 40_000);
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ error: 'excise_label_taken', label: STAMP_A });
  });

  it('asks for a new bottle’s stamp at the first pour and for none at the next', async () => {
    const asked = await sell([{ variant_id: shot, quantity: 1 }], 9_000);
    expect(asked.statusCode).toBe(409);
    expect(asked.json()).toMatchObject({ error: 'bottle_needed', bottles: [{ variant_id: vodka, count: 1 }] });

    const first = await sell([{ variant_id: shot, quantity: 1 }], 9_000, [{ variant_id: vodka, excise_label: STAMP_B }]);
    expect(first.statusCode).toBe(201);
    expect(first.json().items[0].bottle_labels).toEqual([STAMP_B]);

    const next = await sell([{ variant_id: shot, quantity: 1 }], 9_000);
    expect(next.statusCode).toBe(201);

    const open = await pool.query(
      `SELECT label, capacity_ml, poured_ml FROM pos_open_bottles WHERE store_id = $1 AND variant_id = $2`,
      [store.storeId, vodka]
    );
    expect(open.rows).toEqual([expect.objectContaining({ label: STAMP_B, capacity_ml: 500, poured_ml: 100 })]);
  });

  it('lists the open bottle for the bar', async () => {
    await sell([{ variant_id: shot, quantity: 1 }], 9_000, [{ variant_id: vodka, excise_label: STAMP_B }]);
    const list = await app.inject({ method: 'GET', url: '/api/pos/bottles', headers: auth(store.sellerToken) });
    expect(list.statusCode).toBe(200);
    expect(JSON.stringify(list.json())).toContain(STAMP_B);
  });
});
