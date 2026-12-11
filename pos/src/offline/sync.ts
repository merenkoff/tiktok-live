// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { api, isNetworkError, isStoreSwitched, isUnauthorized, type StoreScoped } from '../services/api';
import {
  classifySyncError,
  isDue,
  nextRowState,
  type SyncVerdict,
} from './outboxPolicy';

/** A sale whose customer has not reached the server yet. Not the sale's fault. */
class CustomerNotSyncedError extends Error {
  constructor() {
    super('Customer not synced yet');
    this.name = 'CustomerNotSyncedError';
  }
}
import {
  db,
  getDeviceId,
  getMeta,
  type OutboxCustomerPayload,
  type OutboxSalePayload,
  type OutboxRow,
} from './db';
import { isOfflinePosEnabled, isOfflineReadsEnabled } from './enabled';
import {
  putLocalSale,
  refreshSalesCache,
  refreshSnapshot,
  replaceLocalCustomer,
} from './repository';
import { refreshLease } from './lease';
import { syncPrinterProfiles } from './printerProfilesSync';
import { useOfflineStatus } from './status';
import { syncOfflineModules } from './moduleHooks';
import { queueOfOtherStore, rowStore, tillStore } from './tillStore';

let started = false;
let running = false;

/**
 * Record an attempt against a row.
 *
 * The verdict decides whether the row stays retryable or goes terminal; either
 * way `lastAttemptAt` is stamped, which is what makes the backoff actually
 * back off (it used to be measured from `createdAt`, so any row older than the
 * 60s ceiling was retried on every single tick, forever).
 */
async function markAttempt(row: OutboxRow, verdict: SyncVerdict): Promise<void> {
  await db.outbox.update(row.id, nextRowState(row, verdict));
}

/**
 * The store the row is replayed for (СК8): the server refuses it with 409
 * `store_switched` when the session is another store's, and the row waits.
 */
async function storeOf(row: OutboxRow): Promise<StoreScoped> {
  const snapshot = await getMeta<number>('storeId');
  return { store: rowStore(row, typeof snapshot === 'number' ? snapshot : null) };
}

/** The drain stops — this session cannot send the queue — and says whose it is. */
async function stopForOtherStore(): Promise<void> {
  useOfflineStatus.getState().setLastError(queueOfOtherStore(await tillStore()));
}

async function syncCustomer(row: OutboxRow): Promise<void> {
  const payload = row.payload as OutboxCustomerPayload;
  const body = {
    name: payload.name,
    phone: payload.phone,
    email: payload.email,
    children_birthdays: payload.children_birthdays,
    client_uuid: payload.client_uuid,
  };
  const store = await storeOf(row);
  const saved =
    payload.server_id && payload.server_id > 0
      ? await api.updateCustomer(payload.server_id, body, store)
      : await api.createCustomer(body, store);
  await replaceLocalCustomer(payload.local_id, saved);
  await db.outbox.delete(row.id);
}

async function resolveSaleCustomerId(payload: OutboxSalePayload): Promise<number | null> {
  if (payload.customer_id && payload.customer_id > 0) return payload.customer_id;
  if (!payload.customer_client_uuid) return null;
  const local = await db.customers.filter((c) => c.client_uuid === payload.customer_client_uuid).first();
  if (local && local.id > 0) return local.id;
  return null;
}

async function syncSale(row: OutboxRow): Promise<void> {
  const payload = row.payload as OutboxSalePayload;
  if (payload.customer_client_uuid) {
    const local = await db.customers
      .filter((c) => c.client_uuid === payload.customer_client_uuid)
      .first();
    if (local && local.id < 0) {
      throw new CustomerNotSyncedError();
    }
  }
  const customerId = await resolveSaleCustomerId(payload);
  const store = await storeOf(row);
  const sale = await api.completeSale({
    items: payload.items,
    payments: payload.payments,
    note: payload.note,
    cart_discount: payload.cart_discount,
    customer_id: customerId,
    client_uuid: payload.client_uuid,
    // Present only for a receipt this till printed itself: the server files it
    // with the code and date already on the customer's copy rather than
    // registering a new document (TechDocs/prro/POS_FISCAL_OFFLINE.md, фаза 3).
    fiscal_offline: payload.fiscal_offline ?? null,
    // A sale replayed from the outbox is already made and handed over: the
    // kitchen worked from the till's own «К17», so the server files it as
    // served rather than putting it on the board as new, and does not refuse
    // it for a stop-list it could not have known about (К3a/К3b). Only this
    // path may say so — the flag relaxes the menu rule, never the money.
    offline_replay: true,
    // As printed: the receipt in the customer's hand was rounded by this
    // step, whatever the owner's setting has become since.
    ...(payload.cash_rounding ? { cash_rounding: payload.cash_rounding } : {}),
    // A bottle's stamp scanned before the network went (ДК5): it opens now.
    ...(payload.open_bottles?.length ? { open_bottles: payload.open_bottles } : {}),
    // The cashier's «так» to «Покупцю є 18 років?» (migration 102).
    ...(payload.age_confirmed ? { age_confirmed: true } : {}),
    // Kitchen dishes the kitchen agreed to by phone (РК5): its order is filed now.
    ...(payload.remote_phone ? { remote_phone: payload.remote_phone } : {}),
  }, store);
  // Record client_uuid -> server id so the receipts screen can address this
  // sale on the server once it exists there.
  await putLocalSale(sale, payload.client_uuid, sale.id);
  await db.outbox.delete(row.id);
}

export async function runSync(): Promise<void> {
  if (!isOfflinePosEnabled() || running) return;
  if (!navigator.onLine || !api.hasLiveJwt()) return;
  running = true;
  let shipped = 0;
  useOfflineStatus.getState().setSyncing(true);
  useOfflineStatus.getState().setLastError(null);
  try {
    const customers = await db.outbox.where('type').equals('customer').sortBy('createdAt');
    for (const row of customers) {
      if (!isDue(row)) continue;
      try {
        await syncCustomer(row);
      } catch (error) {
        // One expired session would otherwise mark every queued row, and with
        // an attempt cap that wipes the whole queue in a handful of ticks.
        if (isUnauthorized(error)) {
          useOfflineStatus.getState().setLastError('Сесію завершено — увійдіть знову');
          return;
        }
        // The session is another store's than the row (СК8): no row of the
        // queue can go with it, and none of them is at fault.
        if (isStoreSwitched(error)) {
          await stopForOtherStore();
          return;
        }
        const verdict = classifySyncError(error, 'customer');
        await markAttempt(row, verdict);
        useOfflineStatus.getState().setLastError(verdict.message);
      }
    }

    const sales = await db.outbox.where('type').equals('sale').sortBy('createdAt');
    for (const row of sales) {
      if (!isDue(row)) continue;
      try {
        await syncSale(row);
        shipped += 1;
      } catch (error) {
        if (isUnauthorized(error)) {
          useOfflineStatus.getState().setLastError('Сесію завершено — увійдіть знову');
          return;
        }
        if (isStoreSwitched(error)) {
          await stopForOtherStore();
          return;
        }
        // A sale waiting on its customer is not this row's fault — burning an
        // attempt on it would kill a perfectly good receipt after ~8 ticks.
        if (error instanceof CustomerNotSyncedError) {
          useOfflineStatus.getState().setLastError('Чек: очікує на збереження клієнта');
          continue;
        }
        const verdict = classifySyncError(error, 'sale');
        await markAttempt(row, verdict);
        useOfflineStatus.getState().setLastError(verdict.message);
      }
    }

    // The ПРРО reserve, last: `refreshLease` reports how much of the outbox is
    // still unsent, and that number is what holds the server's replay back
    // until every offline receipt of this stretch has reached it. Reading the
    // count here — after the drain — is the whole point.
    // `dead` rows are excluded: the server will never accept them, so counting
    // them would hold the replay back for good.
    const unsent = await db.outbox
      .where('type')
      .equals('sale')
      .filter((row) => row.status !== 'dead')
      .count();
    await refreshLease(unsent);

    // Shared printer profiles (TechDocs/POS_PRINTER_PROFILES.md): a counted
    // profile goes up, the approved list comes down when it is old. Swallows
    // its own failures.
    await syncPrinterProfiles();

    // Feature modules with their own queues (roadmap #12 track 3) go after the
    // shell's rows — a count sheet may reference a customer or sale that had
    // to land first. A module that throws is reported and skipped.
    await syncOfflineModules((id, error) => {
      if (!isNetworkError(error)) {
        const message = error instanceof Error ? error.message : String(error);
        useOfflineStatus.getState().setLastError(`Модуль ${id}: ${message}`);
      }
    });

    try {
      await refreshSnapshot();
      // Only re-pull receipts when this cycle actually changed some — the sales
      // screen refreshes its own mirror on mount, so idle tills stay quiet.
      if (shipped > 0) await refreshSalesCache();
    } catch {
      /* keep local cache */
    }
  } catch (error) {
    if (!isNetworkError(error) && error instanceof Error) {
      useOfflineStatus.getState().setLastError(error.message);
    }
  } finally {
    running = false;
    useOfflineStatus.getState().setSyncing(false);
    await useOfflineStatus.getState().refreshPending();
    if (useOfflineStatus.getState().pending === 0) {
      useOfflineStatus.getState().setLastError(null);
    }
  }
}

/**
 * The connectivity the whole page reads. Without this `useOfflineStatus.online`
 * is seeded once from `navigator.onLine` and never moves — which is exactly
 * what the web shell had, and why a tablet's hall map could not tell a lost
 * Wi-Fi from a slow one.
 */
function installConnectivity(onOnline: () => void): void {
  const status = useOfflineStatus.getState();
  status.setOnline(navigator.onLine);
  window.addEventListener('online', () => {
    useOfflineStatus.getState().setOnline(true);
    onOnline();
  });
  window.addEventListener('offline', () => {
    useOfflineStatus.getState().setOnline(false);
  });
}

/**
 * The tablet's runtime: read the mirror, never queue. No device id — the
 * server treats any `X-POS-Device-ID` as a till that can hold the ПРРО
 * register — no outbox, no code reserve, and no 30-second loop: `runSync` pulls
 * the whole catalog and every customer each tick, which a till on a wire
 * affords and a tablet on the shop's Wi-Fi does not. `ensureSnapshot` already
 * re-pulls a snapshot older than two minutes on every catalog read; this only
 * adds the moments the shop's state is most likely to have moved — the network
 * coming back, and the tablet being picked up again.
 */
function startReadsRuntime(): void {
  const refresh = () => {
    if (!navigator.onLine || !api.hasLiveJwt()) return;
    void refreshSnapshot().catch(() => undefined);
  };
  installConnectivity(refresh);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh();
  });
  void useOfflineStatus.getState().refreshPending();
  refresh();
}

export function startOfflineRuntime(): void {
  if (started || !isOfflineReadsEnabled()) return;
  started = true;
  // The desktop and the tablet say which program they run (the registry of tills).
  void import('./deviceHello').then((mod) => mod.startDeviceHello());
  if (!isOfflinePosEnabled()) {
    startReadsRuntime();
    return;
  }
  // Seed the device id and hand it to the API client, which sends it as
  // `X-POS-Device-ID` — the ПРРО register holder is keyed on it.
  void getDeviceId().then((id) => api.setDeviceId(id));
  // Interim builds queued a 'void' outbox type that no longer exists; drop any
  // leftovers so they cannot wedge the pending counter.
  void db.outbox.filter((r) => String(r.type) === 'void').delete();
  installConnectivity(() => {
    void runSync();
  });
  void useOfflineStatus.getState().refreshPending();

  window.setInterval(() => {
    void runSync();
  }, 30_000);
  void runSync();
  // A table's receipts on this desktop's «Чеки столів» printer, if it has one (ДК3-Г).
  void import('./receiptQueue').then((mod) => mod.startReceiptQueue());
  // A table's rounds on this desktop's kitchen and bar printers, if it has them.
  void import('./kitchenQueue').then((mod) => mod.startKitchenQueue());
}
