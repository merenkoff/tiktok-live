// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com


import { describe, expect, it } from 'vitest';
import {
  buyerMarkWords,
  buyerName,
  cellLabel,
  claimStatusText,
  claimSubject,
  claimTone,
  commentText,
  deskTotals,
  elapsed,
  filterClaims,
  frameHint,
  frameRows,
  joinWords,
  latestClaims,
  mergeClaim,
  money,
  noteText,
} from './deskWords';
import type { LiveClaim, LiveFrameVariant } from '../types';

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
    created_at: `2026-12-03T10:00:${String(id).padStart(2, '0')}.000Z`,
    held_at: null,
    closed_at: null,
    online_order_id: null,
    waitlist_position: null,
    buyer: { id: 1, tiktok_user_id: '7001', handle: 'olena_k', nickname: 'Олена' },
    product: { id: 5, name: 'Сукня' },
    variant: { id: 51, label: 'біла · 98', price_cents: 69000 },
    ...overrides,
  };
}

function variant(id: number, size: string, free: number, color = 'біла'): LiveFrameVariant {
  return {
    id,
    label: `${color} · ${size}`,
    attributes: { color, size },
    price_cents: 69000,
    compare_at_cents: null,
    stock: free,
    free,
    held: 0,
    waitlist: 0,
  };
}

describe('deskWords', () => {
  it('gives each status a tone and words', () => {
    expect(claimTone(claim(1))).toBe('held');
    expect(claimStatusText(claim(1, { quantity: 1, requested: 2 }))).toBe('взято 1 з 2');
    expect(claimStatusText(claim(1, { status: 'waitlist', waitlist_position: 3 }))).toBe('у черзі #3');
    expect(claimTone(claim(1, { status: 'needs_size' }))).toBe('action');
    expect(claimStatusText(claim(1, { status: 'needs_size', reason: 'no_size' }))).toBe('який розмір?');
    expect(claimStatusText(claim(1, { status: 'needs_size', reason: 'no_such_size', size_text: '110' }))).toBe(
      'немає розміру 110'
    );
    expect(claimStatusText(claim(1, { status: 'cancelled', reason: 'waitlist_full' }))).toBe('черга повна');
    expect(claimTone(claim(1, { status: 'expired' }))).toBe('closed');
    // ЕФ8: «лише після оплати» — seen, holds nothing.
    expect(claimStatusText(claim(1, { soft: true }))).toBe('без броні — хто перший оформить');
    // ЕФ9, Е13: its own colour, and it sits with the holds in the filter.
    expect(claimTone(claim(1, { soft: true }))).toBe('soft');
    expect(filterClaims([claim(1, { soft: true }), claim(2, { status: 'waitlist' })], 'held').map((c) => c.id)).toEqual([1]);
    // ЕФ9, Е6: the buyer took it out of the cart.
    expect(claimStatusText(claim(1, { status: 'cancelled', reason: 'buyer_removed' }))).toBe('покупець прибрав із кошика');
  });

  it('says the server\'s remarks in words (ЕФ9)', () => {
    expect(noteText({ note: null, size_text: null })).toBeNull();
    expect(noteText({ note: 'remainder', size_text: null })).toBe('решта заявки — чекає в черзі');
    expect(noteText({ note: 'size_ignored', size_text: '110' })).toBe('у коментарі розмір 110 — взято за кодом');
    expect(noteText({ note: 'щось нове', size_text: null })).toBe('щось нове');
  });

  it('says a buyer\'s marks (ЕФ8)', () => {
    const b = { id: 1, tiktok_user_id: '1', handle: 'a', nickname: null };
    expect(buyerMarkWords(null)).toEqual([]);
    expect(buyerMarkWords(b)).toEqual([]);
    expect(buyerMarkWords({ ...b, first_paid: true })).toEqual(['лише після оплати']);
    expect(buyerMarkWords({ ...b, first_paid: true, first_paid_auto: true, blocked: true })).toEqual([
      'заблоковано',
      'лише після оплати (бронь згоряла)',
    ]);
  });

  it('names the buyer and the goods', () => {
    expect(buyerName(claim(1))).toBe('@olena_k');
    expect(buyerName(claim(1, { buyer: { id: 1, tiktok_user_id: '1', handle: null, nickname: 'Іва' } }))).toBe('Іва');
    expect(claimSubject(claim(1, { quantity: 2, requested: 2 }))).toBe('A12 · біла · 98 · ×2');
    expect(claimSubject(claim(1, { variant: null }))).toBe('A12 · Сукня');
  });

  it('keeps the list newest first and replaces a claim in place', () => {
    const list = mergeClaim(mergeClaim([], claim(1)), claim(2));
    expect(list.map((c) => c.id)).toEqual([2, 1]);
    const changed = mergeClaim(list, claim(1, { status: 'cancelled' }));
    expect(changed.map((c) => `${c.id}:${c.status}`)).toEqual(['2:held', '1:cancelled']);
    expect(filterClaims(changed, 'held').map((c) => c.id)).toEqual([2]);
  });

  it('picks the newest open claims for the phone and counts the rows left waiting', () => {
    const list = [
      claim(1, { status: 'needs_size' }),
      claim(2, { status: 'unmatched' }),
      claim(3),
      claim(4, { status: 'cancelled' }),
      claim(5, { status: 'waitlist' }),
      claim(6),
    ];
    const latest = latestClaims(list);
    expect(latest.shown.map((c) => c.id)).toEqual([6, 5, 3]);
    expect(latest.moreAction).toBe(2);
    expect(latestClaims(list, 5)).toEqual({ shown: [list[5], list[4], list[2], list[1], list[0]], moreAction: 0 });
    expect(latestClaims([claim(1, { status: 'expired' })])).toEqual({ shown: [], moreAction: 0 });
  });

  it('adds up what the broadcast holds', () => {
    expect(
      deskTotals([
        claim(1, { quantity: 2 }),
        claim(2, { status: 'waitlist' }),
        claim(3, { status: 'unmatched' }),
        claim(4, { status: 'cancelled' }),
      ])
    ).toEqual({ held: 1, heldCents: 138000, action: 1, queue: 1 });
  });

  it('formats money and time', () => {
    expect(money(69000).replace(/\s/g, ' ')).toBe('690 ₴');
    expect(money(69050).replace(/\s/g, ' ')).toBe('690,50 ₴');
    const start = '2026-12-03T10:00:00.000Z';
    expect(elapsed(start, Date.parse(start) + 42_000)).toBe('00:42');
    expect(elapsed(start, Date.parse(start) + 3_909_000)).toBe('1:05:09');
  });

  it('says what is still there in one sentence', () => {
    expect(joinWords(['92', '98', '104'])).toBe('92, 98 і 104');
    expect(frameHint({ variants: [variant(1, '92', 0), variant(2, '98', 1), variant(3, '104', 2)] })).toBe(
      'Ще є: 98 і 104. 92 — закінчився, пишіть у чергу.'
    );
    expect(frameHint({ variants: [variant(1, '92', 0), variant(2, '98', 0)] })).toBe('Усе розібрали — пишіть у чергу.');
    expect(frameHint({ variants: [variant(1, '52', 3)] })).toBe('Ще є: 3 шт.');
    expect(frameHint({ variants: [] })).toBeNull();
  });

  it('draws a row per colour when the frame shows several', () => {
    const rows = frameRows({ variants: [variant(1, '92', 1), variant(2, '92', 0, 'рожева'), variant(3, '98', 1)] });
    expect(rows.map((r) => [r.colour, r.variants.map((v) => v.id)])).toEqual([
      ['біла', [1, 3]],
      ['рожева', [2]],
    ]);
    expect(frameRows({ variants: [variant(1, '92', 1)] })).toEqual([{ colour: null, variants: [variant(1, '92', 1)] }]);
    expect(cellLabel(variant(1, '98-104', 1))).toBe('98-104');
    // Two colours in one sentence name the colour too.
    expect(frameHint({ variants: [variant(1, '92', 1), variant(2, '92', 0, 'рожева')] })).toBe(
      'Ще є: біла · 92. рожева · 92 — закінчився, пишіть у чергу.'
    );
  });

  it('reads the comment off a chat line', () => {
    expect(commentText('🎬 Comment from olena: A12 98')).toBe('A12 98');
    expect(commentText('🎬 Comment from olena: x', { comment: 'A12: 98' })).toBe('A12: 98');
  });
});
