// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.people-hop.test.ts — the guest's one quiet trip through
// malin.kiev.ua (src/pos/people-share/hop.ts, migration 136): out once, back
// to the clean address, the pair kept and sent as `webId`; never for a
// preview, a pasted link, another domain, or a store that does not share.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import 'dotenv/config';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { applyPosMigrations, auth, buildPosTestApp, createTestStore, dropTestStore, hasDb, type TestStore } from './helpers/pos-fixtures.js';
import { resetPublicMenuCache } from '../pos/public-menu/menu.service.js';
import { settleMenuOpens } from '../pos/menu-opens.service.js';
import { GUEST_COOKIE, resetPeopleShareCache } from '../pos/people-share/guest-cookie.js';
import {
  HOP_COOKIE,
  hopConfig,
  hopToken,
  hopTokenValid,
  isPageNavigation,
  withoutHopParams,
} from '../pos/people-share/hop.js';
import { exportPeopleEvents, type PeopleEvent, type Poster } from '../pos/people-share/export.js';

const PHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const GUEST = 'gHopGuestAAAAAAAAAAAAAAA';
const OTHER = 'gHopOtherAAAAAAAAAAAAAAA';

describe('guest hop — pure helpers', () => {
  it('is off without an https address and the shared secret', () => {
    expect(hopConfig({})).toBeNull();
    expect(hopConfig({ PEOPLE_HOP_URL: 'https://malin.kiev.ua/hop.html' })).toBeNull();
    expect(hopConfig({ PEOPLE_HOP_URL: 'http://malin.kiev.ua/hop.html', PEOPLE_INGEST_SECRET: 's' })).toBeNull();
    expect(hopConfig({ PEOPLE_HOP_URL: 'https://malin.kiev.ua/hop.html?x=1', PEOPLE_INGEST_SECRET: 's' })).toBeNull();
    expect(hopConfig({ PEOPLE_HOP_URL: 'not a url', PEOPLE_INGEST_SECRET: 's' })).toBeNull();
    expect(hopConfig({ PEOPLE_HOP_URL: 'https://malin.kiev.ua/hop.html', PEOPLE_INGEST_SECRET: 's' })).toEqual({
      url: 'https://malin.kiev.ua/hop.html',
      secret: 's',
    });
  });

  it('takes back only its own token, for this guest, for ten minutes', () => {
    const now = 1_800_000_000;
    const token = hopToken('s', GUEST, now);
    expect(hopTokenValid('s', GUEST, token, now)).toBe(true);
    expect(hopTokenValid('s', GUEST, token, now + 600)).toBe(true);
    expect(hopTokenValid('s', GUEST, token, now + 601)).toBe(false);
    expect(hopTokenValid('s', OTHER, token, now)).toBe(false);
    expect(hopTokenValid('other', GUEST, token, now)).toBe(false);
    expect(hopTokenValid('s', GUEST, hopToken('s', GUEST, now + 120), now)).toBe(false);
    expect(hopTokenValid('s', GUEST, 'garbage', now)).toBe(false);
    expect(hopTokenValid('s', GUEST, ['x'], now)).toBe(false);
  });

  it('keeps the table and its key, and drops only the hop’s own parameters', () => {
    expect(withoutHopParams('/m/abc?t=5&k=key&_hop=1.x&_w=web-1234')).toBe('/m/abc?t=5&k=key');
    expect(withoutHopParams('/m/abc/d/7?_hop=1.x&_w=web-1234')).toBe('/m/abc/d/7');
  });

  it('goes only for a page a person opens', () => {
    expect(isPageNavigation({ headers: { 'user-agent': PHONE_UA, 'sec-fetch-dest': 'document' } })).toBe(true);
    expect(isPageNavigation({ headers: { 'user-agent': PHONE_UA, accept: 'text/html,*/*' } })).toBe(true);
    expect(isPageNavigation({ headers: { 'user-agent': PHONE_UA, 'sec-fetch-dest': 'iframe', accept: 'text/html' } })).toBe(false);
    expect(isPageNavigation({ headers: { 'user-agent': PHONE_UA, accept: 'application/json' } })).toBe(false);
    expect(isPageNavigation({ headers: { 'user-agent': 'TelegramBot (like TwitterBot)', accept: 'text/html' } })).toBe(false);
  });
});

describe.skipIf(!hasDb)('guest hop — the trip and the pair', () => {
  let app: FastifyInstance;
  let shares: TestStore;
  let quiet: TestStore;
  let token = '';
  let quietToken = '';
  const saved = { hop: process.env.PEOPLE_HOP_URL, secret: process.env.PEOPLE_INGEST_SECRET, base: process.env.PUBLIC_BASE_URL };

  const page = async (url: string, opts: { cookie?: string; host?: string; ua?: string } = {}) => {
    const res = await app.inject({
      method: 'GET',
      url,
      headers: {
        host: opts.host ?? 'the-live.shop',
        'user-agent': opts.ua ?? PHONE_UA,
        accept: 'text/html,application/xhtml+xml',
        'sec-fetch-dest': 'document',
        ...(opts.cookie ? { cookie: opts.cookie } : {}),
      },
    });
    await settleMenuOpens();
    return res;
  };
  const setCookieOf = (res: { headers: Record<string, unknown> }) => {
    const raw = res.headers['set-cookie'];
    return Array.isArray(raw) ? raw.join('\n') : String(raw ?? '');
  };
  const opensOf = async (storeId: number) =>
    (await pool.query(`SELECT guest_id FROM pos_menu_opens WHERE store_id = $1 ORDER BY id`, [storeId])).rows.map((r) => r.guest_id);

  beforeAll(async () => {
    process.env.PEOPLE_HOP_URL = 'https://malin.test/hop.html';
    process.env.PEOPLE_INGEST_SECRET = 'hop-secret';
    process.env.PUBLIC_BASE_URL = 'https://the-live.shop';
    await applyPosMigrations();
    app = await buildPosTestApp();
    shares = await createTestStore('phop');
    quiet = await createTestStore('phop2');
    await pool.query(`UPDATE pos_stores SET vertical = 'cafe' WHERE id = ANY($1::bigint[])`, [[shares.storeId, quiet.storeId]]);
    await pool.query(`UPDATE pos_stores SET people_share = TRUE, people_share_at = NOW(), people_city = 'Malyn' WHERE id = $1`, [
      shares.storeId,
    ]);
    await pool.query(`DELETE FROM pos_people_guest_web WHERE guest_id = ANY($1::text[])`, [[GUEST, OTHER]]);
    resetPeopleShareCache();
    resetPublicMenuCache();
    const enable = (store: TestStore) =>
      app.inject({ method: 'PATCH', url: '/api/pos/store/public-menu', headers: auth(store.ownerToken), payload: { enabled: true } });
    token = (await enable(shares)).json().token;
    quietToken = (await enable(quiet)).json().token;
  }, 60000);

  afterAll(async () => {
    await app?.close();
    for (const store of [shares, quiet]) if (store) await dropTestStore(store.storeId);
    await pool.query(`DELETE FROM pos_people_guest_web WHERE guest_id = ANY($1::text[])`, [[GUEST, OTHER]]);
    for (const [key, value] of [
      ['PEOPLE_HOP_URL', saved.hop],
      ['PEOPLE_INGEST_SECRET', saved.secret],
      ['PUBLIC_BASE_URL', saved.base],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await pool.end();
  });

  it('leaves a store that does not share, a preview and another domain alone', async () => {
    expect((await page(`/m/${quietToken}`)).statusCode).toBe(200);
    expect((await page(`/m/${token}`, { ua: 'TelegramBot (like TwitterBot)' })).statusCode).toBe(200);
    expect((await page(`/m/${token}`, { host: 'localhost', cookie: `${GUEST_COOKIE}=${OTHER}` })).statusCode).toBe(200);
  });

  it('goes out once, comes back to the clean address, keeps the pair, and counts the open only then', async () => {
    const before = (await opensOf(shares.storeId)).length;

    const out = await page(`/m/${token}?t=5`, { cookie: `${GUEST_COOKIE}=${GUEST}` });
    expect(out.statusCode).toBe(302);
    const location = new URL(String(out.headers.location));
    expect(`${location.origin}${location.pathname}`).toBe('https://malin.test/hop.html');
    const ret = new URL(location.searchParams.get('ret')!);
    expect(ret.origin).toBe('https://the-live.shop');
    expect(ret.pathname).toBe(`/m/${token}`);
    expect(ret.searchParams.get('t')).toBe('5');
    expect(ret.searchParams.get('_hop')).toMatch(/^\d+\.[A-Za-z0-9_-]{22}$/);
    expect(setCookieOf(out)).toContain(`${HOP_COOKIE}=1`);
    expect(setCookieOf(out)).toContain(`${GUEST_COOKIE}=${GUEST}`);
    expect((await opensOf(shares.storeId)).length).toBe(before);

    const cookie = `${GUEST_COOKIE}=${GUEST}; ${HOP_COOKIE}=1`;
    const back = await page(`${ret.pathname}${ret.search}&_w=0f4c2a8e-aaaa-bbbb-cccc-111122223333`, { cookie });
    expect(back.statusCode).toBe(302);
    expect(back.headers.location).toBe(`/m/${token}?t=5`);
    const pair = await pool.query(`SELECT web_id FROM pos_people_guest_web WHERE guest_id = $1`, [GUEST]);
    expect(pair.rows.map((r) => r.web_id)).toEqual(['0f4c2a8e-aaaa-bbbb-cccc-111122223333']);

    const menu = await page(`/m/${token}?t=5`, { cookie });
    expect(menu.statusCode).toBe(200);
    expect((await opensOf(shares.storeId)).slice(before)).toEqual([GUEST]);

    // The dish page does not send the browser round again either.
    expect((await page(`/m/${token}/d/1`, { cookie })).statusCode).toBe(200);
  });

  it('links nobody from a pasted link that still carries the hop', async () => {
    const pasted = `/m/${token}?_hop=${hopToken('hop-secret', GUEST, Math.floor(Date.now() / 1000))}&_w=someone-elses-id`;
    const res = await page(pasted, { cookie: `${GUEST_COOKIE}=${OTHER}; ${HOP_COOKIE}=1` });
    expect(res.statusCode).toBe(200);
    const pair = await pool.query(`SELECT 1 FROM pos_people_guest_web WHERE guest_id = $1`, [OTHER]);
    expect(pair.rows).toHaveLength(0);
  });

  it('sends the transport site’s id with the guest’s opens', async () => {
    await pool.query(`UPDATE pos_menu_opens SET opened_at = NOW() - INTERVAL '2 minutes' WHERE store_id = $1`, [shares.storeId]);
    await pool.query(`DELETE FROM pos_people_share_cursors`);
    const events: PeopleEvent[] = [];
    const post: Poster = async (_cfg, body) => {
      events.push(...(JSON.parse(body) as { events: PeopleEvent[] }).events);
      return { ok: true, status: 200 };
    };
    await exportPeopleEvents({ url: 'https://people.test/people/events', secret: 'hop-secret' }, { post });
    const mine = events.filter((e) => e.place.id === shares.slug && e.guestId === GUEST);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((e) => e.webId === '0f4c2a8e-aaaa-bbbb-cccc-111122223333')).toBe(true);
    expect(events.filter((e) => e.guestId === OTHER).every((e) => e.webId === undefined)).toBe(true);
  });
});
