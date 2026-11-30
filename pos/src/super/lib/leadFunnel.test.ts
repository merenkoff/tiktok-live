// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import type { SuperLeadFunnel } from '../superApi';
import { storeRow } from '../testing/storeRow';
import { daysText, funnelSteps, medianLines, onboardingLine, percent, storeLine, templateFor, withinText } from './leadFunnel';

const funnel = (over: Partial<SuperLeadFunnel> = {}): SuperLeadFunnel => ({
  days: 90,
  leads: 40,
  contacted: 30,
  demo: 12,
  client: 5,
  lost: 8,
  with_store: 5,
  selling: 3,
  median_days: { lead_to_store: 6, store_to_first_sale: 2, lead_to_first_sale: 9 },
  sources: [],
  interests: [],
  onboarding: { opened: 6, selling: 4, median_days_to_first_sale: 1, waiting: [] },
  ...over,
});

describe('days in words', () => {
  it('declines the day and names zero', () => {
    expect([1, 2, 5, 11, 21, 22, 112].map(daysText)).toEqual(['1 день', '2 дні', '5 днів', '11 днів', '21 день', '22 дні', '112 днів']);
    expect(daysText(0)).toBe('у той самий день');
    expect(withinText(0)).toBe('того ж дня');
    expect(withinText(3)).toBe('за 3 дні');
  });

  it('gives a share as a whole percent and a dash for nothing', () => {
    expect(percent(5, 40)).toBe('13 %');
    expect(percent(0, 40)).toBe('0 %');
    expect(percent(0, 0)).toBe('—');
  });
});

describe('funnelSteps', () => {
  it('names the four steps with their share of everyone who wrote', () => {
    const steps = funnelSteps(funnel());
    expect(steps.map((s) => [s.label, s.count, s.share])).toEqual([
      ['Заявок', 40, null],
      ['Зв’язались', 30, '75 %'],
      ['Показали демо', 12, '30 %'],
      ['Стали клієнтами', 5, '13 %'],
    ]);
    expect(steps.map((s) => s.width)).toEqual([100, 75, 30, 13]);
  });

  it('keeps a sliver of a bar for one client in a thousand, and none for nobody', () => {
    const steps = funnelSteps(funnel({ leads: 1000, contacted: 1, demo: 0, client: 0 }));
    expect(steps[1].width).toBe(4);
    expect(steps[2].width).toBe(0);
    expect(funnelSteps(funnel({ leads: 0, contacted: 0, demo: 0, client: 0 })).every((s) => s.width === 0)).toBe(true);
  });
});

describe('the lines under the funnel', () => {
  it('says only the roads something has walked', () => {
    expect(medianLines(funnel())).toEqual([
      'Від заявки до магазину — за 6 днів (медіана)',
      'Від магазину до першого чека — за 2 дні',
      'Від заявки до першого чека — за 9 днів',
    ]);
    expect(medianLines(funnel({ median_days: { lead_to_store: 0, store_to_first_sale: null, lead_to_first_sale: null } }))).toEqual([
      'Від заявки до магазину — того ж дня (медіана)',
    ]);
  });

  it('counts the window’s new shops, or says nothing when there were none', () => {
    expect(onboardingLine(funnel())).toBe('Нових магазинів за період: 6, продають 4 — перший чек за 1 день (медіана)');
    expect(onboardingLine(funnel({ onboarding: { opened: 2, selling: 0, median_days_to_first_sale: null, waiting: [] } }))).toBe(
      'Нових магазинів за період: 2, ще жоден не продає'
    );
    expect(onboardingLine(funnel({ onboarding: { opened: 0, selling: 0, median_days_to_first_sale: null, waiting: [] } }))).toBeNull();
  });
});

describe('storeLine', () => {
  const store = { id: 9, name: 'Шабля', slug: 'shablya', linked_at: '2026-11-12T10:00:00Z', opened_at: '2026-11-12T10:00:00Z', first_sale_at: null };

  it('says how long the first receipt took', () => {
    expect(storeLine({ ...store, first_sale_at: '2026-11-15T12:00:00Z' })).toMatch(/^відкрито 12 лист\.? · перший чек за 3 дні$/);
    expect(storeLine({ ...store, first_sale_at: '2026-11-12T18:00:00Z' })).toMatch(/· перший чек того ж дня$/);
  });

  it('says how long a shop that has not sold has been waiting', () => {
    const now = new Date('2026-11-17T11:00:00Z').getTime();
    expect(storeLine(store, now)).toMatch(/· ще без продажів, 5 днів$/);
    expect(storeLine(store, new Date('2026-11-12T15:00:00Z').getTime())).toMatch(/· ще без продажів$/);
  });
});

describe('templateFor', () => {
  const stores = [
    storeRow({ id: 1, slug: 'demo-clothing', vertical: 'clothing', status: 'demo' }),
    storeRow({ id: 2, slug: 'demo-cafe', vertical: 'cafe', status: 'demo' }),
    storeRow({ id: 3, slug: 'demo-restaurant', vertical: 'cafe', status: 'demo', module_remotes: { tables: 'https://cdn/tables.js' } }),
    storeRow({ id: 4, slug: 'shablya', vertical: 'cafe', status: 'live', module_remotes: { tables: 'https://cdn/tables.js' } }),
    storeRow({ id: 5, slug: 'cash-demo-cafe', vertical: 'cafe', status: 'demo' }),
  ];

  it('offers a demo of the type of business the lead asked about', () => {
    expect(templateFor('odyah', stores)).toBe(1);
    expect(templateFor('kafe', stores)).toBe(2);
    // A restaurant is a café with tables.
    expect(templateFor('restoran', stores)).toBe(3);
  });

  it('falls back to any store of that type, and to nothing', () => {
    expect(templateFor('restoran', stores.filter((s) => s.id !== 3))).toBe(4);
    expect(templateFor('restoran', [stores[1]])).toBe(2);
    expect(templateFor('kvity', stores)).toBeNull();
    expect(templateFor('pos', stores)).toBeNull();
    expect(templateFor(null, stores)).toBeNull();
  });
});
