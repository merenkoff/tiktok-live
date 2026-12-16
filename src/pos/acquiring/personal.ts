// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/acquiring/personal.ts — the payer's personal fields an acquirer's
// message carries, in ONE place (track ОП, TechDocs/POS_ONLINE_PAYMENT.md
// §13.7, §15.1).
//
// The sandbox run of 2026-12-14 found that every LiqPay notification names the
// payer's IP address, first and last name. We need none of it: the journal of
// what the acquirer said (`pos_online_payment_events`) and the run fixtures
// keep the message WITHOUT these fields. A field added here leaves both.

/** Keys of an acquirer's message that describe the person who paid. */
export const PERSONAL_FIELDS: ReadonlySet<string> = new Set([
  'ip',
  'sender_first_name',
  'sender_last_name',
  'sender_phone',
  'sender_email',
]);

/**
 * The message without the payer's personal fields, at any depth. What is left
 * is a copy; the input is not changed.
 */
export function stripPersonal(data: unknown): unknown {
  if (Array.isArray(data)) return data.map(stripPersonal);
  if (data && typeof data === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
      if (PERSONAL_FIELDS.has(key)) continue;
      out[key] = stripPersonal(value);
    }
    return out;
  }
  return data;
}
