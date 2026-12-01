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
// Module-level and one per page: a state owner in
// scripts/check-platform-boundary.mjs, reached only through `cashierApi`.

import axios from 'axios';

export const UNANSWERED_TTL_MS = 30 * 60_000;

const unanswered = new Map<string, { key: string; at: number }>();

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
  const hit = unanswered.get(scope);
  if (!hit) return null;
  if (now - hit.at > UNANSWERED_TTL_MS) {
    unanswered.delete(scope);
    return null;
  }
  return hit.key;
}

/** No answer came: the next attempt in this scope must send the same key. */
export function rememberUnanswered(scope: string, key: string, now = Date.now()): void {
  unanswered.set(scope, { key, at: now });
}

/** The server answered — with a result or a refusal: nothing is left to replay here. */
export function settle(scope: string): void {
  unanswered.delete(scope);
}

/**
 * Whether a sale is still waiting for its answer: `'this'` when it is the very
 * cart in `scope` (the replay will settle it), `'other'` when it is some other
 * cart — the one the cashier changed after «no answer» (decision Д25).
 */
export function saleAwaitingAnswer(scope: string | null, now = Date.now()): 'this' | 'other' | null {
  let other = false;
  for (const [key] of unanswered) {
    if (!key.startsWith('sale:') && !key.startsWith('split:')) continue;
    if (unansweredKey(key, now) == null) continue;
    if (key === scope) return 'this';
    other = true;
  }
  return other ? 'other' : null;
}

/**
 * Whether an error means «no answer» rather than «the server said no».
 *
 * No response at all — a dropped connection, a timeout — is the plain case.
 * A 5xx WITHOUT our own JSON body is the other: Railway's edge answers 502/504
 * with a page of its own when the app was slow, and the app may well have
 * written the sale by then. Every refusal the API itself sends carries
 * `error` or `message`, the fiscal 502/503 included.
 */
export function noAnswer(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false;
  const response = error.response;
  if (!response) return true;
  if (response.status < 500) return false;
  const data = response.data as unknown;
  const ours = typeof data === 'object' && data !== null && ('error' in data || 'message' in data);
  return !ours;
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
    settle(scope);
    return result;
  } catch (error) {
    if (noAnswer(error)) {
      rememberUnanswered(scope, key);
      throw unknown(key);
    }
    settle(scope);
    throw error;
  }
}

/** Tests only: a clean slate. */
export function resetUnanswered(): void {
  unanswered.clear();
}
