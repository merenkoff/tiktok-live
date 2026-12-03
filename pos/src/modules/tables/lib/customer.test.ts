// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import {
  customerDiscountCents,
  customerDiscountLabel,
  customerPercent,
  discountableCents,
  formatGuestPhone,
  isSyncedCustomer,
  phoneSearchTerm,
  shortCustomerName,
  shownCustomer,
} from './customer';
import type { BillLine } from './types';

const card = (discount_percent: number) => ({ id: 1, name: 'Ірина', phone: null, discount_percent });

describe('the customer on a bill', () => {
  it('reads the card percent, and nothing without a customer', () => {
    expect(customerPercent({ customer: card(10) })).toBe(10);
    expect(customerPercent({ customer: card(0) })).toBe(0);
    expect(customerPercent({ customer: null })).toBe(0);
    // An older backend sends no `customer` at all.
    expect(customerPercent({})).toBe(0);
    expect(customerPercent(null)).toBe(0);
    expect(customerPercent({ customer: card(150) })).toBe(100);
  });

  it('rounds the discount to the kopeck the way the server does', () => {
    expect(customerDiscountCents(38500, 10)).toBe(3850);
    expect(customerDiscountCents(8023, 7)).toBe(562);
    expect(customerDiscountCents(0, 10)).toBe(0);
    expect(customerDiscountCents(5000, 0)).toBe(0);
  });

  it('words the line and the chip', () => {
    expect(customerDiscountLabel(10)).toBe('Знижка клієнта 10%');
    expect(shortCustomerName({ name: 'Ірина Коваль' })).toBe('Ірина К.');
    expect(shortCustomerName({ name: '  Ігор  ' })).toBe('Ігор');
    expect(shortCustomerName({ name: 'ірина   коваль' })).toBe('ірина К.');
  });

  it('keeps a name whole when its second word is not a name', () => {
    // The grocery demo's notebook names, a phone in the name, an emoji.
    expect(shortCustomerName({ name: "Оля, 3 під'їзд" })).toBe("Оля, 3 під'їзд");
    expect(shortCustomerName({ name: 'Оля 067' })).toBe('Оля 067');
    expect(shortCustomerName({ name: 'Оля 🌸 квіти' })).toBe('Оля 🌸 квіти');
    expect(shortCustomerName({ name: 'Оля, Коваль' })).toBe('Оля, Коваль');
    // A letter outside the BMP is one letter, not half of one.
    expect(shortCustomerName({ name: 'Ada 𝓛ovelace' })).toBe('Ada 𝓛.');
  });

  it('takes the percent only of dishes fired without a markdown', () => {
    const line = (unit: number, quantity: number, compareAt: number | null) =>
      ({ unit_price_cents: unit, quantity, compare_at_unit_cents: compareAt }) as BillLine;
    expect(discountableCents([line(10000, 2, null), line(6000, 1, 9000)])).toBe(20000);
    expect(discountableCents([line(6000, 1, 9000)])).toBe(0);
    expect(discountableCents([])).toBe(0);
  });

  it('says which customer and percent the screen drew', () => {
    expect(shownCustomer({ customer: { ...card(10), id: 7 }, customer_id: 7 })).toEqual({
      customer_id: 7,
      discount_percent: 10,
    });
    expect(shownCustomer({ customer: null, customer_id: null })).toEqual({ customer_id: null, discount_percent: 0 });
    expect(shownCustomer(null)).toEqual({ customer_id: null, discount_percent: 0 });
  });

  it('knows a customer the till made offline from one the server has', () => {
    expect(isSyncedCustomer(12)).toBe(true);
    expect(isSyncedCustomer(-3)).toBe(false);
    expect(isSyncedCustomer(0)).toBe(false);
  });
});

describe('formatGuestPhone', () => {
  it('reads a Ukrainian number in groups and keeps any other after a plus', () => {
    expect(formatGuestPhone('380675550123')).toBe('+380 67 555 01 23');
    expect(formatGuestPhone('48601234567')).toBe('+48601234567');
    expect(formatGuestPhone('')).toBe('');
  });

  it('searches the customer list by the last nine digits — what 067… and 380 67… share', () => {
    expect(phoneSearchTerm('380675550123')).toBe('675550123');
    expect(phoneSearchTerm('+380 67 555 01 23')).toBe('675550123');
    expect(phoneSearchTerm('12345')).toBe('12345');
  });
});
