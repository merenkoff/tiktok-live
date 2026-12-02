// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import { formatUah } from '@pos/platform';
import { pulcinella } from './fixtures';
import { isGroupDay, mixedCurrencyNote, money, paymentWord, receiptsText, sharePercent } from './words';

describe('the words of the group’s day', () => {
  it('writes hryvnias as the host does and any other currency by Intl', () => {
    expect(money(12_345, 'UAH')).toBe(formatUah(12_345));
    expect(money(12_345, 'EUR')).toMatch(/123,45/);
  });

  it('counts receipts in Ukrainian', () => {
    expect([1, 2, 5, 11, 21, 22, 112].map(receiptsText)).toEqual([
      '1 чек',
      '2 чеки',
      '5 чеків',
      '11 чеків',
      '21 чек',
      '22 чеки',
      '112 чеків',
    ]);
  });

  it('names the methods of payment, and an unknown one by itself', () => {
    expect(paymentWord('cash')).toBe('Готівка');
    expect(paymentWord('card')).toBe('Картка');
    expect(paymentWord('crypto')).toBe('crypto');
  });

  it('gives each store its share of the takings, and none across currencies', () => {
    const day = pulcinella();
    expect(day.stores.map((s) => sharePercent(s, day))).toEqual([56, 44]);
    const mixed = pulcinella({ mixed_currency: true, totals: null });
    expect(mixed.stores.map((s) => sharePercent(s, mixed))).toEqual([0, 0]);
  });

  it('says why there is no sum in the group’s own words (Д6)', () => {
    expect(mixedCurrencyNote([{ vertical: 'cafe' }, { vertical: 'cafe' }])).toMatch(/^Ваші заклади /);
    expect(mixedCurrencyNote([{ vertical: 'cafe' }, { vertical: 'grocery' }])).toMatch(/^Ваші магазини /);
  });

  it('has something to sum only with two stores or more', () => {
    expect(isGroupDay(pulcinella())).toBe(true);
    expect(isGroupDay(pulcinella({ stores: pulcinella().stores.slice(0, 1) }))).toBe(false);
    expect(isGroupDay(null)).toBe(false);
  });
});
