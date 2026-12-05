// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import {
  canCancel,
  canRelease,
  canRestore,
  canSell,
  deliveryLine,
  eventText,
  itemsCount,
  liveSourceText,
  nextStep,
  phoneText,
  reserveText,
  timeLeft,
} from './words';
import type { OnlineOrder } from './types';

const NOW = Date.parse('2026-12-01T12:00:00Z');

function order(patch: Partial<OnlineOrder> = {}): OnlineOrder {
  return {
    id: 1,
    number: 12,
    number_text: 'І-12',
    status: 'new',
    source: 'web',
    buyer_name: 'Олена',
    buyer_phone: '380671234567',
    customer_id: 5,
    delivery: { method: 'np_warehouse', city_name: 'Малин', warehouse_name: 'Відділення №1' },
    payment: 'cod_np',
    comment: null,
    total_cents: 150000,
    reserve: { held: true, until: '2026-12-02T12:00:00Z', released_at: null },
    sale_id: null,
    paid_at: null,
    ttn: null,
    confirmed_at: null,
    cancelled_at: null,
    cancel_reason: null,
    created_at: '2026-12-01T12:00:00Z',
    updated_at: '2026-12-01T12:00:00Z',
    items: [{ id: 1, variant_id: 9, product_name: 'Сукня', variant_label: '98-104', quantity: 2, unit_price_cents: 75000, compare_at_cents: null }],
    ...patch,
  };
}

describe('online-store words', () => {
  it('counts down the reserve and says why there is none', () => {
    expect(timeLeft('2026-12-01T17:20:00Z', NOW)).toBe('ще 5 год 20 хв');
    expect(timeLeft('2026-12-01T12:40:00Z', NOW)).toBe('ще 40 хв');
    expect(timeLeft('2026-12-01T14:00:00Z', NOW)).toBe('ще 2 год');
    expect(timeLeft('2026-12-01T11:00:00Z', NOW)).toBe('менше хвилини');
    expect(reserveText(order(), NOW)).toBe('Товар зарезервовано: ще 24 год');
    expect(reserveText(order({ status: 'confirmed', reserve: { held: true, until: null, released_at: null } }), NOW)).toBe(
      'Товар зарезервовано до відправлення'
    );
    expect(reserveText(order({ reserve: { held: false, until: null, released_at: '2026-12-01T11:00:00Z' } }), NOW)).toBe(
      'Резерв знято — товар у продажу'
    );
    expect(reserveText(order({ reserve: { held: false, until: null, released_at: null } }), NOW)).toBe(
      'Резерв минув — товар у продажу'
    );
    expect(reserveText(order({ sale_id: 7 }), NOW)).toBe('Продано — товар списано зі складу');
  });

  it('offers the next step forward only, and ships or hands over only a sold order', () => {
    expect(nextStep(order())).toEqual({ status: 'confirmed', label: 'Підтвердити' });
    expect(nextStep(order({ status: 'confirmed' }))).toEqual({ status: 'packed', label: 'Зібрано' });
    expect(nextStep(order({ status: 'packed' }))).toBeNull();
    expect(nextStep(order({ status: 'packed', sale_id: 3 }))).toEqual({ status: 'shipped', label: 'Відправлено' });
    expect(nextStep(order({ status: 'packed', sale_id: 3, delivery: { method: 'pickup' } }))).toEqual({
      status: 'done',
      label: 'Видано покупцю',
    });
    expect(nextStep(order({ status: 'cancelled' }))).toBeNull();
  });

  it('follows the server on what can be sold, cancelled, released and taken back', () => {
    expect(canSell(order())).toBe(true);
    expect(canSell(order({ sale_id: 3 }))).toBe(false);
    expect(canSell(order({ status: 'expired' }))).toBe(false);
    expect(canSell(order({ items: [{ ...order().items[0], variant_id: null }] }))).toBe(false);
    expect(canCancel(order({ status: 'expired' }))).toBe(true);
    expect(canCancel(order({ sale_id: 3 }))).toBe(false);
    expect(canRelease(order())).toBe(true);
    expect(canRestore(order())).toBe(false);
    expect(canRestore(order({ reserve: { held: false, until: null, released_at: 'x' } }))).toBe(true);
    expect(canRestore(order({ status: 'shipped', reserve: { held: false, until: null, released_at: null } }))).toBe(false);
  });

  it('writes the delivery, the phone, the history and the count in words', () => {
    expect(deliveryLine(order())).toBe('Нова Пошта, відділення: Малин, Відділення №1');
    expect(deliveryLine(order({ delivery: { method: 'pickup' } }))).toBe('Самовивіз із магазину');
    expect(phoneText('380671234567')).toBe('+380 67 123 45 67');
    expect(phoneText('4915112345678')).toBe('+4915112345678');
    expect(eventText('cancelled', { reason: 'передумала' })).toBe('Скасовано: передумала');
    expect(eventText('ttn', { ttn: '20450000000000' })).toBe('Записано ТТН 20450000000000');
    expect(eventText('ttn', { ttn: null })).toBe('ТТН стерто');
    expect(eventText('unknown_kind', {})).toBe('unknown_kind');
    expect(itemsCount(order())).toBe('2 речі');
    expect(itemsCount(order({ items: [{ ...order().items[0], quantity: 1 }] }))).toBe('1 річ');
    expect(itemsCount(order({ items: [{ ...order().items[0], quantity: 11 }] }))).toBe('11 речей');
  });

  it('names the broadcast buyer of an order from a personal cart (ЕФ5)', () => {
    expect(liveSourceText(order())).toBeNull();
    expect(liveSourceText(order({ source: 'live', live_buyer: { id: 1, handle: 'olena_k', nickname: 'Олена' } }))).toBe(
      'З ефіру · @olena_k'
    );
    expect(liveSourceText(order({ source: 'live', live_buyer: { id: 1, handle: null, nickname: 'Олена' } }))).toBe('З ефіру · Олена');
    expect(liveSourceText(order({ source: 'live' }))).toBe('З ефіру');
  });
});
