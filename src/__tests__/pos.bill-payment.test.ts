// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.bill-payment.test.ts — paying a bill (phase К4d).
//
// The one thing everything else rests on: the round already moved the stock,
// so paying copies the snapshot across and moves nothing. What that buys is
// a refund that reverses exactly what the kitchen took.
// Plus the two shapes of a split, which the schema — not taste — decides:
// by dishes is N sales, by sum is N payments on one.
// See TechDocs/POS_TABLES.md §4.4, §9.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import 'dotenv/config';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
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
import * as bills from '../pos/bills.service.js';
import { shareDiscount } from '../pos/bill-payment.service.js';
import { fireRound } from '../pos/rounds.service.js';
import { completeSale, getSale, refundSale } from '../pos/sales.service.js';
import { listOpenOrders } from '../pos/kitchen.service.js';

describe.skipIf(!hasDb)('POS bill payment', () => {
  let app: FastifyInstance;
  let store: TestStore;
  let hall = 0;
  let tea = 0;
  let cake = 0;
  let tableSeq = 0;

  const stockOf = async (variantId: number): Promise<number> =>
    Number(
      (await pool.query(`SELECT quantity FROM pos_stock WHERE variant_id = $1`, [variantId]))
        .rows[0]?.quantity ?? 0
    );

  /** A bill whose lines are all fired, ready to pay. */
  async function firedBill(
    items: Array<{ variant_id: number; quantity: number }>
  ): Promise<bills.Bill> {
    tableSeq += 1;
    const table = await pool.query(
      `INSERT INTO pos_tables (store_id, hall_id, name) VALUES ($1, $2, $3) RETURNING id`,
      [store.storeId, hall, `P${tableSeq}`]
    );
    const opened = await bills.openBill({
      storeId: store.storeId,
      staffId: store.sellerId,
      tableId: Number(table.rows[0].id),
    });
    for (const item of items) {
      await bills.addDraftItem(store.storeId, store.sellerId, opened.bill.id, item);
    }
    return fireRound({
      storeId: store.storeId,
      staffId: store.sellerId,
      billId: opened.bill.id,
    });
  }

  const pay = (billId: number, body: Record<string, unknown>) =>
    app.inject({
      method: 'POST',
      url: `/api/pos/bills/${billId}/pay`,
      headers: auth(store.sellerToken),
      payload: body,
    });
  const cash = (amount: number) => [{ method: 'cash' as const, amount_cents: amount }];

  beforeAll(async () => {
    await applyPosMigrations();
    app = await buildPosTestApp();
    store = await createTestStore('billpay');
    await pool.query(`UPDATE pos_stores SET vertical = 'cafe' WHERE id = $1`, [store.storeId]);
    hall = Number(
      (
        await pool.query(
          `INSERT INTO pos_halls (store_id, name) VALUES ($1, 'Зала') RETURNING id`,
          [store.storeId]
        )
      ).rows[0].id
    );
    tea = (await seedProduct(store.storeId, { name: 'Чай', priceCents: 4000, quantity: 500 }))
      .variantId;
    cake = (await seedProduct(store.storeId, { name: 'Торт', priceCents: 6000, quantity: 500 }))
      .variantId;
  });

  afterAll(async () => {
    await app?.close();
    await dropTestStore(store?.storeId);
  });

  it('pays the whole bill without moving stock a second time', async () => {
    const bill = await firedBill([
      { variant_id: tea, quantity: 2 },
      { variant_id: cake, quantity: 1 },
    ]);
    const beforeTea = await stockOf(tea);
    const beforeCake = await stockOf(cake);

    const res = await pay(bill.id, { payments: cash(14000) });
    expect(res.statusCode).toBe(200);
    const { bill: paid, sale_ids } = res.json();
    expect(sale_ids).toHaveLength(1);
    expect(paid.status).toBe('paid');
    expect(paid.closed_at).not.toBeNull();

    // The round took the stock; paying must not take it again.
    expect(await stockOf(tea)).toBe(beforeTea);
    expect(await stockOf(cake)).toBe(beforeCake);

    const sale = await getSale(store.storeId, sale_ids[0]);
    expect(sale!.total_cents).toBe(4000 * 2 + 6000);
    // Both directions of the link are written.
    const teaLine = sale!.items.find((i) => i.variant_id === tea)!;
    const linked = await pool.query(
      `SELECT bill_item_id FROM pos_sale_items WHERE id = $1`,
      [teaLine.id]
    );
    expect(linked.rows[0].bill_item_id).not.toBeNull();
    const back = await pool.query(
      `SELECT COUNT(*) AS n FROM pos_bill_items WHERE bill_id = $1 AND sale_id IS NULL`,
      [bill.id]
    );
    expect(Number(back.rows[0].n)).toBe(0);

    // The table is free the moment the bill closes.
    const open = await bills.listOpenBills(store.storeId);
    expect(open.find((b) => b.id === bill.id)).toBeUndefined();
  });

  it('refunds exactly what the round took', async () => {
    const bill = await firedBill([{ variant_id: tea, quantity: 3 }]);
    const { sale_ids } = (await pay(bill.id, { payments: cash(12000) })).json();
    const sale = await getSale(store.storeId, sale_ids[0]);
    const line = sale!.items[0];
    const before = await stockOf(tea);

    await refundSale({
      storeId: store.storeId,
      staffId: store.sellerId,
      saleId: sale!.id,
      items: [{ sale_item_id: line.id, quantity: 1 }],
      method: 'cash',
    });
    // The snapshot copied off the bill line is what makes this exact.
    expect(await stockOf(tea)).toBe(before + 1);
  });

  it('splits by dishes into one sale per part', async () => {
    const bill = await firedBill([
      { variant_id: tea, quantity: 1 },
      { variant_id: cake, quantity: 1 },
    ]);
    const lines = bill.rounds[0].items;
    const teaLine = lines.find((l) => l.variant_id === tea)!;
    const cakeLine = lines.find((l) => l.variant_id === cake)!;

    const res = await pay(bill.id, {
      parts: [
        { line_ids: [teaLine.id], payments: cash(4000) },
        { line_ids: [cakeLine.id], payments: cash(6000) },
      ],
    });
    expect(res.statusCode).toBe(200);
    const { bill: paid, sale_ids } = res.json();
    expect(sale_ids).toHaveLength(2);
    expect(paid.status).toBe('paid');

    const first = await getSale(store.storeId, sale_ids[0]);
    const second = await getSale(store.storeId, sale_ids[1]);
    expect(first!.total_cents).toBe(4000);
    expect(second!.total_cents).toBe(6000);
    // Each part is its own receipt, which is the whole reason it is its own
    // sale: one sale may carry only one fiscal document.
    expect(first!.receipt_number).not.toBe(second!.receipt_number);
    // And each line says which part paid for it. The till works a split off
    // exactly this: after the first guest pays, «що лишилось» is the lines
    // still carrying null.
    const paidLines = paid.rounds[0].items;
    expect(paidLines.find((l: { id: number }) => l.id === teaLine.id).sale_id).toBe(sale_ids[0]);
    expect(paidLines.find((l: { id: number }) => l.id === cakeLine.id).sale_id).toBe(sale_ids[1]);
  });

  it('leaves the lines nobody paid for open, and says so on the line', async () => {
    const bill = await firedBill([
      { variant_id: tea, quantity: 1 },
      { variant_id: cake, quantity: 1 },
    ]);
    const teaLine = bill.rounds[0].items.find((l) => l.variant_id === tea)!;
    const res = await pay(bill.id, {
      parts: [{ line_ids: [teaLine.id], payments: cash(4000) }],
    });
    expect(res.statusCode).toBe(200);
    const { bill: after } = res.json();
    // One guest paid and left; the table is still occupied by the cake.
    expect(after.status).toBe('open');
    const lines = after.rounds[0].items;
    expect(lines.find((l: { variant_id: number }) => l.variant_id === tea).sale_id).not.toBeNull();
    expect(lines.find((l: { variant_id: number }) => l.variant_id === cake).sale_id).toBeNull();
  });

  it('splits by sum as several payments on one receipt', async () => {
    const bill = await firedBill([{ variant_id: cake, quantity: 1 }]);
    const res = await pay(bill.id, {
      payments: [
        { method: 'cash', amount_cents: 2000 },
        { method: 'card', amount_cents: 4000 },
      ],
    });
    expect(res.statusCode).toBe(200);
    const { sale_ids } = res.json();
    expect(sale_ids).toHaveLength(1);
    const sale = await getSale(store.storeId, sale_ids[0]);
    expect(sale!.payments).toHaveLength(2);
    expect(sale!.total_cents).toBe(6000);
  });

  it('shares one discount across the parts instead of running it N times', async () => {
    // The unit first: a tenth off 10000 split 4000/6000 is 400 + 600, and the
    // rounding remainder lands on the last part that owes anything.
    expect(shareDiscount([4000, 6000], 1000)).toEqual([400, 600]);
    expect(shareDiscount([3333, 3333, 3334], 1000).reduce((a, b) => a + b, 0)).toBe(1000);
    expect(shareDiscount([0, 0], 500)).toEqual([0, 0]);

    const bill = await firedBill([
      { variant_id: tea, quantity: 1 },
      { variant_id: cake, quantity: 1 },
    ]);
    const lines = bill.rounds[0].items;
    const res = await pay(bill.id, {
      cart_discount: { type: 'percent', value: 10 },
      parts: [
        { line_ids: [lines.find((l) => l.variant_id === tea)!.id], payments: cash(3600) },
        { line_ids: [lines.find((l) => l.variant_id === cake)!.id], payments: cash(5400) },
      ],
    });
    const { sale_ids } = res.json();
    const totals = await Promise.all(
      sale_ids.map(async (id: number) => (await getSale(store.storeId, id))!.total_cents)
    );
    // Σ of the parts is the discount on the whole — 10 % off 10000 — and not
    // 10 % applied twice to two different bases.
    expect(totals.reduce((a: number, b: number) => a + b, 0)).toBe(9000);
  });

  describe('the customer the waiter put on the bill', () => {
    let custSeq = 0;
    const customer = async (storeId: number, percent: number): Promise<number> => {
      custSeq += 1;
      const row = await pool.query(
        `INSERT INTO pos_customers (store_id, name, phone, discount_percent)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [storeId, `Ірина ${custSeq}`, `+38067${String(Date.now()).slice(-6)}${custSeq}`, percent]
      );
      return Number(row.rows[0].id);
    };
    const patch = (billId: number, body: Record<string, unknown>) =>
      app.inject({
        method: 'PATCH',
        url: `/api/pos/bills/${billId}`,
        headers: auth(store.sellerToken),
        payload: body,
      });

    it('shows on the bill and on the hall map', async () => {
      const bill = await firedBill([{ variant_id: tea, quantity: 1 }]);
      const id = await customer(store.storeId, 10);
      const res = await patch(bill.id, { customer_id: id });
      expect(res.statusCode).toBe(200);
      const got = await bills.getBill(store.storeId, bill.id);
      expect(got!.customer_id).toBe(id);
      expect(got!.customer).toMatchObject({ id, discount_percent: 10 });
      expect(got!.customer!.name).toMatch(/^Ірина/);
      const open = await bills.listOpenBills(store.storeId);
      expect(open.find((b) => b.id === bill.id)!.customer_name).toBe(got!.customer!.name);

      // And comes off again.
      expect((await patch(bill.id, { customer_id: null })).statusCode).toBe(200);
      const cleared = await bills.getBill(store.storeId, bill.id);
      expect(cleared!.customer).toBeNull();
    });

    it("refuses another store's customer", async () => {
      const other = await createTestStore('billcust');
      try {
        const foreign = await customer(other.storeId, 50);
        const bill = await firedBill([{ variant_id: tea, quantity: 1 }]);
        const res = await patch(bill.id, { customer_id: foreign });
        expect(res.statusCode).toBe(404);
        expect((await bills.getBill(store.storeId, bill.id))!.customer_id).toBeNull();
      } finally {
        await dropTestStore(other.storeId);
      }
    });

    it("rings the bill's customer and takes their percent off without being told", async () => {
      const bill = await firedBill([
        { variant_id: tea, quantity: 1 },
        { variant_id: cake, quantity: 1 },
      ]);
      const id = await customer(store.storeId, 10);
      await patch(bill.id, { customer_id: id });

      const res = await pay(bill.id, { payments: cash(9000) });
      expect(res.statusCode).toBe(200);
      const sale = await getSale(store.storeId, res.json().sale_ids[0]);
      expect(sale!.customer_id).toBe(id);
      expect(sale!.total_cents).toBe(9000);
      expect(sale!.cart_discount_cents).toBe(1000);
    });

    it('a discount the call names wins, and null means none', async () => {
      const bill = await firedBill([{ variant_id: cake, quantity: 1 }]);
      const id = await customer(store.storeId, 20);
      await patch(bill.id, { customer_id: id });
      const res = await pay(bill.id, { cart_discount: null, payments: cash(6000) });
      expect(res.statusCode).toBe(200);
      const sale = await getSale(store.storeId, res.json().sale_ids[0]);
      expect(sale!.total_cents).toBe(6000);
      expect(sale!.customer_id).toBe(id);
    });

    it('takes the percent of what one guest pays, not of the whole table', async () => {
      const bill = await firedBill([
        { variant_id: tea, quantity: 1 },
        { variant_id: cake, quantity: 1 },
      ]);
      const id = await customer(store.storeId, 10);
      await patch(bill.id, { customer_id: id });
      const teaLine = bill.rounds[0].items.find((l) => l.variant_id === tea)!;

      // The quote and the payment agree: 10 % of the tea, 3600.
      const quote = await app.inject({
        method: 'POST',
        url: `/api/pos/bills/${bill.id}/pay-quote`,
        headers: auth(store.sellerToken),
        payload: { parts: [{ line_ids: [teaLine.id] }] },
      });
      expect(quote.statusCode).toBe(200);
      expect(quote.json().due_cents).toBe(3600);
      const res = await pay(bill.id, {
        parts: [{ line_ids: [teaLine.id], payments: cash(3600) }],
      });
      expect(res.statusCode).toBe(200);
      const first = await getSale(store.storeId, res.json().sale_ids[0]);
      expect(first!.total_cents).toBe(3600);

      const cakeLine = bill.rounds[0].items.find((l) => l.variant_id === cake)!;
      const rest = await pay(bill.id, {
        parts: [{ line_ids: [cakeLine.id], payments: cash(5400) }],
      });
      expect(rest.statusCode).toBe(200);
      const second = await getSale(store.storeId, rest.json().sale_ids[0]);
      expect(second!.total_cents).toBe(5400);
    });

    const quote = (billId: number, body: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: `/api/pos/bills/${billId}/pay-quote`,
        headers: auth(store.sellerToken),
        payload: body,
      });

    it('passes a dish fired under a markdown by, as the till’s cart discount does', async () => {
      // The cake is marked down from 80 when the round fires; the bill keeps that with the line.
      await pool.query(`UPDATE pos_variants SET compare_at_cents = 8000 WHERE id = $1`, [cake]);
      let bill: bills.Bill;
      try {
        bill = await firedBill([
          { variant_id: tea, quantity: 1 },
          { variant_id: cake, quantity: 1 },
        ]);
      } finally {
        await pool.query(`UPDATE pos_variants SET compare_at_cents = NULL WHERE id = $1`, [cake]);
      }
      const id = await customer(store.storeId, 10);
      await patch(bill.id, { customer_id: id });

      // 10 % of the tea only: 400, not 1000 — and the quote says so before anyone pays.
      const quoted = await quote(bill.id, { parts: [{ payments: cash(0) }] });
      expect(quoted.statusCode).toBe(200);
      expect(quoted.json().due_cents).toBe(9600);

      const res = await pay(bill.id, { payments: cash(9600) });
      expect(res.statusCode).toBe(200);
      const sale = await getSale(store.storeId, res.json().sale_ids[0]);
      expect(sale!.total_cents).toBe(9600);
      expect(sale!.cart_discount_cents).toBe(400);
      const lines = await pool.query(
        `SELECT variant_id, line_total_cents, line_discount_cents FROM pos_sale_items WHERE sale_id = $1`,
        [sale!.id]
      );
      const of = (variantId: number) => lines.rows.find((r) => Number(r.variant_id) === variantId)!;
      // The whole discount sits on the tea; the marked-down cake is rung at its fired price.
      expect(Number(of(tea).line_total_cents)).toBe(3600);
      expect(Number(of(cake).line_total_cents)).toBe(6000);
      expect(Number(of(cake).line_discount_cents)).toBe(0);
    });

    it('takes nothing off a part that holds only marked-down dishes', async () => {
      await pool.query(`UPDATE pos_variants SET compare_at_cents = 8000 WHERE id = $1`, [cake]);
      let bill: bills.Bill;
      try {
        bill = await firedBill([
          { variant_id: tea, quantity: 1 },
          { variant_id: cake, quantity: 1 },
        ]);
      } finally {
        await pool.query(`UPDATE pos_variants SET compare_at_cents = NULL WHERE id = $1`, [cake]);
      }
      const id = await customer(store.storeId, 10);
      await patch(bill.id, { customer_id: id });
      const cakeLine = bill.rounds[0].items.find((l) => l.variant_id === cake)!;
      const res = await pay(bill.id, { parts: [{ line_ids: [cakeLine.id], payments: cash(6000) }] });
      expect(res.statusCode).toBe(200);
      const sale = await getSale(store.storeId, res.json().sale_ids[0]);
      expect(sale!.total_cents).toBe(6000);
      expect(sale!.cart_discount_cents).toBe(0);
      // Still the customer's receipt.
      expect(sale!.customer_id).toBe(id);
    });

    it('refuses a payment whose screen showed another customer or percent, and rings nothing', async () => {
      const bill = await firedBill([{ variant_id: cake, quantity: 1 }]);
      const id = await customer(store.storeId, 10);
      await patch(bill.id, { customer_id: id });

      // The waiter's sheet was open before the customer was put on the bill: it asks for 60.
      const stale = await pay(bill.id, {
        payments: cash(6000),
        shown: { customer_id: null, discount_percent: 0 },
      });
      expect(stale.statusCode).toBe(409);
      expect(stale.json().error).toMatch(/щойно змінили/);
      // The owner changed the card's percent meanwhile: the same customer, another sum.
      const older = await pay(bill.id, {
        payments: cash(5700),
        shown: { customer_id: id, discount_percent: 5 },
      });
      expect(older.statusCode).toBe(409);
      const untouched = await bills.getBill(store.storeId, bill.id);
      expect(untouched!.status).toBe('open');
      expect(untouched!.rounds[0].items[0].sale_id).toBeNull();

      // The screen as the bill is now: rung for exactly what it showed.
      const res = await pay(bill.id, {
        payments: cash(5400),
        shown: { customer_id: id, discount_percent: 10 },
      });
      expect(res.statusCode).toBe(200);
      expect((await getSale(store.storeId, res.json().sale_ids[0]))!.total_cents).toBe(5400);
    });

    it('does not judge the screen of a call that names its own discount', async () => {
      const bill = await firedBill([{ variant_id: cake, quantity: 1 }]);
      const id = await customer(store.storeId, 10);
      await patch(bill.id, { customer_id: id });
      const res = await pay(bill.id, {
        cart_discount: null,
        payments: cash(6000),
        shown: { customer_id: null, discount_percent: 0 },
      });
      expect(res.statusCode).toBe(200);
      expect((await getSale(store.storeId, res.json().sale_ids[0]))!.total_cents).toBe(6000);
    });

    it('says in words that a card which takes everything cannot be paid, and rings nothing', async () => {
      const bill = await firedBill([{ variant_id: tea, quantity: 1 }]);
      const id = await customer(store.storeId, 100);
      await patch(bill.id, { customer_id: id });

      const quoted = await quote(bill.id, { parts: [{ payments: cash(0) }] });
      expect(quoted.statusCode).toBe(409);
      expect(quoted.json().error).toMatch(/чек на 0 ₴ оплатити не можна/);
      const res = await pay(bill.id, { payments: cash(1) });
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toMatch(/Без клієнта/);
      expect((await bills.getBill(store.storeId, bill.id))!.rounds[0].items[0].sale_id).toBeNull();

      // Without the customer the bill is paid as any other.
      await patch(bill.id, { customer_id: null });
      expect((await pay(bill.id, { payments: cash(4000) })).statusCode).toBe(200);
    });

    it('opens a bill for its customer in one request, and makes no bill for one it does not know', async () => {
      const open = (tableId: number, customerId: number) =>
        app.inject({
          method: 'POST',
          url: '/api/pos/bills',
          headers: auth(store.sellerToken),
          payload: { table_id: tableId, customer_id: customerId },
        });
      const table = async (name: string): Promise<number> =>
        Number(
          (
            await pool.query(
              `INSERT INTO pos_tables (store_id, hall_id, name) VALUES ($1, $2, $3) RETURNING id`,
              [store.storeId, hall, name]
            )
          ).rows[0].id
        );

      const id = await customer(store.storeId, 10);
      const seated = await open(await table('C1'), id);
      expect(seated.statusCode).toBe(200);
      expect(seated.json().bill).toMatchObject({ customer_id: id, customer: { id, discount_percent: 10 } });

      // A card the till made offline has an id of the device's own: the server knows nobody by it.
      const free = await table('C2');
      for (const unknown of [-3, 999_999_999]) {
        const refused = await open(free, unknown);
        expect(refused.statusCode, String(unknown)).toBe(404);
      }
      const left = await pool.query(`SELECT COUNT(*)::int AS n FROM pos_bills WHERE table_id = $1`, [free]);
      expect(left.rows[0].n).toBe(0);
    });
  });

  it('refuses to pay a bill with an unfired draft', async () => {
    const bill = await firedBill([{ variant_id: tea, quantity: 1 }]);
    await bills.addDraftItem(store.storeId, store.sellerId, bill.id, {
      variant_id: cake,
      quantity: 1,
    });
    const res = await pay(bill.id, { payments: cash(4000) });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatch(/невідправлені позиції/);
  });

  it('leaves nothing to pay twice', async () => {
    const bill = await firedBill([{ variant_id: tea, quantity: 1 }]);
    expect((await pay(bill.id, { payments: cash(4000) })).statusCode).toBe(200);
    const again = await pay(bill.id, { payments: cash(4000) });
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toMatch(/уже оплачено/);
  });

  it('does not charge for a cancelled round', async () => {
    const bill = await firedBill([{ variant_id: cake, quantity: 1 }]);
    const withSecond = await bills.addDraftItem(store.storeId, store.sellerId, bill.id, {
      variant_id: tea,
      quantity: 1,
    });
    const fired = await fireRound({
      storeId: store.storeId,
      staffId: store.sellerId,
      billId: withSecond.id,
    });
    const second = fired.rounds[1];
    await app.inject({
      method: 'POST',
      url: `/api/pos/bills/${bill.id}/rounds/${second.id}/cancel`,
      headers: auth(store.sellerToken),
    });

    const { sale_ids, bill: paid } = (await pay(bill.id, { payments: cash(6000) })).json();
    const sale = await getSale(store.storeId, sale_ids[0]);
    // Only the cake: the tea went back on the shelf when its round was cancelled.
    expect(sale!.total_cents).toBe(6000);
    expect(sale!.items).toHaveLength(1);
    expect(paid.status).toBe('paid');
  });

  // For a table the kitchen's unit of work is the ROUND: it is what was fired,
  // what moved the stock and what the board showed. Paying is only the receipt
  // for food that has been eaten, so it must not put the dinner back on the
  // board — which is exactly what it did, once per receipt.
  describe('a paid bill does not go back to the kitchen', () => {
    /** Ids of the board's cards, both kinds, keyed as the till keys them. */
    async function boardKeys(): Promise<string[]> {
      const { orders } = await listOpenOrders(store.storeId);
      return orders.map((o) => `${o.kind}-${o.id}`);
    }

    it('stamps the receipt as already served and keeps it off the board', async () => {
      const bill = await firedBill([{ variant_id: tea, quantity: 1 }]);
      // Fired: the round IS on the board, which is the whole point of a round.
      expect(await boardKeys()).toContain(`round-${bill.rounds[0].id}`);

      const { sale_ids } = (await pay(bill.id, { payments: cash(4000) })).json();
      const sale = await getSale(store.storeId, sale_ids[0]);
      expect(sale!.prep_status).toBe('served');
      expect(sale!.served_at).not.toBeNull();

      const after = await boardKeys();
      expect(after).not.toContain(`sale-${sale_ids[0]}`);
      // And the round left with the bill, because `openRounds` only lists
      // rounds of an OPEN bill.
      expect(after).not.toContain(`round-${bill.rounds[0].id}`);
    });

    it('puts nothing on the board when the guests split by dishes', async () => {
      const bill = await firedBill([
        { variant_id: tea, quantity: 1 },
        { variant_id: cake, quantity: 1 },
      ]);
      const lines = bill.rounds[0].items;
      const teaLine = lines.find((l) => l.variant_id === tea)!;
      const cakeLine = lines.find((l) => l.variant_id === cake)!;

      const { sale_ids } = (
        await pay(bill.id, {
          parts: [
            { line_ids: [teaLine.id], payments: cash(4000) },
            { line_ids: [cakeLine.id], payments: cash(6000) },
          ],
        })
      ).json();
      expect(sale_ids).toHaveLength(2);

      const board = await boardKeys();
      for (const id of sale_ids) {
        expect((await getSale(store.storeId, id))!.prep_status).toBe('served');
        expect(board).not.toContain(`sale-${id}`);
      }
    });

    it('still puts an ordinary counter sale of the same store on the board', async () => {
      // The guard must not switch the café till off: someone buying a cake at
      // the counter has not been to any table, and the kitchen has to make it.
      const walkIn = await completeSale({
        storeId: store.storeId,
        staffId: store.sellerId,
        items: [{ variant_id: cake, quantity: 1 }],
        payments: [{ method: 'cash', amount_cents: 6000 }],
      });
      expect(walkIn!.prep_status).toBe('new');
      expect(await boardKeys()).toContain(`sale-${walkIn!.id}`);
    });
  });
});
