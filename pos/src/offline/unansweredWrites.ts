// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Writes from a shell without a queue (the phone, the tablet, the browser)
// whose answer never came — remembered until the server settles them
// (TechDocs/grocery/G5A_PHONE_WRITES.md, А1).
//
// A sale, a refund and a new customer are idempotent on `client_uuid` on the
// server: the same key again is the same receipt, the same refund, the same
// card. But only if the till sends the same key. Before this every attempt
// made a new one, so a request that DID reach the server and lost its answer
// on the way back — a phone on a market's mobile data — became a second sale
// the moment the cashier tapped «Оплатити» again.
//
// A write's scope names what it writes (a sale: the goods, the cart discount
// and the customer — never the payment, which the cashier may change and which
// the first attempt, if it landed, has already decided). A key lives in its
// scope only between a request that got no answer and the next answer of any
// kind: success and every definite refusal clear it, so two identical coffees
// rung one after another are two sales. And for half an hour at most — the
// same rule as the `debts` module's `pendingKeys.ts`.
//
// Kept in `localStorage` as well as in memory: a phone's browser drops a page
// it put in the background (the cashier switched to the bank's terminal app,
// took a call), and a key that died with the page is exactly a second sale on
// the next tap. Storage that is blocked or full leaves the memory copy, which
// is what there was before.
//
// Module-level and one per page: a state owner in
// scripts/check-platform-boundary.mjs, reached only through `cashierApi`.

import axios from 'axios';

export const UNANSWERED_TTL_MS = 30 * 60_000;

/** Where the keys outlive the page. One device, every tab: a key is a fact about the server, not the tab. */
export const UNANSWERED_STORAGE_KEY = 'pos_unanswered_writes';

/** `told` — a sale the payment screen already warned about while another cart was rung (Д25). */
type Entry = { key: string; at: number; told?: boolean };

const unanswered = new Map<string, Entry>();
/**
 * A write to storage failed (full, or a private window): from then on the
 * memory copy is the truth, and storage is not read over it — reading would
 * bring back the copy from before the write that did not land.
 */
let storageBroken = false;

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** What another page — this one before it was dropped, or another tab — left; live entries only. */
function load(now = Date.now()): void {
  const store = storage();
  if (!store || storageBroken) return;
  try {
    const raw = store.getItem(UNANSWERED_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, Entry>) : {};
    unanswered.clear();
    for (const [scope, entry] of Object.entries(parsed)) {
      if (entry && typeof entry.key === 'string' && typeof entry.at === 'number' && now - entry.at <= UNANSWERED_TTL_MS) {
        unanswered.set(scope, { key: entry.key, at: entry.at, ...(entry.told ? { told: true } : {}) });
      }
    }
  } catch {
    // Unreadable: the memory copy stands.
  }
}

function persist(): void {
  const store = storage();
  if (!store) return;
  try {
    if (unanswered.size === 0) store.removeItem(UNANSWERED_STORAGE_KEY);
    else store.setItem(UNANSWERED_STORAGE_KEY, JSON.stringify(Object.fromEntries(unanswered)));
  } catch {
    // Full or blocked: the memory copy stands, and is the one read from now on.
    storageBroken = true;
  }
}

/** What a sale writes — the scope a remembered key may be replayed for. */
export function saleScope(
  kind: 'sale' | 'split',
  payload: {
    items: unknown;
    cart_discount?: unknown;
    customer_id?: number | null;
    parked_cart_id?: number | null;
    preorder_id?: number | null;
    remote_order_id?: number | null;
  }
): string {
  return `${kind}:${JSON.stringify([
    payload.items,
    payload.cart_discount ?? null,
    payload.customer_id ?? null,
    payload.parked_cart_id ?? null,
    payload.preorder_id ?? null,
    payload.remote_order_id ?? null,
  ])}`;
}

/** A refund: the receipt and what comes back from it — not the method, which the first attempt has decided. */
export function refundScope(saleId: number, items: unknown): string {
  return `refund:${saleId}:${JSON.stringify(items)}`;
}

/** A new customer: the phone, which is what the shop knows them by. */
export function customerScope(phone: string): string {
  return `customer:${phone.replace(/\D/g, '')}`;
}

/** The key of an unanswered write in this scope, while it is still worth replaying. */
export function unansweredKey(scope: string, now = Date.now()): string | null {
  load(now);
  const hit = unanswered.get(scope);
  if (!hit) return null;
  if (now - hit.at > UNANSWERED_TTL_MS) {
    unanswered.delete(scope);
    persist();
    return null;
  }
  return hit.key;
}

/** No answer came: the next attempt in this scope must send the same key. */
export function rememberUnanswered(scope: string, key: string, now = Date.now()): void {
  load(now);
  unanswered.set(scope, { key, at: now });
  persist();
}

/**
 * The server answered — with a result or a refusal: nothing is left to replay
 * here, nor anywhere else the same key was remembered (a retry whose payload
 * moved a little, a re-scanned stamp in `items`, answers the first scope too).
 */
export function settle(scope: string, key?: string): void {
  load();
  unanswered.delete(scope);
  if (key) {
    for (const [other, entry] of unanswered) if (entry.key === key) unanswered.delete(other);
  }
  persist();
}

/**
 * The cashier says the cart in `scope` is a NEW sale, not the one that got no
 * answer (a next customer with the same goods): its key is dropped, and the
 * next «Оплатити» goes under a fresh one.
 */
export function forget(scope: string): void {
  load();
  unanswered.delete(scope);
  persist();
}

const isSaleScope = (scope: string) => scope.startsWith('sale:') || scope.startsWith('split:');

/**
 * Whether a sale is still waiting for its answer: `'this'` when it is the very
 * cart in `scope` (the replay will settle it), `'other'` when it is some other
 * cart — the one the cashier changed after «no answer» (decision Д25) — that
 * the cashier has not been told about yet: one warning per lost sale, not one
 * on every payment screen for half an hour (`markOtherSalesTold`).
 */
export function saleAwaitingAnswer(scope: string | null, now = Date.now()): 'this' | 'other' | null {
  load(now);
  let other = false;
  for (const [key, entry] of unanswered) {
    if (!isSaleScope(key)) continue;
    if (now - entry.at > UNANSWERED_TTL_MS) continue;
    if (key === scope) return 'this';
    if (!entry.told) other = true;
  }
  return other ? 'other' : null;
}

/** The payment screen warned about the other waiting sales: their keys stay, the warning does not repeat. */
export function markOtherSalesTold(except: readonly string[]): void {
  load();
  let changed = false;
  for (const [key, entry] of unanswered) {
    if (isSaleScope(key) && !except.includes(key) && !entry.told) {
      entry.told = true;
      changed = true;
    }
  }
  if (changed) persist();
}

/**
 * Whether an error means «no answer» rather than «the server said no».
 *
 * No response at all — a dropped connection, a timeout — is the plain case.
 * A 5xx is no answer too unless it is OUR API saying what happened:
 *   * the edge's own 502/504 page (Railway answers with one when the app was
 *     slow — and the app may well have written the sale by then) carries no
 *     `X-POS-API-Version`, which every response of `/api/pos` does
 *     (`pos.versioning.ts`, exposed through CORS);
 *   * a 500 is an exception nobody caught — possibly AFTER the sale was
 *     committed — so it says nothing about the sale either.
 * Replaying the same key is always safe: before a commit it writes once, after
 * it it answers with what was written. Only a deliberate refusal — the fiscal
 * 502/503 that say «voided», «kept», «nothing written» — is an answer.
 */
export function noAnswer(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false;
  const response = error.response;
  if (!response) return true;
  if (response.status < 500) return false;
  if (response.status === 500) return true;
  const headers = (response.headers ?? {}) as Record<string, unknown> & { get?: (name: string) => unknown };
  const version = typeof headers.get === 'function' ? headers.get('x-pos-api-version') : headers['x-pos-api-version'];
  const data = response.data as unknown;
  const said = typeof data === 'object' && data !== null && ('error' in data || 'message' in data);
  return version == null || !said;
}

/**
 * One write under a scope: the explicit key, else the remembered one, else a
 * fresh one. No answer remembers it and rethrows `unknown(key)`; any answer
 * clears it. A refusal before the request left (`assertWritable`) never gets
 * here, so it clears nothing either.
 */
export async function writeOnce<T>(
  scope: string,
  explicitKey: string | null | undefined,
  send: (key: string) => Promise<T>,
  unknown: (key: string) => Error
): Promise<T> {
  const key = explicitKey || unansweredKey(scope) || crypto.randomUUID();
  try {
    const result = await send(key);
    settle(scope, key);
    return result;
  } catch (error) {
    if (noAnswer(error)) {
      rememberUnanswered(scope, key);
      throw unknown(key);
    }
    settle(scope, key);
    throw error;
  }
}

/** Tests only: a clean slate, in memory and in storage. */
export function resetUnanswered(): void {
  unanswered.clear();
  storageBroken = false;
  try {
    storage()?.removeItem(UNANSWERED_STORAGE_KEY);
  } catch {
    // nothing to clear
  }
}

/** Tests only: what a reload does — the page's memory goes, storage stays. */
export function dropMemoryForTests(): void {
  unanswered.clear();
}
