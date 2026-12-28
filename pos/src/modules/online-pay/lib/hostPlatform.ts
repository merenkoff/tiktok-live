// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// This module's single point of contact with the host's API client — a
// namespace import, as in `online-store/lib/hostPlatform.ts` (a remote may not
// import another module): the bundle ships on its own cadence and may meet a
// host older than itself, and a namespace import always links, turning a
// missing export into a value we can inspect instead of a link-time error.

import * as host from '@pos/platform';

/** Host symbols this module cannot work without — present long before platform 28. */
export const REQUIRED_HOST_API = ['api.posRequest', 'useAuthStore'] as const;

/** The host shell is older than this module — it lacks part of the contract. */
export class HostTooOldError extends Error {
  constructor(readonly missing: readonly string[]) {
    super(`host is missing: ${missing.join(', ')}`);
    this.name = 'HostTooOldError';
  }
}

function member(path: string): unknown {
  return path.split('.').reduce<unknown>((o, key) => (o as Record<string, unknown> | undefined)?.[key], host);
}

/** Which parts of the contract this host does not provide. Empty = compatible. */
export function missingHostApi(): string[] {
  return REQUIRED_HOST_API.filter((name) => typeof member(name) !== 'function');
}

export type Method = 'get' | 'post' | 'patch';

/** `host.api.posRequest`, called as a METHOD of `host.api` — it reaches its client through `this`. */
export function posRequest<T>(method: Method, path: string, body?: unknown): Promise<T> {
  const missing = missingHostApi();
  if (missing.length > 0) return Promise.reject(new HostTooOldError(missing));
  const api = host.api as unknown as { posRequest: (m: string, p: string, b?: unknown) => Promise<T> };
  return api.posRequest(method, path, body);
}

interface ErrorBody {
  error?: unknown;
  code?: unknown;
}

function body(error: unknown): ErrorBody | null {
  const data = (error as { response?: { data?: unknown } })?.response?.data;
  return data && typeof data === 'object' ? (data as ErrorBody) : null;
}

/** The server's sentence for a refusal, or ours when there is none. */
export function serverMessage(error: unknown, fallback: string): string {
  const data = body(error);
  if (data && typeof data.error === 'string' && /\s/.test(data.error)) return data.error;
  return fallback;
}

/** The HTTP status of an answer, or null when no answer came. */
export function statusOf(error: unknown): number | null {
  const status = (error as { response?: { status?: unknown } })?.response?.status;
  return typeof status === 'number' ? status : null;
}

/** The store's code from the login, for the storefront's test link. */
export function storeCode(): string | null {
  const store = (host.useAuthStore as unknown as { getState?: () => { auth?: { store?: { slug?: unknown } } | null } })
    .getState?.().auth?.store?.slug;
  return typeof store === 'string' && store ? store : null;
}
