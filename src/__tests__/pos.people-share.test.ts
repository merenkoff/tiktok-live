// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.people-share.test.ts — a store's guests to the transport
// project's people base (TechDocs/POS_PEOPLE_SHARE.md, migration 136): the
// guest's cookie on the QR menu of a store that shares and of one that does
// not, the super admin's switch, and what the sender posts and when its cursor
// moves.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import 'dotenv/config';
import { createHmac } from 'crypto';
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
import { resetPublicMenuCache } from '../pos/public-menu/menu.service.js';
import { settleMenuOpens } from '../pos/menu-opens.service.js';
import {
  GUEST_COOKIE,
  guestCookieHeader,
  guestIdOf,
  isGuestId,
  newGuestId,
  resetPeopleShareCache,
} from '../pos/people-share/guest-cookie.js';
import {
  exportPeopleEvents,
  feedbackTagWords,
  peopleExportConfig,
  ratedDishes,
  peopleSignature,
  type PeopleEvent,
  type Poster,
} from '../pos/people-share/export.js';

const PASSWORD = 'people-share-super-password-1';
const PHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

describe('people share — pure helpers', () => {
  it('mints a guest id the people base takes, and reads only its own cookie back', () => {
    const id = newGuestId();
    expect(isGuestId(id)).toBe(true);
    expect(id).toMatch(/^[A-Za-z0-9_.:-]{6,80}$/);
    expect(newGuestId()).not.toBe(id);
    expect(guestIdOf({ headers: { cookie: `a=1; ${GUEST_COOKIE}=${id}; b=2` } })).toBe(id);
    expect(guestIdOf({ headers: { cookie: `${GUEST_COOKIE}=not-ours` } })).toBeNull();
    expect(guestIdOf({ headers: { cookie: `x${GUEST_COOKIE}=${id}` } })).toBeNull();
    expect(guestIdOf({ headers: {} })).toBeNull();
  });

  it('sets the cookie for a year, out of the page script’s reach', () => {
    const header = guestCookieHeader('gAAAAAAAAAAAAAAAAAAAAAAA');
    expect(header).toContain('Path=/');
    expect(header).toContain('HttpOnly');
    expect(header).toContain('Secure');
    expect(header).toContain('SameSite=Lax');
    expect(Number(/Max-Age=(\d+)/.exec(header)?.[1])).toBeGreaterThan(360 * 86400);
  });

  it('is off without both variables, and signs the way the people base checks', () => {
    expect(peopleExportConfig({})).toBeNull();
    expect(peopleExportConfig({ PEOPLE_INGEST_URL: 'https://x.test/people/events' })).toBeNull();
    expect(peopleExportConfig({ PEOPLE_INGEST_URL: 'ftp://x', PEOPLE_INGEST_SECRET: 's' })).toBeNull();
    expect(peopleExportConfig({ PEOPLE_INGEST_URL: 'https://x.test/people/events', PEOPLE_INGEST_SECRET: 's' })).toEqual({
      url: 'https://x.test/people/events',
      secret: 's',
    });
    const want = createHmac('sha256', 'sec').update('1700000000.{"events":[]}').digest('hex');
    expect(peopleSignature('sec', '1700000000', '{"events":[]}')).toBe(`v1=${want}`);
  });

  it('words a review the way the guest saw it, and keeps it small', () => {
    expect(feedbackTagWords(['wait', 'food_wrong', 'nope', 7])).toEqual(['Довго чекали', 'Страва холодна або не та']);
    expect(feedbackTagWords(null)).toEqual([]);
    const many = Array.from({ length: 20 }, (_, i) => ({ name: `Страва ${i} ${'х'.repeat(80)}`, verdict: i % 2 ? 'down' : 'up' }));
    const dishes = ratedDishes(many);
    expect(dishes).toHaveLength(8);
    expect(dishes[0]!.endsWith(' 👍')).toBe(true);
    expect(dishes[1]!.endsWith(' 👎')).toBe(true);
    expect(dishes.every((d) => d.length <= 53)).toBe(true);
    expect(ratedDishes([{ name: '  ' }, null, { name: 'Борщ', verdict: 'up' }])).toEqual(['Борщ 👍']);
  });
});

describe.skipIf(!hasDb)('people share — cookie, switch and sender', () => {
  let app: FastifyInstance;
  let shares: TestStore;
  let quiet: TestStore;
  let token = '';
  let quietToken = '';
  let superToken = '';
  const cfg = { url: 'https://people.test/people/events', secret: 'test-secret' };

  const superHeaders = () => ({ 'x-pos-super-token': superToken });
  const enableMenu = (store: TestStore) =>
    app.inject({ method: 'PATCH', url: '/api/pos/store/public-menu', headers: auth(store.ownerToken), payload: { enabled: true } });
  const open = async (url: string, cookie?: string) => {
    const res = await app.inject({ method: 'GET', url, headers: { 'user-agent': PHONE_UA, ...(cookie ? { cookie } : {}) } });
    await settleMenuOpens();
    return res;
  };
  const setCookieOf = (res: { headers: Record<string, unknown> }) => {
    const raw = res.headers['set-cookie'];
    return (Array.isArray(raw) ? raw.join('\n') : String(raw ?? '')) || '';
  };
  /** Rows older than the sender's 30 s lag, so a tick sends them. */
  const age = () =>
    Promise.all([
      pool.query(`UPDATE pos_menu_opens SET opened_at = NOW() - INTERVAL '2 minutes' WHERE store_id = ANY($1::bigint[])`, [
        [shares.storeId, quiet.storeId],
      ]),
      pool.query(`UPDATE pos_customers SET created_at = NOW() - INTERVAL '2 minutes' WHERE store_id = $1 AND created_at > NOW() - INTERVAL '1 minute'`, [
        shares.storeId,
      ]),
    ]);

  const recorder = (answer: { ok: boolean; status: number } = { ok: true, status: 200 }) => {
    const calls: Array<{ events: PeopleEvent[]; timestamp: string }> = [];
    const post: Poster = async (_cfg, body, timestamp) => {
      calls.push({ events: (JSON.parse(body) as { events: PeopleEvent[] }).events, timestamp });
      return answer;
    };
    return { calls, post };
  };
  const mine = (events: PeopleEvent[]) => events.filter((e) => e.place.id === shares.slug || e.place.id === quiet.slug);

  beforeAll(async () => {
    process.env.POS_SUPER_PASSWORD = PASSWORD;
    await applyPosMigrations();
    app = await buildPosTestApp();
    shares = await createTestStore('pshare');
    quiet = await createTestStore('pshare2');
    await pool.query(`UPDATE pos_stores SET vertical = 'cafe' WHERE id = ANY($1::bigint[])`, [[shares.storeId, quiet.storeId]]);
    resetPublicMenuCache();
    token = (await enableMenu(shares)).json().token;
    quietToken = (await enableMenu(quiet)).json().token;
    const login = await app.inject({ method: 'POST', url: '/api/pos/super/login', payload: { password: PASSWORD } });
    superToken = login.json().token;
    await pool.query(`DELETE FROM pos_people_share_cursors`);
  }, 60000);

  afterAll(async () => {
    await app?.close();
    for (const store of [shares, quiet]) if (store) await dropTestStore(store.storeId);
    delete process.env.POS_SUPER_PASSWORD;
    await pool.end();
  });

  it('is off for a new store: no cookie, and the journal keeps no guest', async () => {
    resetPeopleShareCache();
    const res = await open(`/m/${quietToken}`);
    expect(res.statusCode).toBe(200);
    expect(setCookieOf(res)).not.toContain(GUEST_COOKIE);
    const rows = await pool.query(`SELECT guest_id FROM pos_menu_opens WHERE store_id = $1`, [quiet.storeId]);
    expect(rows.rows.map((r) => r.guest_id)).toEqual([null]);
  });

  it('is the super admin’s alone, takes only a Latin town, and stamps when it was switched on', async () => {
    const url = `/api/pos/super/stores/${shares.storeId}/people`;
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
    expect((await app.inject({ method: 'PUT', url, headers: auth(shares.ownerToken), payload: { people_share: true } })).statusCode).toBe(401);

    const before = await app.inject({ method: 'GET', url, headers: superHeaders() });
    expect(before.json()).toMatchObject({ people_share: false, people_share_at: null, people_city: null, guests_30d: 0 });

    expect(
      (await app.inject({ method: 'PUT', url, headers: superHeaders(), payload: { people_city: 'Малин' } })).statusCode
    ).toBe(400);
    expect((await app.inject({ method: 'PUT', url, headers: superHeaders(), payload: { people_share: 'yes' } })).statusCode).toBe(400);

    const on = await app.inject({ method: 'PUT', url, headers: superHeaders(), payload: { people_share: true, people_city: 'Malyn' } });
    expect(on.statusCode).toBe(200);
    expect(on.json()).toMatchObject({ people_share: true, people_city: 'Malyn' });
    const stamped = on.json().people_share_at as string;
    expect(stamped).toBeTruthy();

    // Saving again while on keeps the moment it was switched on.
    const again = await app.inject({ method: 'PUT', url, headers: superHeaders(), payload: { people_share: true } });
    expect(again.json().people_share_at).toBe(stamped);

    const journal = await pool.query(
      `SELECT action, changes FROM pos_super_audit WHERE action = 'store.people' AND $1 = ANY(store_ids) ORDER BY id`,
      [shares.storeId]
    );
    expect(journal.rows.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(journal.rows[0].changes)).toContain('people_share');

    expect((await app.inject({ method: 'GET', url: '/api/pos/super/stores/999999999/people', headers: superHeaders() })).statusCode).toBe(404);
  });

  it('sets the guest’s cookie on the menu and the dish page of a store that shares, and keeps the guest it already has', async () => {
    const first = await open(`/m/${token}`);
    expect(first.statusCode).toBe(200);
    const header = setCookieOf(first);
    expect(header).toContain(`${GUEST_COOKIE}=g`);
    expect(header).toContain('HttpOnly');
    const guest = /ls_guest=([^;]+)/.exec(header)![1]!;

    const back = await open(`/m/${token}`, `${GUEST_COOKIE}=${guest}`);
    expect(setCookieOf(back)).toContain(`${GUEST_COOKIE}=${guest}`);

    const rows = await pool.query(`SELECT guest_id FROM pos_menu_opens WHERE store_id = $1 ORDER BY id`, [shares.storeId]);
    expect(rows.rows.map((r) => r.guest_id)).toEqual([guest, guest]);
  });

  it('sends the opens and the customers made since the switch, once, and moves on only when the base took them', async () => {
    // A customer from before the switch, and one after it.
    await pool.query(`UPDATE pos_stores SET people_share_at = NOW() - INTERVAL '1 hour' WHERE id = $1`, [shares.storeId]);
    await pool.query(
      `INSERT INTO pos_customers (store_id, name, phone, created_at) VALUES
         ($1, 'Старий Гість', '0670000001', NOW() - INTERVAL '2 hours'),
         ($1, 'Новий Гість', '0679551952', NOW() - INTERVAL '2 minutes')`,
      [shares.storeId]
    );
    await age();

    const refused = recorder({ ok: false, status: 503 });
    const failed = await exportPeopleEvents(cfg, { post: refused.post });
    expect(failed.failed).toContain('menu_opens');
    expect(mine(refused.calls.flatMap((c) => c.events)).length).toBeGreaterThan(0);

    const taken = recorder();
    const result = await exportPeopleEvents(cfg, { post: taken.post, now: () => new Date('2026-12-02T10:00:00Z') });
    expect(result.failed).toEqual([]);
    const events = mine(taken.calls.flatMap((c) => c.events));
    expect(taken.calls.every((c) => c.timestamp === String(Date.parse('2026-12-02T10:00:00Z') / 1000))).toBe(true);

    const opens = events.filter((e) => e.kind === 'menu_open');
    expect(opens).toHaveLength(2);
    expect(opens[0]).toMatchObject({ place: { id: shares.slug, city: 'Malyn' } });
    expect(opens[0]!.id).toMatch(/^ls:open:\d+$/);
    expect(isGuestId(opens[0]!.guestId)).toBe(true);
    // The store that does not share sends nothing, though its menu was opened.
    expect(events.some((e) => e.place.id === quiet.slug)).toBe(false);

    const customers = events.filter((e) => e.kind === 'customer_added');
    expect(customers).toEqual([
      expect.objectContaining({ phone: '0679551952', name: 'Новий Гість', guestId: expect.stringMatching(/^cust:\d+$/) }),
    ]);

    // Nothing new — nothing sent again.
    const idle = recorder();
    await exportPeopleEvents(cfg, { post: idle.post });
    expect(mine(idle.calls.flatMap((c) => c.events))).toEqual([]);
  });

  it('sends a guest’s review with its phone and words, quietly, joined to the guest’s cookie', async () => {
    const on = await app.inject({
      method: 'PATCH',
      url: '/api/pos/store/public-menu',
      headers: auth(shares.ownerToken),
      payload: { feedback_enabled: true },
    });
    expect(on.statusCode).toBe(200);
    resetPublicMenuCache();
    const guest = newGuestId();
    const uuid = '6f1c2b4a-1111-4c2d-9e3f-0a1b2c3d4e5f';
    const sent = await app.inject({
      method: 'POST',
      url: `/api/pos/public/menu/${token}/feedback`,
      headers: { 'user-agent': PHONE_UA, cookie: `${GUEST_COOKIE}=${guest}` },
      payload: { client_uuid: uuid, score: 2, tags: ['wait'], comment: 'Чекали піцу 40 хвилин', phone: '0679551952' },
    });
    expect(sent.statusCode).toBe(201);
    // The page is answered as before: nothing about the people base reaches the guest.
    expect(JSON.stringify(sent.json())).not.toContain('people');
    expect(setCookieOf(sent)).toBe('');
    // The cookie lands on the row in the tail of the response.
    let tagged: string | null = null;
    for (let i = 0; i < 40 && !tagged; i += 1) {
      const row = await pool.query(`SELECT guest_id FROM pos_guest_feedback WHERE store_id = $1 AND client_uuid::text = $2`, [shares.storeId, uuid]);
      tagged = row.rows[0]?.guest_id ?? null;
      if (!tagged) await new Promise((r) => setTimeout(r, 50));
    }
    expect(tagged).toBe(guest);
    await pool.query(`UPDATE pos_guest_feedback SET created_at = NOW() - INTERVAL '2 minutes' WHERE store_id = $1`, [shares.storeId]);

    const taken = recorder();
    await exportPeopleEvents(cfg, { post: taken.post });
    const reviews = mine(taken.calls.flatMap((c) => c.events)).filter((e) => e.kind === 'review');
    expect(reviews).toHaveLength(1);
    expect(reviews[0]).toMatchObject({
      guestId: guest,
      place: { id: shares.slug },
      detail: { score: 2, tags: ['Довго чекали'], comment: 'Чекали піцу 40 хвилин', from: 'menu' },
    });
    expect(reviews[0]!.id).toMatch(/^ls:review:\d+$/);
    expect(reviews[0]!.phone).toBe('0679551952');
  });

  it('stops sending the moment the super admin switches it off', async () => {
    const url = `/api/pos/super/stores/${shares.storeId}/people`;
    expect((await app.inject({ method: 'PUT', url, headers: superHeaders(), payload: { people_share: false } })).json()).toMatchObject({
      people_share: false,
    });
    const res = await open(`/m/${token}`);
    expect(setCookieOf(res)).not.toContain(GUEST_COOKIE);
    await age();
    const after = recorder();
    await exportPeopleEvents(cfg, { post: after.post });
    expect(mine(after.calls.flatMap((c) => c.events))).toEqual([]);
  });
});
