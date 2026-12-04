// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import { fitLine, wrapLines } from './labelPaint';

// One unit a character: enough to pin where a line breaks. The painting
// itself needs a real canvas and is driven in `e2e/price-labels.spec.ts`.
const measure = (text: string) => [...text].length;

describe('fitLine', () => {
  it('leaves a line that fits alone', () => {
    expect(fitLine('Піжама', 10, measure)).toBe('Піжама');
    expect(fitLine('', 10, measure)).toBe('');
  });

  it('cuts a long one short with an ellipsis inside the width', () => {
    const cut = fitLine('Рожевий · 98/104', 10, measure);
    expect(cut).toBe('Рожевий ·…');
    expect(measure(cut)).toBeLessThanOrEqual(10);
  });

  it('does not leave a space before the ellipsis', () => {
    expect(fitLine('Сукня літня', 7, measure)).toBe('Сукня…');
  });

  it('draws nothing when not even one letter fits', () => {
    expect(fitLine('Сукня', 1, measure)).toBe('');
  });
});

describe('wrapLines', () => {
  it('breaks at spaces', () => {
    expect(wrapLines('Сукня літня з льону', 11, 2, measure)).toEqual(['Сукня літня', 'з льону']);
  });

  it('keeps a short name on one line', () => {
    expect(wrapLines('Піжама', 20, 2, measure)).toEqual(['Піжама']);
  });

  it('ends the last line with an ellipsis when there is more', () => {
    const lines = wrapLines('Комбінезон дитячий утеплений зимовий', 12, 2, measure);
    expect(lines).toEqual(['Комбінезон', 'дитячий уте…']);
    expect(lines.every((line) => measure(line) <= 12)).toBe(true);
  });

  it('breaks inside a word wider than the label', () => {
    expect(wrapLines('АРТ-0000123456789', 8, 2, measure)).toEqual(['АРТ-0000', '1234567…']);
  });

  it('gives one line its ellipsis too', () => {
    expect(wrapLines('Сукня літня з льону', 11, 1, measure)).toEqual(['Сукня літн…']);
  });

  it('has nothing to draw for an empty name', () => {
    expect(wrapLines('   ', 10, 2, measure)).toEqual([]);
  });
});
