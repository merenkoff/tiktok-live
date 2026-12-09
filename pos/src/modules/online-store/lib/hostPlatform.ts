// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// This module's single point of contact with the host's API client — a
// namespace import, as in `pass/lib/hostPlatform.ts`: the bundle ships on its
// own cadence and may meet a host older than itself, and a namespace import
// always links, turning a missing export into a value we can inspect instead
// of a link-time `SyntaxError`.

import * as host from '@pos/platform';

/** Host symbols this module cannot work without — all present since long before platform 25. */
export const REQUIRED_HOST_API = [
  'api.posRequest',
  'useAuthStore',
  'useOfflineStatus',
  'buildReceiptPayload',
  'printReceipt',
  'usePrintableReceipt',
  'getMeta',
] as const;

/** The host shell is older than this module — it lacks part of the contract. */
export class HostTooOldError extends Error {
  constructor(readonly missing: readonly string[]) {
    super(`host is missing: ${missing.join(', ')}`);
    this.name = 'HostTooOldError';
  }
}

/** `host.a.b` for a dotted name, or undefined anywhere along the way. */
function member(path: string): unknown {
  return path.split('.').reduce<unknown>((o, key) => (o as Record<string, unknown> | undefined)?.[key], host);
}

/** Which parts of the contract this host does not provide. Empty = compatible. */
export function missingHostApi(): string[] {
  return REQUIRED_HOST_API.filter((name) => typeof member(name) !== 'function');
}

export type Method = 'get' | 'post' | 'patch' | 'delete';

/**
 * `host.api.posRequest`, checked per call and called as a METHOD of
 * `host.api` — it reaches its axios client through `this` (К3c).
 */
export function posRequest<T>(
  method: Method,
  path: string,
  body?: unknown,
  // A waybill waits for Nova Poshta up to a minute; the client's default is 15 s.
  options?: { timeout?: number }
): Promise<T> {
  const missing = missingHostApi();
  if (missing.length > 0) return Promise.reject(new HostTooOldError(missing));
  const api = host.api as unknown as {
    posRequest: (m: string, p: string, b?: unknown, o?: { timeout?: number }) => Promise<T>;
  };
  return options ? api.posRequest(method, path, body, options) : api.posRequest(method, path, body);
}

interface ErrorBody {
  error?: unknown;
  message?: unknown;
  code?: unknown;
}

function body(error: unknown): ErrorBody | null {
  const data = (error as { response?: { data?: unknown } })?.response?.data;
  return data && typeof data === 'object' ? (data as ErrorBody) : null;
}

/**
 * The server's sentence for a refusal, or ours when there is none. A sale's
 * fiscal refusal says its code in `error` and its words in `message`; every
 * other refusal of this module's routes says its words in `error`.
 */
export function serverMessage(error: unknown, fallback: string): string {
  const data = body(error);
  if (data && typeof data.message === 'string' && data.message.trim()) return data.message;
  if (data && typeof data.error === 'string' && /\s/.test(data.error)) return data.error;
  return fallback;
}

/** The refusal's `code`, when the server named one. */
export function serverCode(error: unknown): string | null {
  const code = body(error)?.code;
  return typeof code === 'string' ? code : null;
}

/** The HTTP status of an answer, or null when no answer came (a timeout, no network). */
export function statusOf(error: unknown): number | null {
  const status = (error as { response?: { status?: unknown } })?.response?.status;
  return typeof status === 'number' ? status : null;
}

/** The whole refusal body, for the fields a sale's fiscal refusal carries. */
export function refusalBody(error: unknown): Record<string, unknown> | null {
  return body(error) as Record<string, unknown> | null;
}

/**
 * An upload's `/pos-uploads/…` path against the API's own host, as the host
 * shows its pictures (`assetUrl`). A host without it is a same-origin one.
 */
export function uploadUrl(path: string | null): string | null {
  if (!path) return null;
  const resolve = (host as unknown as { assetUrl?: (p: string) => string | null }).assetUrl;
  return typeof resolve === 'function' ? resolve(path) : path;
}
