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
import { getAcquiringProvider } from './providers/index.js';
import type { AcquirerWords, AcquiringProviderId } from './types.js';

type Queryable = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> };
type Db = Queryable;

/** Presses of «Оплатити» one order may make (ОП-Д15). */
export const MAX_PRESSES = 5;

/**
 * Minutes past its end a declined attempt is still watched: the buyer may pay
 * on LiqPay's page that is still open (§13.7, step 7). The reconcile asks
 * about it that long, and its order does not expire before.
 */
export const FAILED_WATCH_MINUTES = 15;

export type AttemptState = 'created' | 'pending' | 'paid' | 'failed' | 'expired' | 'reversed';

/**
 * What `pos_payments.means` says of the attempt's payment on its sale (160,
 * §16) — for every acquirer alike: the receipt names the kind of payment, not
 * who took it.
 */
export const ONLINE_PAYMENT_MEANS = 'internet_acquiring';

const LIVE_ORDER: readonly string[] = ['new', 'confirmed', 'packed'];

export interface PaidAttempt {
  id: number;
  ref: string;
  amountCents: number;
  /** The acquirer's payment id — the sale's `provider_ref`; our `ref` when it gave none. */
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
 * One card payment of the attempt's sum carrying the attempt's own reference
 * (`provider_ref`) — the same test `paidOnlineSale` makes, so a sale is either
 * the site's card (no attention, never refunded at the till) or the till's own
 * payment (attention, and the till's to return). A card the till took on its
 * own terminal, or one with no reference, is the latter: the buyer may well
 * have paid twice.
 */
export function isThatCard(
  payments: ReadonlyArray<{ method: string; amount_cents: number; provider_ref?: string | null }>,
  attempt: PaidAttempt
): boolean {
  return (
    payments.length === 1 &&
    payments[0].method === 'card' &&
    Number(payments[0].amount_cents) === attempt.amountCents &&
    payments[0].provider_ref === attempt.providerRef
  );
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
  /**
   * What becomes of the receipt of a paid order (ОП5-А), null for one not paid:
   * `registered`; `registering` — sold, the ПРРО has not answered yet; `handover`
   * — the shop sells the order, with its receipt, when it hands it over; `none`
   * — a test payment, which has none. Null too for a sale the ПРРО was never
   * asked about (a shop without one): nobody will register a receipt for it.
   */
  receipt_state: 'registered' | 'registering' | 'handover' | 'none' | null;
  /**
   * The order has a sale. Beside a card that is not paid: the shop took the
   * money another way, so the page asks for none.
   */
  sold: boolean;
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
    `SELECT p.state, p.decline, p.expires_at, p.sale_id, p.testing,
            (SELECT count(*)::int FROM pos_online_payment_events e
               JOIN pos_online_payments q ON q.id = e.payment_id
              WHERE q.order_id = $1 AND e.source = 'checkout') AS presses,
            r.fiscal_code, r.tax_url, r.status AS fiscal_doc, s.fiscal_status
       FROM pos_online_payments p
       LEFT JOIN pos_sales s ON s.id = p.sale_id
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
  const decline = state === 'failed' || state === 'pending' ? ((row?.decline as DeclineKind | null) ?? null) : null;
  const live = LIVE_ORDER.includes(order.status) && order.sale_id == null;
  const lapsed = order.reserved_until != null && new Date(order.reserved_until as string).getTime() <= Date.now();
  const canRetry =
    offered &&
    live &&
    !(order.status === 'new' && lapsed) &&
    order.reserve_released_at == null &&
    // A card refused while its page is still open (LiqPay's `try_again`) may be
    // tried again at once; an attempt the bank is still checking may not.
    (state === 'awaiting' || state === 'failed' || state === 'expired' || (state === 'pending' && decline != null)) &&
    Number(row?.presses ?? 0) < MAX_PRESSES;
  return {
    state,
    decline,
    can_retry: canRetry,
    // Only while the attempt is still open by the clock too: a past time is no deadline.
    expires_at: row && (state === 'awaiting' || state === 'pending') ? new Date(row.expires_at).toISOString() : null,
    receipt:
      row?.fiscal_doc === 'done' ? { fiscal_number: row.fiscal_code ?? null, tax_url: row.tax_url ?? null } : null,
    receipt_state:
      state !== 'paid'
        ? null
        : row.testing
          ? 'none'
          : row.fiscal_doc === 'done'
            ? 'registered'
            : row.sale_id == null
              ? 'handover'
              : row.fiscal_status === 'none'
                ? null
                : 'registering',
    sold: order.sale_id != null,
  };
}

/** One attempt as the owner's order card shows it (§15.4). */
export interface OrderPaymentRow {
  id: number;
  /** Whose page it was paid on, and its name: the money goes back through the same one. */
  provider: string;
  provider_title: string;
  /** «у кабінеті LiqPay» — where the owner returns it until ОП6. */
  refund_at: string;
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
    `SELECT id, provider, state, amount_cents, testing, decline, card_mask, pay_type, expires_at, paid_at, sale_id,
            attention, attention_seen_at, created_at
       FROM pos_online_payments WHERE store_id = $1 AND order_id = $2 ORDER BY id`,
    [storeId, orderId]
  );
  return rows.map((r) => ({
    id: Number(r.id),
    provider: String(r.provider),
    provider_title: acquirerOf(r.provider)?.title ?? String(r.provider),
    refund_at: wordsOf(r.provider).cabinet,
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

// ── «Потребує уваги» (ОП2-В) ────────────────────────────────────────

function acquirerOf(id: unknown) {
  try {
    return getAcquiringProvider(id as AcquiringProviderId);
  } catch {
    // An attempt of an acquirer this server no longer speaks to.
    return null;
  }
}

const SOME_ACQUIRER: AcquirerWords = {
  keys: 'ключі еквайра',
  told: 'Еквайр повідомив',
  asked: 'в еквайра',
  cabinet: 'у кабінеті еквайра',
};

function wordsOf(provider: unknown): AcquirerWords {
  return acquirerOf(provider)?.words ?? SOME_ACQUIRER;
}

/**
 * Why an attempt waits for the owner, in her words. A code the server sets
 * (`pos_online_payments.attention`) and the sentence every screen shows, naming
 * the acquirer the attempt was made with; a code this list does not know is
 * shown by the generic sentence, never hidden.
 */
const ATTENTION_TEXT: Readonly<Record<string, (a: AcquirerWords) => string>> = {
  amount_mismatch: (a) => `${a.told} про іншу суму, ніж у замовленні. Продажу не зроблено — звірте платіж ${a.cabinet}.`,
  order_missing: (a) => `Оплату отримано, а замовлення вже немає. Звірте платіж ${a.cabinet}.`,
  already_sold: () => 'Замовлення вже було продано на касі, а покупець ще й оплатив карткою на сайті — поверніть одну з оплат.',
  double_paid: (a) => `Покупець оплатив замовлення двічі — поверніть одну з оплат ${a.cabinet}.`,
  paid_closed_order: () => 'Замовлення оплатили, коли воно вже було скасоване чи прострочене. Перевірте, чи є товар, і зв’яжіться з покупцем.',
  sale_refused: () => 'Оплату отримано, але продаж не вдалося записати. Продайте замовлення на касі — гроші покупця вже взято, каса їх не попросить.',
  receipt_pending: () => 'Оплату й продаж записано, а чек у ПРРО досі не зареєстровано. Перевірте зміну й ПРРО.',
  reversed: () => 'Гроші за цю оплату повернулись на картку покупця.',
  keys_changed: (a) => `${a.told} про оплату, розпочату до заміни ключів, — звірте її ${a.cabinet}.`,
  offline_sale_payment: () => 'Каса без мережі взяла оплату за замовлення, яке покупець уже оплатив карткою на сайті, — поверніть одну з оплат.',
  unchecked: (a) => `Не вдалося дізнатися ${a.asked}, чи оплачено цю спробу. Звірте її ${a.cabinet}.`,
  handover_waiting: () => 'Замовлення оплачено карткою на сайті, але досі не продано на касі — продайте його, коли видаєте чи відправляєте.',
};

export function attentionText(code: string, provider: unknown): string {
  const words = wordsOf(provider);
  return Object.prototype.hasOwnProperty.call(ATTENTION_TEXT, code)
    ? ATTENTION_TEXT[code](words)
    : `Оплата потребує вашої уваги — звірте її ${words.cabinet}.`;
}

/** One attempt on «Потребує уваги», as the order carries it. */
export interface PaymentAttention {
  payment_id: number;
  code: string;
  text: string;
}

/**
 * The SQL of an order's unseen payment attention, as JSON — a column of the
 * order's own select (`o` is `pos_online_orders`), so every answer that
 * carries an order carries it.
 */
export const PAYMENT_ATTENTION_SQL = `(SELECT json_agg(json_build_object('payment_id', p.id, 'code', p.attention, 'provider', p.provider) ORDER BY p.id)
     FROM pos_online_payments p
    WHERE p.order_id = o.id AND p.attention IS NOT NULL AND p.attention_seen_at IS NULL)`;

/** «Потребують уваги» counts an order with an unseen payment attention too. */
export const PAYMENT_ATTENTION_EXISTS_SQL = `EXISTS (SELECT 1 FROM pos_online_payments p
    WHERE p.order_id = o.id AND p.attention IS NOT NULL AND p.attention_seen_at IS NULL)`;

export function paymentAttentionOf(value: unknown): PaymentAttention[] {
  if (!Array.isArray(value)) return [];
  return value.map((row: { payment_id: unknown; code: unknown; provider?: unknown }) => {
    const code = String(row.code);
    return { payment_id: Number(row.payment_id), code, text: attentionText(code, row.provider) };
  });
}

/** «Зрозуміло»: every unseen payment attention of the order; the codes it took. */
export async function markPaymentAttentionSeenTx(db: Db, orderId: number): Promise<string[]> {
  const { rows } = await db.query(
    `UPDATE pos_online_payments SET attention_seen_at = NOW(), updated_at = NOW()
      WHERE order_id = $1 AND attention IS NOT NULL AND attention_seen_at IS NULL
      RETURNING attention`,
    [orderId]
  );
  return rows.map((r) => String(r.attention));
}

// ── the till's refusal (ОП2-В) ──────────────────────────────────────

export function onlinePaymentRefusal(provider: string): string {
  return `Цей чек оплачено карткою на сайті — касою його не повернути й не скасувати. Гроші повертаються на ту саму картку ${wordsOf(provider).cabinet}.`;
}

/**
 * The acquirer whose page took sale `saleId`'s money — the buyer's card on the
 * website, the payment the attempt itself put on it — or null. A till's own
 * payment for such an order (an offline
 * sale in cash, `offline_sale_payment`) is not: that one the till returns.
 */
export async function paidOnlineSale(db: Db, storeId: number, saleId: number): Promise<string | null> {
  const { rows } = await db.query(
    `SELECT p.provider
       FROM pos_online_payments p
       JOIN pos_payments sp ON sp.sale_id = p.sale_id AND sp.method = 'card'
                          AND sp.provider_ref = COALESCE(p.provider_payment_id, p.ref)
      WHERE p.store_id = $1 AND p.sale_id = $2 AND NOT p.testing AND p.state IN ('paid', 'reversed')
      LIMIT 1`,
    [storeId, saleId]
  );
  return rows[0] ? String(rows[0].provider) : null;
}

/**
 * A voided sale took no payment after all (ПРРО refused the till's document
 * at handover): the attempt is free again, so the next «Продати» takes the
 * same card instead of asking the buyer for money twice.
 */
export async function detachVoidedSaleTx(db: Db, storeId: number, saleId: number): Promise<void> {
  await db.query(
    `UPDATE pos_online_payments SET sale_id = NULL, updated_at = NOW() WHERE store_id = $1 AND sale_id = $2`,
    [storeId, saleId]
  );
}

/** Does the order hold a real payment no sale has taken (it stays held until sold)? */
export const PAID_UNSOLD_SQL = `EXISTS (SELECT 1 FROM pos_online_payments p
    WHERE p.order_id = pos_online_orders.id AND p.state = 'paid' AND NOT p.testing AND p.sale_id IS NULL)`;
