// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db.js';
import { createStaff, createSupportSession } from '../pos/auth.service.js';
import { localDateString } from '../pos/core/localDate.js';
import { superKeyId } from '../pos/core/superAuth.js';
import { publicStorefront } from '../pos/online-store/storefront-content.js';
import {
  auth, buildPosTestApp, createTestStore, dropTestStore, hasDb, issueToken, reapplyMigration, seedProduct, type TestStore,
} from './helpers/pos-fixtures.js';

const route = '/api/pos/online-store/storefront';
const settings = '/api/pos/online-store/settings';
const empty = { version: 0, timezone: 'Europe/Kyiv', storefront: {} };
// Days on the shop's own calendar, counted from its today (never «24 hours ago»).
function kyivDay(offset: number): string {
  const day = new Date(localDateString('Europe/Kyiv') + 'T00:00:00Z');
  day.setUTCDate(day.getUTCDate() + offset);
  return day.toISOString().slice(0, 10);
}
const live = {
  primary: '@Main', backups: ['@Second', 'Third'], selected: 'SECOND',
  weekly: [{ day: 7, time: '23:59' }, { day: 1, time: '00:00' }], cancelled_on: kyivDay(1),
};

describe('buyer projection', () => {
  it('ignores damaged sections and never forwards arbitrary keys or a raw selection', () => {
    expect(publicStorefront({
      hero: { title: 'hidden', extra: true }, unknown: 'private', announcement: 'hello',
      dispatch_days: [8], live: { selected: 'invalid' },
    }, 'profile', 'UTC')).toEqual({ announcement: 'hello', timezone: 'UTC' });
    expect(publicStorefront(null, 'profile', 'UTC')).toBeUndefined();
    expect(publicStorefront({ live: { backups: ['a'] } }, null, 'UTC')?.live)
      .toEqual({ room: null, alternatives: ['a'] });
    expect(publicStorefront({ live: { backups: ['a', 'b'], selected: 'b' } }, 'A', 'UTC')?.live)
      .toEqual({ room: 'b', alternatives: ['A'] });
  });

  it('expires a cancellation at shop midnight without losing the rest of the week', () => {
    const now = new Date('2026-07-01T21:10:00Z');
    const cancelled_on = '2026-07-01';
    const raw = { live: { cancelled_on } };
    expect(publicStorefront(raw, null, 'UTC', now)?.live?.cancelled_on).toBe(cancelled_on);
    expect(publicStorefront(raw, null, 'Europe/Kyiv', now)).toBeUndefined();
    expect(publicStorefront(raw, null, 'invalid', now)).toBeUndefined();
    const weekly = [{ day: 1, time: '09:00' }];
    expect(publicStorefront({ live: { cancelled_on, weekly } }, 'main', 'Europe/Kyiv', now)?.live)
      .toEqual({ room: 'main', alternatives: [], weekly });
  });
});

describe.skipIf(!hasDb)('owner storefront content', () => {
  let app: FastifyInstance;
  let shop: TestStore;
  let other: TestStore;
  const get = (token = shop.ownerToken, url = route) => app.inject({ method: 'GET', url, headers: auth(token) });
  const send = (payload: object, token = shop.ownerToken, url = route) =>
    app.inject({ method: 'PATCH', url, headers: auth(token), payload });
  const save = (changes: object, version = 0) => send({ version, changes });
  const info = (path = '') => app.inject({ method: 'GET', url: '/api/pos/public/shop/' + shop.slug + path });
  const connect = (store: TestStore, on: boolean) => pool.query(
    'UPDATE pos_stores SET module_remotes=$2 WHERE id=$1',
    [store.storeId, on ? {
      'online-store': {
        url: 'https://cdn.example.com/online-store/remote-entry.js',
        title: 'Інтернет-магазин', routePath: '/admin/online-store',
        nav: [{ label: 'Інтернет-магазин', location: 'admin-sidebar', order: 44 }],
      },
    } : {}]
  );
  const row = async () => (await pool.query('SELECT * FROM pos_online_store WHERE store_id=$1', [shop.storeId])).rows[0];

  beforeAll(async () => {
    app = await buildPosTestApp();
    shop = await createTestStore('content');
    other = await createTestStore('content_other');
    await connect(other, true);
  });
  beforeEach(async () => {
    await pool.query('DELETE FROM pos_online_store WHERE store_id=$1', [shop.storeId]);
    await connect(shop, true);
  });
  afterAll(async () => {
    await app?.close();
    await dropTestStore(shop?.storeId);
    await dropTestStore(other?.storeId);
  });

  it('reads without creating, rolls back a refused first write and keeps an unpublished shop off', async () => {
    expect((await get()).json()).toEqual(empty);
    expect((await get(shop.ownerToken, settings)).json().storefront_supported).toBe(true);
    expect(await row()).toBeUndefined();
    const stale = await save({ about: 'A' }, 3);
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ code: 'storefront_changed', current: empty });
    expect(await row()).toBeUndefined();
    expect((await save({ about: 'A' })).statusCode).toBe(200);
    expect((await row()).enabled).toBe(false);
    expect((await info()).statusCode).toBe(404);
    expect((await get(other.ownerToken)).json()).toEqual(empty);
    await reapplyMigration('155_pos_storefront_content.sql');
    await connect(shop, false);
    expect((await get()).statusCode).toBe(404);
    expect((await save({ about: 'B' }, 1)).statusCode).toBe(404);
    await connect(shop, true);
    expect((await get()).json()).toEqual({ ...empty, version: 1, storefront: { about: 'A' } });
  });

  it('rejects missing credentials, seller and marketer, and lets support only read', async () => {
    expect((await app.inject({ method: 'GET', url: route })).statusCode).toBe(401);
    await pool.query("UPDATE pos_stores SET vertical='cafe' WHERE id=$1", [other.storeId]);
    const staff = await createStaff(other.storeId, { displayName: 'Оля', pin: '135790', role: 'marketer' });
    const payload = { version: 0, changes: { about: 'A' } };
    for (const token of [shop.sellerToken, await issueToken(other.storeId, staff.id)]) {
      expect((await get(token)).statusCode).toBe(403);
      expect((await send(payload, token)).statusCode).toBe(403);
    }
    vi.stubEnv('POS_SUPER_PASSWORD', 'test-only-content-visit');
    try {
      const visit = await createSupportSession(shop.storeId, shop.ownerId, {
        reason: 'content test', login: shop.ownerLogin, ip: null, session: null, superExpiresAt: null, superKeyId: superKeyId()!,
      });
      expect((await get(visit.auth.token)).statusCode).toBe(200);
      expect((await send(payload, visit.auth.token)).statusCode).toBe(403);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(await row()).toBeUndefined();
  });

  it('normalizes sections, replaces whole objects and clears without changing legacy fields', async () => {
    const old = { enabled: true, title: 'Shop', texts: { delivery: 'Доставка' }, payment_methods: ['cod_np'] };
    expect((await send(old, shop.ownerToken, settings)).statusCode).toBe(200);
    await pool.query("UPDATE pos_stores SET public_tiktok='profile' WHERE id=$1", [shop.storeId]);
    const profile = () => get(shop.ownerToken, '/api/pos/store/profile');
    const before = await profile();
    expect(before.statusCode).toBe(200);
    const original = (await info()).json();
    expect(original).not.toHaveProperty('storefront');
    const changes = {
      hero: { title: ' Title ', intro: ' Intro ' }, about: ' a\r\n\r\nb ', announcement: ' New ', live,
      dispatch_days: [7, 4, 2],
    };
    const first = await save(changes);
    expect(first.statusCode, first.body).toBe(200);
    const content = {
      hero: { title: 'Title', intro: 'Intro' }, about: 'a\n\nb', announcement: 'New', dispatch_days: [2, 4, 7],
      live: { ...live, primary: 'Main', backups: ['Second', 'Third'], selected: 'Second', weekly: [...live.weekly].reverse() },
    };
    expect(first.json()).toEqual({ ...empty, version: 1, storefront: content });
    expect((await get()).json()).toEqual(first.json());
    const stored = await row();
    expect((await save(changes)).json()).toEqual(first.json());
    expect(await row()).toEqual(stored);
    expect((await profile()).json()).toEqual(before.json());
    expect((await get(shop.ownerToken, settings)).json()).not.toHaveProperty('storefront');
    expect((await info()).json()).toEqual({
      ...original,
      storefront: {
        ...content, timezone: 'Europe/Kyiv',
        live: { room: 'Second', alternatives: ['Main', 'Third'], weekly: content.live.weekly, cancelled_on: live.cancelled_on },
      },
    });
    const product = await seedProduct(shop.storeId, { name: 'Test', priceCents: 200, quantity: 1 });
    for (const path of ['/catalog', '/products/' + product.productId]) {
      const response = await info(path);
      expect(response.statusCode).toBe(200);
      expect(response.body).not.toContain('"storefront"');
    }
    const update = await save({ hero: { title: 'Next' }, live: { weekly: live.weekly }, announcement: '  ' }, 1);
    expect(update.json().storefront).toEqual({
      hero: { title: 'Next' }, live: { weekly: content.live.weekly }, about: content.about, dispatch_days: [2, 4, 7],
    });
    expect((await info()).json().storefront.live.room).toBe('profile');
    const reset = await save({ about: null, dispatch_days: [], hero: null, live: null }, 2);
    expect(reset.json()).toEqual({ ...empty, version: 3 });
    expect((await info()).json()).toEqual(original);
    expect((await get(shop.ownerToken, settings)).json()).toMatchObject(old);
  });

  it('clears a damaged section once, even when it is absent from the owner view', async () => {
    const stored = { hero: { title: 'Old', extra: true }, about: 'Keep', future: { enabled: true } };
    await pool.query(
      'INSERT INTO pos_online_store (store_id, storefront, storefront_version) VALUES ($1, $2, 4)',
      [shop.storeId, stored]
    );
    const current = { ...empty, version: 4, storefront: { about: 'Keep' } };
    expect((await get()).json()).toEqual(current);
    const clear = { hero: null };
    expect((await save(clear, 3)).statusCode).toBe(409);
    expect((await row()).storefront).toEqual(stored);

    const cleared = await save(clear, 4);
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json()).toEqual({ ...current, version: 5 });
    const after = await row();
    expect(after.storefront).toEqual({ about: 'Keep', future: stored.future });
    expect((await save(clear, 4)).json()).toEqual(cleared.json());
    expect(await row()).toEqual(after);
  });

  it('serializes racing first writes and returns the winning snapshot for review', async () => {
    const responses = await Promise.all([save({ about: 'A' }), save({ announcement: 'B' })]);
    expect(responses.map(r => r.statusCode).sort()).toEqual([200, 409]);
    const winner = responses.find(r => r.statusCode === 200)!.json();
    expect(responses.find(r => r.statusCode === 409)!.json().current).toEqual(winner);
    expect((await get()).json()).toEqual(winner);
    expect(winner.version).toBe(1);
  });

  it('protects existing content across tabs and accepts a lost acknowledgement', async () => {
    expect((await save({ about: 'Original' })).statusCode).toBe(200);
    const edits = [{ announcement: 'A' }, { announcement: 'B' }];
    const results = await Promise.all(edits.map(edit => save(edit, 1)));
    expect(results.map(r => r.statusCode).sort()).toEqual([200, 409]);
    const index = results.findIndex(r => r.statusCode === 200);
    const current = results[index].json();
    expect(current).toEqual({ ...empty, version: 2, storefront: { about: 'Original', ...edits[index] } });
    expect(results[1 - index].json().current).toEqual(current);
    expect((await save(edits[index], 1)).json()).toEqual(current);
    expect((await get()).json()).toEqual(current);
  });

  it.each(['settings first', 'content first', 'concurrent'])('preserves both writers on first insert (%s)', async order => {
    const old = () => send({ texts: { returns: 'Повернення' } }, shop.ownerToken, settings);
    const content = () => save({ about: 'Про нас' });
    const results = order === 'concurrent' ? await Promise.all([content(), old()])
      : order === 'settings first' ? [await old(), await content()] : [await content(), await old()];
    expect(results.map(r => r.statusCode)).toEqual([200, 200]);
    expect(await row()).toMatchObject({ enabled: false, texts: { returns: 'Повернення' }, storefront: { about: 'Про нас' } });
  });

  it('validates types, nested keys, boundaries and body size without partial writes', async () => {
    const bad = [
      { hero: [] }, { hero: { title: ' ' } }, { hero: { title: 'a'.repeat(81) } },
      { hero: { title: 'ok', intro: 'x'.repeat(221) } }, { hero: { title: 'ok', url: '/x' } },
      { announcement: 'a\nb' }, { announcement: 'a'.repeat(161) }, { about: 'x'.repeat(2001) },
      { about: '\0' }, { about: 42 }, { dispatch_days: [0] }, { dispatch_days: [1, 1] }, { dispatch_days: ['1'] },
      { live: { primary: 'https://tiktok.com/@shop' } }, { live: { primary: 'a b' } },
      { live: { primary: 'x'.repeat(25) } }, { live: { backups: ['a', 'b', 'c'] } },
      { live: { primary: 'A', backups: ['@a'] } }, { live: { selected: 'b', backups: ['a'] } },
      { live: { weekly: [{ day: 2, time: '24:00' }] } }, { live: { weekly: [{ day: 1, time: '1:15' }] } },
      { live: { weekly: [{ day: 1, time: '01:15', url: 'url' }] } }, { live: { weekly: [live.weekly[0], live.weekly[0]] } },
      { live: { cancelled_on: '2026-02-29' } }, { live: { url: 'x' } }, { timezone: 'UTC' }, { store_id: other.storeId },
      { live: { cancelled_on: kyivDay(2) } }, { live: { cancelled_on: '2096-02-29' } },
      { announcement: 'а\u202Eб' }, { hero: { title: 'а\u2066б' } }, { about: 'а\u000bб' }, { about: 'а\u0085б' },
      { announcement: 'а\u001fб' }, { about: 'а\u007fб' },
    ];
    for (const body of [
      {}, { changes: {}, version: 0 }, { version: -1, changes: { about: 'a' } },
      { version: 0, changes: { about: 'a' }, store_id: other.storeId },
      ...bad.map(changes => ({ version: 0, changes })),
    ]) {
      const res = await send(body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.json().field).toBeTruthy();
    }
    expect((await save({ about: 'a'.repeat(32768) })).statusCode).toBe(413);
    expect(await row()).toBeUndefined();
    const valid = await save({
      hero: { title: '🧵'.repeat(80), intro: 'a'.repeat(220) }, announcement: 'x'.repeat(160), about: 'a'.repeat(2000),
      dispatch_days: [7, 6, 5, 4, 3, 2, 1], live: { primary: 'a'.repeat(24), cancelled_on: '2020-02-29' },
    });
    expect(valid.statusCode).toBe(200);
    expect((await save({ announcement: null }, 1)).statusCode).toBe(200);
    // A tab and a line break are text: the about block keeps them.
    expect((await save({ about: 'Склад:\tбавовна\nДогляд' }, 2)).statusCode).toBe(200);
  });
});
