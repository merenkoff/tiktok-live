// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The words of the group's day (СК3). Pure. «Заклади» or «магазини» is the
// switcher's own rule (Д6), read from the host's one copy.

import { formatUah } from '@pos/platform';
import { myStoresWords } from '@host/lib/myStores';
import type { PaymentMethod } from '@host/types';
import type { GroupStore, GroupSummary } from './types';

export { myStoresWords };

const PAYMENT_WORDS: Record<PaymentMethod, string> = { cash: 'Готівка', card: 'Картка', qr: 'QR-код' };

export function paymentWord(method: string): string {
  return PAYMENT_WORDS[method as PaymentMethod] ?? method;
}

/** Money in the store's own currency: hryvnias as the host writes them, anything else by `Intl`. */
export function money(cents: number, currency: string): string {
  if (currency === 'UAH') return formatUah(cents);
  try {
    return new Intl.NumberFormat('uk-UA', { style: 'currency', currency }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
}

/** «1 чек», «3 чеки», «12 чеків». */
export function receiptsText(n: number): string {
  const d = n % 10;
  const h = n % 100;
  const word = d === 1 && h !== 11 ? 'чек' : d >= 2 && d <= 4 && (h < 12 || h > 14) ? 'чеки' : 'чеків';
  return `${n} ${word}`;
}

/** The store's share of the group's takings («Виторг»), as a whole percent; 0 with nothing taken. */
export function sharePercent(store: GroupStore, summary: GroupSummary): number {
  const total = summary.totals?.gross_cents ?? 0;
  if (total <= 0 || summary.mixed_currency) return 0;
  return Math.max(0, Math.min(100, Math.round((store.summary.gross_cents / total) * 100)));
}

/** Is there anything to show together — a group of at least two stores. */
export function isGroupDay(summary: GroupSummary | null | undefined): summary is GroupSummary {
  return Boolean(summary && summary.stores.length > 1);
}

/**
 * Said where the sum would be when the stores keep different currencies. Never
 * «мережа» on the owner's screens: on a till «без мережі» means «offline».
 */
export function mixedCurrencyNote(stores: ReadonlyArray<{ vertical: string }>): string {
  const places = myStoresWords(stores).one === 'заклад';
  return `Ваші ${places ? 'заклади' : 'магазини'} рахують у різних валютах — загальної суми немає, лише кожен окремо.`;
}
