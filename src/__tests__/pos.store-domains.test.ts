// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.store-domains.test.ts — a store's own storefront domains
// (track ІМ, phase ІМ6, migration 135).
//
// What these tests hold:
//   - a host is stored lower case, ASCII, without scheme, port, path or a
//     trailing dot; our own addresses and anything that is not a domain are
//     refused in words;
//   - only the super admin writes them, every write journalled with the
//     domain in «was / became»; a host is one store's (409 naming the other);
//   - one primary per store, made primary in one step, nothing promoted when
//     the primary goes;
//   - `GET /public/shop-domain/:host` answers only while the store's
//     storefront is on — else the same 404 — and the shop's own answer names
//     the primary domain.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { normalizeHost, StoreDomainError } from '../pos/store-domains.service.js';
import {
  applyPosMigrations,
  auth,
  buildPosTestApp,
  createTestStore,
  dropTestStore,
  hasDb,
  type TestStore,
} from './helpers/pos-fixtures.js';

const PASSWORD = 'store-domains-super-password';
const IP = '10.85.0.1';

describe('normalizeHost', () => {
  it('reads what an operator pastes down to the host', () => {
    expect(normalizeHost('https://Shop.Example.UA/')).toBe('shop.example.ua');
    expect(normalizeHost(' www.example.com.ua:443 ')).toBe('www.example.com.ua');
    expect(normalizeHost('example.com.ua.')).toBe('example.com.ua');
    expect(normalizeHost('http://example.ua/catalog?x=1')).toBe('example.ua');
    expect(normalizeHost('магазин.укр')).toBe('xn--80aairftm.xn--j1amh');
  });

  it('refuses our own addresses and anything that is not a public domain, in words', () => {
    expect(() => normalizeHost('the-live.shop')).toThrow(/наша власна адреса/);
    expect(() => normalizeHost('shop.the-live.shop')).toThrow(/наша власна адреса/);
    expect(() => normalizeHost('shop-production.up.railway.app')).toThrow(/службова адреса Railway/);
    expect(() => normalizeHost('')).toThrow(StoreDomainError);
    expect(() => normalizeHost('localhost')).toThrow(/не домен/);
    expect(() => normalizeHost('10.0.0.1')).toThrow(/не домен/);
    expect(() => normalizeHost('bad_host.ua')).toThrow(/не домен/);
    expect(() => normalizeHost('user@example.ua')).toThrow(/без логіна/);
    expect(() => normalizeHost(42)).toThrow(StoreDomainError);
  });
});

describe.skipIf(!hasDb)('store domains (ІМ6)', () => {
  let app: FastifyInstance;
  let a: TestStore;
  let b: TestStore;
  let token = '';
  const run = String(Date.now()).slice(-6);
  const hostA = `a${run}.example.ua`;
  const wwwA = `www.a${run}.example.ua`;

  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, payload?: unknown) =>
    app.inject({
      method,
      url: `/api/pos/super${path}`,
      headers: { 'x-pos-super-token': token, 'x-real-ip': IP },
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  const lookup = (host: string) =>
    app.inject({ method: 'GET', url: `/api/pos/public/shop-domain/${encodeURIComponent(host)}` });
  const journal = async (action: string) =>
    (await pool.query(`SELECT * FROM pos_super_audit WHERE ip = $1 AND action = $2 ORDER BY id DESC`, [IP, action]))
      .rows;

  async function storefront(storeId: number, on: boolean) {
    await pool.query(`UPDATE pos_stores SET module_remotes = $2::jsonb WHERE id = $1`, [
      storeId,
      JSON.stringify(on ? { 'online-store': { url: 'https://example.test/remote-entry.js' } } : {}),
    ]);
    await pool.query(
      `INSERT INTO pos_online_store (store_id, enabled) VALUES ($1, $2)
       ON CONFLICT (store_id) DO UPDATE SET enabled = EXCLUDED.enabled`,
      [storeId, on]
    );
  }

  beforeAll(async () => {
    await applyPosMigrations();
    process.env.POS_SUPER_PASSWORD = PASSWORD;
    app = await buildPosTestApp();
    a = await createTestStore('domains-a');
    b = await createTestStore('domains-b');
    await storefront(a.storeId, true);
    const login = await app.inject({
      method: 'POST',
      url: '/api/pos/super/login',
      headers: { 'x-real-ip': IP },
      payload: { password: PASSWORD },
    });
    token = login.json().token;
  }, 120000);

  afterAll(async () => {
    await app?.close();
    await dropTestStore(a?.storeId);
    await dropTestStore(b?.storeId);
    await pool.query(`DELETE FROM pos_super_audit WHERE ip = $1`, [IP]);
    await pool.query(`DELETE FROM pos_super_login_attempts WHERE ip LIKE '10.85.%'`);
    delete process.env.POS_SUPER_PASSWORD;
  });

  it('is the super admin\'s alone', async () => {
    const anon = await app.inject({ method: 'POST', url: `/api/pos/super/stores/${a.storeId}/domains`, payload: { host: hostA } });
    expect(anon.statusCode).toBe(401);
    const owner = await app.inject({
      method: 'POST',
      url: `/api/pos/super/stores/${a.storeId}/domains`,
      headers: auth(a.ownerToken),
      payload: { host: hostA },
    });
    expect(owner.statusCode).toBe(401);
  });

  it('adds a domain as typed, journals it and gives a host to one store only', async () => {
    const added = await call('POST', `/stores/${a.storeId}/domains`, { host: `HTTPS://${hostA.toUpperCase()}/` });
    expect(added.statusCode, added.body).toBe(201);
    expect(added.json().domains).toEqual([expect.objectContaining({ host: hostA, is_primary: false })]);

    const row = (await journal('store.domain_add'))[0];
    expect(row.store_ids.map(Number)).toEqual([a.storeId]);
    expect(JSON.stringify(row.changes)).toContain(`domain:${hostA}`);

    const again = await call('POST', `/stores/${a.storeId}/domains`, { host: hostA });
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toMatch(/уже є в цього магазину/);

    const other = await call('POST', `/stores/${b.storeId}/domains`, { host: hostA });
    expect(other.statusCode).toBe(409);
    expect(other.json().error).toMatch(/уже прив'язано до магазину/);

    const own = await call('POST', `/stores/${a.storeId}/domains`, { host: 'shop.the-live.shop' });
    expect(own.statusCode).toBe(400);
    expect((await call('POST', `/stores/999999999/domains`, { host: `x${run}.example.ua` })).statusCode).toBe(404);
  });

  it('keeps one primary per store and promotes nothing when it goes', async () => {
    const added = await call('POST', `/stores/${a.storeId}/domains`, { host: wwwA, primary: true });
    expect(added.statusCode).toBe(201);
    const list = added.json().domains as Array<{ id: number; host: string; is_primary: boolean }>;
    expect(list.map((d) => [d.host, d.is_primary])).toEqual([
      [wwwA, true],
      [hostA, false],
    ]);
    const apex = list.find((d) => d.host === hostA)!;
    const www = list.find((d) => d.host === wwwA)!;

    const switched = await call('PATCH', `/stores/${a.storeId}/domains/${apex.id}`, { primary: true });
    expect(switched.statusCode).toBe(200);
    expect(switched.json().domains.map((d: { host: string; is_primary: boolean }) => [d.host, d.is_primary])).toEqual([
      [hostA, true],
      [wwwA, false],
    ]);
    expect((await journal('store.domain_primary')).length).toBe(1);

    const bad = await call('PATCH', `/stores/${a.storeId}/domains/${apex.id}`, { primary: 'yes' });
    expect(bad.statusCode).toBe(400);
    const foreign = await call('PATCH', `/stores/${b.storeId}/domains/${apex.id}`, { primary: true });
    expect(foreign.statusCode).toBe(404);

    // The shop's own answer names the primary domain …
    const shop = await app.inject({ method: 'GET', url: `/api/pos/public/shop/${a.slug}` });
    expect(shop.json().domain).toBe(hostA);

    // … and the lookup answers for either host with where the store lives now.
    const byWww = await lookup(`WWW.A${run}.EXAMPLE.UA`);
    expect(byWww.statusCode).toBe(200);
    expect(byWww.json()).toEqual({ code: a.slug, host: wwwA, primary_host: hostA });

    const removed = await call('DELETE', `/stores/${a.storeId}/domains/${apex.id}`);
    expect(removed.statusCode).toBe(200);
    expect(removed.json().domains).toEqual([expect.objectContaining({ id: www.id, is_primary: false })]);
    expect((await lookup(wwwA)).json().primary_host).toBeNull();
    expect((await call('DELETE', `/stores/${a.storeId}/domains/${apex.id}`)).statusCode).toBe(404);
  });

  it('answers a host only while the store\'s storefront is on — the same 404 otherwise', async () => {
    expect((await lookup(wwwA)).statusCode).toBe(200);
    await storefront(a.storeId, false);
    const off = await lookup(wwwA);
    expect(off.statusCode).toBe(404);
    const unknown = await lookup(`nobody${run}.example.ua`);
    expect(unknown.statusCode).toBe(404);
    expect(off.json()).toEqual(unknown.json());
    expect((await lookup('not a host')).statusCode).toBe(404);
    await storefront(a.storeId, true);
  });
});
