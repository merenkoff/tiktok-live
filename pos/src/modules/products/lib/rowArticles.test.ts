// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import { rowArticles } from './rowArticles';

const of = (...skus: Array<string | null>) => skus.map((sku) => ({ sku }));

describe('rowArticles', () => {
  it('says nothing for a card with no articles', () => {
    expect(rowArticles([])).toBeNull();
    expect(rowArticles(of(null, '', '  '))).toBeNull();
  });

  it('names one article exactly as stored, beside variants that have none', () => {
    expect(rowArticles(of('т00051'))).toBe('арт. т00051');
    expect(rowArticles(of(null, '0000184', null))).toBe('арт. 0000184');
    expect(rowArticles(of('068-130'))).toBe('арт. 068-130');
  });

  it('folds consecutive numbers into a range, whatever order the sizes are in', () => {
    expect(rowArticles(of('0000186', '0000184', '0000187', '0000185'))).toBe('арт. 0000184–0000187');
    expect(rowArticles(of('т00099', 'т00100'))).toBe('арт. т00099–т00100');
  });

  it('keeps a gap a gap', () => {
    expect(rowArticles(of('0000184', '0000185', '0000187'))).toBe('арт. 0000184–0000185, 0000187');
  });

  it('leaves an odd number beside the range, not inside it', () => {
    expect(rowArticles(of('0000109110', '0000110', '0000111', '0000112'))).toBe('арт. 0000109110, 0000110–0000112');
  });

  it('never joins two prefixes or two widths', () => {
    expect(rowArticles(of('т00051', 't00052'))).toBe('арт. т00051, t00052');
    expect(rowArticles(of('99', '100'))).toBe('арт. 99, 100');
    expect(rowArticles(of('0099', '100'))).toBe('арт. 0099, 100');
    expect(rowArticles(of('999', '000'))).toBe('арт. 000, 999');
  });

  it('names three pieces and counts the articles left out', () => {
    expect(rowArticles(of('10', '20', '30', '40', '41', '42'))).toBe('арт. 10, 20, 30, ще 3');
  });

  it('names one of every series before a second of the same, so the odd number is not left out', () => {
    expect(rowArticles(of('0000300', '0000310', '0000320', '0000109110'))).toBe('арт. 0000300, 0000310, 0000109110, ще 1');
  });

  it('names the article the search found, in its own place', () => {
    const skus = of('0010', '0020', '0030', '0040', '0050');
    expect(rowArticles(skus, '0040')).toBe('арт. 0010, 0020, 0040, ще 2');
    expect(rowArticles(skus, 'боді 0050')).toBe('арт. 0010, 0020, 0050, ще 2');
    expect(rowArticles(skus, 'боді')).toBe('арт. 0010, 0020, 0030, ще 2');
  });
});
