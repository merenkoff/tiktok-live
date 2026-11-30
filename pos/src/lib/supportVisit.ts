// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The words and the arithmetic of a support visit's strip
// (TechDocs/POS_SUPER_ADMIN_V2.md, СА9).

/**
 * Whole seconds until `deadline` — a date the server wrote, or a moment on this
 * device's clock (`visitDeadline`) — never below zero; 0 for one that cannot be read.
 */
export function secondsLeft(deadline: string | number, now = Date.now()): number {
  const end = typeof deadline === 'number' ? deadline : new Date(deadline).getTime();
  return Number.isFinite(end) ? Math.max(0, Math.ceil((end - now) / 1000)) : 0;
}

/**
 * When the visit ends on THIS device's clock: the server says how many seconds
 * were left when it answered (`seconds_left`), so a clock minutes off neither
 * shows time the server no longer gives nor ends the visit early. A server
 * that sent none falls back to its `expires_at`.
 */
export function visitDeadline(support: { expires_at: string; seconds_left?: number }, receivedAt = Date.now()): number {
  return typeof support.seconds_left === 'number' && Number.isFinite(support.seconds_left)
    ? receivedAt + support.seconds_left * 1000
    : new Date(support.expires_at).getTime();
}

/** «27:04» — minutes and seconds, as a clock that only runs down. */
export function countdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** What the visit may not do, for the strip: one line the operator reads once. */
export const SUPPORT_LIMITS = 'Продажі, оплати, зміни й чеки ПРРО та реквізити QR-оплати — недоступні.';
