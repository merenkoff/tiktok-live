// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/acquiring/providers/mono/index.ts — the «plata by mono» adapter
// (track ОП; TechDocs/POS_ONLINE_PAYMENT_MONO.md). Turns monobank's internet
// acquiring into our kinds; `./client.ts` is the wire.
//
// Rules it keeps:
// - the card is typed only on mono's page: we ask for an invoice and send the
//   buyer to its address, never a card field;
// - no `saveCardData`, no `hold`: one payment, taken at once;
// - no goods list and nothing of the buyer's: the receipt is registered by OUR
//   ПРРО, and mono's own пРРО on the same account would make it two receipts —
//   the owner must not connect one to this terminal;
// - a notification is trusted only when its exact bytes are signed with the
//   key mono gives for this store's token. That key may be the same for every
//   merchant, so a true signature does NOT say the money is this store's: the
//   caller also holds the invoice's id against the one it opened;
// - money is whole kopecks on both sides; anything else is not read as money;
// - a state this adapter does not know is `pending`: neither money we invent
//   nor a failure we report.

import crypto from 'node:crypto';
import { AcquiringError } from '../../errors.js';
import { monoDecline } from '../../declines.js';
import type {
  AcquiringCallCtx,
  AcquiringCheckoutInput,
  AcquiringClaim,
  AcquiringCredentials,
  AcquiringEvent,
  AcquiringPage,
  AcquiringRefund,
  AcquiringState,
  PageAcquiringProvider,
} from '../../types.js';
import { MonoHttpError, apiRequest, parseBody, readPublicKey, signatureMatches } from './client.js';

/** What `POST /public/acquiring/mono/notify` hands over: the bytes as they came, and `X-Sign`. */
export interface MonoMessage {
  raw: Buffer;
  signature: string | null;
}

/** mono's invoice states (`invoice/status`, read 2026-12-29) → ours. */
export const MONO_STATES: Readonly<Record<string, AcquiringState>> = {
  // Sent the moment the page opens, before the buyer has typed anything: read
  // as `pending`, it took «Перейти до оплати» from whoever left without paying.
  created: 'created',
  processing: 'pending',
  // Never asked for (`paymentType: hold`); if it came, the money is not the shop's yet.
  hold: 'pending',
  success: 'paid',
  failure: 'failed',
  expired: 'failed',
  reversed: 'reversed',
};

const UAH = 980;
const REF_MAX = 255;
const DESCRIPTION_MAX = 255;
/** An invoice shorter than this could end before the buyer sees it. */
const VALIDITY_MIN_S = 60;
/** After a signature that did not verify, mono is asked for its key again at most this often per token. */
const KEY_RETRY_MS = 5 * 60 * 1000;

function tokenOf(creds: AcquiringCredentials): string {
  const token = creds.token?.trim();
  if (!token) throw new AcquiringError('Не вказано токен plata by mono', 'not_configured');
  return token;
}

const str = (value: unknown): string | null =>
  value == null || value === '' ? null : typeof value === 'string' ? value : String(value);

const cents = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

function objectAt(json: Readonly<Record<string, unknown>>, key: string): Record<string, unknown> {
  const value = json[key];
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** One invoice as mono describes it — a notification or a status answer — as our event. */
export function eventOf(json: Readonly<Record<string, unknown>>): AcquiringEvent {
  const providerStatus = str(json.status) ?? '';
  const ref = str(json.reference);
  const amountCents = cents(json.amount);
  if (!ref || amountCents == null) {
    throw new AcquiringError('mono описав рахунок без reference чи суми', 'unknown', str(json.errCode), json);
  }
  const state = Object.prototype.hasOwnProperty.call(MONO_STATES, providerStatus)
    ? MONO_STATES[providerStatus]
    : 'pending';
  const errorCode = str(json.errCode);
  const payment = objectAt(json, 'paymentInfo');
  const finalCents = cents(json.finalAmount);
  return {
    ref,
    providerPaymentId: str(json.invoiceId),
    state,
    providerStatus,
    amountCents,
    currency: json.ccy === UAH ? 'UAH' : (str(json.ccy) ?? ''),
    // `finalAmount` is what is left of a taken payment after refunds.
    refundedCents:
      (state === 'paid' || state === 'reversed') && finalCents != null && finalCents <= amountCents
        ? amountCents - finalCents
        : null,
    rrn: str(payment.rrn),
    authCode: str(payment.approvalCode),
    cardMask: str(payment.maskedPan),
    payType: str(payment.paymentMethod),
    decline: state !== 'failed' ? null : providerStatus === 'expired' ? 'timed_out' : monoDecline(errorCode),
    errorCode,
    raw: json,
  };
}

/** Our request failed or mono refused it. */
function requestError(error: unknown, refused: string): AcquiringError {
  if (error instanceof AcquiringError) return error;
  if (error instanceof MonoHttpError) {
    const { httpStatus, code } = error;
    if (httpStatus === 401 || httpStatus === 403) {
      return new AcquiringError('mono не прийняв токен', 'auth_rejected', code, error.body);
    }
    if (httpStatus === 429 || httpStatus >= 500) {
      return new AcquiringError(`mono: HTTP ${httpStatus}`, 'unavailable', code, error.body);
    }
    // 400 and 404: mono read the request and did nothing.
    if (httpStatus >= 400) return new AcquiringError(`${refused}: HTTP ${httpStatus}`, 'rejected', code, error.body);
    return new AcquiringError('mono відповів незрозуміло', 'unknown', code, error.body);
  }
  return new AcquiringError(`mono недоступний: ${error instanceof Error ? error.message : String(error)}`, 'unavailable');
}

// ── the key notifications are signed with ───────────────────────────

// In process memory: right for the one-replica API (POS_SINGLE_INSTANCE.md).
// `askedAt` is the last time mono was asked, so a stream of forged messages
// cannot make us ask on every one.
const publicKeys = new Map<string, { key: crypto.KeyObject; askedAt: number }>();

/** Test seam: forget mono's keys. */
export function resetMonoKeys(): void {
  publicKeys.clear();
}

function fingerprint(token: string): string {
  return `mono-${crypto.createHash('sha256').update(token).digest('hex').slice(0, 24)}`;
}

async function askPublicKey(token: string, signal: AbortSignal): Promise<crypto.KeyObject> {
  let json: Record<string, unknown>;
  try {
    json = await apiRequest(token, 'GET', '/api/merchant/pubkey', { signal });
  } catch (error) {
    throw requestError(error, 'mono не дав ключ підпису');
  }
  const key = readPublicKey(json.key);
  if (!key) throw new AcquiringError('mono дав ключ підпису, який не читається', 'unavailable');
  publicKeys.set(fingerprint(token), { key, askedAt: Date.now() });
  return key;
}

async function signedByMono(token: string, message: MonoMessage, signal: AbortSignal): Promise<boolean> {
  if (!message.signature) return false;
  const known = publicKeys.get(fingerprint(token));
  if (known) {
    if (signatureMatches(known.key, message.raw, message.signature)) return true;
    // Their key may have changed since: ask once more, not more often than the pause.
    if (Date.now() - known.askedAt < KEY_RETRY_MS) return false;
  }
  return signatureMatches(await askPublicKey(token, signal), message.raw, message.signature);
}

function messageOf(message: unknown): MonoMessage | null {
  const m = message as Partial<MonoMessage> | null;
  return m && Buffer.isBuffer(m.raw) ? { raw: m.raw, signature: m.signature ?? null } : null;
}

export const monoProvider = {
  id: 'mono',
  by: 'page',
  title: 'plata by mono',
  words: {
    keys: 'токен plata by mono',
    told: 'plata by mono повідомила',
    asked: 'у plata by mono',
    cabinet: 'у бізнес-кабінеті monobank',
  },
  secretKeys: [
    {
      key: 'token',
      label: 'Токен (X-Token)',
      kind: 'password',
      hint: 'Справжній — у бізнес-кабінеті web.monobank.ua, у налаштуваннях інтернет-еквайрингу; тестовий — на api.monobank.ua.',
    },
  ],
  // Neither the token nor any answer of mono's says it is a test one (their «Тестування» page, read 2026-12-29).
  asksTesting: true,

  keyId(creds: AcquiringCredentials): string {
    return fingerprint(tokenOf(creds));
  },

  claim(message: unknown): AcquiringClaim | null {
    const m = messageOf(message);
    const json = m ? parseBody(m.raw) : null;
    if (!json || typeof json.reference !== 'string' || !json.reference) return null;
    return {
      ref: json.reference,
      providerStatus: typeof json.status === 'string' ? json.status : null,
      keyId: null,
      raw: json,
    };
  },

  async openPage(ctx: AcquiringCallCtx, input: AcquiringCheckoutInput): Promise<AcquiringPage> {
    const token = tokenOf(ctx.creds);
    const ref = input.ref.trim();
    const description = input.description.trim();
    if (!ref || ref.length > REF_MAX) throw new AcquiringError('Ідентифікатор спроби оплати порожній або задовгий', 'rejected');
    if (!description) throw new AcquiringError('Призначення платежу порожнє', 'rejected');
    if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) {
      throw new AcquiringError(`Сума має бути цілою кількістю копійок більше нуля: ${input.amountCents}`, 'rejected');
    }
    const body: Record<string, unknown> = {
      amount: input.amountCents,
      ccy: UAH,
      merchantPaymInfo: { reference: ref, destination: description.slice(0, DESCRIPTION_MAX) },
      redirectUrl: input.resultUrl,
      webHookUrl: input.serverUrl,
      paymentType: 'debit',
    };
    if (input.expiresAt) {
      body.validity = Math.max(VALIDITY_MIN_S, Math.floor((input.expiresAt.getTime() - Date.now()) / 1000));
    }
    let json: Record<string, unknown>;
    try {
      json = await apiRequest(token, 'POST', '/api/merchant/invoice/create', { signal: ctx.signal, body });
    } catch (error) {
      throw requestError(error, 'mono не створив рахунок');
    }
    const providerPaymentId = str(json.invoiceId);
    const url = str(json.pageUrl);
    if (!providerPaymentId || !url || !/^https:\/\/[^\s/]+\/\S*$/.test(url)) {
      throw new AcquiringError('mono створив рахунок без адреси сторінки', 'unknown', null, json);
    }
    return { url, providerPaymentId };
  },

  async closePage(ctx: AcquiringCallCtx, paymentId: string): Promise<boolean> {
    try {
      await apiRequest(tokenOf(ctx.creds), 'POST', '/api/merchant/invoice/remove', {
        signal: ctx.signal,
        body: { invoiceId: paymentId },
      });
      return true;
    } catch (error) {
      const refused = requestError(error, 'mono не закрив рахунок');
      if (refused.kind === 'rejected') return false;
      throw refused;
    }
  },

  async readNotification(creds: AcquiringCredentials, message: unknown, signal: AbortSignal): Promise<AcquiringEvent> {
    const token = tokenOf(creds);
    const m = messageOf(message);
    if (!m || !(await signedByMono(token, m, signal))) {
      throw new AcquiringError('Повідомлення не підписано ключем mono', 'auth_rejected');
    }
    const json = parseBody(m.raw);
    if (!json) throw new AcquiringError('Повідомлення mono не читається', 'unknown');
    return eventOf(json);
  },

  async status(ctx: AcquiringCallCtx, _ref: string, paymentId?: string | null): Promise<AcquiringEvent | null> {
    const token = tokenOf(ctx.creds);
    // No id — the page's address never reached the buyer, so nobody can have paid.
    if (!paymentId) return null;
    let json: Record<string, unknown>;
    try {
      json = await apiRequest(token, 'GET', `/api/merchant/invoice/status?invoiceId=${encodeURIComponent(paymentId)}`, {
        signal: ctx.signal,
      });
    } catch (error) {
      if (error instanceof MonoHttpError && error.httpStatus === 404) return null;
      throw requestError(error, 'mono не відповів про рахунок');
    }
    // An open page nobody paid at, or one whose time ran out: there is no payment yet, our own clock closes it.
    if (json.status === 'created' || json.status === 'expired') return null;
    return eventOf(json);
  },

  async refund(
    ctx: AcquiringCallCtx,
    ref: string,
    amountCents: number,
    paymentId?: string | null
  ): Promise<AcquiringRefund> {
    const token = tokenOf(ctx.creds);
    if (!paymentId) throw new AcquiringError('Невідомий рахунок mono: повернення неможливе', 'rejected');
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
      throw new AcquiringError(`Сума має бути цілою кількістю копійок більше нуля: ${amountCents}`, 'rejected');
    }
    let json: Record<string, unknown>;
    try {
      json = await apiRequest(token, 'POST', '/api/merchant/invoice/cancel', {
        signal: ctx.signal,
        // `extRef` is only our mark on it: mono does not say that it stops a second refund.
        body: { invoiceId: paymentId, extRef: ref, amount: amountCents },
      });
    } catch (error) {
      throw requestError(error, 'mono не повернув гроші');
    }
    const providerStatus = str(json.status) ?? '';
    if (providerStatus === 'failure') throw new AcquiringError('mono не повернув гроші', 'rejected', str(json.errCode), json);
    if (providerStatus !== 'success' && providerStatus !== 'processing') {
      throw new AcquiringError('mono відповів про повернення незрозуміло', 'unknown', str(json.errCode), json);
    }
    return { providerStatus, fromFutureTakings: null, raw: json };
  },

  async probe(creds: AcquiringCredentials, signal: AbortSignal): Promise<void> {
    // The merchant's own details: a wrong token is refused, nothing is created.
    try {
      await apiRequest(tokenOf(creds), 'GET', '/api/merchant/details', { signal });
    } catch (error) {
      const failed = requestError(error, 'mono не відповів на перевірку');
      // Only «the token is wrong» takes the token away; anything else is «try later».
      if (failed.kind === 'rejected') throw new AcquiringError(failed.message, 'unknown', failed.providerCode, failed.raw);
      throw failed;
    }
  },
} satisfies PageAcquiringProvider;
