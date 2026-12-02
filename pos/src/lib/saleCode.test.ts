// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The till's copy of the server's sale-code folding (`src/pos/sale-code.ts`):
// the same cases as `src/__tests__/pos.sale-code.test.ts`, so a code typed on
// the offline till finds what the server stored.

import { describe, expect, it } from 'vitest';
import { saleCodeKey } from './saleCode';
import { matchesToken, searchTokens } from './searchTokens';

describe('saleCodeKey', () => {
  it('folds what a buyer could type for the code she heard, as the server does', () => {
    expect(saleCodeKey('a12')).toBe('A12');
    expect(saleCodeKey('А12')).toBe('A12');
    expect(saleCodeKey(' к-7 ')).toBe('K7');
    expect(saleCodeKey('Б 7')).toBe('Б7');
    expect(saleCodeKey('ТХ.05')).toBe('TX05');
    expect(saleCodeKey('12')).toBe('12');
  });

  it('reads anything that cannot be a code as none', () => {
    expect(saleCodeKey('')).toBe('');
    expect(saleCodeKey('A12!')).toBe('');
    expect(saleCodeKey('ABCDEFGHIJKLM')).toBe('');
  });

  it('finds a variant by its whole code, never by a part of it', () => {
    const item = { product_name: 'Спідниця', label: 'синя · 110', sku: null, barcode: null, sale_code: 'K7' };
    const [token] = searchTokens('к7');
    expect(matchesToken(item, token!, [])).toBe(true);
    expect(matchesToken({ ...item, sale_code: 'K70' }, token!, [])).toBe(false);
  });
});
