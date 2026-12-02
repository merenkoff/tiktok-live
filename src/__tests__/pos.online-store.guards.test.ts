// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.online-store.guards.test.ts — the online store's guards of
// phase ІМ3-Г (TechDocs/POS_ONLINE_STORE.md, decisions Д25–Д27).
//
// What these tests hold:
//   - Д25: the storefront's Nova Poshta address book is limited per store, a
//     429 with Retry-After past the limit, other stores untouched;
//   - Д26: parking a cart locks the shelf rows it holds, so it queues behind
//     a website order that is reading them, as two orders do;
//   - Д27: a till's offline sale of an order cancelled (or lapsed) meanwhile
//     is accepted and marks the order for the owner; a live sale of it is
//     still refused; «Зрозуміло» takes it off the list; a void unlinks it.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'crypto';
import { pool } from '../db.js';
import { resetOnlineOrderLimits } from '../pos/online-store/orders.service.js';
import {
  DIRECTORY_LIMIT,
  DIRECTORY_WINDOW_MS,
  resetDirectoryLimits,
  takeDirectorySlot,
} from '../pos/online-store/np-limit.js';
import {
  applyPosMigrations,
  auth,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  hasDb,
  seedProduct,
  type TestStore,
} from './helpers/pos-fixtures.js';

const CITY = 'db5c88f5-391c-11dd-90d9-001a92567626';
const WAREHOUSE = '1ec09d88-e1c2-11e3-8c4a-0050568002cf';

describe('online store — the address book limit (Д25)', () => {
  beforeEach(() => resetDirectoryLimits());

  it('lets a store make the limit\'s worth of requests in a window, then says how long to wait', () => {
    const t0 = 1_000_000;
    for (let i = 0; i < DIRECTORY_LIMIT; i += 1) expect(takeDirectorySlot(7, t0 + i)).toBeNull();
    expect(takeDirectorySlot(7, t0 + 30_000)).toBe(30);
    // Another store is counted on its own.
    expect(takeDirectorySlot(8, t0 + 30_000)).toBeNull();
    // The window turns.
    expect(takeDirectorySlot(7, t0 + DIRECTORY_WINDOW_MS)).toBeNull();
  });
});

describe.skipIf(!hasDb)('online store — guards of ІМ3-Г (Д25–Д27)', () => {
  let app: FastifyInstance;
  let store: TestStore;

  function order(variantId: number, quantity = 1) {
    return {
      client_uuid: randomUUID(),
      buyer: { name: 'Олена Коваль', phone: '067 123 45 67' },
      delivery: { method: 'np_warehouse', city_ref: CITY, city_name: 'Малин', warehouse_ref: WAREHOUSE, warehouse_name: 'Відділення №1' },
      payment: 'cod_np',
      items: [{ variant_id: variantId, quantity }],
    };
  }

  async function place(variantId: number, quantity = 1): Promise<number> {
    const body = order(variantId, quantity);
    const res = await app.inject({ method: 'POST', url: `/api/pos/public/shop/${store.slug}/orders`, payload: body });
    expect(res.statusCode, res.body).toBe(201);
    const { rows } = await pool.query(`SELECT id FROM pos_online_orders WHERE client_uuid = $1`, [body.client_uuid]);
    return Number(rows[0].id);
  }

  const read = async (id: number) =>
    (await app.inject({ method: 'GET', url: `/api/pos/online-orders/${id}`, headers: auth(store.sellerToken) })).json();

  const TILL = 'till-im3g-guards-0001';
  const sell = (id: number, extra: Record<string, unknown> = {}) =>
    app.inject({
      method: 'POST',
      url: '/api/pos/sales/complete',
      // A replay comes from the desktop till, which always names itself (Д27).
      headers: extra.offline_replay ? { ...auth(store.sellerToken), 'x-pos-device-id': TILL } : auth(store.sellerToken),
      payload: { online_order_id: id, client_uuid: randomUUID(), payments: [{ method: 'cash', amount_cents: 100000 }], ...extra },
    });

  const attentionIds = async (): Promise<number[]> => {
    const res = await app.inject({ method: 'GET', url: '/api/pos/online-orders?status=attention', headers: auth(store.sellerToken) });
    expect(res.statusCode).toBe(200);
    return (res.json().orders as Array<{ id: number }>).map((o) => o.id);
  };

  beforeAll(async () => {
    await applyPosMigrations();
    store = await createTestStore('img');
    app = await buildPosTestApp();
    await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [
      store.storeId,
      JSON.stringify({ 'online-store': { url: 'https://example.test/remote-entry.js' } }),
    ]);
    await pool.query(
      `INSERT INTO pos_online_store (store_id, enabled, payment_methods, delivery_methods)
       VALUES ($1, TRUE, ARRAY['cod_np'], ARRAY['np_warehouse'])`,
      [store.storeId]
    );
  }, 120000);

  beforeEach(() => {
    resetOnlineOrderLimits();
    resetDirectoryLimits();
  });

  afterAll(async () => {
    await app?.close();
    if (store) await dropTestStore(store.storeId);
  });

  it('answers 429 with Retry-After once the store spent its window on the address book (Д25)', async () => {
    for (let i = 0; i < DIRECTORY_LIMIT; i += 1) takeDirectorySlot(store.storeId);
    const res = await app.inject({ method: 'GET', url: `/api/pos/public/shop/${store.slug}/np/cities?q=Мал` });
    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({ code: 'np_limit' });
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('parks a cart only after a website order reading the same shelf has finished (Д26)', async () => {
    const dress = await seedProduct(store.storeId, { name: 'Сукня', quantity: 1, priceCents: 90000 });
    const other = await pool.connect();
    let settled = false;
    try {
      // What order intake does: lock the shelf row, then read what is free.
      await other.query('BEGIN');
      await other.query(`SELECT 1 FROM pos_stock WHERE variant_id = $1 FOR UPDATE`, [dress.variantId]);
      const parking = app
        .inject({
          method: 'POST',
          url: '/api/pos/parked-carts',
          headers: auth(store.sellerToken),
          payload: { client_uuid: randomUUID(), label: 'Олена', items: [{ variant_id: dress.variantId, quantity: 1 }] },
        })
        .then((res) => {
          settled = true;
          return res;
        });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(settled).toBe(false);
      await other.query('COMMIT');
      const parked = await parking;
      expect(parked.statusCode, parked.body).toBe(201);
    } finally {
      await other.query('ROLLBACK').catch(() => undefined);
      other.release();
    }
    // The cart holds the last dress, so the website now says «немає».
    const res = await app.inject({ method: 'POST', url: `/api/pos/public/shop/${store.slug}/orders`, payload: order(dress.variantId) });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('out_of_stock');
  });

  it('accepts a till\'s offline sale of an order cancelled meanwhile and puts it before the owner (Д27)', async () => {
    const coat = await seedProduct(store.storeId, { name: 'Пальто', quantity: 2, priceCents: 50000 });
    const id = await place(coat.variantId);
    const cancel = await app.inject({
      method: 'POST',
      url: `/api/pos/online-orders/${id}/cancel`,
      headers: auth(store.sellerToken),
      payload: { reason: 'Не відповідає' },
    });
    expect(cancel.json()).toMatchObject({ status: 'cancelled' });

    // A live sale of a cancelled order is still refused.
    const live = await sell(id);
    expect(live.statusCode).toBe(409);
    expect(live.json().code).toBe('closed');

    // Only the desktop till claims a sale was rung offline.
    const unnamed = await app.inject({
      method: 'POST',
      url: '/api/pos/sales/complete',
      headers: auth(store.sellerToken),
      payload: { online_order_id: id, client_uuid: randomUUID(), payments: [{ method: 'cash', amount_cents: 100000 }], offline_replay: true },
    });
    expect(unnamed.statusCode).toBe(400);
    expect(unnamed.json().code).toBe('offline_needs_till');

    // The offline queue's replay stands: the goods have left.
    const replay = await sell(id, { offline_replay: true });
    expect(replay.statusCode, replay.body).toBe(201);
    const saleId = Number(replay.json().id);
    const after = await read(id);
    expect(after).toMatchObject({ status: 'cancelled', sale_id: saleId, sold_after_close: { seen: false } });
    expect((after.events as Array<{ kind: string }>).map((e) => e.kind)).toContain('sold_after_close');
    expect(await attentionIds()).toContain(id);

    const seen = await app.inject({
      method: 'POST',
      url: `/api/pos/online-orders/${id}/attention/seen`,
      headers: auth(store.sellerToken),
    });
    expect(seen.statusCode).toBe(200);
    expect(seen.json()).toMatchObject({ sold_after_close: { seen: true } });
    expect(await attentionIds()).not.toContain(id);

    // A void takes the sale (and the mark) off again; the order stays cancelled.
    const voided = await app.inject({ method: 'POST', url: `/api/pos/sales/${saleId}/void`, headers: auth(store.ownerToken) });
    expect(voided.statusCode).toBe(200);
    expect(await read(id)).toMatchObject({ status: 'cancelled', sale_id: null, sold_after_close: null });
  });

  it('accepts an offline sale of a lapsed order the same way, and an ordinary one marks nothing (Д27)', async () => {
    const scarf = await seedProduct(store.storeId, { name: 'Шарф', quantity: 3, priceCents: 20000 });
    const lapsed = await place(scarf.variantId);
    await pool.query(`UPDATE pos_online_orders SET status = 'expired' WHERE id = $1`, [lapsed]);
    expect((await sell(lapsed, { offline_replay: true })).statusCode).toBe(201);
    expect(await read(lapsed)).toMatchObject({ status: 'expired', sold_after_close: { seen: false } });

    const plain = await place(scarf.variantId);
    expect((await sell(plain, { offline_replay: true })).statusCode).toBe(201);
    expect(await read(plain)).toMatchObject({ status: 'new', sold_after_close: null });
    expect(await attentionIds()).not.toContain(plain);
  });
});
