// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import {
  actionClaims,
  broadcastTitle,
  buyerMessage,
  buyersWord,
  groupByBuyer,
  isOpenGroup,
  itemText,
  waitlistGroups,
  whenText,
} from './reviewWords';
import { money } from './deskWords';
import type { LiveClaim } from '../types';

function claim(id: number, overrides: Partial<LiveClaim> = {}): LiveClaim {
  return {
    id,
    broadcast_id: 1,
    status: 'held',
    reason: null,
    note: null,
    source: 'comment',
    comment: 'A12 98',
    code: 'A12',
    quantity: 1,
    requested: 1,
    size_text: '98',
    expires_at: null,
    created_at: `2026-12-02T17:${String(id).padStart(2, '0')}:00.000Z`,
    held_at: null,
    closed_at: null,
    online_order_id: null,
    waitlist_position: null,
    buyer: { id: 100, tiktok_user_id: '700', handle: 'olena', nickname: 'Олена' },
    product: { id: 5, name: 'Сукня' },
    variant: { id: 51, label: '98', price_cents: 69000 },
    ...overrides,
  };
}

const ivy = { id: 200, tiktok_user_id: '800', handle: null, nickname: 'Іва' };

describe('groupByBuyer', () => {
  it('lists buyers in the order they first wrote, with each claim where the desk deals with it', () => {
    const list = [
      claim(5, { buyer: ivy, status: 'needs_size', variant: null }),
      claim(2, { quantity: 2, requested: 2, expires_at: '2026-12-02T21:00:00.000Z' }),
      claim(3, { status: 'waitlist', variant: { id: 52, label: '104', price_cents: 69000 } }),
      claim(4, { status: 'ordered', expires_at: '2026-12-02T19:00:00.000Z' }),
      claim(1, { status: 'cancelled' }),
      claim(6, { status: 'held', expires_at: '2026-12-02T20:30:00.000Z', variant: { id: 53, label: '110', price_cents: 10050 } }),
    ];
    const [olena, iva] = groupByBuyer(list);
    expect(olena!.name).toBe('@olena');
    expect(olena!.held.map((c) => c.id)).toEqual([2, 4, 6]);
    expect(olena!.queue.map((c) => c.id)).toEqual([3]);
    expect(olena!.closed.map((c) => c.id)).toEqual([1]);
    // 2 × 690 + 690 (ordered) + 100,50
    expect(olena!.heldCents).toBe(138000 + 69000 + 10050);
    // The earliest live HOLD — an order holds nothing any more.
    expect(olena!.holdUntil).toBe('2026-12-02T20:30:00.000Z');
    expect(iva!.name).toBe('Іва');
    expect(iva!.action.map((c) => c.id)).toEqual([5]);
    expect(isOpenGroup(iva!)).toBe(true);
    expect(isOpenGroup({ ...iva!, action: [] })).toBe(false);
  });

  it('keeps a claim with no buyer apart', () => {
    const groups = groupByBuyer([claim(1, { buyer: null }), claim(2, { buyer: null })]);
    expect(groups.map((g) => g.name)).toEqual(['покупець', 'покупець']);
  });
});

describe('itemText', () => {
  it('names the goods as the buyer knows them', () => {
    expect(itemText(claim(1))).toBe('Сукня · 98');
    expect(itemText(claim(1, { quantity: 2 }))).toBe('Сукня · 98 ×2');
    expect(itemText(claim(1, { product: null, variant: null }))).toBe('A12');
    expect(itemText(claim(1, { product: null, variant: null, code: null }))).toBe('товар');
  });
});

describe('buyerMessage', () => {
  const now = Date.parse('2026-12-02T18:30:00.000Z');

  it('lists the goods, the sum, the time and asks for the delivery details', () => {
    const [g] = groupByBuyer([
      claim(1, { expires_at: '2026-12-02T19:30:00.000Z' }),
      claim(2, { variant: { id: 52, label: '104', price_cents: 69050 } }),
    ]);
    const text = buyerMessage(g!, now)!;
    const until = whenText('2026-12-02T19:30:00.000Z', now);
    expect(text.split('\n')).toEqual([
      'Вітаємо, @olena! З ефіру за вами:',
      `• Сукня · 98 — ${money(69000)}`,
      `• Сукня · 104 — ${money(69050)}`,
      `Разом: ${money(138050)}.`,
      `Тримаємо до ${until}.`,
      'Напишіть, будь ласка, ім’я, телефон і місто з відділенням Нової Пошти — і ми все надішлемо.',
    ]);
  });

  it('tells a buyer who only queues where they stand, and asks nothing yet', () => {
    const [g] = groupByBuyer([claim(1, { status: 'waitlist', waitlist_position: 2 })]);
    expect(buyerMessage(g!, now)).toBe('Вітаємо, @olena!\nУ черзі: Сукня · 98 (ви 2-і) — напишемо, щойно звільниться.');
  });

  it('greets a buyer without a handle without a name, and has nothing to say to one with only red rows', () => {
    const [g] = groupByBuyer([claim(1, { buyer: ivy })]);
    expect(buyerMessage(g!, now)!.startsWith('Вітаємо! З ефіру за вами:')).toBe(true);
    const [red] = groupByBuyer([claim(2, { status: 'unmatched', variant: null, product: null })]);
    expect(buyerMessage(red!, now)).toBeNull();
  });
});

describe('waitlistGroups', () => {
  it('groups the queue by size, first in line first', () => {
    const groups = waitlistGroups([
      claim(3, { status: 'waitlist', waitlist_position: 2 }),
      claim(1, { status: 'waitlist', waitlist_position: 1, buyer: ivy }),
      claim(2, { status: 'waitlist', waitlist_position: 1, variant: { id: 52, label: '104', price_cents: 1 } }),
      claim(4, { status: 'held' }),
    ]);
    expect(groups.map((g) => g.title)).toEqual(['Сукня · 98', 'Сукня · 104']);
    expect(groups[0]!.entries.map((c) => c.id)).toEqual([1, 3]);
  });
});

describe('actionClaims', () => {
  it('lists the red rows oldest first', () => {
    const list = [claim(3, { status: 'unmatched' }), claim(1, { status: 'needs_size' }), claim(2)];
    expect(actionClaims(list).map((c) => c.id)).toEqual([1, 3]);
  });
});

describe('words', () => {
  it('counts buyers in Ukrainian', () => {
    expect([1, 2, 5, 11, 12, 21, 22, 25].map(buyersWord)).toEqual([
      '1 покупець',
      '2 покупці',
      '5 покупців',
      '11 покупців',
      '12 покупців',
      '21 покупець',
      '22 покупці',
      '25 покупців',
    ]);
  });

  it('says a running broadcast runs', () => {
    expect(broadcastTitle({ started_at: '2026-12-02T17:00:00.000Z', ended_at: null })).toMatch(/— триває$/);
    expect(broadcastTitle({ started_at: '2026-12-02T17:00:00.000Z', ended_at: '2026-12-02T18:10:00.000Z' })).toMatch(/\d{2}:\d{2}–\d{2}:\d{2}$/);
  });

  it('adds the day only when it is another day', () => {
    const now = Date.parse('2026-12-02T12:00:00.000Z');
    expect(whenText('2026-12-02T12:30:00.000Z', now)).toMatch(/^\d{2}:\d{2}$/);
    expect(whenText('2026-12-05T12:30:00.000Z', now)).toMatch(/грудня, \d{2}:\d{2}$/);
  });
});
