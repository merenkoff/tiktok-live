// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// What the success screen says when a sale was a REPLAY of an attempt that got
// no answer (TechDocs/grocery/G5A_PHONE_WRITES.md, А1): the server answered
// with the sale that key already wrote, so the receipt on screen is that one —
// with its own number, time and payment, which may not be what the cashier
// just did. Pure, so the words are tested on their own.

import { formatUah } from './money';

export interface ReplayedSale {
  receipt_number: string;
  created_at: string;
  payments: ReadonlyArray<{ method: string; amount_cents: number }>;
}

/** The means of payment in a sale, sorted — the sums move with rounding and change, the means do not. */
function means(payments: ReadonlyArray<{ method: string }>): string {
  return payments
    .map((p) => p.method)
    .sort()
    .join(',');
}

/** «10:42» — when the receipt was written, on this device's clock. */
function clock(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
}

/**
 * The sentence for a replayed sale, or a warning when it was paid otherwise
 * than the cashier just chose. `checked` — the cashier pressed «Перевірити ще
 * раз» (it is the same sale by their own word); otherwise «Оплатити» on the
 * same cart replayed it, and the cart may in fact be the next customer's.
 */
export function replayNotice(
  sale: ReplayedSale,
  sent: ReadonlyArray<{ method: string }>,
  label: (method: string) => string,
  opts: { checked: boolean }
): { message: string; paymentDiffers: boolean } {
  const at = clock(sale.created_at);
  const receipt = `чек № ${sale.receipt_number}${at ? ` від ${at}` : ''}`;
  const head = opts.checked
    ? `Перевірено: це ${receipt} — той самий продаж, другого не пробито.`
    : // The key may have landed the first time or only now: the time on the receipt tells which.
      `Продаж пішов під ключем попередньої спроби, і сервер відповів: ${receipt}. Якщо час на чеку не теперішній, а зараз був інший покупець — його продаж не записано: пробийте його ще раз.`;
  const paymentDiffers = sent.length > 0 && means(sale.payments) !== means(sent);
  if (!paymentDiffers) return { message: head, paymentDiffers };
  const recorded = sale.payments.map((p) => `${label(p.method)} ${formatUah(p.amount_cents)}`).join(', ');
  const chosen = [...new Set(sent.map((p) => label(p.method)))].join(', ');
  return {
    message: `${head} Оплату записано як: ${recorded} — не так, як обрано зараз (${chosen}). Перевірте гроші в касі й на терміналі.`,
    paymentDiffers,
  };
}
