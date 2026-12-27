// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import { changesOf, issuesFor, merge, normalize, profileNick, shopDay } from './storefront';

describe('storefront draft', () => {
  it('compares normalized sections independently of JSONB key order and weekday order', () => {
    const before = {
      hero: { intro: 'Вступ', title: 'Назва' },
      about: 'A\n\nB',
      dispatch_days: [1, 7],
      live: {
        selected: 'Alt',
        backups: ['Alt'],
        weekly: [
          { time: '01:00', day: 2 },
          { day: 5, time: '18:00' },
        ],
      },
    };
    expect(
      changesOf(before, {
        hero: { title: ' Назва ', intro: 'Вступ' },
        about: ' A\r\n\r\nB ',
        dispatch_days: [7, 1],
        live: { backups: ['', '@Alt'], selected: 'alt', weekly: [...before.live.weekly].reverse() },
      })
    ).toEqual({});
    expect(changesOf(before, { ...before, about: ' ', dispatch_days: [], live: {} })).toEqual({
      about: null,
      dispatch_days: null,
      live: null,
    });
    expect(merge(before, { hero: { title: 'Нова' }, about: null })).toEqual({
      hero: { title: 'Нова' },
      dispatch_days: [1, 7],
      live: before.live,
    });
  });

  it('counts code points and checks only handles and valid times', () => {
    expect(issuesFor({ hero: { title: '🧵'.repeat(80) } })).toEqual({});
    expect(
      Object.keys(
        issuesFor({
          hero: { title: ' ', intro: 'x'.repeat(221) },
          announcement: 'x'.repeat(161),
          about: 'x'.repeat(2001),
          live: {
            primary: '@Main',
            backups: ['main', 'https://tiktok.com/@test'],
            selected: 'old',
            weekly: [{ day: 4, time: '24:00' }],
          },
        })
      )
    ).toEqual([
      'hero.title',
      'hero.intro',
      'announcement',
      'about',
      'live.backups[0]',
      'live.backups[1]',
      'live.selected',
      'time4',
    ]);
    // The server's hidden characters: a bidi override, a control character; a tab stays text.
    expect(issuesFor({ announcement: 'а\u202Eб', about: 'а\u0085б', hero: { title: 'а\u2066б' } })).toEqual({
      announcement: 'Приберіть некоректний символ.',
      about: 'Приберіть некоректний символ.',
      'hero.title': 'Приберіть некоректний символ.',
    });
    expect(issuesFor({ about: 'Склад:\tбавовна\nДогляд' })).toEqual({});
    expect(profileNick('https://www.tiktok.com/@u.name?x=1')).toBe('u.name');
    expect(profileNick('https://other.test/@name')).toBe('');
    expect(normalize({ live: { primary: '@Main', backups: ['@A'], selected: 'a' } }).live).toEqual({
      primary: 'Main',
      backups: ['A'],
      selected: 'A',
    });
  });

  it('uses the shop calendar through summer and winter', () => {
    expect(shopDay('Europe/Kyiv', new Date('2026-07-01T21:00Z'))).toBe('2026-07-02');
    expect(shopDay('Europe/Kyiv', new Date('2026-12-01T21:00Z'))).toBe('2026-12-01');
    expect(shopDay('Unknown')).toBe('');
  });
});
