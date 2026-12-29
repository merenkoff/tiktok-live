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
  linkState,
  orderText,
  VIBER_TEXT_MAX,
  viberMessage,
  waitlistGroups,
  whenText,
} from './reviewWords';
import { money } from './deskWords';
import type { LiveClaim } from '../types';


describe('card payment in the message and on the desk (ЕФ10-Г)', () => {
  const now = Date.parse('2026-12-02T18:30:00.000Z');
  const link = 'https://shop.the-live.shop/evelin/l/abc';

  it('says the cart can be paid by card only beside the link, and names the child cards on the owner’s switch only', () => {
    const [g] = groupByBuyer([claim(1, { expires_at: '2026-12-02T19:30:00.000Z' })]);
    const plain = buyerMessage(g!, now, { link, card: { child_cards: false } })!.split('\n');
    expect(plain.at(-2)).toBe('Оплатити можна карткою на сайті.');
    expect(plain.at(-1)).toContain(link);
    const child = buyerMessage(g!, now, { link, card: { child_cards: true } })!;
    expect(child).toContain('Дія.Карткою «Турбота про дитину» та іншими картками дитячих виплат');
    // No link — nowhere to pay by card from the message.
    expect(buyerMessage(g!, now, { card: { child_cards: true } })).not.toContain('карткою');
    expect(buyerMessage(g!, now, { link, card: null })).not.toContain('карткою');
  });

  it('words an order by how its card stands', () => {
    const o = (over: object) => ({
      id: 1,
      number: 'І-9',
      status: 'new',
      status_text: 'нове',
      sold: false,
      paid: false,
      total_cents: 1,
      payment: 'card_online',
      card: 'awaiting' as const,
      ...over,
    });
    expect(orderText(o({}))).toEqual({ tone: 'wait', text: 'І-9 · чекає оплати карткою' });
    expect(orderText(o({ card: 'pending' })).text).toBe('І-9 · банк перевіряє оплату');
    expect(orderText(o({ card: 'failed' })).tone).toBe('bad');
    expect(orderText(o({ status: 'expired', status_text: 'протерміноване' })).text).toBe(
      'І-9 · карткою не оплачено — замовлення протерміноване'
    );
    expect(orderText(o({ card: 'paid', paid: true }))).toEqual({ tone: 'paid', text: 'І-9 · оплачено карткою' });
    expect(orderText(o({ card: 'reversed' })).text).toBe('І-9 · гроші повернуто на картку');
    // Sold another way — the buyer paid cash at the counter: the sale says it.
    expect(orderText(o({ sold: true, paid: true }))).toEqual({ tone: 'paid', text: 'І-9 · оплачено' });
    expect(orderText(o({ card: 'failed', status: 'done', status_text: 'виконане', sold: true, paid: true })).text).toBe('І-9 · оплачено');
    // Another way to pay, or an older server: as before.
    expect(orderText(o({ payment: 'cod_np', card: null }))).toEqual({ tone: 'plain', text: 'І-9 · нове' });
    expect(orderText(o({ payment: undefined, card: undefined, paid: true })).text).toBe('І-9 · оплачено');

    const [ordered] = groupByBuyer([claim(1, { status: 'ordered', online_order_id: 1 })]);
    expect(linkState(ordered!, undefined, [o({ card: 'paid', paid: true })], now)).toEqual({ tone: 'paid', text: 'Оплачено карткою · І-9' });
    expect(linkState(ordered!, undefined, [o({})], now).text).toBe('Замовлення І-9 · чекає оплати карткою');
  });
});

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

  it('names the goods by the website’s name, as the cart page does, while the desk keeps the till’s (migration 153)', () => {
    const site = { id: 7, name: 'Чоловічок фліс', site_name: 'Комбінезон «Хмаринка»' };
    const [g] = groupByBuyer([
      claim(1, { product: site }),
      claim(2, { status: 'waitlist', waitlist_position: 1, product: site, variant: { id: 52, label: '104', price_cents: 69050 } }),
    ]);
    const text = buyerMessage(g!, now)!;
    expect(text).toContain(`• Комбінезон «Хмаринка» · 98 — ${money(69000)}`);
    expect(text).toContain('У черзі: Комбінезон «Хмаринка» · 104');
    expect(text).not.toContain('Чоловічок фліс');
    expect(itemText(claim(1, { product: site }))).toBe('Чоловічок фліс · 98');
  });

  it('tells a buyer who only queues where they stand, and asks nothing yet', () => {
    const [g] = groupByBuyer([claim(1, { status: 'waitlist', waitlist_position: 2 })]);
    expect(buyerMessage(g!, now)).toBe('Вітаємо, @olena!\nУ черзі: Сукня · 98 (ви 2-і) — напишемо, щойно звільниться.');
  });

  it('sends the buyer to their own cart when the store has a storefront (ЕФ5)', () => {
    const [g] = groupByBuyer([claim(1, { expires_at: '2026-12-02T19:30:00.000Z' })]);
    const lines = buyerMessage(g!, now, { link: 'https://shop.the-live.shop/evelin/l/abc' })!.split('\n');
    expect(lines.at(-1)).toBe('Оформіть доставку й оплату за вашим посиланням: https://shop.the-live.shop/evelin/l/abc');
    expect(lines.join('\n')).not.toMatch(/Нової Пошти/);
    const reminder = buyerMessage(g!, now, { link: 'https://x/l/abc', reminder: true })!;
    expect(reminder.startsWith('Нагадуємо, @olena: з ефіру за вами досі чекають:')).toBe(true);
  });

  it('leaves out what the buyer already ordered, and says nothing once all of it is ordered', () => {
    const [g] = groupByBuyer([claim(1, { status: 'ordered', online_order_id: 9 }), claim(2)]);
    const text = buyerMessage(g!, now)!;
    expect(text.split('\n').filter((l) => l.startsWith('•'))).toHaveLength(1);
    expect(text).not.toMatch(/Разом/);
    const [done] = groupByBuyer([claim(1, { status: 'ordered', online_order_id: 9 })]);
    expect(buyerMessage(done!, now)).toBeNull();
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

  it('says how many are free on the shelf again for each size (ЕФ9, Е8)', () => {
    const groups = waitlistGroups([
      claim(1, { status: 'waitlist', waitlist_position: 1, free_now: 2 }),
      claim(2, { status: 'waitlist', waitlist_position: 1, free_now: 0, variant: { id: 52, label: '104', price_cents: 1 } }),
    ]);
    expect(groups.map((g) => [g.variantId, g.freeNow])).toEqual([
      [groups[0]!.entries[0]!.variant!.id, 2],
      [52, 0],
    ]);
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

describe('linkState', () => {
  const now = Date.parse('2026-12-02T18:30:00.000Z');
  const at = (hhmm: string) => `2026-12-02T${hhmm}:00.000Z`;
  const order = (id: number, sold: boolean, paid = sold) => ({
    id,
    number: `І-${id}`,
    status: sold ? 'shipped' : 'new',
    status_text: sold ? 'відправлене' : 'нове',
    sold,
    paid,
    total_cents: 69000,
  });

  it('reads not sent, sent, opened after it was sent, ordered and paid', () => {
    const [g] = groupByBuyer([claim(1)]);
    expect(linkState(g!, undefined, []).tone).toBe('none');
    const sent = { id: 100, link: { made: true, given_at: at('17:20'), opened_at: null } };
    expect(linkState(g!, sent, [], now)).toEqual({ tone: 'sent', text: `Посилання надіслано ${whenText(at('17:20'), now)}` });
    // Opened before it was sent again — the last sending is what counts.
    const stale = { id: 100, link: { made: true, given_at: at('17:20'), opened_at: at('17:10') } };
    expect(linkState(g!, stale, [], now).tone).toBe('sent');
    const opened = { id: 100, link: { made: true, given_at: at('17:20'), opened_at: at('17:42') } };
    expect(linkState(g!, opened, [], now).text).toBe(`Посилання відкрито ${whenText(at('17:42'), now)}`);

    const [ordered] = groupByBuyer([claim(1, { status: 'ordered', online_order_id: 9 })]);
    expect(linkState(ordered!, opened, [order(9, false)], now)).toEqual({ tone: 'ordered', text: 'Замовлення І-9 · нове' });
    expect(linkState(ordered!, opened, [order(9, true)], now)).toEqual({ tone: 'paid', text: 'Оплачено · І-9' });
  });

  it('says the buyer found the cart by a code in the chat (ЕФ6), unless it was sent again since', () => {
    const [g] = groupByBuyer([claim(1)]);
    const found = { id: 100, link: { made: true, given_at: null, opened_at: at('17:41') }, verified_at: at('17:40') };
    expect(linkState(g!, found, [], now)).toEqual({ tone: 'opened', text: `Кошик знайдено кодом у чаті ${whenText(at('17:40'), now)}` });
    const sentAfter = { id: 100, link: { made: true, given_at: at('17:50'), opened_at: null }, verified_at: at('17:40') };
    expect(linkState(g!, sentAfter, [], now).tone).toBe('sent');
    // An order says more than how the cart was found.
    const [ordered] = groupByBuyer([claim(1, { status: 'ordered', online_order_id: 9 })]);
    expect(linkState(ordered!, found, [order(9, false)], now).tone).toBe('ordered');
  });

  it('never says «Оплачено» for a receipt rung before the money is in (cash on delivery, an older server)', () => {
    const [ordered] = groupByBuyer([claim(1, { status: 'ordered', online_order_id: 9 })]);
    // Cash on delivery: rung before the parcel left, the parcel not collected yet.
    expect(linkState(ordered!, undefined, [order(9, true, false)])).toEqual({
      tone: 'ordered',
      text: 'Замовлення І-9 · відправлене',
    });
    // An older server says `sold` and nothing about payment.
    const { paid: _paid, ...older } = order(9, true);
    expect(linkState(ordered!, undefined, [older]).tone).toBe('ordered');
  });

  it('says an order took part of the goods while the rest still waits', () => {
    const [g] = groupByBuyer([claim(1, { status: 'ordered', online_order_id: 9 }), claim(2)]);
    const sent = { id: 100, link: { made: true, given_at: at('17:20'), opened_at: null } };
    expect(linkState(g!, sent, [order(9, false)], now).text).toBe(
      `Замовлення І-9 · ще не все: Посилання надіслано ${whenText(at('17:20'), now)}`
    );
  });
});

describe('viberMessage — Viber takes 200 characters and cuts the rest', () => {
  const now = Date.parse('2026-12-29T14:00:00.000Z');
  // The length of a real shop's link: its own domain and a token of 24.
  const link = 'https://evelinkids.com.ua/l/AAAAAAAAAAAAAAAAAAAAAAAA';
  const longLink = `https://kazkova-shafa-dytiachoho-odiahu.the-live.shop/l/${'A'.repeat(24)}`;
  const card = { child_cards: true };
  const buyer = (handle: string) => ({ ...claim(1).buyer!, handle });
  const thing = (id: number, over: Partial<LiveClaim> = {}) =>
    claim(id, {
      quantity: 2,
      price_cents: 4500,
      created_at: '2026-12-29T13:00:00.000Z',
      expires_at: '2027-01-03T06:00:00.000Z',
      product: { id: 5, name: 'Шкарпетки С' },
      variant: { id: 51, label: '', price_cents: 4500 },
      buyer: buyer('sergmeo'),
      ...over,
    });

  it('keeps the whole link where the full message lost it — the cart it happened on', () => {
    const [g] = groupByBuyer([thing(1)]);
    const options = { link, till: true, card };
    // The full text was cut one letter into the line with the link.
    expect(buyerMessage(g!, now, options)!.slice(0, VIBER_TEXT_MAX)).not.toContain('https://');
    const text = viberMessage(g!, now, options)!;
    expect(text.length).toBeLessThanOrEqual(VIBER_TEXT_MAX);
    expect(text).toContain('Вітаємо, @sergmeo! Відклали для вас:\n• Шкарпетки С ×2 — 90 ₴\nТримаємо до 3 січня');
    expect(text).toContain('Можна карткою дитячих виплат.');
    expect(text.split('\n').at(-1)).toBe(`Доставка й оплата: ${link}`);
  });

  it('is the full message while that fits', () => {
    const [g] = groupByBuyer([thing(1)]);
    const options = { link: 'https://x.ua/l/abc', till: true };
    expect(viberMessage(g!, now, options)).toBe(buyerMessage(g!, now, options));
  });

  it('holds the link whole for long carts, long names, a queue, a reminder, a broadcast and a long address', () => {
    const queue = thing(90, { status: 'waitlist', waitlist_position: 2, expires_at: null });
    for (const size of [1, 2, 7, 60]) {
      for (const handle of ['a1', 'a'.repeat(24), 'a'.repeat(40)]) {
        for (const waits of [[], [queue]]) {
          for (const url of [link, longLink]) {
            for (const reminder of [false, true]) {
              for (const till of [false, true]) {
                for (const offer of [null, { child_cards: false }, card]) {
                  const claims = [...Array.from({ length: size }, (_, i) => thing(i + 1)), ...waits].map((c) => ({
                    ...c,
                    buyer: buyer(handle),
                  }));
                  const [g] = groupByBuyer(claims);
                  const text = viberMessage(g!, now, { link: url, reminder, till, card: offer })!;
                  expect(text.length).toBeLessThanOrEqual(VIBER_TEXT_MAX);
                  expect(text.endsWith(url)).toBe(true);
                }
              }
            }
          }
        }
      }
    }
  });

  it('counts the goods it has no room to name', () => {
    const [g] = groupByBuyer(Array.from({ length: 6 }, (_, i) => thing(i + 1)));
    const text = viberMessage(g!, now, { link, till: true })!;
    expect(text).toContain('Відклали для вас 12 речей на 540 ₴.');
    expect(text).toContain('Тримаємо до 3 січня');
    expect(text).not.toContain('•');
  });

  it('still asks for the delivery in words without a link, and tells a long queue', () => {
    const many = Array.from({ length: 6 }, (_, i) => thing(i + 1));
    const ask = viberMessage(groupByBuyer(many)[0]!, now, { till: true })!;
    expect(ask.length).toBeLessThanOrEqual(VIBER_TEXT_MAX);
    expect(ask.endsWith('Напишіть, будь ласка, ім’я, телефон і місто з відділенням Нової Пошти.')).toBe(true);
    const queue = Array.from({ length: 20 }, (_, i) => thing(i + 1, { status: 'waitlist', expires_at: null }));
    expect(viberMessage(groupByBuyer(queue)[0]!, now, { link, till: true })).toBe(
      'Вітаємо, @sergmeo!\nУ черзі: 40 речей — напишемо, щойно звільниться.'
    );
  });

  it('is null rather than a broken address when the link alone is over the limit', () => {
    const [g] = groupByBuyer([thing(1)]);
    expect(viberMessage(g!, now, { link: `https://x.ua/l/${'A'.repeat(200)}` })).toBeNull();
  });

  it('points at the link the messenger puts itself (Telegram), with no bare colon at the end', () => {
    const [g] = groupByBuyer([thing(1)]);
    const text = buyerMessage(g!, now, { link, till: true, linkApart: true })!;
    expect(text).not.toContain(link);
    expect(text.endsWith('Оформіть доставку й оплату за цим посиланням.')).toBe(true);
  });
});
