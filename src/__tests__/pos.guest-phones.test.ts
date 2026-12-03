// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.guest-phones.test.ts — a guest at a table leaves their
// phone in the QR menu, and the waiter's screen offers to put their customer
// card on the bill (migration 141, phase Q11), end to end through the real POS
// plugin. What is under test: the owner's switch and the single 404; one live
// number per table, the latest; that the guest learns nothing about the
// store's customers; the match the waiter sees (exact, the last nine digits,
// none when two fit); «Привʼязати» and «Не зараз»; and the clean-up.
// TechDocs/POS_QR_MENU.md, TechDocs/POS_TABLES.md §3.2.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
  type TestStore,
} from './helpers/pos-fixtures.js';
import { createHall, createTable } from '../pos/tables.service.js';
import { resetPublicMenuCache } from '../pos/public-menu/menu.service.js';
import { getTableKeys } from '../pos/public-menu/table-keys.js';
import { normalizeGuestPhone, wipeGuestPhones } from '../pos/guest-phones.service.js';
import * as bills from '../pos/bills.service.js';

describe('normalizeGuestPhone', () => {
  it('widens a Ukrainian local number and keeps digits only', () => {
    expect(normalizeGuestPhone('067 555 01 23')).toBe('380675550123');
    expect(normalizeGuestPhone('+38 (067) 555-01-23')).toBe('380675550123');
    expect(normalizeGuestPhone('675550123')).toBe('380675550123');
    expect(normalizeGuestPhone('+48 601 234 567')).toBe('48601234567');
  });

  it('refuses what is not a phone', () => {
    for (const bad of [undefined, 42, '', 'abc', '12345', '+1 234 567 890 123 456 7', 'тел 0675550123']) {
      expect(() => normalizeGuestPhone(bad), String(bad)).toThrow();
    }
  });
});

describe.skipIf(!hasDb)('POS guest phones (Q11)', () => {
  let app: FastifyInstance;
  let cafe: TestStore;
  let other: TestStore;
  let token = '';
  let table5 = 0;
  let table6 = 0;
  let foreignTable = 0;

  const patch = (store: TestStore, payload: Record<string, unknown>, bearer = store.ownerToken) =>
    app.inject({ method: 'PATCH', url: '/api/pos/store/public-menu', headers: auth(bearer), payload });
  const settings = async (store: TestStore) =>
    (await app.inject({ method: 'GET', url: '/api/pos/store/public-menu', headers: auth(store.ownerToken) })).json() as Record<
      string,
      unknown
    >;
  const qs = async (tableId: number, store = cafe) => `?t=${tableId}&k=${(await getTableKeys(store.storeId)).get(tableId)}`;
  const leave = async (phone: unknown, query?: string) =>
    app.inject({
      method: 'POST',
      url: `/api/pos/public/menu/${token}/phone${query ?? (await qs(table5))}`,
      headers: { 'content-type': 'application/json' },
      payload: { phone } as never,
    });
  const mine = async (query?: string) =>
    app.inject({ method: 'GET', url: `/api/pos/public/menu/${token}/phone${query ?? (await qs(table5))}` });
  const takeBack = async (query?: string) =>
    app.inject({ method: 'POST', url: `/api/pos/public/menu/${token}/phone/cancel${query ?? (await qs(table5))}` });
  const feed = (query = '', bearer = cafe.sellerToken) =>
    app.inject({ method: 'GET', url: `/api/pos/guest-orders${query}`, headers: auth(bearer) });
  type Live = {
    id: number;
    table_id: number;
    table_name: string;
    phone: string;
    customer: { id: number; name: string; discount_percent: number } | null;
    bill_id: number | null;
  };
  const livePhones = async (query = '') => (await feed(query)).json().phones as Live[];
  const linked = (id: number, customerId: unknown, bearer = cafe.sellerToken) =>
    app.inject({
      method: 'POST',
      url: `/api/pos/guest-phones/${id}/linked`,
      headers: auth(bearer),
      payload: { customer_id: customerId } as never,
    });
  const dismiss = (id: number, bearer = cafe.sellerToken) =>
    app.inject({ method: 'POST', url: `/api/pos/guest-phones/${id}/dismiss`, headers: auth(bearer) });
  const customer = async (store: TestStore, name: string, phone: string, percent = 0) =>
    Number(
      (
        await pool.query(
          `INSERT INTO pos_customers (store_id, name, phone, discount_percent) VALUES ($1, $2, $3, $4) RETURNING id`,
          [store.storeId, name, phone, percent]
        )
      ).rows[0].id
    );

  beforeAll(async () => {
    await applyPosMigrations();
    app = await buildPosTestApp();
    cafe = await createTestStore('gphone_cafe');
    other = await createTestStore('gphone_other');
    await pool.query(`UPDATE pos_stores SET vertical = 'cafe' WHERE id = ANY($1::bigint[])`, [[cafe.storeId, other.storeId]]);
    const hall = await createHall(cafe.storeId, { name: 'Тераса' });
    table5 = (await createTable(cafe.storeId, { hall_id: hall.id, name: '5' })).id;
    table6 = (await createTable(cafe.storeId, { hall_id: hall.id, name: '6' })).id;
    const elsewhere = await createHall(other.storeId, { name: 'Чужа зала' });
    foreignTable = (await createTable(other.storeId, { hall_id: elsewhere.id, name: '5' })).id;
    for (const store of [cafe, other]) {
      expect((await patch(store, { enabled: true })).statusCode).toBe(200);
      expect((await patch(store, { phone_enabled: true })).statusCode).toBe(200);
    }
    token = String((await settings(cafe)).token);
    await getTableKeys(cafe.storeId);
    await getTableKeys(other.storeId);
  });

  afterAll(async () => {
    resetPublicMenuCache();
    for (const store of [cafe, other]) await dropTestStore(store?.storeId);
    await app?.close();
  });

  beforeEach(async () => {
    await pool.query(`DELETE FROM pos_guest_phones WHERE store_id = ANY($1::bigint[])`, [[cafe.storeId, other.storeId]]);
    await pool.query(`UPDATE pos_bills SET status = 'cancelled' WHERE store_id = $1 AND status = 'open'`, [cafe.storeId]);
    await pool.query(`DELETE FROM pos_customers WHERE store_id = ANY($1::bigint[])`, [[cafe.storeId, other.storeId]]);
    resetPublicMenuCache();
  });

  describe('the owner’s switch', () => {
    it('is off by default and the owner’s alone, and draws the field only with the table’s key', async () => {
      const fresh = await createTestStore('gphone_fresh');
      try {
        const res = await app.inject({ method: 'GET', url: '/api/pos/store/public-menu', headers: auth(fresh.ownerToken) });
        expect(res.json().phone_enabled).toBe(false);
      } finally {
        await dropTestStore(fresh.storeId);
      }
      expect((await patch(cafe, { phone_enabled: true }, cafe.sellerToken)).statusCode).toBe(403);
      expect((await patch(cafe, { phone_enabled: 'yes' })).statusCode).toBe(400);

      const keyed = await app.inject({ method: 'GET', url: `/m/${token}${await qs(table5)}` });
      expect(keyed.body).toContain(`data-phone-url="/api/pos/public/menu/${token}/phone"`);
      expect(keyed.body).toContain('data-phone-sheet');
      expect(keyed.body).toContain('Номер побачить лише персонал закладу');
      for (const query of ['', `?t=${table5}`, `?t=${table5}&k=wrong`]) {
        const page = (await app.inject({ method: 'GET', url: `/m/${token}${query}` })).body;
        expect(page, query).not.toContain('data-phone-url');
        expect(page, query).not.toContain('data-phone-sheet');
      }
    });
  });

  describe('what a stranger cannot do', () => {
    it('gets the same 404 for a wrong key, table or switch — on all three endpoints', async () => {
      const foreignKey = (await getTableKeys(other.storeId)).get(foreignTable);
      const key6 = (await getTableKeys(cafe.storeId)).get(table6);
      const queries = ['', `?t=${table5}`, `?t=${table5}&k=nope`, `?t=${table5}&k=${key6}`, `?t=${foreignTable}&k=${foreignKey}`];
      const bodies = new Set<string>();
      for (const query of queries) {
        for (const res of [await leave('0675550123', query), await mine(query), await takeBack(query)]) {
          expect(res.statusCode, query).toBe(404);
          bodies.add(res.body);
        }
      }
      await patch(cafe, { phone_enabled: false });
      resetPublicMenuCache();
      try {
        const off = await leave('0675550123');
        expect(off.statusCode).toBe(404);
        bodies.add(off.body);
      } finally {
        await patch(cafe, { phone_enabled: true });
        resetPublicMenuCache();
      }
      expect(bodies.size).toBe(1);
    });

    it('a waiter of another store sees none of it, and cannot close it', async () => {
      expect((await leave('0675550123')).statusCode).toBe(201);
      const [offer] = await livePhones();
      expect((await feed('', other.sellerToken)).json().phones).toEqual([]);
      expect((await dismiss(offer.id, other.sellerToken)).statusCode).toBe(404);
      expect((await linked(offer.id, 1, other.sellerToken)).statusCode).toBe(404);
      expect(await livePhones()).toHaveLength(1);
    });
  });

  describe('the guest', () => {
    it('leaves a number, sees it masked, and a second number replaces the first', async () => {
      const first = await leave('067 555 01 23');
      expect(first.statusCode).toBe(201);
      expect(first.json()).toMatchObject({ status: 'pending', masked: '•••• 0123' });
      expect(first.body).not.toContain('0675550123');

      expect((await leave('+38 093 111 22 33')).statusCode).toBe(201);
      const rows = await pool.query(`SELECT phone, status FROM pos_guest_phones WHERE store_id = $1`, [cafe.storeId]);
      expect(rows.rows).toEqual([{ phone: '380931112233', status: 'pending' }]);
      expect((await mine()).json().phone).toMatchObject({ status: 'pending', masked: '•••• 2233' });
    });

    it('is told nothing about whether the number is a customer', async () => {
      await customer(cafe, 'Ірина Коваль', '380675550123', 10);
      const known = await leave('0675550123');
      const knownView = (await mine()).json();
      await takeBack();
      const unknown = await leave('0991234567');
      const unknownView = (await mine()).json();
      expect(Object.keys(known.json()).sort()).toEqual(Object.keys(unknown.json()).sort());
      expect(Object.keys(knownView.phone).sort()).toEqual(Object.keys(unknownView.phone).sort());
      // Not a bare '10': the answer carries a time and an id, either of which
      // may hold those digits. What would leak is the card's name or its percent.
      for (const body of [known.body, JSON.stringify(knownView)]) {
        expect(body).not.toContain('Ірина');
        expect(body).not.toContain('Коваль');
        expect(body).not.toMatch(/customer|discount|percent/i);
      }
    });

    it('refuses what is not a phone, and takes a number back', async () => {
      const bad = await leave('позвоните мне');
      expect(bad.statusCode).toBe(400);
      expect(await livePhones()).toEqual([]);

      expect((await leave('0675550123')).statusCode).toBe(201);
      expect((await takeBack()).json()).toEqual({ cancelled: true });
      expect(await livePhones()).toEqual([]);
      expect((await mine()).json().phone).toMatchObject({ status: 'cancelled' });
    });

    it('sees only their own table', async () => {
      expect((await leave('0675550123', await qs(table6))).statusCode).toBe(201);
      expect((await mine()).json().phone).toBeNull();
    });
  });

  describe('the waiter', () => {
    it('sees the card the number matches — exactly, or by the last nine digits — with its discount', async () => {
      const exact = await customer(cafe, 'Ірина Коваль', '380675550123', 10);
      await leave('067 555 01 23');
      let [offer] = await livePhones();
      expect(offer).toMatchObject({
        table_id: table5,
        table_name: '5',
        phone: '380675550123',
        customer: { id: exact, name: 'Ірина Коваль', discount_percent: 10 },
        bill_id: null,
      });

      // A card saved the local way still fits a guest who typed +380…
      await pool.query(`DELETE FROM pos_customers WHERE id = $1`, [exact]);
      const local = await customer(cafe, 'Ігор Савчук', '0675550123', 5);
      [offer] = await livePhones();
      expect(offer.customer).toMatchObject({ id: local, discount_percent: 5 });

      // Two cards that fit only by the last nine digits: the screen says none.
      await customer(cafe, 'Ігор Савчук (2)', '48675550123', 0);
      [offer] = await livePhones();
      expect(offer.customer).toBeNull();

      // Another store's card never fits.
      await pool.query(`DELETE FROM pos_customers WHERE store_id = $1`, [cafe.storeId]);
      await customer(other, 'Чужа', '380675550123', 50);
      [offer] = await livePhones();
      expect(offer.customer).toBeNull();
    });

    it('«Привʼязати» after the bill took the card: the offer is closed, idempotently', async () => {
      const id = await customer(cafe, 'Ірина Коваль', '380675550123', 10);
      await leave('0675550123');
      const opened = await bills.openBill({ storeId: cafe.storeId, staffId: cafe.sellerId, tableId: table5 });
      let [offer] = await livePhones(`?table_id=${table5}`);
      expect(offer.bill_id).toBe(opened.bill.id);

      // The screen puts the card on the bill through the bill's own PATCH…
      const put = await app.inject({
        method: 'PATCH',
        url: `/api/pos/bills/${opened.bill.id}`,
        headers: auth(cafe.sellerToken),
        payload: { customer_id: id },
      });
      expect(put.statusCode).toBe(200);
      // …and the offer leaves the feed at once, before anyone closes it.
      expect(await livePhones()).toEqual([]);

      [offer] = (
        await pool.query(`SELECT id FROM pos_guest_phones WHERE store_id = $1`, [cafe.storeId])
      ).rows.map((r) => ({ id: Number(r.id) })) as Live[];
      expect((await linked(offer.id, id)).json()).toEqual({ status: 'linked', already: false });
      expect((await linked(offer.id, id)).json()).toEqual({ status: 'linked', already: true });
      const row = (await pool.query(`SELECT status, customer_id, handled_by FROM pos_guest_phones WHERE id = $1`, [offer.id])).rows[0];
      expect(row).toEqual({ status: 'linked', customer_id: String(id), handled_by: String(cafe.sellerId) });
      expect((await mine()).json().phone).toMatchObject({ status: 'linked' });
    });

    it('refuses a card of another store, and an offer the guest took back', async () => {
      await leave('0675550123');
      const [offer] = await livePhones();
      const foreign = await customer(other, 'Чужа', '380675550123', 50);
      expect((await linked(offer.id, foreign)).statusCode).toBe(404);
      expect((await linked(offer.id, 'x')).statusCode).toBe(400);

      const mineId = await customer(cafe, 'Ірина Коваль', '380675550123', 10);
      await takeBack();
      const late = await linked(offer.id, mineId);
      expect(late.statusCode).toBe(409);
      expect(late.json().error).toBe('Гість забрав номер');
    });

    it('«Не зараз» takes it off every screen, and a new number from the table comes back', async () => {
      await leave('0675550123');
      const [offer] = await livePhones();
      expect((await dismiss(offer.id)).json()).toEqual({ dismissed: true });
      expect((await dismiss(offer.id)).json()).toEqual({ dismissed: true });
      expect(await livePhones()).toEqual([]);
      expect((await mine()).json().phone).toMatchObject({ status: 'dismissed' });

      expect((await leave('0931112233')).statusCode).toBe(201);
      expect(await livePhones()).toHaveLength(1);
    });

    it('an offer nobody answered expires', async () => {
      await leave('0675550123');
      await pool.query(`UPDATE pos_guest_phones SET expires_at = NOW() - INTERVAL '1 minute' WHERE store_id = $1`, [cafe.storeId]);
      expect(await livePhones()).toEqual([]);
      const [offer] = (await pool.query(`SELECT id, status FROM pos_guest_phones WHERE store_id = $1`, [cafe.storeId])).rows;
      expect(offer.status).toBe('expired');
      expect((await linked(Number(offer.id), await customer(cafe, 'Ірина', '380675550123'))).statusCode).toBe(409);
    });
  });

  it('the clean-up deletes old offers, phone and all', async () => {
    await leave('0675550123');
    await leave('0931112233', await qs(table6));
    await pool.query(
      `UPDATE pos_guest_phones SET created_at = NOW() - INTERVAL '3 days' WHERE store_id = $1 AND table_id = $2`,
      [cafe.storeId, table5]
    );
    expect(await wipeGuestPhones()).toBeGreaterThanOrEqual(1);
    const left = await pool.query(`SELECT table_id FROM pos_guest_phones WHERE store_id = $1`, [cafe.storeId]);
    expect(left.rows.map((r) => Number(r.table_id))).toEqual([table6]);
  });
});
