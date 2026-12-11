// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.stock-transfers.test.ts — stock from one store of a group
// to another (TechDocs/POS_STORE_GROUPS.md, СК6). The session's store sends;
// a line goes to what the menu copy's map says it is, in either direction, and
// a line with no map waits for the owner's word — «зв'язати з наявною» (written
// into the map) or «створити копію» (only between stores of one type). The
// preview writes nothing; the apply posts a «ПМ» pair, moves the stock with the
// sender's cost and gives it to the receiver as its purchase price; a replay
// answers the same transfer; the reversal undoes both halves and is refused
// once the receiver has sold the goods, or once a store has left the group.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { hashPassword } from '../pos/core/crypto.js';
import * as rk from '../pos/remote-kitchen.service.js';
import {
  applyPosMigrations,
  auth,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  dropTestStoreGroup,
  hasDb,
  issueToken,
  type TestStore,
} from './helpers/pos-fixtures.js';

const PASSWORD = 'stock-transfer-super-password';
const IP = '10.88.0.1';

interface LineRow {
  variant_id: number;
  status: string;
  matched_by: string | null;
  target: { variant_id: number; name: string; on_hand: number } | null;
  suggested: { variant_id: number; by: string } | null;
  reason: string | null;
  notes: string[];
}

describe.skipIf(!hasDb)('stock from store to store (СК6)', () => {
  let app: FastifyInstance;
  let a: TestStore; // the kitchen: it sends
  let b: TestStore; // the point: it receives
  let shop: TestStore; // a clothing shop of the same group
  let outsider: TestStore; // a cafe outside the group — a remote kitchen
  let superToken = '';
  let groupId = 0;
  let ownerA = '';
  let ownerB = '';
  const v: Record<string, number> = {};

  const call = (token: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) =>
    app.inject({ method, url: `/api/pos${url}`, headers: auth(token), ...(payload === undefined ? {} : { payload: payload as object }) });
  const ok = async (token: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) => {
    const res = await call(token, method, url, payload);
    expect(res.statusCode, `${method} ${url}: ${res.body}`).toBeLessThan(300);
    return res.json();
  };
  const ownerLogin = async (slug: string) => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/pos/auth/owner/login',
      payload: { login: a.ownerLogin, password: a.ownerPassword, store_slug: slug },
    });
    expect(res.statusCode, res.body).toBe(200);
    return res.json().token as string;
  };
  const make = async (token: string, body: Record<string, unknown>) => {
    const card = await ok(token, 'POST', '/products', body);
    return { id: card.id as number, variant: (card.variants as Array<{ id: number }>)[0].id };
  };
  const stockOf = async (variantId: number) =>
    Number((await pool.query(`SELECT quantity FROM pos_stock WHERE variant_id = $1`, [variantId])).rows[0]?.quantity ?? 0);
  const costOf = async (variantId: number) =>
    Number((await pool.query(`SELECT cost_milli FROM pos_variants WHERE id = $1`, [variantId])).rows[0].cost_milli);
  const lineOf = (lines: LineRow[], variantId: number) => lines.find((l) => l.variant_id === variantId)!;
  const transfersOf = async (storeId: number) =>
    Number((await pool.query(`SELECT count(*)::int AS n FROM pos_stock_transfers WHERE from_store_id = $1`, [storeId])).rows[0].n);
  const send = (body: Record<string, unknown>, token = ownerA) => call(token, 'POST', '/store-group/transfers', body);

  beforeAll(async () => {
    process.env.POS_SUPER_PASSWORD = PASSWORD;
    await applyPosMigrations();
    app = await buildPosTestApp();
    a = await createTestStore('sk6_a');
    b = await createTestStore('sk6_b');
    shop = await createTestStore('sk6_shop');
    outsider = await createTestStore('sk6_out');
    await pool.query(`UPDATE pos_stores SET vertical = 'cafe' WHERE id = ANY($1::bigint[])`, [[a.storeId, b.storeId, outsider.storeId]]);
    await pool.query(`UPDATE pos_stores SET name = 'Кухня' WHERE id = $1`, [a.storeId]);
    await pool.query(`UPDATE pos_stores SET name = 'Парк' WHERE id = $1`, [b.storeId]);
    await pool.query(`UPDATE pos_stores SET name = 'Бутік' WHERE id = $1`, [shop.storeId]);
    const login = await app.inject({
      method: 'POST',
      url: '/api/pos/super/login',
      headers: { 'x-real-ip': IP },
      payload: { password: PASSWORD },
    });
    superToken = login.json().token;
    const group = await app.inject({
      method: 'POST',
      url: '/api/pos/super/store-groups',
      headers: { 'x-pos-super-token': superToken, 'x-real-ip': IP },
      payload: {
        name: `Пульчинелла ${Date.now()}`,
        members: [a, b, shop].map((s) => ({ store_id: s.storeId })),
        source_store_id: a.storeId,
        reason: 'власник попросив переміщення',
      },
    });
    expect(group.statusCode, group.body).toBe(201);
    groupId = group.json().id;
    await pool.query(
      `UPDATE pos_stores SET module_remotes = module_remotes || jsonb_build_object('store-group', 'https://x.test/store-group.js')
        WHERE id = ANY($1::bigint[])`,
      [[a.storeId, b.storeId, shop.storeId]]
    );
    ownerA = await ownerLogin(a.slug);
    ownerB = await ownerLogin(b.slug);

    // The kitchen's stock.
    const flour = await make(ownerA, { name: 'Борошно', sellable: false, variants: [{ attributes: {}, unit: 'г', price_cents: 0, cost_milli: 3550, quantity: 10_000 }] });
    const cheese = await make(ownerA, { name: 'Сир моцарела', sellable: false, variants: [{ attributes: {}, unit: 'г', price_cents: 0, cost_milli: 42_000, quantity: 5_000 }] });
    const oil = await make(ownerA, { name: 'Олія', sellable: false, variants: [{ attributes: {}, unit: 'мл', price_cents: 0, cost_milli: 120, quantity: 3_000 }] });
    const juice = await make(ownerA, { name: 'Сік', variants: [{ attributes: {}, unit: 'шт', price_cents: 5_000, quantity: 20 }] });
    const dough = await make(ownerA, {
      name: 'Тісто',
      sellable: false,
      kind: 'composite',
      stock_mode: 'derived',
      variants: [{ attributes: {}, unit: 'шт', price_cents: 0, components: [{ component_variant_id: flour.variant, quantity: 200 }] }],
    });
    // The point's own: flour made by hand (no map), water in pieces, a pizza the remote kitchen cooks.
    const flourB = await make(ownerB, { name: 'Борошно', sellable: false, variants: [{ attributes: {}, unit: 'г', price_cents: 0, cost_milli: 9_999 }] });
    const water = await make(ownerB, { name: 'Вода', variants: [{ attributes: {}, unit: 'шт', price_cents: 2_000 }] });
    const pizzaB = await make(ownerB, { name: 'Піца кухні', variants: [{ attributes: {}, unit: 'шт', price_cents: 20_000 }] });
    const sugarB = await make(ownerB, { name: 'Цукор', sellable: false, variants: [{ attributes: {}, unit: 'г', price_cents: 0, cost_milli: 2_000 }] });
    const shirt = await make(shop.ownerToken, { name: 'Футболка', variants: [{ attributes: {}, unit: 'шт', price_cents: 50_000 }] });
    const kitchenDish = await make(outsider.ownerToken, { name: 'Піца', variants: [{ attributes: {}, unit: 'шт', price_cents: 1 }] });
    const link = await rk.createLink({ cafe_store_id: b.storeId, kitchen_store_id: outsider.storeId, kitchen_title: 'Кухня' });
    await rk.setLinkItem(link, pizzaB.variant, kitchenDish.variant);

    // The maps: B took the cheese from A (map A→B); A took the sugar from B (B→A).
    await ok(ownerB, 'POST', `/store-group/menu/sources/${a.storeId}/apply`, { product_ids: [cheese.id] });
    await ok(ownerA, 'POST', `/store-group/menu/sources/${b.storeId}/apply`, { product_ids: [sugarB.id] });
    const cheeseB = (await pool.query(`SELECT target_id FROM pos_copy_variants WHERE source_id = $1 AND target_store_id = $2`, [cheese.variant, b.storeId])).rows[0];
    const sugarA = (await pool.query(`SELECT target_id FROM pos_copy_variants WHERE source_id = $1 AND target_store_id = $2`, [sugarB.variant, a.storeId])).rows[0];
    v.sugar = Number(sugarA.target_id);
    await ok(ownerA, 'POST', '/stock/adjust', { variant_id: v.sugar, delta: 2_000 });
    await pool.query(`UPDATE pos_variants SET cost_milli = 2500 WHERE id = $1`, [v.sugar]);

    Object.assign(v, {
      flour: flour.variant,
      cheese: cheese.variant,
      oil: oil.variant,
      juice: juice.variant,
      dough: dough.variant,
      flourB: flourB.variant,
      water: water.variant,
      pizzaB: pizzaB.variant,
      sugarB: sugarB.variant,
      cheeseB: Number(cheeseB.target_id),
      shirt: shirt.variant,
    });
  }, 120000);

  afterAll(async () => {
    await app?.close();
    await pool.query(`DELETE FROM pos_kitchen_links WHERE cafe_store_id = ANY($1::bigint[])`, [[b?.storeId].filter(Boolean)]);
    await dropTestStoreGroup(groupId);
    for (const s of [a, b, shop, outsider]) await dropTestStore(s?.storeId);
    await pool.query(`DELETE FROM pos_super_audit WHERE ip LIKE '10.88.%'`);
    await pool.query(`DELETE FROM pos_super_login_attempts WHERE ip LIKE '10.88.%'`);
    delete process.env.POS_SUPER_PASSWORD;
    await pool.end();
  });

  it('lists where the store may send, and its goods with what each already is there', async () => {
    const list = await ok(ownerA, 'GET', '/store-group/transfers');
    const stores = new Map((list.stores as Array<{ id: number; same_vertical: boolean }>).map((s) => [s.id, s]));
    expect(stores.get(b.storeId)).toMatchObject({ same_vertical: true });
    expect(stores.get(shop.storeId)).toMatchObject({ same_vertical: false });
    expect(stores.has(a.storeId)).toBe(false);
    expect(list.items).toEqual([]);

    const goods = await ok(ownerA, 'GET', `/store-group/transfers/goods?to=${b.storeId}`);
    const byId = new Map((goods.items as Array<{ variant_id: number; target: { variant_id: number } | null; on_hand: number }>).map((g) => [g.variant_id, g]));
    expect(byId.get(v.cheese)?.target?.variant_id).toBe(v.cheeseB);
    expect(byId.get(v.sugar)?.target?.variant_id).toBe(v.sugarB);
    expect(byId.get(v.flour)?.target).toBeNull();
    expect(byId.get(v.flour)?.on_hand).toBe(10_000);
    // A recipe assembled when it sells has no stock to move.
    expect(byId.has(v.dough)).toBe(false);
    const found = await ok(ownerA, 'GET', '/store-group/transfers/goods?q=борош');
    expect((found.items as Array<{ variant_id: number }>).map((g) => g.variant_id)).toEqual([v.flour]);

    const there = await ok(ownerA, 'GET', `/store-group/transfers/stores/${b.storeId}/goods?unit=г`);
    const theirs = new Map((there.items as Array<{ variant_id: number; linked_variant_id: number | null }>).map((g) => [g.variant_id, g]));
    expect(theirs.get(v.cheeseB)?.linked_variant_id).toBe(v.cheese);
    expect(theirs.get(v.flourB)?.linked_variant_id).toBeNull();
    expect(theirs.has(v.water)).toBe(false);
    expect(theirs.has(v.pizzaB)).toBe(false);
  });

  it('previews line by line without writing anything — the maps, a choice, a suggestion, a copy', async () => {
    const productsBefore = Number((await pool.query(`SELECT count(*)::int AS n FROM pos_products WHERE store_id = $1`, [b.storeId])).rows[0].n);
    const res = await call(ownerA, 'POST', '/store-group/transfers/preview', {
      to_store_id: b.storeId,
      lines: [
        { variant_id: v.cheese, quantity: 1_000 },
        { variant_id: v.sugar, quantity: 500 },
        { variant_id: v.flour, quantity: 2_000 },
        { variant_id: v.oil, quantity: 500 },
        { variant_id: v.dough, quantity: 1 },
      ],
      links: { [v.oil]: 'new' },
    });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(lineOf(body.lines, v.cheese)).toMatchObject({ status: 'ok', matched_by: 'map', target: { variant_id: v.cheeseB } });
    expect(lineOf(body.lines, v.sugar)).toMatchObject({ status: 'ok', matched_by: 'reverse', target: { variant_id: v.sugarB } });
    expect(lineOf(body.lines, v.flour)).toMatchObject({ status: 'choose', suggested: { variant_id: v.flourB, by: 'name' } });
    const oil = lineOf(body.lines, v.oil);
    expect(oil).toMatchObject({ status: 'ok', matched_by: 'new' });
    expect(oil.notes.join(' ')).toContain('скопійовано');
    expect(lineOf(body.lines, v.dough).status).toBe('refuse');
    expect(body.counts).toEqual({ ok: 3, choose: 1, refuse: 1 });

    // Nothing written: no card, no stock, no transfer.
    expect(Number((await pool.query(`SELECT count(*)::int AS n FROM pos_products WHERE store_id = $1`, [b.storeId])).rows[0].n)).toBe(productsBefore);
    expect(await stockOf(v.cheese)).toBe(5_000);
    expect(await transfersOf(a.storeId)).toBe(0);
  });

  it('writes nothing while a line waits for a choice or cannot go', async () => {
    const res = await send({
      to_store_id: b.storeId,
      client_uuid: randomUUID(),
      lines: [
        { variant_id: v.cheese, quantity: 1_000 },
        { variant_id: v.flour, quantity: 2_000 },
      ],
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'transfer_refused', counts: { ok: 1, choose: 1, refuse: 0 } });
    expect(res.json().error).toContain('Борошно');
    expect(await stockOf(v.cheese)).toBe(5_000);
    expect(await transfersOf(a.storeId)).toBe(0);

    const short = await call(ownerA, 'POST', '/store-group/transfers/preview', {
      to_store_id: b.storeId,
      lines: [{ variant_id: v.cheese, quantity: 5_001 }],
    });
    expect(lineOf(short.json().lines, v.cheese)).toMatchObject({ status: 'refuse', reason: 'У «Кухня» є лише 5000 г' });
  });

  it('refuses a link in another unit, to a remote kitchen’s dish, to goods another line took, and a copy to another type of store', async () => {
    const res = await call(ownerA, 'POST', '/store-group/transfers/preview', {
      to_store_id: b.storeId,
      lines: [
        { variant_id: v.flour, quantity: 100 },
        { variant_id: v.juice, quantity: 1 },
        { variant_id: v.oil, quantity: 1 },
      ],
      links: { [v.flour]: v.water, [v.juice]: v.pizzaB, [v.oil]: v.cheeseB },
    });
    const lines = res.json().lines as LineRow[];
    expect(lineOf(lines, v.flour).reason).toContain('рахується в «шт»');
    expect(lineOf(lines, v.juice).reason).toContain('віддалена кухня');
    expect(lineOf(lines, v.oil).reason).toContain('рахується в «г»');

    const taken = await call(ownerA, 'POST', '/store-group/transfers/preview', {
      to_store_id: b.storeId,
      lines: [{ variant_id: v.flour, quantity: 100 }],
      links: { [v.flour]: v.cheeseB },
    });
    expect(lineOf(taken.json().lines, v.flour).reason).toContain('уже відповідає іншому товару');

    const toShop = await call(ownerA, 'POST', '/store-group/transfers/preview', {
      to_store_id: shop.storeId,
      lines: [{ variant_id: v.juice, quantity: 1 }],
      links: { [v.juice]: 'new' },
    });
    expect(lineOf(toShop.json().lines, v.juice).reason).toContain('того самого типу');
  });

  let first = 0;
  const key = randomUUID();

  it('moves the goods: a ПМ pair, the stock, the cost, the map, the copy', async () => {
    const res = await send({
      to_store_id: b.storeId,
      client_uuid: key,
      note: 'на вечір',
      lines: [
        { variant_id: v.cheese, quantity: 1_000 },
        { variant_id: v.sugar, quantity: 500 },
        { variant_id: v.flour, quantity: 2_000 },
        { variant_id: v.oil, quantity: 500 },
      ],
      links: { [v.flour]: v.flourB, [v.oil]: 'new' },
    });
    expect(res.statusCode, res.body).toBe(201);
    const transfer = res.json();
    first = transfer.id;
    expect(transfer).toMatchObject({
      status: 'posted',
      direction: 'out',
      replay: false,
      from: { id: a.storeId, name: 'Кухня' },
      to: { id: b.storeId, name: 'Парк' },
      note: 'на вечір',
      lines: 4,
    });
    const year = new Date().getFullYear();
    expect(transfer.document.doc_number).toBe(`ПМ-${year}-00001`);
    expect(transfer.other_document.doc_number).toBe(`ПМ-${year}-00001`);
    // 1000 г × 42 коп/г + 500 г × 2,5 + 2000 г × 3,55 + 500 мл × 0,12
    expect(transfer.cost_cents).toBe(42_000 + 1_250 + 7_100 + 60);

    expect(await stockOf(v.cheese)).toBe(4_000);
    expect(await stockOf(v.cheeseB)).toBe(1_000);
    expect(await stockOf(v.sugar)).toBe(1_500);
    expect(await stockOf(v.sugarB)).toBe(500);
    expect(await stockOf(v.flour)).toBe(8_000);
    expect(await stockOf(v.flourB)).toBe(2_000);
    // The receiver's purchase price is the sender's, as after a receipt.
    expect(await costOf(v.flourB)).toBe(3_550);

    // «Зв'язати» is remembered; the copy is a card of its own, mapped.
    const map = await pool.query(`SELECT target_id FROM pos_copy_variants WHERE source_id = $1 AND target_store_id = $2`, [v.flour, b.storeId]);
    expect(Number(map.rows[0].target_id)).toBe(v.flourB);
    const oilB = (await pool.query(`SELECT target_id FROM pos_copy_variants WHERE source_id = $1 AND target_store_id = $2`, [v.oil, b.storeId])).rows[0];
    expect(await stockOf(Number(oilB.target_id))).toBe(500);
    const card = (await pool.query(`SELECT p.name, p.sellable FROM pos_variants v JOIN pos_products p ON p.id = v.product_id WHERE v.id = $1`, [oilB.target_id])).rows[0];
    expect(card).toEqual({ name: 'Олія', sellable: false });
    const journal = await pool.query(`SELECT action FROM pos_menu_changes WHERE store_id = $1 AND entity_name = 'Олія'`, [b.storeId]);
    expect(journal.rows.map((r) => r.action)).toEqual(['create']);

    // Both documents posted, the movements of the reason `transfer` with the cost.
    const docs = await pool.query(
      `SELECT store_id, type, status FROM pos_stock_documents WHERE id = ANY($1::bigint[]) ORDER BY store_id`,
      [[transfer.document.id, transfer.other_document.id]]
    );
    expect(docs.rows.map((d) => [Number(d.store_id), d.type, d.status])).toEqual([
      [a.storeId, 'transfer_out', 'posted'],
      [b.storeId, 'transfer_in', 'posted'],
    ]);
    const moves = await pool.query(
      `SELECT store_id, delta, unit_cost_milli FROM pos_stock_movements WHERE reason = 'transfer' AND variant_id = ANY($1::bigint[]) ORDER BY store_id`,
      [[v.flour, v.flourB]]
    );
    expect(moves.rows.map((m) => [Number(m.store_id), Number(m.delta), Number(m.unit_cost_milli)])).toEqual([
      [a.storeId, -2_000, 3_550],
      [b.storeId, 2_000, 3_550],
    ]);

    // One line of the movement report each way.
    const from = new Date(Date.now() - 3_600_000).toISOString();
    const to = new Date(Date.now() + 3_600_000).toISOString();
    const reportA = await ok(ownerA, 'GET', `/stock/reports/movement-summary?from=${from}&to=${to}`);
    expect((reportA as Array<{ variant_id: number; transfer: number }>).find((r) => r.variant_id === v.flour)?.transfer).toBe(-2_000);
    const reportB = await ok(ownerB, 'GET', `/stock/reports/movement-summary?from=${from}&to=${to}`);
    expect((reportB as Array<{ variant_id: number; transfer: number }>).find((r) => r.variant_id === v.flourB)?.transfer).toBe(2_000);
  });

  it('answers a replay with the same transfer, and refuses the key from elsewhere', async () => {
    const again = await send({ to_store_id: b.storeId, client_uuid: key, lines: [{ variant_id: v.cheese, quantity: 1 }] });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ id: first, replay: true });
    expect(await stockOf(v.cheese)).toBe(4_000);

    const fromB = await send({ to_store_id: a.storeId, client_uuid: key, lines: [{ variant_id: v.cheeseB, quantity: 1 }] }, ownerB);
    expect(fromB.statusCode).toBe(409);
  });

  it('shows the transfer from both ends, with its lines named in each store', async () => {
    const inB = await ok(ownerB, 'GET', '/store-group/transfers');
    expect(inB.items[0]).toMatchObject({ id: first, direction: 'in', from: { name: 'Кухня' } });
    const one = await ok(ownerB, 'GET', `/store-group/transfers/${first}`);
    const flour = (one.items as Array<{ from: { variant_id: number }; to: { variant_id: number }; quantity: number }>).find(
      (i) => i.from.variant_id === v.flour
    );
    expect(flour).toMatchObject({ to: { variant_id: v.flourB }, quantity: 2_000 });
    expect((await call(shop.ownerToken, 'GET', `/store-group/transfers/${first}`)).statusCode).toBe(404);
  });

  it('keeps the generic document routes off a transfer’s halves', async () => {
    const one = await ok(ownerA, 'GET', `/store-group/transfers/${first}`);
    const reverse = await call(ownerA, 'POST', `/stock/documents/${one.document.id}/reverse`, {});
    expect(reverse.statusCode).toBe(400);
    expect(reverse.json().error).toContain('Скасуйте переміщення цілком');
    const create = await call(ownerA, 'POST', '/stock/documents', { type: 'transfer_out' });
    expect(create.statusCode).toBe(400);
  });

  it('reverses the whole transfer from either end, once', async () => {
    const res = await call(ownerB, 'POST', `/store-group/transfers/${first}/reverse`, {});
    expect(res.statusCode, res.body).toBe(200);
    const transfer = res.json();
    expect(transfer).toMatchObject({ status: 'reversed', already: false, direction: 'in' });
    expect(transfer.reversal.doc_number).toBe(`ПМ-${new Date().getFullYear()}-00002`);
    expect(await stockOf(v.cheese)).toBe(5_000);
    expect(await stockOf(v.cheeseB)).toBe(0);
    expect(await stockOf(v.flour)).toBe(10_000);
    expect(await stockOf(v.flourB)).toBe(0);
    const docs = await pool.query(`SELECT status FROM pos_stock_documents WHERE id = ANY($1::bigint[])`, [
      [transfer.document.id, transfer.other_document.id],
    ]);
    expect(docs.rows.map((d) => d.status)).toEqual(['reversed', 'reversed']);

    const twice = await call(ownerA, 'POST', `/store-group/transfers/${first}/reverse`, {});
    expect(twice.statusCode).toBe(200);
    expect(twice.json()).toMatchObject({ status: 'reversed', already: true });
    expect(await stockOf(v.cheese)).toBe(5_000);
  });

  it('refuses the reversal once the receiver no longer has the goods', async () => {
    const res = await send({ to_store_id: b.storeId, client_uuid: randomUUID(), lines: [{ variant_id: v.cheese, quantity: 300 }] });
    expect(res.statusCode, res.body).toBe(201);
    await ok(ownerB, 'POST', '/stock/adjust', { variant_id: v.cheeseB, delta: -100 });
    const reverse = await call(ownerA, 'POST', `/store-group/transfers/${res.json().id}/reverse`, {});
    expect(reverse.statusCode).toBe(409);
    expect(reverse.json()).toMatchObject({ code: 'receiver_short' });
    expect(reverse.json().error).toContain('є 200 г, а переміщено 300 г');
    expect(await stockOf(v.cheese)).toBe(4_700);
  });

  it('does not let «створити копію» slip past what the receiver’s linked goods refuse', async () => {
    // The cheese is already B's cheese (the map). In B it is since counted in
    // another unit: no word of the owner's may pour grams into millilitres.
    await pool.query(`UPDATE pos_variants SET unit = 'мл' WHERE id = $1`, [v.cheeseB]);
    try {
      const before = await stockOf(v.cheeseB);
      for (const links of [{}, { [v.cheese]: 'new' }]) {
        const preview = await call(ownerA, 'POST', '/store-group/transfers/preview', {
          to_store_id: b.storeId,
          lines: [{ variant_id: v.cheese, quantity: 100 }],
          links,
        });
        expect(preview.statusCode, preview.body).toBe(200);
        expect(lineOf(preview.json().lines, v.cheese), JSON.stringify(links)).toMatchObject({ status: 'refuse' });
        expect(lineOf(preview.json().lines, v.cheese).reason).toContain('рахується в «мл»');
      }
      const res = await send({
        to_store_id: b.storeId,
        client_uuid: randomUUID(),
        lines: [{ variant_id: v.cheese, quantity: 100 }],
        links: { [v.cheese]: 'new' },
      });
      expect(res.statusCode, res.body).toBe(409);
      expect(await stockOf(v.cheeseB)).toBe(before);
    } finally {
      await pool.query(`UPDATE pos_variants SET unit = 'г' WHERE id = $1`, [v.cheeseB]);
    }
  });

  it('is the group owner’s alone, between stores of the group, and not after a store leaves it', async () => {
    expect((await call(a.sellerToken, 'GET', '/store-group/transfers')).statusCode).toBe(403);
    // A co-owner of the receiver who is not the group's person: the transfers
    // name the other store's goods and purchase prices, so none of it is theirs.
    const coOwner = await pool.query(
      `INSERT INTO pos_staff (store_id, role, display_name, login, password_hash)
       VALUES ($1, 'owner', 'Співвласник', $2, $3) RETURNING id`,
      [b.storeId, `co-${randomUUID()}@test.local`, await hashPassword('co-owner-pw-1')]
    );
    const co = await issueToken(b.storeId, Number(coOwner.rows[0].id));
    expect((await call(co, 'GET', '/store-group/transfers')).statusCode).toBe(404);
    expect((await call(co, 'GET', `/store-group/transfers/${first}`)).statusCode).toBe(404);
    expect((await call(co, 'GET', '/store-group/transfers/goods')).statusCode).toBe(404);
    expect((await call(co, 'POST', `/store-group/transfers/${first}/reverse`, {})).statusCode).toBe(404);
    const outside = await call(ownerA, 'POST', '/store-group/transfers/preview', {
      to_store_id: outsider.storeId,
      lines: [{ variant_id: v.juice, quantity: 1 }],
    });
    expect(outside.statusCode).toBe(404);
    expect((await call(ownerA, 'GET', `/store-group/transfers/stores/${outsider.storeId}/goods`)).statusCode).toBe(404);
    // Another store's goods are «not found», never moved.
    const foreign = await call(ownerA, 'POST', '/store-group/transfers/preview', {
      to_store_id: b.storeId,
      lines: [{ variant_id: v.cheeseB, quantity: 1 }],
    });
    expect(foreign.statusCode).toBe(404);

    // Into the clothing shop: linked with its own goods, never copied.
    const toShop = await send({
      to_store_id: shop.storeId,
      client_uuid: randomUUID(),
      lines: [{ variant_id: v.juice, quantity: 2 }],
      links: { [v.juice]: v.shirt },
    });
    expect(toShop.statusCode, toShop.body).toBe(201);
    expect(await stockOf(v.shirt)).toBe(2);

    const removed = await app.inject({
      method: 'DELETE',
      url: `/api/pos/super/store-groups/${groupId}/stores/${shop.storeId}`,
      headers: { 'x-pos-super-token': superToken, 'x-real-ip': IP },
      payload: { reason: 'магазин продано' },
    });
    expect(removed.statusCode, removed.body).toBe(200);
    const reverse = await call(ownerA, 'POST', `/store-group/transfers/${toShop.json().id}/reverse`, {});
    expect(reverse.statusCode).toBe(404);
    expect(await stockOf(v.shirt)).toBe(2);
  });
});
