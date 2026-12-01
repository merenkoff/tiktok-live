// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import { replayNotice } from './saleReplay';

const label = (m: string) => (m === 'cash' ? 'Готівка' : m === 'card' ? 'Картка' : 'QR-код');
const sale = { receipt_number: 'R-0042', created_at: '2026-12-01T08:42:00Z', payments: [{ method: 'cash', amount_cents: 10_000 }] };

describe('replayNotice', () => {
  it('names the receipt the key wrote, and tells a «Перевірити ще раз» from a plain «Оплатити»', () => {
    const checked = replayNotice(sale, [{ method: 'cash' }], label, { checked: true });
    expect(checked.paymentDiffers).toBe(false);
    expect(checked.message).toMatch(/^Перевірено: це чек № R-0042 від \d\d:\d\d — той самий продаж, другого не пробито\.$/);
    const auto = replayNotice(sale, [{ method: 'cash' }], label, { checked: false });
    expect(auto.message).toContain('сервер відповів: чек № R-0042');
    expect(auto.message).toContain('Якщо час на чеку не теперішній, а зараз був інший покупець');
  });

  it('says when the receipt was paid otherwise than the cashier just chose', () => {
    const differs = replayNotice(sale, [{ method: 'card' }], label, { checked: false });
    expect(differs.paymentDiffers).toBe(true);
    expect(differs.message).toContain('Оплату записано як: Готівка 100');
    expect(differs.message).toContain('не так, як обрано зараз (Картка)');
    expect(differs.message).toContain('Перевірте гроші в касі й на терміналі');
  });

  it('compares the means only — a different sum of cash (change, rounding) is the same payment', () => {
    expect(replayNotice(sale, [{ method: 'cash' }, { method: 'cash' }].slice(0, 1), label, { checked: false }).paymentDiffers).toBe(false);
    const mixed = { ...sale, payments: [{ method: 'cash', amount_cents: 5_000 }, { method: 'card', amount_cents: 5_000 }] };
    expect(replayNotice(mixed, [{ method: 'card' }, { method: 'cash' }], label, { checked: false }).paymentDiffers).toBe(false);
    expect(replayNotice(mixed, [{ method: 'card' }], label, { checked: false }).paymentDiffers).toBe(true);
  });

  it('says nothing about payment when none was sent to compare (two receipts)', () => {
    expect(replayNotice(sale, [], label, { checked: true }).paymentDiffers).toBe(false);
  });
});
