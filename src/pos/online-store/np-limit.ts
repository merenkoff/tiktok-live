// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// How often a storefront may ask Nova Poshta's address book through the
// store's own key (Д25). The pages are public, so anyone can call them; the
// limit is per STORE (a buyer has no identity and `request.ip` is Railway's
// proxy) and generous: one buyer typing a city and a warehouse makes a few
// dozen requests, so a few hundred a minute never meets a living buyer and
// still keeps a script from spending the store's key.
//
// In process memory: right for the one-replica API (POS_SINGLE_INSTANCE.md).

/** Requests to the address book a store's storefront may make in one window. */
export const DIRECTORY_LIMIT = 300;
export const DIRECTORY_WINDOW_MS = 60 * 1000;

const windows = new Map<number, { start: number; count: number }>();

/** Test seam: forget every window. */
export function resetDirectoryLimits(): void {
  windows.clear();
}

/**
 * Count one request for the store. Null when it may go on, else how many
 * seconds until the window turns (for `Retry-After`).
 */
export function takeDirectorySlot(storeId: number, now = Date.now()): number | null {
  const current = windows.get(storeId);
  if (!current || now - current.start >= DIRECTORY_WINDOW_MS) {
    windows.set(storeId, { start: now, count: 1 });
    if (windows.size > 10_000) {
      for (const [id, w] of windows) if (now - w.start >= DIRECTORY_WINDOW_MS) windows.delete(id);
    }
    return null;
  }
  if (current.count >= DIRECTORY_LIMIT) {
    return Math.max(1, Math.ceil((current.start + DIRECTORY_WINDOW_MS - now) / 1000));
  }
  current.count += 1;
  return null;
}
