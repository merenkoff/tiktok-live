// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Відкласти» whose answer never came, remembered by what it would hold (ЕФ10,
// §21.3 п. 3 — the debts module's `pendingKeys` rule). The server answers a
// repeat of the same `client_uuid` with what the first one held, so a sheet
// opened again on the same cart for the same buyer after a timeout must send
// the SAME key — a new one would hold the goods twice. Module-level, because on
// a phone the cart's slots are mounted twice (the hidden sidebar and the
// sheet); for half an hour only.

import type { TillBuyerSpec, TillCartLine } from '../types';

export const UNANSWERED_TTL_MS = 30 * 60_000;

const unanswered = new Map<string, { key: string; at: number }>();

/** What a remembered key may be replayed for: the buyer as typed and the lines with their sums. */
export function asideScope(buyer: TillBuyerSpec, lines: readonly TillCartLine[]): string {
  return JSON.stringify([buyer, lines]);
}

export function unansweredKey(scope: string, now = Date.now()): string | null {
  const hit = unanswered.get(scope);
  if (!hit) return null;
  if (now - hit.at > UNANSWERED_TTL_MS) {
    unanswered.delete(scope);
    return null;
  }
  return hit.key;
}

export function rememberUnanswered(scope: string, key: string, now = Date.now()): void {
  unanswered.set(scope, { key, at: now });
}

export function settle(scope: string): void {
  unanswered.delete(scope);
}

/** Tests only. */
export function resetUnanswered(): void {
  unanswered.clear();
}
