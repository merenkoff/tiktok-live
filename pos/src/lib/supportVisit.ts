// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The words and the arithmetic of a support visit's strip
// (TechDocs/POS_SUPER_ADMIN_V2.md, СА9).

/** Whole seconds until `expiresAt`, never below zero; 0 for a date that cannot be read. */
export function secondsLeft(expiresAt: string, now = Date.now()): number {
  const end = new Date(expiresAt).getTime();
  return Number.isFinite(end) ? Math.max(0, Math.ceil((end - now) / 1000)) : 0;
}

/** «27:04» — minutes and seconds, as a clock that only runs down. */
export function countdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** What the visit may not do, for the strip: one line the operator reads once. */
export const SUPPORT_LIMITS = 'Продажі, оплати, зміни й чеки ПРРО та реквізити QR-оплати — недоступні.';
