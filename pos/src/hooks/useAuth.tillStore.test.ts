// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The desktop till holds one store's queue (СК8, TechDocs/POS_STORE_GROUPS.md):
// the owner who signs it in to another store with sales still unsent is refused
// in words, and nothing of the other store is kept; with nothing unsent the
// till moves and starts the new store on empty tables.

import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { server } from '../test/msw/server';
import { makeAuthResponse } from '../test/utils';
import { posApiBase } from '../lib/urls';
import { db, setMeta } from '../offline/db';

vi.mock('../offline/enabled', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../offline/enabled')>()),
  isOfflineReadsEnabled: () => true,
  isOfflinePosEnabled: () => true,
}));

// The background snapshot and sync pass reach for the network; not this file's subject.
vi.mock('../offline', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../offline')>()),
  refreshSnapshot: vi.fn().mockResolvedValue(undefined),
  runSync: vi.fn().mockResolvedValue(undefined),
  cacheQrImage: vi.fn().mockResolvedValue(undefined),
}));

const url = (path: string) => `${posApiBase()}${path}`;

function kitchenLogin() {
  return makeAuthResponse({
    token: 'jwt-kitchen',
    staff: { id: 90, display_name: 'Оля', role: 'owner' },
    store: { id: 9, slug: 'kitchen', name: 'Кухня' },
  });
}

async function tillOfPark(unsent: boolean) {
  await setMeta('storeId', 7);
  await db.staffUnlock.put({
    id: 'park:70',
    storeSlug: 'park',
    storeId: 7,
    storeName: 'Парк',
    storeCurrency: 'UAH',
    staffId: 70,
    displayName: 'Оля',
    role: 'owner',
    kind: 'password',
    loginHint: 'owner@park.shop',
    saltB64: '',
    hashB64: '',
    iterations: 1,
    updatedAt: 0,
  });
  await db.catalog.put({ variant_id: 1, product_id: 1, name: 'Капучино' } as never);
  if (unsent) {
    await db.outbox.put({
      id: 'row-1',
      type: 'sale',
      clientUuid: 'u-1',
      status: 'pending',
      attempts: 0,
      createdAt: Date.now(),
      storeId: 7,
      payload: { client_uuid: 'u-1', items: [], payments: [], customer_id: null, customer_client_uuid: null },
    });
  }
}

describe('useAuth — the desktop till signed in to another store (СК8)', () => {
  const closed: Array<string | null> = [];

  beforeEach(async () => {
    closed.length = 0;
    await Promise.all([db.outbox.clear(), db.meta.clear(), db.staffUnlock.clear(), db.catalog.clear()]);
    localStorage.clear();
    server.use(
      http.post(url('/auth/owner/login'), () => HttpResponse.json(kitchenLogin())),
      http.post(url('/auth/logout'), ({ request }) => {
        closed.push(request.headers.get('Authorization'));
        return HttpResponse.json({ ok: true });
      })
    );
  });

  afterEach(() => vi.resetModules());

  it('is refused while the till’s own store has a sale unsent, and keeps nothing of the other store', async () => {
    await tillOfPark(true);
    vi.resetModules();
    const { useAuthStore } = await import('./useAuth');

    await expect(useAuthStore.getState().loginOwner('owner@park.shop', 'pass', 'kitchen')).rejects.toMatchObject({
      name: 'TillStoreError',
      message:
        'На цій касі ще не надіслано 1 запис магазину «Парк». Увійдіть у «Парк» з інтернетом і дочекайтеся, поки каса їх надішле, — тоді можна входити в інший магазин.',
    });

    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(localStorage.getItem('pos_auth')).toBeNull();
    expect(closed).toEqual(['Bearer jwt-kitchen']);
    // The queue and the goods are the park's, untouched.
    expect(await db.outbox.count()).toBe(1);
    expect(await db.catalog.count()).toBe(1);
    expect(await db.staffUnlock.where('storeSlug').equals('kitchen').count()).toBe(0);
  });

  it('moves with nothing unsent, and starts the new store on empty tables', async () => {
    await tillOfPark(false);
    vi.resetModules();
    const { useAuthStore } = await import('./useAuth');

    await useAuthStore.getState().loginOwner('owner@park.shop', 'pass', 'kitchen');

    expect(useAuthStore.getState().auth?.store.id).toBe(9);
    expect(closed).toEqual([]);
    expect((await db.meta.get('storeId'))?.value).toBe(9);
    expect(await db.catalog.count()).toBe(0);
  });

  it('signs in to its own store with the queue still unsent', async () => {
    await tillOfPark(true);
    server.use(
      http.post(url('/auth/owner/login'), () =>
        HttpResponse.json(
          makeAuthResponse({ token: 'jwt-park', staff: { id: 70, display_name: 'Оля', role: 'owner' }, store: { id: 7, slug: 'park', name: 'Парк' } })
        )
      )
    );
    vi.resetModules();
    const { useAuthStore } = await import('./useAuth');

    await useAuthStore.getState().loginOwner('owner@park.shop', 'pass', 'park');

    expect(useAuthStore.getState().auth?.store.id).toBe(7);
    expect(await db.outbox.count()).toBe(1);
    expect(await db.catalog.count()).toBe(1);
  });
});
