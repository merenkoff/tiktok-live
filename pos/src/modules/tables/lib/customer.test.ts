// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import {
  customerDiscountCents,
  customerDiscountLabel,
  customerPercent,
  formatGuestPhone,
  shortCustomerName,
} from './customer';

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
  });
});

describe('formatGuestPhone', () => {
  it('reads a Ukrainian number in groups and keeps any other after a plus', () => {
    expect(formatGuestPhone('380675550123')).toBe('+380 67 555 01 23');
    expect(formatGuestPhone('48601234567')).toBe('+48601234567');
    expect(formatGuestPhone('')).toBe('');
  });
});
