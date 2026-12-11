// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Whose data a till holds (track СК, phase СК8, TechDocs/POS_STORE_GROUPS.md).
//
// The desktop till's offline tables — the catalog snapshot, the customers, the
// local receipts, the ПРРО code reserve and the queue of what is not sent yet —
// belong to ONE store. Its queue used to carry no store at all, so a till that
// signed in to another store replayed the first store's sales into the second,
// where the server refused them for good (or worse, filed a customer there).
// Three rules keep the tables one store's:
//   - online, a sign-in to another store is refused while anything of the
//     till's store is still unsent or refused (`switchRefusal`);
//   - without a network, a sign-in to another store is refused at all
//     (`offlineRefusal`): the goods on this till are not that store's;
//   - a sign-in that does move the till starts the new store on empty tables
//     (`adoptStore`).
// Every queued row also says its store (`OutboxRow.storeId`), and the replay
// names it in `X-POS-Store`, so a session of another store is refused by the
// server rather than given the row.

import { db, getMeta, setMeta, type OutboxRow } from './db';
import { clearLease } from './lease';
import { modulePendingCounts } from './moduleHooks';
import { useOfflineStatus } from './status';

export interface TillStore {
  /** The store whose goods, receipts and queue this till holds; null on a till that has none yet. */
  id: number | null;
  /** Its name as the till last saw it, for the sentences below. */
  name: string | null;
  /** Rows still to send: the shell's queue and every module's own. */
  unsent: number;
  /** Receipts the server refused for good: the cashier removes them in «Чеки». Refused customers are not counted. */
  rejected: number;
}

/**
 * The store of a queued row: its own stamp, else (a row an older build queued)
 * the store the till's snapshot is.
 */
export function rowStore(row: Pick<OutboxRow, 'storeId'>, snapshotStore: number | null): number | null {
  return typeof row.storeId === 'number' ? row.storeId : snapshotStore;
}

export async function tillStore(): Promise<TillStore> {
  const [rows, snapshotStore, modules] = await Promise.all([
    db.outbox.toArray(),
    getMeta<number>('storeId'),
    modulePendingCounts(),
  ]);
  const snapshot = typeof snapshotStore === 'number' ? snapshotStore : null;
  // A queued row knows its store for certain; the snapshot is only what the
  // till fetched last.
  const stamped = rows.find((row) => typeof row.storeId === 'number')?.storeId ?? null;
  const id = stamped ?? snapshot;
  const unsent =
    rows.filter((row) => row.status !== 'dead').length +
    Object.values(modules).reduce((sum, n) => sum + n, 0);
  // Only a receipt can be removed by the cashier («Чеки»). A customer the
  // server refused has no such button: it must not hold the till in its store
  // for ever, and `adoptStore` drops it with the store's other customers.
  const rejected = rows.filter((row) => row.status === 'dead' && row.type === 'sale').length;
  const name =
    id === null ? null : ((await db.staffUnlock.filter((row) => row.storeId === id).first())?.storeName ?? null);
  return { id, name, unsent, rejected };
}

function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

// The store in the sentences below; a till that never saw its name says
// «попередній магазин» rather than an empty pair of quotes.
const ofStore = (till: TillStore) => (till.name ? `магазину «${till.name}»` : 'попереднього магазину');
const intoStore = (till: TillStore) => (till.name ? `у «${till.name}»` : 'у попередній магазин');
const withStore = (till: TillStore) => (till.name ? `з магазином «${till.name}»` : 'з попереднім магазином');

/**
 * Why an online sign-in to `target` must wait, or null when it may go.
 *
 * Refused while anything of the till's store is unsent — it would be replayed
 * into the other store — or refused by the server: those receipts are only on
 * this till, and moving it would leave them with nobody to see them.
 */
export function switchRefusal(till: TillStore, target: number): string | null {
  if (till.id === null || till.id === target) return null;
  if (till.unsent > 0) {
    const n = till.unsent;
    return (
      `На цій касі ще не надіслано ${n} ${plural(n, 'запис', 'записи', 'записів')} ${ofStore(till)}. ` +
      `Увійдіть ${intoStore(till)} з інтернетом і дочекайтеся, поки каса їх надішле, — тоді можна входити в інший магазин.`
    );
  }
  if (till.rejected > 0) {
    const n = till.rejected;
    return (
      `На цій касі ${n} ${plural(n, 'чек', 'чеки', 'чеків')} ${ofStore(till)}, ` +
      `${n === 1 ? 'якого' : 'яких'} сервер не прийняв. Увійдіть ${intoStore(till)} і приберіть ` +
      `${n === 1 ? 'його' : 'їх'} у «Чеки» («Видалити з черги») — тоді можна входити в інший магазин.`
    );
  }
  return null;
}

/**
 * Why a sign-in to `target` without a network is refused, or null.
 *
 * Without a network the till can only work from what it holds, and what it
 * holds is its own store's goods and receipts: another store's session would
 * sell them under the wrong name, and the replay would file them there.
 */
export function offlineRefusal(till: TillStore, target: number): string | null {
  if (till.id === null || till.id === target) return null;
  return (
    `Без інтернету ця каса працює лише ${withStore(till)}: на ній його товари й чеки. ` +
    `Увійдіть ${intoStore(till)} або дочекайтеся інтернету.`
  );
}

/**
 * The sync pass met a session of another store than the row's (409
 * `store_switched`): the row waits, and the cashier is told whose it is.
 */
export function queueOfOtherStore(till: TillStore): string {
  return `Черга цієї каси — ${ofStore(till)}. Щоб надіслати її, увійдіть ${intoStore(till)}.`;
}

/**
 * The till now works for `storeId`. When it held another store's tables, they
 * are emptied — the next snapshot fills them with this store's — and the
 * other store's ПРРО code reserve is dropped: those codes are that register's.
 * Called only after `switchRefusal` let the sign-in through, so nothing unsent
 * is lost; the sign-in rows of the other store stay, for the day it comes back.
 */
export async function adoptStore(storeId: number): Promise<void> {
  const current = await getMeta<number>('storeId');
  if (current === storeId) return;
  if (typeof current === 'number') {
    await db.transaction('rw', [db.catalog, db.customers, db.sales, db.meta, db.outbox], async () => {
      await db.catalog.clear();
      await db.customers.clear();
      // What is left of the old store's queue here is only customers the
      // server refused for good (`switchRefusal` let nothing else through):
      // they go with that store's customers, or this store's session would
      // carry them as its own for ever.
      await db.outbox.filter((row) => row.status === 'dead' && row.type === 'customer').delete();
      await db.sales.clear();
      await db.meta.delete('tagsTree');
      await db.meta.delete('lastSyncAt');
      await setMeta('storeId', storeId);
    });
    await clearLease();
    await useOfflineStatus.getState().refreshPending();
    return;
  }
  await setMeta('storeId', storeId);
}
