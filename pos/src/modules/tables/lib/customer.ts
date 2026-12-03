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
//
// The base is the server's too: the percent passes by a dish whose round
// fired it under a markdown (`compare_at_unit_cents`), exactly as the till's
// cart discount passes a marked-down line by. And the payment tells the
// server which customer and percent this screen drew (`shownCustomer`), so a
// screen that is behind the bill is refused instead of rung for another sum.

import { lineCents } from './pay';
import type { Bill, BillCustomer, BillLine } from './types';

/** The bill customer's card percent, 0 with no customer or no discount. */
export function customerPercent(bill: Pick<Bill, 'customer'> | null | undefined): number {
  const percent = Number(bill?.customer?.discount_percent ?? 0);
  if (!Number.isFinite(percent) || percent <= 0) return 0;
  return Math.min(100, Math.round(percent));
}

/**
 * What a discount is taken of: Σ of the lines fired WITHOUT a markdown. A
 * dish already marked down keeps its price — the till's rule for a cart
 * discount, and the server's for a table (`bill-payment.service.ts`, rule 2).
 */
export function discountableCents(lines: readonly BillLine[]): number {
  return lines.reduce((sum, line) => (line.compare_at_unit_cents == null ? sum + lineCents(line) : sum), 0);
}

/**
 * What the pay request says this screen drew, so the server can refuse a
 * payment whose screen is behind the bill rather than ring another sum.
 */
export function shownCustomer(
  bill: Pick<Bill, 'customer' | 'customer_id'> | null | undefined
): { customer_id: number | null; discount_percent: number } {
  return { customer_id: bill?.customer_id ?? bill?.customer?.id ?? null, discount_percent: customerPercent(bill) };
}

/**
 * A customer the server knows. The desktop till makes one without a network
 * under a negative id of its own until it syncs; a bill lives on the server,
 * so such a customer cannot be put on it yet.
 */
export function isSyncedCustomer(customerId: number): boolean {
  return Number.isInteger(customerId) && customerId > 0;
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
 * One word stays as it is — and so does a name whose second word is not a
 * name: «Оля, 3 під'їзд» would read «Оля, 3.», and an emoji cut at its first
 * code unit is half a character. Such a name is shown whole; the chip
 * truncates what does not fit.
 */
export function shortCustomerName(customer: Pick<BillCustomer, 'name'>): string {
  const name = customer.name.trim().replace(/\s+/g, ' ');
  const words = name.split(' ').filter(Boolean);
  if (words.length < 2) return words[0] ?? '';
  // By code point, never by UTF-16 unit.
  const initial = Array.from(words[1])[0] ?? '';
  if (!/^\p{L}$/u.test(initial) || !/\p{L}$/u.test(words[0])) return name;
  return `${words[0]} ${initial.toLocaleUpperCase('uk')}.`;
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

/**
 * What to type into the customer search for a guest's number: its last nine
 * digits — the part a card saved as «067…» and one saved as «380 67…» share,
 * and the part the server matched the cards by.
 */
export function phoneSearchTerm(digits: string): string {
  return digits.replace(/\D/g, '').slice(-9);
}
