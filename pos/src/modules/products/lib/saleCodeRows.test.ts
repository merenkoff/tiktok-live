// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The card's «коди продажу» as rows (track ЕФ, ЕФ1): what the server sent,
// a row per colour nothing covers yet (П1), and the body sent back.

import { describe, expect, it } from 'vitest';
import { addRow, codesChanged, codesPayload, rowsFromCodes, scopeLabel, type CodeVariant } from './saleCodeRows';
import { matchesToken, searchTokens } from '../../../lib/searchTokens';

const v = (id: number, color: string | null, size: string): CodeVariant => ({
  id,
  label: color ? `${color} / ${size}` : size,
  attributes: color ? { color, size } : { size },
});
const DRESS = [v(1, 'біла', '92-98'), v(2, 'біла', '98-104'), v(3, 'рожева', '92-98')];

describe('rowsFromCodes', () => {
  it('lists the stored codes, then a row for each colour nothing covers', () => {
    const rows = rowsFromCodes([{ code: 'A12', filter: { color: 'біла' } }], DRESS);
    expect(rows.map((r) => [scopeLabel(r.scope, DRESS), r.code])).toEqual([
      ['біла', 'A12'],
      ['рожева', ''],
    ]);
  });

  it('offers no colour rows while a code covers the whole model', () => {
    const rows = rowsFromCodes([{ code: 'A1', filter: {} }], DRESS);
    expect(rows.map((r) => scopeLabel(r.scope, DRESS))).toEqual(['Уся модель']);
  });

  it('reads a one-variant code back as that variant, and offers «Уся модель» to a card without colours', () => {
    const rows = rowsFromCodes([{ code: 'Z9', filter: { color: 'рожева', size: '92-98' } }], DRESS);
    expect(scopeLabel(rows[0].scope, DRESS)).toBe('рожева / 92-98');
    const plain = [v(7, null, 'M'), v(8, null, 'L')];
    expect(rowsFromCodes([], plain).map((r) => scopeLabel(r.scope, plain))).toEqual(['Уся модель']);
  });
});

describe('codesPayload and codesChanged', () => {
  it('sends only the rows with a code, each with its filter', () => {
    let rows = rowsFromCodes([], DRESS);
    rows = rows.map((r, i) => ({ ...r, code: i === 0 ? ' a12 ' : '' }));
    rows = addRow(rows, { kind: 'variant', variantId: 3 })!.map((r) => (r.key === 'variant:3' ? { ...r, code: 'B1' } : r));
    expect(codesPayload(rows, DRESS)).toEqual([
      { code: 'a12', filter: { color: 'біла' } },
      { code: 'B1', filter: { color: 'рожева', size: '92-98' } },
    ]);
    expect(addRow(rows, { kind: 'variant', variantId: 3 })).toBeNull();
  });

  it('is unchanged while the rows say what is stored, whatever the case or the empty rows', () => {
    const stored = [{ code: 'A12', filter: { color: 'біла' } }];
    const rows = rowsFromCodes(stored, DRESS);
    expect(codesChanged(rows, stored, DRESS)).toBe(false);
    const typed = rows.map((r) => (r.code === 'A12' ? { ...r, code: 'a12' } : r));
    expect(codesChanged(typed, stored, DRESS)).toBe(false);
    expect(codesChanged(rows.slice(1), stored, DRESS)).toBe(true);
  });
});

describe('the till finds a variant by any code covering it', () => {
  it('matches the colour code and the model code alike, whole', () => {
    const item = { product_name: 'Сукня', label: 'біла / 98', sku: null, barcode: null, sale_code: 'A12', sale_codes: ['A12', 'M1'] };
    const find = (q: string) => searchTokens(q).every((t) => matchesToken(item, t, []));
    expect(find('а12')).toBe(true);
    expect(find('m1')).toBe(true);
    expect(find('M10')).toBe(false);
  });
});
