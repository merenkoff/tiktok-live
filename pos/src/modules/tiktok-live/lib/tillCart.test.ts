// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// ЕФ10-Б: what «Відкласти для покупця» sends and says.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buyerFormError,
  foldHandle,
  knownCart,
  mergeDirection,
  noPhoneWarning,
  normalizePhone,
  parseUah,
  planAside,
  queueLine,
  shareCartDiscount,
  shortText,
  telegramHref,
  thingsWord,
  uahText,
  untilText,
  viberHref,
  type TillDiscount,
  type TillLine,
} from './tillCart';
import type { TillCartSummary } from '../types';

// The very table the server's test checks `allocateCartDiscount` against.
const CASES = JSON.parse(
  readFileSync(resolve(process.cwd(), '../src/__tests__/fixtures/live/cart-discount-cases.json'), 'utf8')
) as { cases: Array<{ lines: Array<{ total: number; marked_down: boolean }>; discount: TillDiscount | null; shares: number[] }> };

function line(over: Partial<TillLine> = {}): TillLine {
  return { variant_id: 1, product_name: 'Сукня', variant_label: '98', quantity: 1, unit_price_cents: 50000, ...over };
}

describe('shareCartDiscount', () => {
  it.each(CASES.cases.map((c, i) => [i, c] as const))('shares case %i as a sale does', (_i, c) => {
    expect(shareCartDiscount(c.lines, c.discount)).toEqual(c.shares);
  });
});

describe('planAside', () => {
  it('sends each line with the sum the till shows, discount shared', () => {
    const plan = planAside(
      [line({ variant_id: 1, quantity: 2 }), line({ variant_id: 2, unit_price_cents: 30000, compare_at_cents: 40000 })],
      { type: 'fixed', value: 10000 }
    );
    expect(plan.refused).toEqual([]);
    expect(plan.lines).toEqual([
      { variant_id: 1, quantity: 2, total_cents: 90000 },
      { variant_id: 2, quantity: 1, total_cents: 30000 },
    ]);
    expect(plan.totalCents).toBe(120000);
  });

  it('names what the site cannot order', () => {
    const plan = planAside(
      [
        line({ price_per: 1000, product_name: 'Яблука', variant_label: '' }),
        line({ components: [{}], product_name: 'Букет', variant_label: '' }),
        line({ modifiers: [{}] }),
        line({ quantity: 101 }),
        line({ variant_id: 9 }),
      ],
      null
    );
    expect(plan.refused).toEqual([
      'Яблука — на вагу',
      'Букет — зібрано на касі',
      'Сукня · 98 — з відповідями на питання',
      'Сукня · 98 — більше 100 шт в одному рядку',
    ]);
    expect(plan.lines).toEqual([{ variant_id: 9, quantity: 1, total_cents: 50000 }]);
  });
});

describe('the buyer form', () => {
  it('reads a phone and a nick as the server keeps them', () => {
    expect(normalizePhone('067 123 45 67')).toBe('380671234567');
    expect(normalizePhone('+380 67 123 45 67')).toBe('380671234567');
    expect(normalizePhone('12')).toBeNull();
    expect(foldHandle(' @Mama_Sofii ')).toBe('mama_sofii');
    expect(foldHandle('   ')).toBeNull();
  });

  it('wants a phone or a nick (Е18) and warns without a phone', () => {
    expect(buyerFormError({ phone: '', handle: '', name: 'Оля' })).toBe('Вкажіть телефон або нік у TikTok.');
    expect(buyerFormError({ phone: '12', handle: '', name: '' })).toMatch(/Телефон/);
    expect(buyerFormError({ phone: '', handle: '@мама', name: '' })).toMatch(/латинські/);
    expect(buyerFormError({ phone: '', handle: '@mama', name: '' })).toBeNull();
    expect(noPhoneWarning({ phone: '', handle: '@mama', name: '' })).toMatch(/Viber, Telegram чи Instagram/);
    expect(noPhoneWarning({ phone: '0671234567', handle: '@mama', name: '' })).toBeNull();
  });

  it('finds a cart the shop keeps by phone or by nick, never by a nick the buyer typed', () => {
    const cart = (id: number, over: Partial<TillCartSummary['buyer']>): TillCartSummary => ({
      buyer: {
        id,
        name: 'x',
        source: 'till',
        display_name: null,
        handle: null,
        nickname: null,
        claimed_handle: null,
        phone: null,
        first_paid: false,
        ...over,
      },
      claims: [],
      total_cents: 0,
      hold_until: null,
      link: null,
      same_as: [],
    });
    const carts = [cart(1, { phone: '380671234567' }), cart(2, { handle: 'Mama_Ira' }), cart(3, { claimed_handle: 'olia' })];
    expect(knownCart(carts, { phone: '067 123 45 67', handle: '', name: '' })?.buyer.id).toBe(1);
    expect(knownCart(carts, { phone: '', handle: '@mama_ira', name: '' })?.buyer.id).toBe(2);
    expect(knownCart(carts, { phone: '', handle: 'olia', name: '' })).toBeNull();
  });
});

describe('the words', () => {
  it('counts things and says until when', () => {
    expect([1, 2, 5, 11, 21, 22].map(thingsWord)).toEqual(['річ', 'речі', 'речей', 'речей', 'річ', 'речі']);
    const now = new Date(2026, 11, 27, 10, 0).getTime();
    expect(untilText(new Date(2026, 11, 27, 18, 0).toISOString(), now)).toBe('сьогодні до 18:00');
    expect(untilText(new Date(2026, 11, 30, 18, 0).toISOString(), now)).toMatch(/^до .+, 18:00$/);
  });

  it('says a short line and offers the rest to the queue (Е23)', () => {
    const short = { variant_id: 4, name: 'Сукня', label: '98', wanted: 3, held: 1, queued: 0 };
    expect(shortText(short)).toBe('Сукня · 98: відкладено 1 з 3');
    expect(shortText({ ...short, held: 0, queued: 1 })).toBe('Сукня · 98: немає на полиці, у черзі 1');
    expect(queueLine(short)).toEqual({ variant_id: 4, quantity: 2, queue: true });
    expect(queueLine({ ...short, held: 3 })).toBeNull();
  });

  it('reads a price typed in hryvnias', () => {
    expect(parseUah('450')).toBe(45000);
    expect(parseUah('450,50')).toBe(45050);
    expect(parseUah('1 200 ₴')).toBe(120000);
    expect(parseUah('')).toBeNull();
    expect(parseUah('дешевше')).toBeUndefined();
    expect(uahText(45000)).toBe('450');
    expect(uahText(45050)).toBe('450,50');
  });

  it('builds the messengers’ addresses', () => {
    expect(viberHref('Вітаємо! https://x/l/1')).toBe('viber://forward?text=%D0%92%D1%96%D1%82%D0%B0%D1%94%D0%BC%D0%BE!%20https%3A%2F%2Fx%2Fl%2F1');
    expect(telegramHref('https://x/l/1', 'Вітаємо! https://x/l/1')).toBe(
      'https://t.me/share/url?url=https%3A%2F%2Fx%2Fl%2F1&text=%D0%92%D1%96%D1%82%D0%B0%D1%94%D0%BC%D0%BE!'
    );
  });

  it('joins a till buyer into the broadcast’s, else the newer into the older (Е20)', () => {
    expect(mergeDirection({ id: 9, source: 'till' }, { id: 3, source: 'tiktok' })).toEqual({ from: 9, into: 3 });
    expect(mergeDirection({ id: 3, source: 'tiktok' }, { id: 9, source: 'till' })).toEqual({ from: 9, into: 3 });
    expect(mergeDirection({ id: 9, source: 'till' }, { id: 3, source: 'till' })).toEqual({ from: 9, into: 3 });
  });
});
