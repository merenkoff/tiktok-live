// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/acquiring/payments.service.ts — paying an online order by card
// (track ОП, phase ОП2-Б; TechDocs/POS_ONLINE_PAYMENT.md §15.3).
//
//   startPayment    — the buyer's «Оплатити»: the way to the acquirer's page.
//                     One live attempt per order (the same `ref` again), a new
//                     one after a final failure; every press gives the buyer 30
//                     minutes from that moment, five presses an order (ОП-Д15).
//                     LiqPay's form is signed here, inside the transaction. A
//                     page mono opens (`by: 'page'`) is asked for AFTER the
//                     attempt is committed, never while a database connection
//                     is held; it has one deadline, so a press hands out the
//                     same page while it has time left (`PAGE_MIN_LEFT_MS`) and
//                     closes it for a new attempt when it has not.
//   handleNotification / applyEvent
//                   — what LiqPay says about an attempt, signed with the
//                     store's key, applied ONCE: the order locked, then the
//                     attempt (the till's sale locks them in that order too).
//                     A real `paid` sells the order in the same transaction —
//                     unless the receipt is the till's at handover (ОП-Д19) —
//                     and a test one (`sandbox_` keys) only marks it (ОП-Д13).
//   reconcilePayments
//                   — the cron's look at LiqPay for what it did not tell us,
//                     and the close of attempts whose time ran out (ОП2-В).
//   fiscalizeOnlineSale / fiscalizePaidSales
//                   — the receipt, after the commit, never undoing the sale:
//                     the money is taken (ОП-Д16). The cron catches what the
//                     moment of payment could not register.
//   cardPaymentView / orderPayments
//                   — what the buyer's order page and the owner's card read.
//
// «LiqPay» below stands for whichever acquirer the attempt was made with,
// except where a fact of LiqPay's own is named. LiqPay's facts this rests on (sandbox run of ОП1, §13.7): `success` may
// come twice after our 200; `try_again` sends no notification; the same
// `order_id` may be paid after a decline; the buyer's return to `result_url`
// proves nothing; every notification carries the payer's name and address,
// which never reach our journal (`stripPersonal`).

import crypto from 'node:crypto';
import { pool } from '../../db.js';
import { logger } from '../../logger.js';
import * as salesService from '../sales.service.js';
import * as fiscalService from '../fiscal/fiscal.service.js';
import {
  addEvent,
  CARD_HOLD_MINUTES,
  conflict,
  type OrderStatus,
} from '../online-store/orders.service.js';
import type { ShopStore } from '../online-store/settings.service.js';
import { shopLinkBase } from '../live-link.service.js';
import { publicBaseUrl } from '../public-menu/urls.js';
import { AcquiringError } from './errors.js';
import { getAcquiringProvider } from './providers/index.js';
import { stripPersonal } from './personal.js';
import { acquiringForStore, storedAcquiring } from './settings.service.js';
import { FAILED_WATCH_MINUTES, MAX_PRESSES } from './order-payment.js';
import type {
  AcquiringCheckout,
  AcquiringCheckoutInput,
  AcquiringEvent,
  AcquiringProviderId,
  PageAcquiringProvider,
} from './types.js';
import type { AttemptState } from './order-payment.js';

type Db = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> };

/** Presses one store takes in `STORE_WINDOW_MS` — a guard against a script, not a buyer. */
export const MAX_STORE_PRESSES = 120;
const STORE_WINDOW_MS = 10 * 60 * 1000;
/** A sale the moment of payment could not register is the cron's after this. */
const RECEIPT_GRACE_MS = 2 * 60 * 1000;
/** A sale not registered after this is on «Потребує уваги». */
const RECEIPT_ATTENTION_MS = 60 * 60 * 1000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LIVE_ORDER: readonly OrderStatus[] = ['new', 'confirmed', 'packed'];

export { MAX_PRESSES };

// ── the buyer's «Оплатити» ──────────────────────────────────────────

// In process memory: right for the one-replica API (POS_SINGLE_INSTANCE.md).
const storePresses = new Map<number, number[]>();

/** Test seam: forget who pressed how often. */
export function resetPaymentLimits(): void {
  storePresses.clear();
}

function recentStorePresses(storeId: number, now = Date.now()): number[] {
  return (storePresses.get(storeId) ?? []).filter((at) => now - at < STORE_WINDOW_MS);
}

/** Refuses a press over the store's window; counts nothing (a press counts once it committed). */
function checkStorePress(storeId: number): void {
  if (recentStorePresses(storeId).length >= MAX_STORE_PRESSES) {
    throw conflict('Забагато спроб оплати в магазині — спробуйте за кілька хвилин.', 'too_many', {});
  }
}

/** A press that went through: a refused or rolled-back one never uses up the window. */
function noteStorePress(storeId: number, now = Date.now()): void {
  const recent = recentStorePresses(storeId, now);
  recent.push(now);
  storePresses.set(storeId, recent);
}

/**
 * How the payment page sends the buyer to the acquirer (ОП-Д11) and until when:
 * a form it POSTs, or — `GET`, no fields — a page the acquirer opened.
 */
export interface PaymentForm {
  method: 'POST' | 'GET';
  action: string;
  fields: Readonly<Record<string, string>>;
  /** The one origin the payment page adds to its CSP `form-action`. */
  form_origin: string;
  expires_at: string;
}

export function notifyUrl(provider: AcquiringProviderId): string {
  return `${publicBaseUrl()}/api/pos/public/acquiring/${provider}/notify`;
}

function newRef(id: number): string {
  // Ours and unique everywhere (the notification names only it); the random
  // tail keeps a developer's database from reusing a prod `op<id>` at
  // LiqPay's sandbox, which would answer about somebody else's payment.
  return `op${id}-${crypto.randomBytes(4).toString('hex')}`;
}

function formOf(checkout: AcquiringCheckout, expiresAt: Date): PaymentForm {
  return {
    method: checkout.method,
    action: checkout.action,
    fields: checkout.fields,
    form_origin: checkout.formOrigin,
    expires_at: expiresAt.toISOString(),
  };
}

function pageOf(url: string, expiresAt: Date): PaymentForm {
  return { method: 'GET', action: url, fields: {}, form_origin: new URL(url).origin, expires_at: expiresAt.toISOString() };
}

/** An opened page with less than this left is closed for a new one: the buyer needs time to pay. */
export const PAGE_MIN_LEFT_MS = 10 * 60 * 1000;
const PAGE_TIMEOUT_MS = 10_000;

// Presses of one order wait for each other where the acquirer is asked for a
// page: two at once would open two, and either could be paid. In process
// memory: right for the one-replica API (POS_SINGLE_INSTANCE.md).
const orderTurns = new Map<string, Promise<unknown>>();

async function inTurn<T>(key: string, run: () => Promise<T>): Promise<T> {
  const before = orderTurns.get(key) ?? Promise.resolve();
  const mine = before.then(run, run);
  const settled = mine.catch(() => undefined);
  orderTurns.set(key, settled);
  try {
    return await mine;
  } finally {
    if (orderTurns.get(key) === settled) orderTurns.delete(key);
  }
}

type Acquirer = NonNullable<Awaited<ReturnType<typeof acquiringForStore>>>;

/**
 * The buyer pressed «Оплатити» on their order's page. `store` is what the
 * storefront offers THIS request (test keys only to the owner's link).
 */
export async function startPayment(store: ShopStore, rawUuid: unknown, body: { client_uuid?: unknown }): Promise<PaymentForm> {
  const uuid = typeof rawUuid === 'string' ? rawUuid.trim().toLowerCase() : '';
  const pressUuid = typeof body.client_uuid === 'string' ? body.client_uuid.trim().toLowerCase() : '';
  if (!UUID_RE.test(uuid)) throw new PaymentNotFound();
  if (!UUID_RE.test(pressUuid)) throw new PaymentInputError('Оновіть сторінку й натисніть «Оплатити» ще раз.');

  const acquirer = await acquiringForStore(store.id);
  if (!acquirer || !store.settings.payment_methods.includes('card_online')) {
    throw conflict('Оплата карткою зараз недоступна. Зв’яжіться з магазином.', 'card_unavailable', {});
  }
  const { provider } = acquirer;
  if (provider.by === 'form') return pressPay(store, acquirer, uuid, pressUuid);
  return inTurn(`${store.id}:${uuid}`, async () => {
    await closeSpentPages(store.id, acquirer, provider, uuid, pressUuid);
    return pressPay(store, acquirer, uuid, pressUuid);
  });
}

/**
 * Before a new press: the order's page that is about to run out, and one whose
 * card was refused, are closed at the acquirer, so the press opens a page with
 * the full time and only one can be paid. The acquirer refusing to close one
 * (a payment on it has begun) leaves it as it is; a retried press (`pressUuid`
 * known) and one past the order's limit close nothing.
 */
async function closeSpentPages(
  storeId: number,
  acquirer: Acquirer,
  provider: PageAcquiringProvider,
  uuid: string,
  pressUuid: string
): Promise<void> {
  const { rows } = await pool.query(
    `SELECT p.id, p.state, p.provider_payment_id
       FROM pos_online_payments p
       JOIN pos_online_orders o ON o.id = p.order_id
      WHERE o.store_id = $1 AND o.client_uuid = $2
        AND p.provider = $3 AND p.public_key = $4 AND p.testing = $5
        AND p.page_url IS NOT NULL AND p.provider_payment_id IS NOT NULL AND p.expires_at > NOW()
        AND (p.state = 'failed'
             OR (p.state IN ('created', 'pending') AND p.expires_at < NOW() + ($6 || ' milliseconds')::interval))
        AND (SELECT count(*) FILTER (WHERE e.data->>'client_uuid' = $7) = 0 AND count(*) < $8
               FROM pos_online_payment_events e
               JOIN pos_online_payments q ON q.id = e.payment_id
              WHERE q.order_id = p.order_id AND e.source = 'checkout')`,
    [
      storeId,
      uuid,
      provider.id,
      provider.keyId(acquirer.creds),
      acquirer.testing,
      String(PAGE_MIN_LEFT_MS),
      pressUuid,
      MAX_PRESSES,
    ]
  );
  for (const row of rows) {
    const paymentId = Number(row.id);
    let closed: boolean;
    try {
      closed = await provider.closePage(
        { creds: acquirer.creds, signal: AbortSignal.timeout(PAGE_TIMEOUT_MS) },
        String(row.provider_payment_id)
      );
    } catch (error) {
      logger.warn('Online pay: a page was not closed', {
        storeId,
        paymentId,
        kind: error instanceof AcquiringError ? error.kind : 'unknown',
      });
      continue;
    }
    if (closed && row.state !== 'failed') {
      await pool.query(
        `UPDATE pos_online_payments SET state = 'expired', updated_at = NOW()
          WHERE id = $1 AND state IN ('created', 'pending')`,
        [paymentId]
      );
    }
  }
}

/** One press: the attempt it is about, recorded, and the way to the acquirer's page. */
async function pressPay(store: ShopStore, acquirer: Acquirer, uuid: string, pressUuid: string): Promise<PaymentForm> {
  const { provider } = acquirer;
  const keyId = provider.keyId(acquirer.creds);
  // Set where the acquirer must still be asked for the page, once the attempt is committed.
  let toOpen: { provider: PageAcquiringProvider; attemptId: number; input: AcquiringCheckoutInput; fresh: boolean } | null = null;
  let form: PaymentForm | null = null;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query(
      `SELECT id, number, status, payment, total_cents, sale_id, reserved_until, reserve_released_at, client_uuid
         FROM pos_online_orders WHERE store_id = $1 AND client_uuid = $2 FOR UPDATE`,
      [store.id, uuid]
    );
    const order = found.rows[0];
    if (!order) throw new PaymentNotFound();
    const orderId = Number(order.id);
    if (order.payment !== 'card_online') {
      throw conflict('Це замовлення оплачується не карткою на сайті.', 'not_card', {});
    }

    const attempts = await client.query(
      `SELECT id, ref, state, amount_cents, expires_at, testing, public_key, provider, page_url
         FROM pos_online_payments WHERE order_id = $1 ORDER BY id DESC FOR UPDATE`,
      [orderId]
    );
    if (attempts.rows.some((a) => a.state === 'paid' || a.state === 'reversed')) {
      throw conflict('Замовлення вже оплачено.', 'already_paid', {});
    }

    // Whether the order can still be paid is judged before a replay too: a
    // retried press after the order was sold at the till, or after its
    // reserve was lifted, must not hand the buyer a form that still pays.
    if (order.sale_id != null) throw conflict('Замовлення вже продано.', 'sold', {});
    const status = order.status as OrderStatus;
    const lapsed = order.reserved_until != null && new Date(order.reserved_until).getTime() <= Date.now();
    if (!LIVE_ORDER.includes(status) || (status === 'new' && lapsed)) {
      throw conflict('Час на оплату минув — оформіть замовлення ще раз.', 'closed', {});
    }
    if (order.reserve_released_at != null) {
      throw conflict('Товари цього замовлення вже не зарезервовано — зв’яжіться з магазином.', 'reserve_released', {});
    }

    // The same press again (a network retry): the same form, nothing counted.
    const replay = await client.query(
      `SELECT e.payment_id FROM pos_online_payment_events e
         JOIN pos_online_payments p ON p.id = e.payment_id
        WHERE p.order_id = $1 AND e.source = 'checkout' AND e.data->>'client_uuid' = $2
        ORDER BY e.id DESC LIMIT 1`,
      [orderId, pressUuid]
    );
    if (replay.rows[0]) {
      const attempt = attempts.rows.find((a) => Number(a.id) === Number(replay.rows[0].payment_id));
      if (attempt && (attempt.state === 'created' || attempt.state === 'pending') && attempt.provider === provider.id) {
        const expiresAt = new Date(attempt.expires_at);
        if (provider.by === 'form') {
          await client.query('COMMIT');
          const input = await checkoutInput(store, provider.id, order, String(attempt.ref), Number(attempt.amount_cents), expiresAt);
          return formOf(provider.checkout(acquirer.creds, input), expiresAt);
        }
        if (attempt.page_url && expiresAt.getTime() > Date.now()) {
          await client.query('COMMIT');
          return pageOf(String(attempt.page_url), expiresAt);
        }
      }
    }

    const presses = await client.query(
      `SELECT count(*)::int AS n FROM pos_online_payment_events e
         JOIN pos_online_payments p ON p.id = e.payment_id
        WHERE p.order_id = $1 AND e.source = 'checkout'`,
      [orderId]
    );
    if (Number(presses.rows[0].n) >= MAX_PRESSES) {
      throw conflict('Забагато спроб оплати цього замовлення. Зв’яжіться з магазином.', 'too_many_tries', {});
    }
    checkStorePress(store.id);

    let expiresAt = new Date(Date.now() + CARD_HOLD_MINUTES * 60 * 1000);
    // One live attempt: one LiqPay has not closed and the clock has not run
    // out on. An attempt made with other keys (a test one once the keys became
    // real, or keys the owner replaced) is not reused: its notification will
    // be signed with the keys it was made with.
    const live = attempts.rows.find(
      (a) =>
        (a.state === 'created' || a.state === 'pending') &&
        new Date(a.expires_at).getTime() > Date.now() &&
        a.provider === provider.id &&
        a.testing === acquirer.testing &&
        (a.public_key == null || a.public_key === keyId)
    );
    let attemptId: number;
    let ref: string;
    let amount: number;
    if (live) {
      attemptId = Number(live.id);
      ref = String(live.ref);
      amount = Number(live.amount_cents);
      // An open page keeps the deadline it was opened with; anything else gets a new one.
      if (provider.by === 'page' && live.page_url) expiresAt = new Date(live.expires_at);
      await client.query(`UPDATE pos_online_payments SET expires_at = $2, updated_at = NOW() WHERE id = $1`, [
        attemptId,
        expiresAt,
      ]);
    } else {
      // An attempt still open but out of time is closed here: a new one with
      // a new `ref` takes its place.
      await client.query(
        `UPDATE pos_online_payments SET state = 'expired', updated_at = NOW()
          WHERE order_id = $1 AND state IN ('created', 'pending')`,
        [orderId]
      );
      const next = await client.query(`SELECT nextval(pg_get_serial_sequence('pos_online_payments', 'id')) AS id`);
      attemptId = Number(next.rows[0].id);
      ref = newRef(attemptId);
      amount = Number(order.total_cents);
      await client.query(
        `INSERT INTO pos_online_payments
           (id, store_id, order_id, provider, ref, client_uuid, amount_cents, currency, testing, expires_at, public_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'UAH', $8, $9, $10)`,
        [
          attemptId,
          store.id,
          orderId,
          provider.id,
          ref,
          pressUuid,
          amount,
          acquirer.testing,
          expiresAt,
          keyId,
        ]
      );
    }
    // The goods are held exactly as long as LiqPay will take the money. An
    // order held until shipping (a confirmed one) keeps that.
    await client.query(
      `UPDATE pos_online_orders SET reserved_until = $2, updated_at = NOW()
        WHERE id = $1 AND reserved_until IS NOT NULL`,
      [orderId, expiresAt]
    );
    await recordEvent(client, {
      paymentId: attemptId,
      storeId: store.id,
      ref,
      source: 'checkout',
      signature: 'none',
      providerStatus: null,
      data: { client_uuid: pressUuid, expires_at: expiresAt.toISOString() },
      outcome: live ? 'renewed' : 'issued',
    });
    const input = await checkoutInput(store, provider.id, order, ref, amount, expiresAt);
    if (provider.by === 'form') form = formOf(provider.checkout(acquirer.creds, input), expiresAt);
    else if (live?.page_url) form = pageOf(String(live.page_url), expiresAt);
    // No page yet: a new attempt, or one whose opening was cut short by a restart — nobody has that page's address.
    else toOpen = { provider, attemptId, input, fresh: !live };
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  if (toOpen) form = await openPage(store.id, acquirer, toOpen);
  noteStorePress(store.id);
  return form!;
}

/**
 * Ask the acquirer for the attempt's page. A failure hands out no address, so
 * nobody can pay by whatever it may have opened: the press leaves nothing —
 * its record goes, and with a fresh attempt the attempt too — and uses up none
 * of the order's five.
 */
async function openPage(
  storeId: number,
  acquirer: Acquirer,
  opening: { provider: PageAcquiringProvider; attemptId: number; input: AcquiringCheckoutInput; fresh: boolean }
): Promise<PaymentForm> {
  const { provider, attemptId, input, fresh } = opening;
  try {
    const page = await provider.openPage(
      { creds: acquirer.creds, signal: AbortSignal.timeout(PAGE_TIMEOUT_MS) },
      input
    );
    await pool.query(
      `UPDATE pos_online_payments SET page_url = $2, provider_payment_id = $3, updated_at = NOW() WHERE id = $1`,
      [attemptId, page.url, page.providerPaymentId]
    );
    return pageOf(page.url, input.expiresAt!);
  } catch (error) {
    await pool.query(
      `DELETE FROM pos_online_payment_events
        WHERE id = (SELECT max(id) FROM pos_online_payment_events WHERE payment_id = $1 AND source = 'checkout')`,
      [attemptId]
    );
    if (fresh) {
      await pool.query(`DELETE FROM pos_online_payments WHERE id = $1 AND page_url IS NULL AND state = 'created'`, [attemptId]);
    }
    logger.warn('Online pay: the acquirer opened no page', {
      storeId,
      kind: error instanceof AcquiringError ? error.kind : 'unknown',
    });
    throw error;
  }
}

async function checkoutInput(
  store: ShopStore,
  provider: AcquiringProviderId,
  order: Record<string, unknown>,
  ref: string,
  amountCents: number,
  expiresAt: Date
): Promise<AcquiringCheckoutInput> {
  const base = (await shopLinkBase(store.id)) ?? `${publicBaseUrl()}`;
  return {
    ref,
    amountCents,
    description: `Замовлення І-${Number(order.number)}, ${store.name}`,
    serverUrl: notifyUrl(provider),
    // `paid=1` only tells the storefront that the buyer comes from the payment
    // page (ОП-Д31): it says «Перевіряємо оплату» meanwhile. It proves nothing.
    resultUrl: `${base}/order/${String(order.client_uuid)}?paid=1`,
    expiresAt,
  };
}

export class PaymentInputError extends Error {}
export class PaymentNotFound extends Error {}

// ── the acquirer's word ─────────────────────────────────────────────

interface EventRow {
  paymentId: number | null;
  storeId: number | null;
  ref: string | null;
  source: 'notify' | 'status' | 'checkout';
  signature: 'ok' | 'bad' | 'none';
  providerStatus: string | null;
  data: Record<string, unknown>;
  outcome: string;
}

async function recordEvent(db: Db, row: EventRow): Promise<void> {
  await db.query(
    `INSERT INTO pos_online_payment_events
       (payment_id, store_id, ref, source, signature, provider_status, data, outcome)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
    [
      row.paymentId,
      row.storeId,
      row.ref,
      row.source,
      row.signature,
      row.providerStatus,
      // The payer's name, phone, e-mail and address never reach the journal.
      JSON.stringify(stripPersonal(row.data)),
      row.outcome,
    ]
  );
}

/**
 * Rows a message we could not trust may write to the journal in
 * `STORE_WINDOW_MS`, for every store together. The notification address is
 * public: an unknown `order_id` or a bad signature costs a caller nothing, so
 * such a row keeps no body and stops being written past this — logged only.
 * In process memory, right for the one-replica API (POS_SINGLE_INSTANCE.md).
 */
export const MAX_UNTRUSTED_ROWS = 200;
let untrustedRows: number[] = [];

/** Test seam: forget the untrusted rows written. */
export function resetUntrustedRows(): void {
  untrustedRows = [];
}

/** Record a message we could not trust: no body, and only while under the window's cap. */
async function recordUntrusted(row: EventRow, now = Date.now()): Promise<void> {
  untrustedRows = untrustedRows.filter((at) => now - at < STORE_WINDOW_MS);
  if (untrustedRows.length >= MAX_UNTRUSTED_ROWS) {
    logger.warn('Online pay: an untrusted notification was not journalled', { outcome: row.outcome });
    return;
  }
  untrustedRows.push(now);
  await recordEvent(pool, { ...row, data: {} });
}

export interface NotificationResult {
  /**
   * What the acquirer is answered: 200 — we have it (or it can never be
   * applied); 400 — not the acquirer's; 503 — whether it is cannot be told now
   * (mono did not give its key), so let it send the message again.
   */
  http: 200 | 400 | 503;
  outcome: string;
  /** A sale this made, whose receipt the caller registers after answering. */
  saleId: number | null;
  storeId: number | null;
}

/** How long a notification waits for the acquirer's key before it is answered 503. */
const VERIFY_TIMEOUT_MS = 8_000;

/**
 * An acquirer's server-to-server notification, as the route of `provider` read
 * it. The store is the attempt's: found by our `ref`, then the message is
 * checked with THAT store's key. Nothing changes for a message we cannot trust.
 */
export async function handleNotification(provider: AcquiringProviderId, message: unknown): Promise<NotificationResult> {
  const claim = getAcquiringProvider(provider).claim(message);
  if (!claim) return { http: 400, outcome: 'unreadable', saleId: null, storeId: null };
  const { ref, providerStatus: status, raw: decoded } = claim;

  const found = await pool.query(
    `SELECT id, store_id, state, public_key, provider_payment_id
       FROM pos_online_payments WHERE ref = $1 AND provider = $2`,
    [ref, provider]
  );
  const attempt = found.rows[0];
  if (!attempt) {
    await recordUntrusted({
      paymentId: null,
      storeId: null,
      ref,
      source: 'notify',
      signature: 'none',
      providerStatus: status,
      data: decoded,
      outcome: 'unknown_ref',
    });
    // Not ours: a retry would not make it ours.
    return { http: 200, outcome: 'unknown_ref', saleId: null, storeId: null };
  }
  const storeId = Number(attempt.store_id);
  const paymentId = Number(attempt.id);

  const stored = await storedAcquiring(storeId);
  if (!stored) {
    await recordEvent(pool, {
      paymentId,
      storeId,
      ref,
      source: 'notify',
      signature: 'none',
      providerStatus: status,
      data: decoded,
      outcome: 'no_keys',
    });
    // Without the keys it cannot be checked; the reconcile (ОП2-В) asks LiqPay
    // itself once keys are back.
    return { http: 200, outcome: 'no_keys', saleId: null, storeId };
  }

  let event: AcquiringEvent;
  try {
    if (stored.provider.id !== provider) {
      // The store has moved to another acquirer: there is no key to check this with.
      throw new AcquiringError('Повідомлення еквайра, ключів якого в магазину вже немає', 'auth_rejected');
    }
    event = await stored.provider.readNotification(stored.creds, message, AbortSignal.timeout(VERIFY_TIMEOUT_MS));
    if (stored.provider.by === 'page' && event.providerPaymentId !== attempt.provider_payment_id) {
      // mono may sign every merchant's messages with one key, so somebody else's
      // own paid invoice that names our `ref` and our address would verify. Only
      // the invoice WE opened for this attempt is this attempt's money.
      throw new AcquiringError('Повідомлення про рахунок, якого ми не відкривали', 'auth_rejected');
    }
  } catch (error) {
    const kind = error instanceof AcquiringError ? error.kind : 'unknown';
    if (kind === 'unavailable') {
      logger.warn('Online pay: a notification could not be checked now', { storeId });
      return { http: 503, outcome: 'unverified', saleId: null, storeId };
    }
    const row: EventRow = {
      paymentId: null,
      storeId,
      ref,
      source: 'notify',
      signature: kind === 'auth_rejected' ? 'bad' : 'ok',
      providerStatus: status,
      data: decoded,
      outcome: kind === 'auth_rejected' ? 'bad_signature' : 'unreadable',
    };
    if (kind === 'auth_rejected') await recordUntrusted(row);
    else await recordEvent(pool, row);
    // The message names the key the attempt was made with, and the store
    // has other keys now: most likely LiqPay's own notification about a
    // payment begun before the owner replaced the keys. It cannot be trusted,
    // so nothing moves — but the owner looks, instead of money vanishing.
    if (
      kind === 'auth_rejected' &&
      (attempt.state === 'created' || attempt.state === 'pending') &&
      attempt.public_key != null &&
      (claim.keyId === null || claim.keyId === attempt.public_key) &&
      attempt.public_key !== stored.provider.keyId(stored.creds)
    ) {
      await setAttention(pool, paymentId, 'keys_changed');
    }
    logger.warn('Online pay: a notification was refused', { storeId, kind });
    return { http: kind === 'auth_rejected' ? 400 : 200, outcome: kind === 'auth_rejected' ? 'bad_signature' : 'unreadable', saleId: null, storeId };
  }

  const applied = await applyEvent(paymentId, event, 'notify');
  return { http: 200, outcome: applied.outcome, saleId: applied.saleId, storeId };
}

const RANK: Record<AttemptState, number> = { created: 0, pending: 1, failed: 2, expired: 2, paid: 3, reversed: 4 };

/** Does `next` move an attempt that is `current`? */
function moves(current: AttemptState, next: AttemptState): boolean {
  // The same `order_id` may still be paid after a decline or after our clock
  // ran out (§13.7, step 7): money wins over «failed» and «expired».
  if (next === 'paid') return current !== 'paid' && current !== 'reversed';
  if (next === 'reversed') return current === 'paid';
  return RANK[next] > RANK[current];
}

/** The service row «Сайт» of a store (ОП-Д12), made the first time it is needed. */
export async function siteSellerId(db: Db, storeId: number): Promise<number> {
  await db.query(
    `INSERT INTO pos_staff (store_id, role, display_name, is_active, service)
     VALUES ($1, 'seller', 'Сайт', FALSE, 'website')
     ON CONFLICT (store_id, service) WHERE service IS NOT NULL DO NOTHING`,
    [storeId]
  );
  const { rows } = await db.query(`SELECT id FROM pos_staff WHERE store_id = $1 AND service = 'website'`, [storeId]);
  return Number(rows[0].id);
}

/** The sale's key: one attempt, one sale, however often LiqPay says `success`. */
function saleUuidOf(ref: string): string {
  const hex = crypto.createHash('sha256').update(`online-pay:${ref}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Apply one thing the acquirer said about attempt `paymentId`, once. The
 * order is locked, then the attempt — the order the till's sale takes them
 * in. A real `paid` sells the order here unless the store's receipt is the
 * till's at handover; the sale's receipt is the caller's, after the commit.
 */
export async function applyEvent(
  paymentId: number,
  event: AcquiringEvent,
  source: 'notify' | 'status'
): Promise<{ outcome: string; saleId: number | null }> {
  const peek = await pool.query(`SELECT store_id, order_id FROM pos_online_payments WHERE id = $1`, [paymentId]);
  if (!peek.rows[0]) return { outcome: 'unknown_ref', saleId: null };
  const storeId = Number(peek.rows[0].store_id);
  const orderId = peek.rows[0].order_id == null ? null : Number(peek.rows[0].order_id);
  const stored = await storedAcquiring(storeId);
  const fiscalises = await fiscalService.fiscalisesStore(storeId);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const order = orderId
      ? (
          await client.query(
            `SELECT id, status, sale_id, reserved_until FROM pos_online_orders WHERE id = $1 FOR UPDATE`,
            [orderId]
          )
        ).rows[0]
      : undefined;
    const attempt = (
      await client.query(`SELECT * FROM pos_online_payments WHERE id = $1 FOR UPDATE`, [paymentId])
    ).rows[0];
    const current = attempt.state as AttemptState;
    const next: AttemptState = event.state;
    let outcome: string;
    let saleId: number | null = null;

    if (event.ref !== attempt.ref) {
      outcome = 'unknown_ref';
    } else if (event.amountCents !== Number(attempt.amount_cents) || event.currency !== attempt.currency) {
      // Never money we did not ask for: no state, no sale — the owner looks.
      outcome = 'amount_mismatch';
      if (next === 'paid') {
        await client.query(
          `UPDATE pos_online_payments SET attention = 'amount_mismatch', attention_seen_at = NULL, updated_at = NOW()
            WHERE id = $1`,
          [paymentId]
        );
      }
    } else if (!moves(current, next)) {
      outcome = current === next ? 'duplicate' : 'stale';
      // The buyer's card refused again on LiqPay's open page: the newest reason.
      if (current === next && next !== 'paid') {
        await client.query(
          `UPDATE pos_online_payments SET decline = $2, error_code = $3, provider_status = $4, updated_at = NOW()
            WHERE id = $1`,
          [paymentId, event.decline, event.errorCode, event.providerStatus]
        );
      }
    } else {
      outcome = 'applied';
      await client.query(
        `UPDATE pos_online_payments
            SET state = $2, provider_status = $3, provider_payment_id = COALESCE($4, provider_payment_id),
                decline = $5, error_code = $6,
                card_mask = COALESCE($7, card_mask), pay_type = COALESCE($8, pay_type),
                rrn = COALESCE($9, rrn), auth_code = COALESCE($10, auth_code),
                paid_at = CASE WHEN $2 = 'paid' THEN NOW() ELSE paid_at END,
                attention = CASE WHEN $2 = 'reversed' THEN 'reversed' ELSE attention END,
                updated_at = NOW()
          WHERE id = $1`,
        [
          paymentId,
          next,
          event.providerStatus,
          event.providerPaymentId,
          next === 'paid' ? null : event.decline,
          next === 'paid' ? null : event.errorCode,
          event.cardMask,
          event.payType,
          event.rrn,
          event.authCode,
        ]
      );

      if (next === 'paid' && attempt.testing) {
        // ОП-Д13: LiqPay's test money is never takings or a receipt.
        outcome = 'testing';
      } else if (next === 'paid' && !order) {
        outcome = 'order_missing';
        await setAttention(client, paymentId, 'order_missing');
      } else if (next === 'paid' && order) {
        const sold = order.sale_id != null;
        const closed = !LIVE_ORDER.includes(order.status as OrderStatus);
        await addEvent(client, storeId, orderId!, 'paid_online', null, {
          payment_id: paymentId,
          amount_cents: event.amountCents,
        });
        // Another attempt of this order was already paid (LiqPay may pay an
        // older one after a newer one, §13.7 step 7): the buyer paid twice.
        // When that one has a sale, `already_sold` says it; when it has none
        // yet — the receipt is the till's at handover, or its sale was
        // refused — this payment waits for the owner and sells nothing.
        const otherPaid = await client.query(
          `SELECT 1 FROM pos_online_payments
            WHERE order_id = $1 AND id <> $2 AND NOT testing AND state IN ('paid', 'reversed')
            LIMIT 1`,
          [orderId, paymentId]
        );
        if (sold) {
          // Sold at the till before the money came (cash, most likely): two
          // payments for one order — the owner returns one.
          outcome = 'already_sold';
          await setAttention(client, paymentId, 'already_sold');
        } else if (otherPaid.rows.length > 0) {
          outcome = 'double_paid';
          await setAttention(client, paymentId, 'double_paid');
        } else if ((stored?.receiptAt ?? 'payment') === 'handover') {
          // ОП-Д19: the till sells it when the order leaves; until then the
          // goods stay held, whatever the clock of the payment said.
          await client.query(
            `UPDATE pos_online_orders SET reserved_until = NULL, updated_at = NOW()
              WHERE id = $1 AND status IN ('new', 'confirmed', 'packed')`,
            [orderId]
          );
          if (closed) await setAttention(client, paymentId, 'paid_closed_order');
        } else {
          saleId = await sellTx(client, storeId, orderId!, paymentId, String(attempt.ref), fiscalises);
          if (saleId === null) outcome = 'sale_refused';
          else if (closed) await setAttention(client, paymentId, 'paid_closed_order');
        }
      }
    }

    await recordEvent(client, {
      paymentId,
      storeId,
      ref: event.ref,
      source,
      signature: source === 'notify' ? 'ok' : 'none',
      providerStatus: event.providerStatus,
      data: { ...event.raw },
      outcome,
    });
    await client.query(
      `UPDATE pos_online_payments SET checked_at = CASE WHEN $2 = 'status' THEN NOW() ELSE checked_at END WHERE id = $1`,
      [paymentId, source]
    );
    await client.query('COMMIT');
    if (outcome === 'applied' || outcome === 'sale_refused') {
      logger.info('Online pay: payment state', { storeId, paymentId, state: next, outcome, saleId });
    }
    return { outcome, saleId };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function setAttention(db: Db, paymentId: number, code: string): Promise<void> {
  await db.query(
    `UPDATE pos_online_payments SET attention = $2, attention_seen_at = NULL, updated_at = NOW() WHERE id = $1`,
    [paymentId, code]
  );
}

/**
 * The paid order sold by «Сайт», inside the payment's transaction — in a
 * savepoint, so a sale the rules refuse (a product moved to another
 * register, a line taken out of the catalogue) leaves the payment recorded
 * and the order on «Потребує уваги» instead of failing LiqPay's notification.
 */
async function sellTx(
  client: Db,
  storeId: number,
  orderId: number,
  paymentId: number,
  ref: string,
  fiscalises: boolean
): Promise<number | null> {
  const staffId = await siteSellerId(client, storeId);
  await client.query('SAVEPOINT online_sale');
  try {
    const result = await salesService.completeSaleTx(client as never, {
      storeId,
      staffId,
      items: [],
      // Replaced by the paid attempt itself (`order-payment.ts`): one card payment of what LiqPay took.
      payments: [],
      online_order_id: orderId,
      client_uuid: saleUuidOf(ref),
      fiscal_status: fiscalises ? 'pending' : 'none',
      cash_rounding: 0,
    });
    await client.query('RELEASE SAVEPOINT online_sale');
    return result.saleId;
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT online_sale');
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Online pay: the paid order could not be sold', { storeId, orderId, paymentId, message });
    await client.query(
      `UPDATE pos_online_payments SET attention = 'sale_refused', attention_seen_at = NULL, error_code = $2, updated_at = NOW()
        WHERE id = $1`,
      [paymentId, message.slice(0, 300)]
    );
    return null;
  }
}

// ── the reconcile (ОП2-В) ───────────────────────────────────────────

/** An attempt younger than this waits for LiqPay's own notification first. */
const RECONCILE_MIN_AGE_MS = 2 * 60 * 1000;
/** One attempt is asked about at most this often. */
const RECHECK_MS = 4 * 60 * 1000;
/** After its time ran out an open attempt gets one more look before it is closed. */
const EXPIRY_GRACE_MS = 2 * 60 * 1000;
/**
 * LiqPay silent — or still saying «in progress» — this long past an attempt's
 * end: closed, and the owner looks. A closed attempt is still asked about for
 * as long (`EXPIRED_WATCH_MS`), so a payment that went through after all, its
 * notification lost, is found.
 */
const UNREACHABLE_MS = 2 * 60 * 60 * 1000;
const EXPIRED_WATCH_MS = UNREACHABLE_MS;
/** A declined attempt may still be paid on LiqPay's open page (§13.7, step 7): asked about this long past its end. */
const FAILED_WATCH_MS = FAILED_WATCH_MINUTES * 60 * 1000;
/** Attempts one pass asks about. */
const RECONCILE_BATCH = 50;
const STATUS_TIMEOUT_MS = 10_000;
/**
 * Days a payment taken by card on the website may wait for the till's sale at
 * handover (ОП-Д19) before the order is on «Потребує уваги».
 */
export const HANDOVER_ATTENTION_DAYS = 3; // ОП-Д20, the owner's word of 2026-12-16

export interface ReconcileResult {
  /** Attempts LiqPay was asked about. */
  checked: number;
  /** Those whose state the answer moved. */
  applied: number;
  /** Attempts closed because their time ran out unpaid. */
  expired: number;
  /** Sales the answers made — their receipts are the caller's to register. */
  sales: Array<{ storeId: number; saleId: number }>;
}

/** Close an attempt that is still open: nobody paid it in its time. */
async function expireAttempt(
  attempt: { id: number; storeId: number; ref: string },
  attention: string | null
): Promise<boolean> {
  const { rows } = await pool.query(
    `UPDATE pos_online_payments
        SET state = 'expired',
            attention = CASE WHEN $2::text IS NOT NULL AND attention IS NULL THEN $2 ELSE attention END,
            attention_seen_at = CASE WHEN $2::text IS NOT NULL AND attention IS NULL THEN NULL ELSE attention_seen_at END,
            updated_at = NOW()
      WHERE id = $1 AND state IN ('created', 'pending')
      RETURNING id`,
    [attempt.id, attention]
  );
  if (rows.length === 0) return false;
  await recordEvent(pool, {
    paymentId: attempt.id,
    storeId: attempt.storeId,
    ref: attempt.ref,
    source: 'status',
    signature: 'none',
    providerStatus: null,
    data: {},
    outcome: attention ? `expired_${attention}` : 'expired',
  });
  return true;
}

/**
 * The cron (every five minutes, §15.3 step 5): what LiqPay says about the attempts it did
 * not tell us about — `try_again` sends no notification, a notification can
 * be lost, a store's keys can be missing when one comes — applied by the same
 * `applyEvent`; and an attempt whose time ran out unpaid is closed, which is
 * what lets `expireOnlineOrders` close its order. An attempt asked with keys
 * other than the ones it was made with would be asked about another
 * merchant's payment, so it is not asked: past its end it is closed and the
 * owner looks.
 */
export async function reconcilePayments(opts: { storeId?: number; minAgeMs?: number } = {}): Promise<ReconcileResult> {
  const result: ReconcileResult = { checked: 0, applied: 0, expired: 0, sales: [] };
  const { rows } = await pool.query(
    `SELECT id, store_id, ref, state, expires_at, public_key, provider, provider_payment_id
       FROM pos_online_payments
      WHERE state IN ('created', 'pending', 'failed', 'expired')
        AND created_at < NOW() - ($1 || ' milliseconds')::interval
        AND (checked_at IS NULL OR checked_at < NOW() - ($2 || ' milliseconds')::interval)
        -- A declined attempt can still be paid on LiqPay's open page, and a
        -- closed one may have gone through with its notification lost: both
        -- are asked about for a while past their end.
        AND (state <> 'failed' OR expires_at > NOW() - ($3 || ' milliseconds')::interval)
        AND (state <> 'expired' OR expires_at > NOW() - ($5 || ' milliseconds')::interval)
        AND ($4::bigint IS NULL OR store_id = $4::bigint)
      ORDER BY checked_at NULLS FIRST, id
      LIMIT ${RECONCILE_BATCH}`,
    [
      String(opts.minAgeMs ?? RECONCILE_MIN_AGE_MS),
      String(RECHECK_MS),
      String(FAILED_WATCH_MS),
      opts.storeId ?? null,
      String(EXPIRED_WATCH_MS),
    ]
  );
  const keysOf = new Map<number, Awaited<ReturnType<typeof storedAcquiring>>>();
  for (const row of rows) {
    // One attempt's failure never stops the pass: the others and the
    // handover marks below still go.
    try {
      await reconcileOne(row, keysOf, result);
    } catch (error) {
      logger.error('Online pay: an attempt could not be reconciled', {
        paymentId: Number(row.id),
        storeId: Number(row.store_id),
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // ОП-Д19: money taken on the website that no till sale has taken for days.
  await pool.query(
    `UPDATE pos_online_payments
        SET attention = 'handover_waiting', attention_seen_at = NULL, updated_at = NOW()
      WHERE state = 'paid' AND NOT testing AND sale_id IS NULL AND attention IS NULL
        AND paid_at < NOW() - make_interval(days => $1)
        AND ($2::bigint IS NULL OR store_id = $2::bigint)`,
    [HANDOVER_ATTENTION_DAYS, opts.storeId ?? null]
  );
  return result;
}

/** One attempt of `reconcilePayments`: ask LiqPay, apply, close what ran out. */
async function reconcileOne(
  row: Record<string, any>,
  keysOf: Map<number, Awaited<ReturnType<typeof storedAcquiring>>>,
  result: ReconcileResult
): Promise<void> {
  const attempt = { id: Number(row.id), storeId: Number(row.store_id), ref: String(row.ref) };
  const open = row.state === 'created' || row.state === 'pending';
  const pastEnd = Date.now() - new Date(row.expires_at).getTime();
  // Asked now, whatever the answer: the next pass takes the others first.
  await pool.query(`UPDATE pos_online_payments SET checked_at = NOW() WHERE id = $1`, [attempt.id]);

  if (!keysOf.has(attempt.storeId)) keysOf.set(attempt.storeId, await storedAcquiring(attempt.storeId));
  const stored = keysOf.get(attempt.storeId) ?? null;
  const sameKeys =
    stored != null &&
    stored.provider.id === row.provider &&
    (row.public_key == null || row.public_key === stored.provider.keyId(stored.creds));
  if (!sameKeys) {
    if (open && pastEnd > EXPIRY_GRACE_MS && (await expireAttempt(attempt, 'unchecked'))) result.expired += 1;
    return;
  }

  let event: AcquiringEvent | null;
  try {
    event = await stored.provider.status(
      { creds: stored.creds, signal: AbortSignal.timeout(STATUS_TIMEOUT_MS) },
      attempt.ref,
      row.provider_payment_id as string | null
    );
    result.checked += 1;
  } catch (error) {
    logger.warn('Online pay: the acquirer did not answer about an attempt', {
      storeId: attempt.storeId,
      paymentId: attempt.id,
      kind: error instanceof AcquiringError ? error.kind : 'unknown',
    });
    if (open && pastEnd > UNREACHABLE_MS && (await expireAttempt(attempt, 'unchecked'))) result.expired += 1;
    return;
  }

  if (event && event.ref === attempt.ref) {
    const applied = await applyEvent(attempt.id, event, 'status');
    if (applied.outcome !== 'duplicate' && applied.outcome !== 'stale') result.applied += 1;
    if (applied.saleId != null) result.sales.push({ storeId: attempt.storeId, saleId: applied.saleId });
  }
  if (!open) return;
  // LiqPay says the payment is still in progress (3DS, a code, the bank
  // thinking): the attempt stays open — and its order held — until LiqPay
  // decides, or until it has said nothing else for `UNREACHABLE_MS`.
  if (event && event.ref === attempt.ref && event.state === 'pending') {
    if (pastEnd > UNREACHABLE_MS && (await expireAttempt(attempt, 'unchecked'))) result.expired += 1;
    return;
  }
  // Still open after its end and LiqPay's answer: nobody is paying it. It is
  // still asked about for `EXPIRED_WATCH_MS`, and a payment that comes after
  // all wins (`moves`: paid beats expired).
  if (pastEnd > EXPIRY_GRACE_MS && (await expireAttempt(attempt, null))) result.expired += 1;
}

// ── the receipt ─────────────────────────────────────────────────────

/**
 * Register the receipt of a sale the website made. Never voids it: the money
 * is taken whatever the ПРРО says. A refusal before the document exists leaves
 * the sale `pending` for `fiscalizePaidSales`; one after is the ledger's own
 * retry.
 */
export async function fiscalizeOnlineSale(storeId: number, saleId: number): Promise<'done' | 'pending' | 'off'> {
  const sale = await salesService.getSale(storeId, saleId);
  if (!sale || sale.status === 'voided') return 'off';
  let gate: fiscalService.FiscalGate;
  try {
    gate = await fiscalService.preflight(
      storeId,
      Number(sale.staff_id),
      null,
      'sale',
      await fiscalService.registerOfSale(saleId)
    );
  } catch (error) {
    logger.warn('Online pay: the receipt waits for the ПРРО', {
      storeId,
      saleId,
      message: error instanceof Error ? error.message : String(error),
    });
    return 'pending';
  }
  if (!gate.on) return 'off';
  try {
    const fiscal = await fiscalService.fiscalizeSale(gate, { ...sale, customer_phone: sale.customer_phone });
    return fiscal.status === 'done' ? 'done' : 'pending';
  } catch (error) {
    logger.warn('Online pay: the receipt was not registered yet', {
      storeId,
      saleId,
      message: error instanceof Error ? error.message : String(error),
    });
    return 'pending';
  }
}

/**
 * The cron: sales the website made whose receipt never got a ledger document
 * (the ПРРО was down when the money came, no shift could open). Unlike
 * `adoptOrphanedSales` it needs no shift opened before the sale — at three in
 * the night there is none. Not registered within the hour: «Потребує уваги».
 */
export async function fiscalizePaidSales(opts: { storeId?: number; graceMs?: number } = {}): Promise<number> {
  // Only the sales «Сайт» made: a till's sale at handover (ОП-Д19) is the
  // till's, and its orphan is `adoptOrphanedSales`' — through the till's
  // shift and device, which this cron has neither of. The longest-untried
  // first, so a receipt the ПРРО keeps refusing (or a store that switched
  // its ПРРО off) goes to the back and never starves the ones behind it.
  const { rows } = await pool.query(
    `SELECT p.id AS payment_id, s.id, s.store_id
       FROM pos_online_payments p
       JOIN pos_sales s ON s.id = p.sale_id
       JOIN pos_staff st ON st.id = s.staff_id AND st.service = 'website'
       LEFT JOIN pos_fiscal_receipts r ON r.sale_id = s.id AND r.doc_type = 'sale'
      WHERE s.fiscal_status IN ('pending', 'failed') AND s.status <> 'voided' AND r.id IS NULL
        AND s.created_at < NOW() - ($1 || ' milliseconds')::interval
        AND ($2::bigint IS NULL OR s.store_id = $2::bigint)
      ORDER BY p.receipt_tried_at NULLS FIRST, s.created_at
      LIMIT 20`,
    [String(opts.graceMs ?? RECEIPT_GRACE_MS), opts.storeId ?? null]
  );
  let done = 0;
  for (const row of rows) {
    await pool.query(`UPDATE pos_online_payments SET receipt_tried_at = NOW() WHERE id = $1`, [row.payment_id]);
    if ((await fiscalizeOnlineSale(Number(row.store_id), Number(row.id))) === 'done') done += 1;
  }
  await pool.query(
    `UPDATE pos_online_payments p
        SET attention = 'receipt_pending', attention_seen_at = NULL, updated_at = NOW()
       FROM pos_sales s, pos_staff st
      WHERE s.id = p.sale_id AND st.id = s.staff_id AND st.service = 'website'
        AND s.fiscal_status IN ('pending', 'failed') AND s.status <> 'voided'
        AND s.created_at < NOW() - ($1 || ' milliseconds')::interval
        AND p.attention IS NULL
        AND ($2::bigint IS NULL OR p.store_id = $2::bigint)`,
    [String(RECEIPT_ATTENTION_MS), opts.storeId ?? null]
  );
  return done;
}

// The receipts started right after LiqPay is answered, so a test can wait.
const receiptJobs = new Set<Promise<unknown>>();

/** Register the receipt in the background, after the answer to LiqPay (ОП-Д16). */
export function registerReceiptLater(storeId: number, saleId: number): void {
  const job = fiscalizeOnlineSale(storeId, saleId)
    .catch((error) =>
      logger.error('Online pay: the receipt job failed', {
        storeId,
        saleId,
        message: error instanceof Error ? error.message : String(error),
      })
    )
    .finally(() => receiptJobs.delete(job));
  receiptJobs.add(job);
}

/** Test seam: wait for the receipts started in the background. */
export async function settleReceiptJobs(): Promise<void> {
  await Promise.all([...receiptJobs]);
}
