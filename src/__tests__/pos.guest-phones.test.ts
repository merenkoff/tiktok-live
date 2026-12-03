// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.guest-phones.test.ts — a guest at a table leaves their
// phone in the QR menu, and the waiter's screen offers to put their customer
// card on the bill (migration 141, phase Q11), end to end through the real POS
// plugin. What is under test: the owner's switch and the single 404; one live
// number per table, the latest; that the guest learns nothing about the
// store's customers; the match the waiter sees (exact, the last nine digits,
// «several» when two fit); «Привʼязати» — the card on the bill and the offer
// closed together, or neither — and «Не зараз», both refusing a number the
// guest has changed since; that an offer ends with its visit; the limits a
// photographed QR runs into; the till's section switch; the clean-up; and, for
// a store that shares its guests, the browser's cookie beside the number and
// what the people base is sent once a waiter linked the card (migration 142).
// TechDocs/POS_QR_MENU.md, TechDocs/POS_TABLES.md §3.2, TechDocs/POS_PEOPLE_SHARE.md.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
import {
  PHONE_MAX_SENDS,
  normalizeGuestPhone,
  resetGuestPhoneLimits,
  wipeGuestPhones,
} from '../pos/guest-phones.service.js';
import * as bills from '../pos/bills.service.js';
import { GUEST_COOKIE, resetPeopleShareCache } from '../pos/people-share/guest-cookie.js';
import { BATCH, SOURCES, type PeopleEvent } from '../pos/people-share/export.js';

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
  const leave = async (phone: unknown, query?: string, cookie?: string) =>
    app.inject({
      method: 'POST',
      url: `/api/pos/public/menu/${token}/phone${query ?? (await qs(table5))}`,
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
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
    matches: number;
    bill_id: number | null;
  };
  const livePhones = async (query = '') => (await feed(query)).json().phones as Live[];
  const linked = (id: number, customerId: unknown, bearer = cafe.sellerToken, phone?: string) =>
    app.inject({
      method: 'POST',
      url: `/api/pos/guest-phones/${id}/linked`,
      headers: auth(bearer),
      payload: { customer_id: customerId, ...(phone === undefined ? {} : { phone }) } as never,
    });
  const dismiss = (id: number, bearer = cafe.sellerToken, phone?: string) =>
    app.inject({
      method: 'POST',
      url: `/api/pos/guest-phones/${id}/dismiss`,
      headers: auth(bearer),
      payload: (phone === undefined ? {} : { phone }) as never,
    });
  /** The table's bill is paid or cancelled: the visit is over. */
  const closeBills = (tableId: number) =>
    pool.query(
      `UPDATE pos_bills SET status = 'cancelled', closed_at = NOW() WHERE store_id = $1 AND table_id = $2 AND status = 'open'`,
      [cafe.storeId, tableId]
    );
  const billCustomer = async (billId: number) =>
    (await pool.query(`SELECT customer_id FROM pos_bills WHERE id = $1`, [billId])).rows[0]?.customer_id ?? null;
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
    // Closed in the PAST: a bill closed «now» would end the visit of a number left a moment later.
    await pool.query(
      `UPDATE pos_bills SET status = 'cancelled', closed_at = NOW() - INTERVAL '1 hour' WHERE store_id = $1 AND status = 'open'`,
      [cafe.storeId]
    );
    await pool.query(`UPDATE pos_bills SET closed_at = NOW() - INTERVAL '1 hour' WHERE store_id = $1`, [cafe.storeId]);
    await pool.query(`DELETE FROM pos_customers WHERE store_id = ANY($1::bigint[])`, [[cafe.storeId, other.storeId]]);
    resetGuestPhoneLimits();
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
      expect(keyed.body).toContain('data-phone-cancel');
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

      expect(offer.matches).toBe(1);

      // Two cards that fit only by the last nine digits: no card is named, and
      // the screen is told there are two — «pick one», never «no such customer».
      await customer(cafe, 'Ігор Савчук (2)', '48675550123', 0);
      [offer] = await livePhones();
      expect(offer.customer).toBeNull();
      expect(offer.matches).toBe(2);

      // Another store's card never fits.
      await pool.query(`DELETE FROM pos_customers WHERE store_id = $1`, [cafe.storeId]);
      await customer(other, 'Чужа', '380675550123', 50);
      [offer] = await livePhones();
      expect(offer.customer).toBeNull();
      expect(offer.matches).toBe(0);
    });

    it('«Привʼязати» puts the card on the table’s open bill and closes the offer — once', async () => {
      const id = await customer(cafe, 'Ірина Коваль', '380675550123', 10);
      await leave('0675550123');
      const opened = await bills.openBill({ storeId: cafe.storeId, staffId: cafe.sellerId, tableId: table5 });
      const [offer] = await livePhones(`?table_id=${table5}`);
      expect(offer.bill_id).toBe(opened.bill.id);

      const first = await linked(offer.id, id, cafe.sellerToken, offer.phone);
      expect(first.statusCode).toBe(200);
      expect(first.json()).toMatchObject({ status: 'linked', already: false });
      // The answer is the bill, with the card on it: the screen needs no second read.
      expect(first.json().bill).toMatchObject({ id: opened.bill.id, customer_id: id });
      expect(Number(await billCustomer(opened.bill.id))).toBe(id);

      const again = await linked(offer.id, id, cafe.sellerToken, offer.phone);
      expect(again.json()).toMatchObject({ status: 'linked', already: true });
      expect(again.json().bill.id).toBe(opened.bill.id);

      const row = (await pool.query(`SELECT status, customer_id, handled_by FROM pos_guest_phones WHERE id = $1`, [offer.id])).rows[0];
      expect(row).toEqual({ status: 'linked', customer_id: String(id), handled_by: String(cafe.sellerId) });
      expect(await livePhones()).toEqual([]);
      expect((await mine()).json().phone).toMatchObject({ status: 'linked' });
    });

    it('«Привʼязати» at a free table opens the bill for the card', async () => {
      const id = await customer(cafe, 'Ірина Коваль', '380675550123', 10);
      await leave('0675550123');
      const [offer] = await livePhones();
      expect(offer.bill_id).toBeNull();
      const res = await linked(offer.id, id, cafe.sellerToken, offer.phone);
      expect(res.statusCode).toBe(200);
      const bill = res.json().bill;
      expect(bill).toMatchObject({ table_id: table5, customer_id: id, status: 'open' });
      expect(bill.customer).toMatchObject({ id, name: 'Ірина Коваль', discount_percent: 10 });
    });

    it('a number the guest changed since the card was drawn is refused, and the bill keeps its customer', async () => {
      const iryna = await customer(cafe, 'Ірина Коваль', '380675550123', 10);
      await customer(cafe, 'Ігор Савчук', '380931112233', 5);
      await leave('0675550123');
      const opened = await bills.openBill({ storeId: cafe.storeId, staffId: cafe.sellerId, tableId: table5 });
      const [seen] = await livePhones();
      // The friend at the table types their own number: the same row, another phone.
      expect((await leave('093 111 22 33')).statusCode).toBe(201);

      const late = await linked(seen.id, iryna, cafe.sellerToken, seen.phone);
      expect(late.statusCode).toBe(409);
      expect(late.json().error).toBe('Гість змінив номер — перевірте картку ще раз');
      expect(await billCustomer(opened.bill.id)).toBeNull();
      const late2 = await dismiss(seen.id, cafe.sellerToken, seen.phone);
      expect(late2.statusCode).toBe(409);

      // The waiter's next read shows the new number, still waiting — with its own card.
      const [fresh] = await livePhones();
      expect(fresh).toMatchObject({ id: seen.id, phone: '380931112233' });
      expect(fresh.customer).toMatchObject({ name: 'Ігор Савчук' });
      expect((await mine()).json().phone).toMatchObject({ status: 'pending', masked: '•••• 2233' });
    });

    it('refuses a card of another store, junk, and an offer the guest took back — without touching a bill', async () => {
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
      const open = await pool.query(`SELECT 1 FROM pos_bills WHERE store_id = $1 AND table_id = $2 AND status = 'open'`, [
        cafe.storeId,
        table5,
      ]);
      expect(open.rows).toEqual([]);
    });

    it('the card put on the bill through «Клієнт» closes the offer by itself, and the guest is told', async () => {
      // Saved the local way: the number fits by its last nine digits.
      const id = await customer(cafe, 'Ірина Коваль', '0675550123', 10);
      await leave('+380 67 555 01 23');
      const opened = await bills.openBill({ storeId: cafe.storeId, staffId: cafe.sellerId, tableId: table5 });
      expect(await livePhones()).toHaveLength(1);

      const put = await app.inject({
        method: 'PATCH',
        url: `/api/pos/bills/${opened.bill.id}`,
        headers: auth(cafe.sellerToken),
        payload: { customer_id: id },
      });
      expect(put.statusCode).toBe(200);
      expect(await livePhones()).toEqual([]);
      const row = (await pool.query(`SELECT status, customer_id FROM pos_guest_phones WHERE store_id = $1`, [cafe.storeId])).rows[0];
      expect(row).toEqual({ status: 'linked', customer_id: String(id) });
      expect((await mine()).json().phone).toMatchObject({ status: 'linked' });

      // Taking the customer off the bill later does not bring the card back.
      await app.inject({
        method: 'PATCH',
        url: `/api/pos/bills/${opened.bill.id}`,
        headers: auth(cafe.sellerToken),
        payload: { customer_id: null },
      });
      expect(await livePhones()).toEqual([]);
    });

    it('«Не зараз» takes it off every screen, and a new number from the table comes back', async () => {
      await leave('0675550123');
      const [offer] = await livePhones();
      expect((await dismiss(offer.id)).json()).toEqual({ dismissed: true });
      expect((await dismiss(offer.id)).json()).toEqual({ dismissed: true });
      expect(await livePhones()).toEqual([]);
      expect((await mine()).json().phone).toMatchObject({ status: 'dismissed' });

      // The number the waiter has just put aside does not come straight back…
      const same = await leave('067 555 01 23');
      expect(same.statusCode).toBe(429);
      expect(same.json().error).toContain('Офіціант уже бачив цей номер');
      expect(await livePhones()).toEqual([]);
      // …another number does.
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

  describe('an offer belongs to one visit', () => {
    it('the bill closing ends it: the next party sees nothing of it, and their bill is offered nothing', async () => {
      const id = await customer(cafe, 'Ірина Коваль', '380675550123', 10);
      // Party A: a number the waiter linked…
      await leave('0675550123');
      const [first] = await livePhones();
      expect((await linked(first.id, id, cafe.sellerToken, first.phone)).statusCode).toBe(200);
      expect((await mine()).json().phone).toMatchObject({ status: 'linked' });
      await closeBills(table5);
      // …is not «the waiter added you» for whoever sits down next.
      expect((await mine()).json().phone).toBeNull();

      // Party B: a number nobody answered before the table was cleared…
      expect((await leave('0931112233')).statusCode).toBe(201);
      await bills.openBill({ storeId: cafe.storeId, staffId: cafe.sellerId, tableId: table5 });
      expect(await livePhones()).toHaveLength(1);
      await closeBills(table5);
      // …is neither on the next guests' phones nor on the waiter's screen.
      expect((await mine()).json().phone).toBeNull();
      expect(await livePhones()).toEqual([]);
      const rows = await pool.query(`SELECT status FROM pos_guest_phones WHERE store_id = $1 ORDER BY id`, [cafe.storeId]);
      expect(rows.rows.map((r) => r.status)).toEqual(['linked', 'expired']);

      // Party C leaves their own and it is theirs alone.
      await pool.query(`UPDATE pos_bills SET closed_at = NOW() - INTERVAL '1 minute' WHERE store_id = $1`, [cafe.storeId]);
      expect((await leave('0501234567')).statusCode).toBe(201);
      expect((await mine()).json().phone).toMatchObject({ status: 'pending', masked: '•••• 4567' });
      expect(await livePhones()).toHaveLength(1);
    });

    it('a corrected number stays the guest’s own for as long as it waits, however old its first digit', async () => {
      await leave('0675550123');
      // The table's last bill closed before any of it, so this is all one visit.
      await pool.query(`UPDATE pos_bills SET closed_at = NOW() - INTERVAL '5 hours' WHERE store_id = $1`, [cafe.storeId]);
      // Left three and a half hours ago, corrected an hour ago: still live for the waiter.
      await pool.query(
        `UPDATE pos_guest_phones
            SET created_at = NOW() - INTERVAL '210 minutes', updated_at = NOW() - INTERVAL '60 minutes',
                expires_at = NOW() + INTERVAL '120 minutes'
          WHERE store_id = $1`,
        [cafe.storeId]
      );
      expect(await livePhones()).toHaveLength(1);
      expect((await mine()).json().phone).toMatchObject({ status: 'pending', masked: '•••• 0123' });
    });
  });

  describe('a photographed QR', () => {
    it('one table sends only so many numbers in a window; another table is not held back', async () => {
      for (let i = 0; i < PHONE_MAX_SENDS; i += 1) {
        expect((await leave(`067555010${i}`)).statusCode, `send ${i}`).toBe(201);
        if (i % 2 === 0) expect((await takeBack()).statusCode).toBe(200);
      }
      const over = await leave('0675550199');
      expect(over.statusCode).toBe(429);
      expect(over.json().error).toContain('Забагато спроб');
      // What is not a phone costs no slot, and is still told what is wrong with it.
      expect((await leave('abc')).statusCode).toBe(400);
      expect((await leave('0931112233', await qs(table6))).statusCode).toBe(201);
      const rows = await pool.query(`SELECT COUNT(*)::int AS n FROM pos_guest_phones WHERE store_id = $1 AND table_id = $2`, [
        cafe.storeId,
        table5,
      ]);
      expect(rows.rows[0].n).toBeLessThanOrEqual(PHONE_MAX_SENDS);
    });
  });

  describe('the till’s sections', () => {
    it('a seller kept off «Столи» can neither link nor put aside a guest’s number', async () => {
      const id = await customer(cafe, 'Ірина Коваль', '380675550123', 10);
      await leave('0675550123');
      const [offer] = await livePhones();
      await pool.query(`UPDATE pos_staff SET blocked_sections = ARRAY['tables'] WHERE id = $1`, [cafe.sellerId]);
      try {
        for (const res of [await linked(offer.id, id), await dismiss(offer.id)]) {
          expect(res.statusCode).toBe(403);
          expect(res.json().code).toBe('section_closed');
        }
      } finally {
        await pool.query(`UPDATE pos_staff SET blocked_sections = '{}' WHERE id = $1`, [cafe.sellerId]);
      }
      expect(await livePhones()).toHaveLength(1);
    });
  });

  describe('the guest’s own cookie, for the people base', () => {
    const GUEST = 'gPhoneGuestAAAAAAAAAAAAA';
    const FRIEND = 'gPhoneFriendAAAAAAAAAAAA';
    const WEB = '0f4c2a8e-aaaa-bbbb-cccc-777788889999';
    const cookieOf = (id: string) => `${GUEST_COOKIE}=${id}`;
    const source = SOURCES.find((s) => s.name === 'guest_phones')!;

    /** The super admin's switch, as the database keeps it — switched on a day ago. */
    const share = async (on: boolean) => {
      await pool.query(
        `UPDATE pos_stores
            SET people_share = $2, people_share_at = CASE WHEN $2 THEN NOW() - INTERVAL '1 day' END, people_city = 'Malyn'
          WHERE id = $1`,
        [cafe.storeId, on]
      );
      resetPeopleShareCache();
    };
    const rowOf = async (tableId: number) =>
      (
        await pool.query(
          `SELECT id, guest_id, share_seq, status FROM pos_guest_phones WHERE store_id = $1 AND table_id = $2 ORDER BY id DESC LIMIT 1`,
          [cafe.storeId, tableId]
        )
      ).rows[0] as { id: string; guest_id: string | null; share_seq: string | null; status: string };
    /**
     * What the sender would post about this store's guest numbers from `cursor`
     * on. The source is read directly: the sender's own cursors are one row per
     * source for every store, and other test files move them.
     */
    const toSend = async (cursor = 0): Promise<PeopleEvent[]> => {
      // Past the sender's 30 s lag.
      await pool.query(
        `UPDATE pos_guest_phones SET handled_at = NOW() - INTERVAL '2 minutes' WHERE store_id = $1 AND handled_at IS NOT NULL`,
        [cafe.storeId]
      );
      const rows = await pool.query(source.sql, [cursor, BATCH]);
      return rows.rows
        .map(source.event)
        .filter((e): e is PeopleEvent => e !== null && e.place.id === cafe.slug);
    };

    afterEach(async () => {
      await share(false);
      await pool.query(`DELETE FROM pos_people_guest_web WHERE guest_id = ANY($1::text[])`, [[GUEST, FRIEND]]);
    });

    it('keeps no cookie, and sends nothing, for a store that does not share its guests', async () => {
      const id = await customer(cafe, 'Ірина Коваль', '380675550123', 10);
      expect((await leave('0675550123', undefined, cookieOf(GUEST))).statusCode).toBe(201);
      expect((await rowOf(table5)).guest_id).toBeNull();
      const [offer] = await livePhones();
      expect((await linked(offer.id, id, cafe.sellerToken, offer.phone)).statusCode).toBe(200);
      expect(await rowOf(table5)).toMatchObject({ status: 'linked', guest_id: null, share_seq: null });
      expect(await toSend()).toEqual([]);
    });

    it('keeps the cookie of the browser that typed the number — the latest one, or none', async () => {
      await share(true);
      expect((await leave('0675550123', undefined, cookieOf(GUEST))).statusCode).toBe(201);
      expect((await rowOf(table5)).guest_id).toBe(GUEST);
      // The guest learns nothing new: the answer and the cookies are as before.
      const again = await leave('0675550123', undefined, cookieOf(GUEST));
      expect(Object.keys(again.json()).sort()).toEqual(['created_at', 'masked', 'status']);
      expect(again.headers['set-cookie']).toBeUndefined();

      // A friend's phone corrects the number: the row is now the friend's.
      await leave('0931112233', undefined, cookieOf(FRIEND));
      expect((await rowOf(table5)).guest_id).toBe(FRIEND);
      // A browser with no cookie, or with something that is not ours, leaves none beside its number.
      await leave('0671112233');
      expect((await rowOf(table5)).guest_id).toBeNull();
      await leave('0931112233', undefined, cookieOf(FRIEND));
      await leave('0671112233', undefined, `${GUEST_COOKIE}=<script>`);
      expect((await rowOf(table5)).guest_id).toBeNull();
    });

    it('sends the number with the guest’s cookie once a waiter linked the card, and never before', async () => {
      await share(true);
      const id = await customer(cafe, 'Ірина Коваль', '380675550123', 10);
      await leave('067 555 01 23', undefined, cookieOf(GUEST));
      await leave('093 111 22 33', await qs(table6), cookieOf(FRIEND));
      // Typed, and waiting for a waiter: nothing goes.
      expect(await toSend()).toEqual([]);

      // Put aside by the waiter, or taken back by the guest: nothing goes either.
      const friends = (await livePhones()).find((p) => p.table_id === table6)!;
      expect((await dismiss(friends.id, cafe.sellerToken, friends.phone)).statusCode).toBe(200);
      expect(await toSend()).toEqual([]);
      await leave('050 111 22 33', await qs(table6), cookieOf(FRIEND));
      expect((await takeBack(await qs(table6))).statusCode).toBe(200);
      expect(await toSend()).toEqual([]);

      const offer = (await livePhones()).find((p) => p.table_id === table5)!;
      expect((await linked(offer.id, id, cafe.sellerToken, offer.phone)).statusCode).toBe(200);
      const events = await toSend();
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        id: `ls:gphone:${offer.id}`,
        guestId: GUEST,
        kind: 'guest_phone',
        place: { id: cafe.slug, city: 'Malyn' },
        detail: { table: '5' },
        // The number the guest typed — the card's name stays with the till's own events.
        phone: '380675550123',
      });
      expect(events[0]!.name).toBeUndefined();
      expect(events[0]!.webId).toBeUndefined();
      expect(Number.isNaN(Date.parse(events[0]!.at))).toBe(false);

      // After the guest's trip through the transport site the same event carries that site's id too.
      await pool.query(`INSERT INTO pos_people_guest_web (guest_id, web_id) VALUES ($1, $2)`, [GUEST, WEB]);
      expect((await toSend())[0]!.webId).toBe(WEB);

      // Switched off by the super admin: nothing goes, linked or not.
      await share(false);
      expect(await toSend()).toEqual([]);
    });

    it('sends it too when the card was put on the bill through «Клієнт»', async () => {
      await share(true);
      const id = await customer(cafe, 'Ірина Коваль', '0675550123', 10);
      await leave('+380 67 555 01 23', undefined, cookieOf(GUEST));
      const opened = await bills.openBill({ storeId: cafe.storeId, staffId: cafe.sellerId, tableId: table5 });
      const put = await app.inject({
        method: 'PATCH',
        url: `/api/pos/bills/${opened.bill.id}`,
        headers: auth(cafe.sellerToken),
        payload: { customer_id: id },
      });
      expect(put.statusCode).toBe(200);
      expect(await livePhones()).toEqual([]);
      const events = await toSend();
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ guestId: GUEST, kind: 'guest_phone', phone: '380675550123' });
    });

    it('finds a number linked long after it was typed, though newer ones were sent meanwhile', async () => {
      await share(true);
      const iryna = await customer(cafe, 'Ірина Коваль', '380675550123');
      const taras = await customer(cafe, 'Тарас Бойко', '380931112233');
      // Table 5 types first and waits; table 6 types later and is linked at once.
      await leave('067 555 01 23', undefined, cookieOf(GUEST));
      await leave('093 111 22 33', await qs(table6), cookieOf(FRIEND));
      const live = await livePhones();
      const early = live.find((p) => p.table_id === table5)!;
      const late = live.find((p) => p.table_id === table6)!;
      expect(early.id).toBeLessThan(late.id);
      expect((await linked(late.id, taras, cafe.sellerToken, late.phone)).statusCode).toBe(200);
      expect((await toSend()).map((e) => e.guestId)).toEqual([FRIEND]);
      const sentUpTo = Number((await rowOf(table6)).share_seq);

      // The sender has moved past table 6's row. Table 5 is linked only now — and is still found.
      expect((await linked(early.id, iryna, cafe.sellerToken, early.phone)).statusCode).toBe(200);
      expect(Number((await rowOf(table5)).share_seq)).toBeGreaterThan(sentUpTo);
      expect((await toSend(sentUpTo)).map((e) => e.guestId)).toEqual([GUEST]);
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
