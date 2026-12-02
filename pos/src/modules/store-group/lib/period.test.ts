// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import { addDays, presetWindow, startOfMonth } from './period';
import { summaryPath } from './summaryApi';

describe('the periods of «Усі магазини»', () => {
  it('asks for no dates for «Сьогодні»: each store answers for its own today', () => {
    expect(presetWindow('today', '2026-12-02')).toEqual({});
    expect(summaryPath(presetWindow('today', '2026-12-02'))).toBe('/store-group/summary');
  });

  it('counts the other presets back from the device’s day, as «Сьогодні» does', () => {
    expect(presetWindow('7d', '2026-12-02')).toEqual({ from: '2026-11-26', to: '2026-12-02' });
    expect(presetWindow('30d', '2026-03-01')).toEqual({ from: '2026-01-31', to: '2026-03-01' });
    expect(presetWindow('month', '2026-12-02')).toEqual({ from: '2026-12-01', to: '2026-12-02' });
    expect(summaryPath({ from: '2026-12-01', to: '2026-12-02' })).toBe('/store-group/summary?from=2026-12-01&to=2026-12-02');
  });

  it('steps over a month and a year', () => {
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(startOfMonth('2026-12-31')).toBe('2026-12-01');
  });
});
