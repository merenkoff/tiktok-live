// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// A snapshot belongs to the store it was fetched for (СК8,
// TechDocs/POS_STORE_GROUPS.md). One fetch runs at a time, so a sign-in to
// another store that lands mid-fetch gets the SAME promise back: the old
// store's goods must not be filed, and the new store must not be left with the
// tables `adoptStore` has just emptied.

import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeCatalogItem } from '../test/utils';

let store: number | null = 7;
const getCatalog = vi.fn();

vi.mock('./photos', () => ({
  cacheCatalogImages: vi.fn(),
  cacheQrImage: vi.fn(),
  withCachedImages: vi.fn((rows: unknown) => rows),
}));
vi.mock('./status', () => ({
  useOfflineStatus: { getState: () => ({ refreshPending: vi.fn(async () => undefined) }) },
}));
vi.mock('./lease', () => ({ takeStamp: vi.fn() }));
vi.mock('../services/api', () => ({
  api: {
    loadAuth: vi.fn(() => (store === null ? null : { store: { id: store } })),
    hasLiveJwt: vi.fn(() => true),
    getCatalog: (...args: unknown[]) => getCatalog(...args),
    getTags: vi.fn(async () => []),
    listCustomers: vi.fn(async () => []),
  },
  isNetworkError: vi.fn(() => false),
}));

const { db, getMeta } = await import('./db');
const { refreshSnapshot } = await import('./repository');

const goodsOf = (storeId: number) => [makeCatalogItem({ variant_id: storeId * 10, product_id: storeId })];

describe('refreshSnapshot — whose store the snapshot is (СК8)', () => {
  beforeEach(async () => {
    await Promise.all([db.catalog.clear(), db.customers.clear(), db.meta.clear()]);
    getCatalog.mockReset();
    store = 7;
  });

  it('fetches again for the store the till moved to while the fetch was in flight', async () => {
    let release: (rows: unknown[]) => void = () => undefined;
    getCatalog
      .mockImplementationOnce(() => new Promise((resolve) => (release = resolve)))
      .mockImplementationOnce(async () => goodsOf(9));
    const first = refreshSnapshot();
    // The sign-in to store 9 asks for its snapshot and gets the same promise.
    store = 9;
    const second = refreshSnapshot();
    release(goodsOf(7));
    await Promise.all([first, second]);
    expect(getCatalog).toHaveBeenCalledTimes(2);
    expect((await db.catalog.toArray()).map((row) => row.variant_id)).toEqual([90]);
    expect(await getMeta('storeId')).toBe(9);
  });

  it('files nothing when the till signed out meanwhile', async () => {
    let release: (rows: unknown[]) => void = () => undefined;
    getCatalog.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    const pending = refreshSnapshot();
    store = null;
    release(goodsOf(7));
    await pending;
    expect(getCatalog).toHaveBeenCalledTimes(1);
    expect(await db.catalog.count()).toBe(0);
    expect(await getMeta('storeId')).toBeUndefined();
  });
});
