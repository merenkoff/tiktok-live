// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Whose data a till holds, and when it may move to another store (СК8,
// TechDocs/POS_STORE_GROUPS.md): the words a cashier reads at the sign-in form
// and the emptying of the old store's tables when the move is allowed.

import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, getMeta, setMeta, type OutboxRow, type StaffUnlockRow } from './db';
import { loadLease } from './lease';
import { registerOfflineModule, resetOfflineModulesForTests } from './moduleHooks';
import { adoptStore, offlineRefusal, rowStore, switchRefusal, tillStore, type TillStore } from './tillStore';

const PARK: TillStore = { id: 7, name: 'Парк', unsent: 0, rejected: 0 };

function queued(over: Partial<OutboxRow> = {}): OutboxRow {
  return {
    id: crypto.randomUUID(),
    type: 'sale',
    clientUuid: crypto.randomUUID(),
    status: 'pending',
    attempts: 0,
    createdAt: Date.now(),
    payload: { client_uuid: 'u', items: [], payments: [], customer_id: null, customer_client_uuid: null },
    ...over,
  };
}

function unlockRow(storeId: number, storeName: string, slug: string): StaffUnlockRow {
  return {
    id: `${slug}:1`,
    storeSlug: slug,
    storeId,
    storeName,
    storeCurrency: 'UAH',
    staffId: 1,
    displayName: 'Оля',
    role: 'owner',
    kind: 'password',
    loginHint: 'owner@park.shop',
    saltB64: '',
    hashB64: '',
    iterations: 1,
    updatedAt: 0,
  };
}

describe('switchRefusal — an online sign-in to another store', () => {
  it('lets the same store, a till with nothing yet, and an empty till through', () => {
    expect(switchRefusal({ ...PARK, unsent: 3 }, 7)).toBeNull();
    expect(switchRefusal({ id: null, name: null, unsent: 3, rejected: 1 }, 9)).toBeNull();
    expect(switchRefusal(PARK, 9)).toBeNull();
  });

  it('waits while anything is unsent, and says whose and what to do', () => {
    expect(switchRefusal({ ...PARK, unsent: 1 }, 9)).toBe(
      'На цій касі ще не надіслано 1 запис магазину «Парк». Увійдіть у «Парк» з інтернетом і дочекайтеся, поки каса їх надішле, — тоді можна входити в інший магазин.'
    );
    expect(switchRefusal({ ...PARK, unsent: 3 }, 9)).toContain('3 записи магазину «Парк»');
    expect(switchRefusal({ ...PARK, unsent: 12 }, 9)).toContain('12 записів');
  });

  it('waits while a refused receipt is still only on this till', () => {
    expect(switchRefusal({ ...PARK, rejected: 1 }, 9)).toBe(
      'На цій касі 1 чек магазину «Парк», якого сервер не прийняв. Увійдіть у «Парк» і приберіть його у «Чеки» («Видалити з черги») — тоді можна входити в інший магазин.'
    );
    expect(switchRefusal({ ...PARK, rejected: 2 }, 9)).toContain('2 чеки магазину «Парк», яких');
  });

  it('names no store it does not know', () => {
    const nameless: TillStore = { id: 7, name: null, unsent: 2, rejected: 0 };
    expect(switchRefusal(nameless, 9)).toBe(
      'На цій касі ще не надіслано 2 записи попереднього магазину. Увійдіть у попередній магазин з інтернетом і дочекайтеся, поки каса їх надішле, — тоді можна входити в інший магазин.'
    );
    expect(offlineRefusal(nameless, 9)).toBe(
      'Без інтернету ця каса працює лише з попереднім магазином: на ній його товари й чеки. Увійдіть у попередній магазин або дочекайтеся інтернету.'
    );
  });
});

describe('offlineRefusal — a sign-in to another store without a network', () => {
  it('refuses another store whatever the queue holds', () => {
    expect(offlineRefusal(PARK, 7)).toBeNull();
    expect(offlineRefusal({ id: null, name: null, unsent: 0, rejected: 0 }, 9)).toBeNull();
    expect(offlineRefusal(PARK, 9)).toBe(
      'Без інтернету ця каса працює лише з магазином «Парк»: на ній його товари й чеки. Увійдіть у «Парк» або дочекайтеся інтернету.'
    );
  });
});

describe('tillStore — read from the till’s own tables', () => {
  beforeEach(async () => {
    await Promise.all([db.outbox.clear(), db.meta.clear(), db.staffUnlock.clear()]);
    resetOfflineModulesForTests();
  });

  it('is the snapshot’s store, with its name from the sign-in rows', async () => {
    await setMeta('storeId', 7);
    await db.staffUnlock.put(unlockRow(7, 'Парк', 'park'));
    expect(await tillStore()).toEqual({ id: 7, name: 'Парк', unsent: 0, rejected: 0 });
  });

  it('is the queued rows’ store when they say one — the snapshot is only what was fetched last', async () => {
    await setMeta('storeId', 9);
    await db.outbox.bulkPut([queued({ storeId: 7 }), queued({ status: 'error', storeId: 7 }), queued({ status: 'dead', storeId: 7 })]);
    expect(await tillStore()).toMatchObject({ id: 7, unsent: 2, rejected: 1 });
  });

  it('does not count a customer the server refused: no screen removes one, so it must not hold the till', async () => {
    await setMeta('storeId', 7);
    await db.outbox.bulkPut([
      queued({ type: 'customer', status: 'dead', storeId: 7 }),
      queued({ type: 'customer', status: 'error', storeId: 7 }),
    ]);
    const till = await tillStore();
    expect(till).toMatchObject({ id: 7, unsent: 1, rejected: 0 });
    await db.outbox.clear();
    await db.outbox.put(queued({ type: 'customer', status: 'dead', storeId: 7 }));
    expect(switchRefusal(await tillStore(), 9)).toBeNull();
  });

  it('counts every module’s own queue as unsent', async () => {
    await setMeta('storeId', 7);
    registerOfflineModule('debts', { pendingCount: async () => 2, sync: async () => undefined });
    expect((await tillStore()).unsent).toBe(2);
  });

  it('reads a row an older build queued as the snapshot’s store', () => {
    expect(rowStore({}, 7)).toBe(7);
    expect(rowStore({ storeId: 9 }, 7)).toBe(9);
  });
});

describe('adoptStore — the till moves to another store', () => {
  beforeEach(async () => {
    await Promise.all([db.catalog.clear(), db.customers.clear(), db.sales.clear(), db.meta.clear()]);
    await setMeta('storeId', 7);
    await setMeta('tagsTree', [{ id: 1 }]);
    await setMeta('lastSyncAt', 1);
    await db.catalog.put({ variant_id: 1, product_id: 1 } as never);
    await db.customers.put({ id: 5, name: 'Іра', phone: '380' } as never);
    await db.sales.put({ client_uuid: 'u', server_id: 1, receipt_number: 'R-1', status: 'completed' } as never);
    await setMeta('fiscalLease', { codes: ['A1'], spent: [] });
  });

  it('empties the old store’s goods, customers, receipts and ПРРО codes', async () => {
    await adoptStore(9);
    expect(await getMeta('storeId')).toBe(9);
    expect(await db.catalog.count()).toBe(0);
    expect(await db.customers.count()).toBe(0);
    expect(await db.sales.count()).toBe(0);
    expect(await getMeta('tagsTree')).toBeUndefined();
    expect(await getMeta('lastSyncAt')).toBeUndefined();
    expect((await loadLease()).codes).toEqual([]);
  });

  it('drops the old store’s refused customers from the queue, and nothing else', async () => {
    await db.outbox.clear();
    const refused = queued({ type: 'customer', status: 'dead', storeId: 7 });
    await db.outbox.put(refused);
    await adoptStore(7);
    expect(await db.outbox.count()).toBe(1);
    await adoptStore(9);
    expect(await db.outbox.count()).toBe(0);
  });

  it('keeps everything when it is the same store', async () => {
    await adoptStore(7);
    expect(await db.catalog.count()).toBe(1);
    expect(await db.sales.count()).toBe(1);
  });

  it('only marks the store on a till that held none', async () => {
    await db.meta.delete('storeId');
    await adoptStore(9);
    expect(await getMeta('storeId')).toBe(9);
    expect(await db.catalog.count()).toBe(1);
  });
});
