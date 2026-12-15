// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/acquiring/order-payment.ts — what the SALE needs to know about an
// online order paid by card (track ОП, phase ОП2-Б; TechDocs/POS_ONLINE_PAYMENT.md
// §15.3). Database reads and one write, nothing else: `sales.service.ts`
// imports this, and `payments.service.ts` imports `sales.service.ts`, so the
// two must not meet here.
//
// The rule it serves: money the buyer paid on the website is never asked for
// again. Whoever sells such an order — the server right after the payment
// (`receipt_at: payment`) or the till at handover (`receipt_at: handover`,
// ОП-Д19) — sells it as one card payment of what LiqPay took, with no cash
// rounding, and ties the attempt to the sale. A test payment (`sandbox_` keys,
// ОП-Д13) is never money: the till sells such an order as if unpaid.

import type { DeclineKind } from './declines.js';

type Queryable = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> };
type Db = Queryable;

/** Presses of «Оплатити» one order may make (ОП-Д15). */
export const MAX_PRESSES = 5;

export type AttemptState = 'created' | 'pending' | 'paid' | 'failed' | 'expired' | 'reversed';

const LIVE_ORDER: readonly string[] = ['new', 'confirmed', 'packed'];

export interface PaidAttempt {
  id: number;
  ref: string;
  amountCents: number;
  /** LiqPay's payment id — the sale's `provider_ref`; our `ref` when LiqPay gave none. */
  providerRef: string;
}

/**
 * The order's real paid attempt that no sale has taken yet, locked for the
 * sale's transaction; null when the buyer has not paid it by card.
 */
export async function paidAttemptTx(client: Queryable, storeId: number, orderId: number): Promise<PaidAttempt | null> {
  const { rows } = await client.query(
    `SELECT id, ref, amount_cents, provider_payment_id
       FROM pos_online_payments
      WHERE store_id = $1 AND order_id = $2 AND state = 'paid' AND NOT testing AND sale_id IS NULL
      ORDER BY paid_at NULLS LAST, id
      LIMIT 1
      FOR UPDATE`,
    [storeId, orderId]
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: Number(row.id),
    ref: String(row.ref),
    amountCents: Number(row.amount_cents),
    providerRef: (row.provider_payment_id as string | null) ?? String(row.ref),
  };
}

/**
 * Do the till's payments say exactly «the card the buyer paid on the site»?
 * One card payment of the attempt's sum — anything else on an offline sale
 * means the cashier took money for an order that was already paid.
 */
export function isThatCard(
  payments: ReadonlyArray<{ method: string; amount_cents: number }>,
  attempt: PaidAttempt
): boolean {
  return payments.length === 1 && payments[0].method === 'card' && Number(payments[0].amount_cents) === attempt.amountCents;
}

/**
 * The sale that took the payment, in the sale's own transaction; `attention`
 * puts the attempt on the owner's «Потребує уваги» (an offline sale whose
 * payments are not the site's card).
 */
export async function attachSaleTx(
  client: Queryable,
  attemptId: number,
  saleId: number,
  attention: string | null = null
): Promise<void> {
  await client.query(
    `UPDATE pos_online_payments
        SET sale_id = $2,
            attention = COALESCE($3, attention),
            attention_seen_at = CASE WHEN $3::text IS NULL THEN attention_seen_at ELSE NULL END,
            updated_at = NOW()
      WHERE id = $1`,
    [attemptId, saleId, attention]
  );
}

// ── what the buyer and the owner read ───────────────────────────────

export type BuyerPaymentState = 'awaiting' | 'pending' | 'paid' | 'failed' | 'expired' | 'reversed';

export interface CardPaymentView {
  state: BuyerPaymentState;
  /** Why the card was refused, as a kind (`shop/` words it). */
  decline: DeclineKind | null;
  /** «Оплатити» may be pressed (again). */
  can_retry: boolean;
  /** Until when the open attempt runs — the reserve too. */
  expires_at: string | null;
  /** The receipt, once the ПРРО registered it. */
  receipt: { fiscal_number: string | null; tax_url: string | null } | null;
}

/**
 * The card payment of an order as its buyer reads it — the state, never the
 * address LiqPay sent them back to, which proves nothing (§13.7, step 4).
 */
export async function cardPaymentView(
  db: Db,
  order: { id: number; status: string; sale_id: unknown; reserve_released_at?: unknown; reserved_until?: unknown },
  offered: boolean
): Promise<CardPaymentView> {
  const { rows } = await db.query(
    `SELECT p.state, p.decline, p.expires_at, p.sale_id,
            (SELECT count(*)::int FROM pos_online_payment_events e
               JOIN pos_online_payments q ON q.id = e.payment_id
              WHERE q.order_id = $1 AND e.source = 'checkout') AS presses,
            r.fiscal_code, r.tax_url, r.status AS fiscal_doc
       FROM pos_online_payments p
       LEFT JOIN pos_fiscal_receipts r ON r.sale_id = p.sale_id AND r.doc_type = 'sale'
      WHERE p.order_id = $1
      ORDER BY (p.state IN ('paid', 'reversed')) DESC, p.id DESC
      LIMIT 1`,
    [order.id]
  );
  const row = rows[0];
  let state: BuyerPaymentState = 'awaiting';
  if (row) {
    const open = row.state === 'created' || row.state === 'pending';
    if (open && new Date(row.expires_at).getTime() <= Date.now()) state = 'expired';
    else if (row.state === 'created') state = 'awaiting';
    else state = row.state as BuyerPaymentState;
  }
  const live = LIVE_ORDER.includes(order.status) && order.sale_id == null;
  const lapsed = order.reserved_until != null && new Date(order.reserved_until as string).getTime() <= Date.now();
  const canRetry =
    offered &&
    live &&
    !(order.status === 'new' && lapsed) &&
    order.reserve_released_at == null &&
    (state === 'awaiting' || state === 'failed' || state === 'expired') &&
    Number(row?.presses ?? 0) < MAX_PRESSES;
  return {
    state,
    decline: state === 'failed' || state === 'pending' ? ((row?.decline as DeclineKind | null) ?? null) : null,
    can_retry: canRetry,
    // Only while the attempt is still open by the clock too: a past time is no deadline.
    expires_at: row && (state === 'awaiting' || state === 'pending') ? new Date(row.expires_at).toISOString() : null,
    receipt:
      row?.fiscal_doc === 'done' ? { fiscal_number: row.fiscal_code ?? null, tax_url: row.tax_url ?? null } : null,
  };
}

/** One attempt as the owner's order card shows it (§15.4). */
export interface OrderPaymentRow {
  id: number;
  state: AttemptState;
  amount_cents: number;
  testing: boolean;
  decline: string | null;
  card_mask: string | null;
  pay_type: string | null;
  expires_at: string;
  paid_at: string | null;
  sale_id: number | null;
  attention: string | null;
  attention_seen: boolean;
  created_at: string;
}

export async function orderPayments(db: Db, storeId: number, orderId: number): Promise<OrderPaymentRow[]> {
  const { rows } = await db.query(
    `SELECT id, state, amount_cents, testing, decline, card_mask, pay_type, expires_at, paid_at, sale_id,
            attention, attention_seen_at, created_at
       FROM pos_online_payments WHERE store_id = $1 AND order_id = $2 ORDER BY id`,
    [storeId, orderId]
  );
  return rows.map((r) => ({
    id: Number(r.id),
    state: r.state as AttemptState,
    amount_cents: Number(r.amount_cents),
    testing: r.testing === true,
    decline: (r.decline as string | null) ?? null,
    card_mask: (r.card_mask as string | null) ?? null,
    pay_type: (r.pay_type as string | null) ?? null,
    expires_at: new Date(r.expires_at).toISOString(),
    paid_at: r.paid_at ? new Date(r.paid_at).toISOString() : null,
    sale_id: r.sale_id == null ? null : Number(r.sale_id),
    attention: (r.attention as string | null) ?? null,
    attention_seen: r.attention_seen_at != null,
    created_at: new Date(r.created_at).toISOString(),
  }));
}
