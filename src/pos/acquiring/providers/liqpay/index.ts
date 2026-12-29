// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/acquiring/providers/liqpay/index.ts — the LiqPay adapter (track ОП,
// phase ОП1; TechDocs/POS_ONLINE_PAYMENT.md §4.2, §13.1). Turns LiqPay's
// strings into our kinds and kopecks; `./client.ts` is the wire.
//
// Rules it keeps:
// - the card is typed only on LiqPay's page (its terms, п. 4.3.7.14): we send
//   `paytypes` and never a card field;
// - never `rro_info` — the receipt is registered by OUR ПРРО, and LiqPay's own
//   fiscalisation would make it two receipts for one payment;
// - no `sender_*`: LiqPay needs none of the buyer's personal data;
// - a notification is trusted only when it is signed with this store's private
//   key AND names this store's public key;
// - money crosses as a decimal STRING with two places, never a float, both
//   ways; an amount with more places is not read as money;
// - a state this adapter does not know is `pending`: neither money we invent
//   nor a failure we report.

import { AcquiringError } from '../../errors.js';
import { liqpayDecline } from '../../declines.js';
import type {
  AcquiringCallCtx,
  AcquiringCheckout,
  AcquiringCheckoutInput,
  AcquiringClaim,
  AcquiringCredentials,
  AcquiringEvent,
  FormAcquiringProvider,
  AcquiringRefund,
  AcquiringState,
} from '../../types.js';
import {
  LIQPAY_API_VERSION,
  LiqPayHttpError,
  apiRequest,
  decodeData,
  encodeData,
  liqpayBaseUrl,
  liqpayOrigin,
  sign,
  signatureMatches,
} from './client.js';

/** The ways to pay a buyer is offered: the same merchant for all (ОП-Д5). No instalments, cash or invoice. */
export const LIQPAY_PAYTYPES = 'card,apay,gpay,privat24';
const REF_MAX = 255;
const DESCRIPTION_MAX = 255;

/**
 * LiqPay's payment states (Callback and «Статус платежу» pages, read
 * 2026-12-12) → ours. Anything not here — `subscribed`, a state LiqPay adds
 * tomorrow — is `pending`.
 */
export const LIQPAY_STATES: Readonly<Record<string, AcquiringState>> = {
  // final
  success: 'paid',
  failure: 'failed',
  error: 'failed',
  reversed: 'reversed',
  // «Платіж успішний, буде зарахований в щодобовій проводці»
  wait_compensation: 'paid',
  // «Грошові кошти за платежем зарезервовані для проведення повернення» — the
  // payment succeeded; a refund of it is under way
  wait_reserve: 'paid',
  // waiting for the buyer or the bank
  '3ds_verify': 'pending',
  captcha_verify: 'pending',
  cvv_verify: 'pending',
  ivr_verify: 'pending',
  otp_verify: 'pending',
  password_verify: 'pending',
  phone_verify: 'pending',
  pin_verify: 'pending',
  senderapp_verify: 'pending',
  p24_verify: 'pending',
  mp_verify: 'pending',
  sender_verify: 'pending',
  receiver_verify: 'pending',
  wait_qr: 'pending',
  wait_sender: 'pending',
  cash_wait: 'pending',
  hold_wait: 'pending',
  invoice_wait: 'pending',
  prepared: 'pending',
  processing: 'pending',
  try_again: 'pending',
  wait_card: 'pending',
  wait_lc: 'pending',
  wait_secure: 'pending',
  // «Кошти з клієнта списані, але магазин ще не пройшов перевірку» — the buyer
  // paid, yet LiqPay cancels it if the shop is not activated in 60 days: the
  // money is not the shop's yet, so the order keeps waiting, never ships.
  wait_accept: 'pending',
};

/** Whole kopecks → LiqPay's «123.45». */
export function centsToAmount(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents <= 0) {
    throw new AcquiringError(`Сума має бути цілою кількістю копійок більше нуля: ${cents}`, 'rejected');
  }
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

/** LiqPay's amount (a number or a string) → whole kopecks; null when it is not money with at most two places. */
export function amountToCents(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const text = String(value).trim();
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(text);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}

/** `2026-12-12 14:30:00` in UTC — LiqPay's `expired_date`. */
export function expiredDate(at: Date): string {
  return at.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '');
}

function keysOf(creds: AcquiringCredentials): { publicKey: string; privateKey: string } {
  const publicKey = creds.public_key?.trim();
  const privateKey = creds.private_key?.trim();
  if (!publicKey || !privateKey) {
    throw new AcquiringError('Не вказано ключі LiqPay', 'not_configured');
  }
  return { publicKey, privateKey };
}

const str = (value: unknown): string | null =>
  value == null || value === '' ? null : typeof value === 'string' ? value : String(value);

/**
 * One payment as LiqPay describes it — a notification or a status answer —
 * as our event. Throws `unknown` for one we cannot read as money.
 */
export function eventOf(json: Readonly<Record<string, unknown>>): AcquiringEvent {
  const providerStatus = str(json.status) ?? '';
  const ref = str(json.order_id);
  const amountCents = amountToCents(json.amount);
  if (!ref || amountCents == null) {
    throw new AcquiringError('LiqPay описав платіж без order_id чи суми', 'unknown', str(json.err_code), json);
  }
  const state = Object.prototype.hasOwnProperty.call(LIQPAY_STATES, providerStatus)
    ? LIQPAY_STATES[providerStatus]
    : 'pending';
  const errorCode = str(json.err_code);
  return {
    ref,
    providerPaymentId: str(json.payment_id),
    state,
    providerStatus,
    amountCents,
    currency: str(json.currency) ?? '',
    refundedCents: json.refund_amount == null ? null : amountToCents(json.refund_amount),
    rrn: str(json.rrn_debit),
    authCode: str(json.authcode_debit),
    cardMask: str(json.sender_card_mask2),
    payType: str(json.paytype),
    // `try_again` (sandbox run 2026-12-14): the card was refused, the page stays open for another card,
    // and LiqPay sends no notification — the payment is still pending, but the refusal has its reason.
    decline: state === 'failed' || (providerStatus === 'try_again' && errorCode) ? liqpayDecline(errorCode) : null,
    errorCode,
    raw: json,
  };
}

/** Our request failed or LiqPay refused it: the kind, from LiqPay's `err_code`. */
function requestError(error: unknown): AcquiringError {
  if (error instanceof AcquiringError) return error;
  if (error instanceof LiqPayHttpError) {
    return new AcquiringError(
      `LiqPay: HTTP ${error.httpStatus}`,
      error.httpStatus >= 500 || error.httpStatus === 429 ? 'unavailable' : 'unknown',
      null,
      error.body
    );
  }
  return new AcquiringError(
    `LiqPay недоступний: ${error instanceof Error ? error.message : String(error)}`,
    'unavailable'
  );
}

const AUTH_CODES = new Set(['invalid_signature', 'err_signature', 'public_key_not_found', 'err_access', 'err_blocked', 'shop_blocked', 'shop_not_active', 'err_auth']);
const DUPLICATE_CODES = new Set(['order_id_duplicate', '2915']);

/** An answer that is an error about the request itself, not a payment. */
function answerError(json: Readonly<Record<string, unknown>>, refused: string): AcquiringError | null {
  const isError = json.result === 'error' || (json.status === 'error' && json.payment_id == null);
  if (!isError) return null;
  const code = str(json.err_code);
  const words = str(json.err_description) ?? code ?? 'помилка';
  if (code && AUTH_CODES.has(code)) return new AcquiringError(`LiqPay: ${words}`, 'auth_rejected', code, json);
  if (code && DUPLICATE_CODES.has(code)) return new AcquiringError(`LiqPay: ${words}`, 'duplicate_ref', code, json);
  // A refused request moved nothing: LiqPay validated it and said no.
  return new AcquiringError(`${refused}: ${words}`, code ? 'rejected' : 'unknown', code, json);
}

async function call(
  ctx: AcquiringCallCtx,
  params: Readonly<Record<string, unknown>>
): Promise<Record<string, unknown>> {
  const { privateKey } = keysOf(ctx.creds);
  try {
    return await apiRequest(privateKey, params, { signal: ctx.signal });
  } catch (error) {
    throw requestError(error);
  }
}

// `satisfies`, not an annotation: LiqPay's own checkout and signature check are
// synchronous, and whoever calls this adapter by name keeps knowing it.
export const liqpayProvider = {
  id: 'liqpay',
  by: 'form',
  title: 'LiqPay',
  words: { keys: 'ключі LiqPay', told: 'LiqPay повідомив', asked: 'в LiqPay', cabinet: 'у кабінеті LiqPay' },
  asksTesting: false,
  secretKeys: [
    { key: 'public_key', label: 'Публічний ключ (public_key)', kind: 'text' },
    { key: 'private_key', label: 'Приватний ключ (private_key)', kind: 'password' },
  ],

  keyId(creds: AcquiringCredentials): string {
    return keysOf(creds).publicKey;
  },

  claim(message: unknown): AcquiringClaim | null {
    const data = message && typeof message === 'object' ? (message as Record<string, unknown>).data : undefined;
    const json = typeof data === 'string' && data ? decodeData(data) : null;
    if (!json || typeof json.order_id !== 'string' || !json.order_id) return null;
    return {
      ref: json.order_id,
      providerStatus: typeof json.status === 'string' ? json.status : null,
      keyId: str(json.public_key),
      raw: json,
    };
  },

  checkout(creds: AcquiringCredentials, input: AcquiringCheckoutInput): AcquiringCheckout {
    const { publicKey, privateKey } = keysOf(creds);
    const ref = input.ref.trim();
    const description = input.description.trim();
    if (!ref || ref.length > REF_MAX) throw new AcquiringError('Ідентифікатор спроби оплати порожній або задовгий', 'rejected');
    if (!description) throw new AcquiringError('Призначення платежу порожнє', 'rejected');
    const params: Record<string, unknown> = {
      version: LIQPAY_API_VERSION,
      public_key: publicKey,
      action: 'pay',
      amount: centsToAmount(input.amountCents),
      currency: 'UAH',
      description: description.slice(0, DESCRIPTION_MAX),
      order_id: ref,
      language: 'uk',
      paytypes: LIQPAY_PAYTYPES,
      server_url: input.serverUrl,
      result_url: input.resultUrl,
    };
    if (input.expiresAt) params.expired_date = expiredDate(input.expiresAt);
    const data = encodeData(params);
    return {
      method: 'POST',
      action: `${liqpayBaseUrl()}/api/3/checkout`,
      fields: { data, signature: sign(privateKey, data) },
      formOrigin: liqpayOrigin(),
    };
  },

  readNotification(creds: AcquiringCredentials, body: unknown): AcquiringEvent {
    const { publicKey, privateKey } = keysOf(creds);
    const fields = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    const data = typeof fields.data === 'string' ? fields.data : '';
    const signature = typeof fields.signature === 'string' ? fields.signature : '';
    if (!data || !signature || !signatureMatches(privateKey, data, signature)) {
      throw new AcquiringError('Повідомлення LiqPay не підписано ключем магазину', 'auth_rejected');
    }
    const json = decodeData(data);
    if (!json) throw new AcquiringError('Повідомлення LiqPay не читається', 'unknown');
    if (str(json.public_key) !== publicKey) {
      throw new AcquiringError('Повідомлення LiqPay про інший магазин', 'auth_rejected', null, json);
    }
    return eventOf(json);
  },

  async status(ctx: AcquiringCallCtx, ref: string): Promise<AcquiringEvent | null> {
    const { publicKey } = keysOf(ctx.creds);
    const json = await call(ctx, { version: LIQPAY_API_VERSION, public_key: publicKey, action: 'status', order_id: ref });
    if (str(json.err_code) === 'payment_not_found') return null;
    // A payment that exists and failed comes with its own `err_code` — that is
    // a decline, not a request error, so the payment is read first.
    if (json.payment_id != null || (json.order_id != null && json.amount != null)) return eventOf(json);
    const error = answerError(json, 'LiqPay не відповів про платіж');
    throw error ?? new AcquiringError('LiqPay відповів незрозуміло', 'unknown', null, json);
  },

  async refund(ctx: AcquiringCallCtx, ref: string, amountCents: number): Promise<AcquiringRefund> {
    const { publicKey } = keysOf(ctx.creds);
    const json = await call(ctx, {
      version: LIQPAY_API_VERSION,
      public_key: publicKey,
      action: 'refund',
      order_id: ref,
      amount: centsToAmount(amountCents),
    });
    const error = answerError(json, 'LiqPay не повернув гроші');
    if (error) throw error;
    return {
      providerStatus: str(json.status) ?? '',
      fromFutureTakings: typeof json.wait_amount === 'boolean' ? json.wait_amount : null,
      raw: json,
    };
  },

  async probe(creds: AcquiringCredentials, signal: AbortSignal): Promise<void> {
    // A payment nobody made: «not found» means the keys and the signature are
    // right; a wrong key or signature is its own answer. Nothing is created.
    const ref = `probe-${Date.now().toString(36)}`;
    const { publicKey } = keysOf(creds);
    const json = await call(
      { creds, signal },
      { version: LIQPAY_API_VERSION, public_key: publicKey, action: 'status', order_id: ref }
    );
    if (str(json.err_code) === 'payment_not_found') return;
    const error = answerError(json, 'LiqPay не відповів на перевірку');
    if (error?.kind === 'auth_rejected') throw error;
    if (error) throw new AcquiringError(error.message, 'unknown', error.providerCode, json);
    // A payment with this made-up ref answered: the keys work.
  },
} satisfies FormAcquiringProvider;
