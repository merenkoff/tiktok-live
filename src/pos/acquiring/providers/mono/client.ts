// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/acquiring/providers/mono/client.ts — monobank's internet acquiring
// («plata by mono») on the wire and nothing else (track ОП;
// TechDocs/POS_ONLINE_PAYMENT_MONO.md; monobank.ua/api-docs/acquiring, read
// 2026-12-29).
//
// Every call carries the merchant's token in `X-Token`. A notification is JSON
// whose EXACT bytes are signed with ECDSA/SHA-256 in `X-Sign` (base64 of DER);
// the public key comes from `GET /api/merchant/pubkey` (base64 of a PEM). Their
// rule: keep the key, and ask for it again only when a signature does not
// verify — never on every notification.
//
// No classification of mono's answers into our kinds here: that is the
// adapter's (`./index.ts`).

import crypto from 'node:crypto';

const MONO_URL = 'https://api.monobank.ua';

/** mono, except that a local run may point it at a fake — never in production (`liqpayBaseUrl`'s rule). */
export function monoBaseUrl(): string {
  const override = process.env.NODE_ENV !== 'production' ? process.env.MONO_ACQUIRING_BASE_URL?.trim() : '';
  return (override || MONO_URL).replace(/\/+$/, '');
}

/** A non-2xx answer. `code` is mono's own `errCode`, when it gave one. */
export class MonoHttpError extends Error {
  constructor(
    readonly httpStatus: number,
    readonly code: string | null,
    readonly body: string
  ) {
    super(`mono answered HTTP ${httpStatus}`);
    this.name = 'MonoHttpError';
  }
}

function objectOf(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The object a notification's bytes hold, or null. */
export function parseBody(raw: Buffer): Record<string, unknown> | null {
  return objectOf(raw.toString('utf-8'));
}

/**
 * One call. Resolves with mono's JSON object (`{}` for an empty answer, which
 * `invoice/remove` gives); throws `MonoHttpError` for a non-2xx or an answer
 * that is not an object, and the platform's own error for a network failure.
 */
export async function apiRequest(
  token: string,
  method: 'GET' | 'POST',
  path: string,
  opts: { signal: AbortSignal; body?: Readonly<Record<string, unknown>> }
): Promise<Record<string, unknown>> {
  const res = await fetch(`${monoBaseUrl()}${path}`, {
    method,
    headers: { 'x-token': token, ...(opts.body ? { 'content-type': 'application/json' } : {}) },
    ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
    signal: opts.signal,
  });
  const text = await res.text();
  const json = text.trim() === '' ? {} : objectOf(text);
  if (!res.ok || !json) {
    const code = json?.errCode;
    throw new MonoHttpError(res.status, code == null || code === '' ? null : String(code), text.slice(0, 500));
  }
  return json;
}

/** mono's key as it gives it: base64 of a PEM. Null when it is not a key. */
export function readPublicKey(key: unknown): crypto.KeyObject | null {
  if (typeof key !== 'string' || !key) return null;
  try {
    return crypto.createPublicKey(Buffer.from(key, 'base64'));
  } catch {
    return null;
  }
}

/** Is `signature` (base64 of DER) this key's signature of exactly these bytes? */
export function signatureMatches(key: crypto.KeyObject, raw: Buffer, signature: string): boolean {
  try {
    return crypto.verify('sha256', raw, key, Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
}
