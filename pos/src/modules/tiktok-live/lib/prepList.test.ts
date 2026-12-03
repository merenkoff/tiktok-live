// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import { PREP_LIMIT, addPrep, movePrep, parsePrep, prepStock, prepSummary, removePrep, type PrepItem } from './prepList';
import type { LiveFrameVariant } from '../types';

const a: PrepItem = { productId: 1, code: 'A12', name: 'Сукня' };
const b: PrepItem = { productId: 1, code: 'A13', name: 'Сукня' };
const c: PrepItem = { productId: 2, code: null, name: 'Шапка' };

function v(id: number, free: number): LiveFrameVariant {
  return { id, label: String(id), attributes: {}, price_cents: 100, compare_at_cents: null, stock: free, free, held: 0, waitlist: 0 };
}

describe('parsePrep', () => {
  it('reads what was stored and leaves out what it cannot read', () => {
    const raw = JSON.stringify([a, { productId: 'x' }, { productId: 2, code: '  ', name: 5 }, a, null]);
    expect(parsePrep(raw)).toEqual([a, { productId: 2, code: null, name: '' }]);
    expect(parsePrep('{not json')).toEqual([]);
    expect(parsePrep('{"a":1}')).toEqual([]);
    expect(parsePrep(null)).toEqual([]);
  });
});

describe('editing the list', () => {
  it('adds at the end, once per product and code', () => {
    expect(addPrep([a], b)).toEqual([a, b]);
    expect(addPrep([a, b], { ...a, name: 'інша назва' })).toEqual([a, b]);
    const full = Array.from({ length: PREP_LIMIT }, (_, i) => ({ productId: i + 10, code: null, name: '' }));
    expect(addPrep(full, c)).toHaveLength(PREP_LIMIT);
  });

  it('moves one place and stays put off the ends', () => {
    expect(movePrep([a, b, c], 2, -1)).toEqual([a, c, b]);
    expect(movePrep([a, b, c], 0, -1)).toEqual([a, b, c]);
    expect(movePrep([a, b, c], 2, 1)).toEqual([a, b, c]);
    expect(removePrep([a, b, c], 1)).toEqual([a, c]);
  });
});

describe('prepStock', () => {
  it('says whether anything is free', () => {
    expect(prepStock({ variants: [v(1, 1), v(2, 2)] })).toBe('ok');
    expect(prepStock({ variants: [v(1, 1), v(2, 0)] })).toBe('some_gone');
    expect(prepStock({ variants: [v(1, 0)] })).toBe('empty');
    expect(prepStock({ variants: [] })).toBe('no_sizes');
  });

  it('sums the list up', () => {
    expect(prepSummary(['ok', 'some_gone'])).toBe('У списку 2 товари.');
    expect(prepSummary(['ok', 'empty', 'no_sizes', undefined, 'ok'])).toBe('У списку 5 товарів, у 2 немає нічого вільного.');
    expect(prepSummary(['ok'])).toBe('У списку 1 товар.');
  });
});
