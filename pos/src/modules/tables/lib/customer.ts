// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The customer on a table's bill (the header's «Клієнт»).
//
// The server is the one that rings the discount: a payment that names none
// takes the bill customer's card percent off what that call pays
// (`bill-payment.service.ts`, rule 6). These are the same sums, worked out
// here only so the bill, the pay sheet and the pre-bill can show them before
// anyone pays — and with the server's own rounding, so the figure a waiter
// reads out is the figure the receipt carries.

import type { Bill, BillCustomer } from './types';

/** The bill customer's card percent, 0 with no customer or no discount. */
export function customerPercent(bill: Pick<Bill, 'customer'> | null | undefined): number {
  const percent = Number(bill?.customer?.discount_percent ?? 0);
  if (!Number.isFinite(percent) || percent <= 0) return 0;
  return Math.min(100, Math.round(percent));
}

/** The percent off a sum, rounded to the kopeck as the server rounds it. */
export function customerDiscountCents(totalCents: number, percent: number): number {
  if (totalCents <= 0 || percent <= 0) return 0;
  return Math.round((totalCents * Math.min(100, percent)) / 100);
}

/** «Знижка клієнта 10%» — the till's own words for the same line. */
export function customerDiscountLabel(percent: number): string {
  return `Знижка клієнта ${percent}%`;
}

/**
 * The name as the header chip has room for it: «Ірина Коваль» → «Ірина К.».
 * One word stays as it is.
 */
export function shortCustomerName(customer: Pick<BillCustomer, 'name'>): string {
  const words = customer.name.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return words[0] ?? '';
  return `${words[0]} ${words[1].charAt(0).toUpperCase()}.`;
}

/**
 * A phone a guest left in the QR menu (Q11), as the waiter reads it aloud:
 * «380675550123» → «+380 67 555 01 23». Another country's number keeps its
 * digits after a «+».
 */
export function formatGuestPhone(digits: string): string {
  const d = digits.replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('380')) {
    return `+380 ${d.slice(3, 5)} ${d.slice(5, 8)} ${d.slice(8, 10)} ${d.slice(10)}`;
  }
  return d ? `+${d}` : '';
}
