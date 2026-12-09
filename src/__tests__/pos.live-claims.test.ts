// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.live-claims.test.ts — reading a buyer's comment and
// choosing the variant it asks for (track ЕФ, phase ЕФ1, pure).

import { describe, expect, it } from 'vitest';
import { parseClaimComment, plainComment, resolveClaim, takesFrame, type ClaimVariant } from '../pos/live-claims.js';

const CODES = new Set(['A12', 'K7', 'TX05', '98X']);

describe('parseClaimComment', () => {
  const cases: Array<[string, { code: string | null; quantity: number; sizeText: string | null }]> = [
    ['A12 98', { code: 'A12', quantity: 1, sizeText: '98' }],
    ['а12 98-104', { code: 'A12', quantity: 1, sizeText: '98-104' }], // Cyrillic а
    ['беру A 12 104', { code: 'A12', quantity: 1, sizeText: '104' }], // written apart
    ['A12 3-4 роки', { code: 'A12', quantity: 1, sizeText: '3-4 роки' }],
    ['A12 3-6 міс', { code: 'A12', quantity: 1, sizeText: '3-6 міс' }],
    ['A12 х2 98', { code: 'A12', quantity: 2, sizeText: '98' }],
    ['A12x2', { code: 'A12', quantity: 2, sizeText: null }],
    ['K7 М', { code: 'K7', quantity: 1, sizeText: 'М' }], // Cyrillic М
    ['k7 xl 2 шт', { code: 'K7', quantity: 2, sizeText: 'xl' }],
    ['98 A12', { code: 'A12', quantity: 1, sizeText: '98' }], // the size first
    ['беру с А12 М', { code: 'A12', quantity: 1, sizeText: 'М' }], // «с» is a preposition
    ['беру с А12', { code: 'A12', quantity: 1, sizeText: null }],
    ['104 A12 98', { code: 'A12', quantity: 1, sizeText: '98' }], // after the code wins
    ['TX05 S', { code: 'TX05', quantity: 1, sizeText: 'S' }], // an X in the code is no quantity
    ['A12 x99', { code: 'A12', quantity: 10, sizeText: null }], // capped
    ['гарна сукня!', { code: null, quantity: 1, sizeText: null }],
    ['B99 98', { code: null, quantity: 1, sizeText: '98' }], // not the store's code
  ];
  it.each(cases)('«%s»', (comment, expected) => {
    expect(parseClaimComment(comment, CODES)).toMatchObject(expected);
  });

  it('takes the first code of two and keeps the rest of the comment', () => {
    const parse = parseClaimComment('A12 рожева 98 і ще K7', CODES);
    expect(parse.code).toBe('A12');
    expect(parse.rest).toContain('рожева');
  });
});

const v = (id: number, size: string, free: number, color = 'біла'): ClaimVariant => ({
  id,
  label: `${color} · ${size}`,
  attributes: { color, size },
  free,
});

describe('resolveClaim', () => {
  const set = [v(1, '86-92', 2), v(2, '98-104', 1), v(3, '110-116', 0)];
  const parse = (comment: string) => parseClaimComment(comment, CODES);

  it('holds the variant a size names — the same text, or a height inside a range', () => {
    expect(resolveClaim(parse('A12 98-104'), set)).toMatchObject({ status: 'held', variant_id: 2, quantity: 1 });
    expect(resolveClaim(parse('A12 98'), set)).toMatchObject({ status: 'held', variant_id: 2 });
    expect(resolveClaim(parse('A12 3-4 роки'), set)).toMatchObject({ status: 'held', variant_id: 2 });
  });

  it('puts the buyer in the queue for a size that is sold out', () => {
    expect(resolveClaim(parse('A12 110'), set)).toMatchObject({ status: 'waitlist', variant_id: 3 });
  });

  it('asks for the size rather than guessing, and says when the model has no such size', () => {
    expect(resolveClaim(parse('A12'), set)).toMatchObject({ status: 'needs_size', size_text: null });
    const none = resolveClaim(parse('A12 140'), set);
    expect(none).toMatchObject({ status: 'no_such_size', size_text: '140' });
    expect((none as { options: unknown[] }).options).toHaveLength(3);
  });

  it('holds at most what is free, saying what was asked', () => {
    expect(resolveClaim(parse('A12 x3 86'), set)).toMatchObject({ status: 'held', variant_id: 1, quantity: 2, requested: 3 });
  });

  it('needs no size for a code of one variant and keeps a contradicting one as a note', () => {
    const one = [v(7, '98-104', 1)];
    expect(resolveClaim(parse('A12'), one)).toMatchObject({ status: 'held', variant_id: 7, note: null });
    expect(resolveClaim(parse('A12 128'), one)).toMatchObject({ status: 'held', variant_id: 7, note: 'size_ignored' });
  });

  it('reads a colour from the comment when the code covers several', () => {
    const colours = [v(1, '98', 1, 'біла'), v(2, '98', 1, 'рожева')];
    expect(resolveClaim(parse('A12 рожева 98'), colours)).toMatchObject({ status: 'held', variant_id: 2 });
    expect(resolveClaim(parse('A12 98'), colours)).toMatchObject({ status: 'needs_size' });
  });

  it('prefers the size named after the asked height where two ranges meet', () => {
    const overlap = [v(1, '92-98', 1), v(2, '98-104', 1)];
    expect(resolveClaim(parse('A12 98'), overlap)).toMatchObject({ status: 'held', variant_id: 1 });
  });

  it('reads a letter size typed in Cyrillic', () => {
    const letters = [v(1, 'S', 1), v(2, 'M', 1), v(3, 'XL', 1)];
    expect(resolveClaim(parse('K7 М'), letters)).toMatchObject({ status: 'held', variant_id: 2 });
    expect(resolveClaim(parse('K7 хл'), letters)).toMatchObject({ status: 'held', variant_id: 3 });
  });

  it('says plainly when there is no code or the set is empty', () => {
    expect(resolveClaim(parse('беру'), set)).toEqual({ status: 'unmatched', reason: 'no_code' });
    expect(resolveClaim(parse('A12 98'), [])).toEqual({ status: 'unmatched', reason: 'no_variants' });
  });
});

describe('takesFrame (ЕФ8, П3)', () => {
  it('takes a short «беру»/«моє»/«+» with a size, and leaves chat', () => {
    for (const yes of ['беру', 'Беру!', 'моє 104', '+', '++', '+104', 'я беру x2', 'моє 104 будь ласка', 'хочу М']) {
      expect(takesFrame(yes), yes).toBe(true);
    }
    for (const no of ['хочу побачити ближче', 'а 98 є?', 'гарна сукня', '104', 'так', '']) {
      expect(takesFrame(no), no).toBe(false);
    }
  });

  it('reads past the emoji and «@mentions» TikTok comments carry', () => {
    for (const yes of ['беру❤️', 'моє 😍 104', '🔥🔥 беру', '+👍🏽', '@evelin_shop беру 98', 'беру 104 ❤️‍🔥']) {
      expect(takesFrame(yes), yes).toBe(true);
    }
    // An emoji is no take word by itself, and chat stays chat around one.
    for (const no of ['❤️', '😍😍', 'гарна 😍', '@evelin_shop']) {
      expect(takesFrame(no), no).toBe(false);
    }
    expect(plainComment('моє 104❤️')).toBe('моє 104');
    expect(plainComment('@shop беру')).toBe('беру');
    expect(parseClaimComment(plainComment('моє 104❤️'), CODES)).toMatchObject({ code: null, sizeText: '104' });
  });
});
