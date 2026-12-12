// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/acquiring/providers/liqpay/client.ts — LiqPay's wire and nothing
// else (track ОП, phase ОП1; TechDocs/POS_ONLINE_PAYMENT.md §4.2, §13.1).
// PrivatBank's internet acquiring for websites IS LiqPay.
//
// Every request and notification is `data` (base64 of a JSON object) plus
// `signature` = base64(hash(private_key + data + private_key)). The hash is
// SHA3-256: LiqPay's Checkout and Callback pages say so, and the worked
// example on the Checkout page (key `a4825234…`, `0adgJ8F2…`) comes out right
// only with it — pinned in pos.acquiring.liqpay.signature.test.ts. LiqPay's
// own SDK still signs with SHA-1, so `sign` takes the algorithm and the
// sandbox run (§13.3) records which one LiqPay accepts and sends.
//
// No classification of LiqPay's answers into our kinds here: that is the
// adapter's (`./index.ts`).

import crypto from 'node:crypto';

const LIQPAY_URL = 'https://www.liqpay.ua';

/**
 * Where we talk to: LiqPay, except that a local run may point it at a fake
 * (`src/__tests__/helpers/fake-liqpay.ts`) through `LIQPAY_BASE_URL` — never
 * in production, where a stray variable must not be able to send a store's
 * buyers or refunds anywhere but LiqPay (the `CASHALOT_BASE_URL` rule).
 */
export function liqpayBaseUrl(): string {
  const override = process.env.NODE_ENV !== 'production' ? process.env.LIQPAY_BASE_URL?.trim() : '';
  return (override || LIQPAY_URL).replace(/\/+$/, '');
}

/** The origin a payment page adds to its CSP `form-action` (ОП-Д11). */
export function liqpayOrigin(): string {
  return new URL(liqpayBaseUrl()).origin;
}

export const LIQPAY_API_VERSION = 7;

export type LiqPaySignatureAlg = 'sha3-256' | 'sha1';
export const LIQPAY_SIGNATURE_ALG: LiqPaySignatureAlg = 'sha3-256';

export function encodeData(params: Readonly<Record<string, unknown>>): string {
  return Buffer.from(JSON.stringify(params), 'utf-8').toString('base64');
}

/** The object inside `data`, or null when it is not base64 of a JSON object. */
export function decodeData(data: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(Buffer.from(data, 'base64').toString('utf-8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function sign(privateKey: string, data: string, alg: LiqPaySignatureAlg = LIQPAY_SIGNATURE_ALG): string {
  return crypto.createHash(alg).update(privateKey + data + privateKey).digest('base64');
}

/** Constant-time: a signature compared byte by byte leaks how much of it was right. */
export function signatureMatches(
  privateKey: string,
  data: string,
  signature: string,
  alg: LiqPaySignatureAlg = LIQPAY_SIGNATURE_ALG
): boolean {
  const expected = Buffer.from(sign(privateKey, data, alg), 'utf-8');
  const given = Buffer.from(signature, 'utf-8');
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

/** A non-2xx answer: the network got through, LiqPay did not answer as an API. */
export class LiqPayHttpError extends Error {
  constructor(
    readonly httpStatus: number,
    readonly body: string
  ) {
    super(`LiqPay answered HTTP ${httpStatus}`);
    this.name = 'LiqPayHttpError';
  }
}

export interface LiqPayCallOpts {
  signal: AbortSignal;
  alg?: LiqPaySignatureAlg;
}

/**
 * One server-to-server call to `/api/request`. Resolves with LiqPay's JSON
 * answer as it is — an error answer included (`result: "error"`, `err_code`),
 * which the adapter reads. Throws `LiqPayHttpError` for a non-2xx and the
 * platform's own error for a network failure or an abort.
 */
export async function apiRequest(
  privateKey: string,
  params: Readonly<Record<string, unknown>>,
  opts: LiqPayCallOpts
): Promise<Record<string, unknown>> {
  const data = encodeData(params);
  const body = new URLSearchParams({ data, signature: sign(privateKey, data, opts.alg) });
  const res = await fetch(`${liqpayBaseUrl()}/api/request`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: opts.signal,
  });
  const text = await res.text();
  if (!res.ok) throw new LiqPayHttpError(res.status, text.slice(0, 500));
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new LiqPayHttpError(res.status, text.slice(0, 500));
}
