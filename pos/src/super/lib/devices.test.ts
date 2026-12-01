// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The registry of tills in words (СА6): what a till is called, which tills a
// view lists, and which tills a release would leave without the module.

import { describe, expect, it } from 'vitest';
import { device, fleet } from '../testing/devices';
import {
  blockedSummary,
  blockedText,
  deviceKind,
  deviceLines,
  isDeviceView,
  seenText,
  shellSummaries,
  tillsBelow,
  tillsBelowText,
  tillsWord,
  versionText,
  viewCounts,
} from './devices';

const tables = { module_id: 'tables', title: 'Столи', version: '3.0.0', needs: 26 };
const NOW = Date.parse('2026-12-01T12:00:00Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

describe('what a till is called', () => {
  it('names its kind and its system, and its version with the platform', () => {
    expect(deviceKind(device())).toBe('Комп’ютер · Windows');
    expect(deviceKind(device({ shell: 'tablet', os: 'ios' }))).toBe('Планшет або телефон · iPhone / iPad');
    // A till that was only seen says no system at all.
    expect(deviceKind(device({ os: null }))).toBe('Комп’ютер');
    expect(deviceKind(device({ os: 'other' }))).toBe('Комп’ютер');
    expect(versionText(device(), 25)).toBe('2.11.0 · платформа 26');
  });

  it('says what is known of a till that never reported', () => {
    const silent = device({ app_version: null, platform_version: null });
    expect(versionText(silent, 25)).toBe('невідома — програма не новіша за платформу 25');
    expect(versionText(silent)).toBe('невідома — стара програма, що не повідомляє версії');
  });

  it('counts tills and time the way it is said', () => {
    expect([1, 2, 5, 11, 21, 22].map(tillsWord)).toEqual(['1 каса', '2 каси', '5 кас', '11 кас', '21 каса', '22 каси']);
    expect(seenText(ago(2), NOW)).toBe('щойно');
    expect(seenText(ago(40), NOW)).toBe('40 хв тому');
    expect(seenText(ago(5 * 60), NOW)).toBe('5 год тому');
    expect(seenText(ago(26 * 60), NOW)).toBe('вчора');
    expect(seenText(ago(3 * 24 * 60), NOW)).toBe('3 дні тому');
    expect(seenText(ago(21 * 24 * 60), NOW)).toBe('21 день тому');
    expect(seenText(ago(90 * 24 * 60), NOW)).toBe('3 міс. тому');
    // A till's clock ahead of ours is «just now», not a negative time.
    expect(seenText(ago(-10), NOW)).toBe('щойно');
  });

  it('says which module a till misses and what it would need', () => {
    expect(blockedText(device({ blocked: [tables] }))).toEqual(['«Столи» 3.0.0 — потрібна платформа 26']);
  });
});

describe('the views of «Пристрої»', () => {
  const all = fleet([
    device({ id: 1 }),
    device({ id: 2, app_version: '2.10.0', platform_version: 25, state: 'behind', blocked: [tables] }),
    device({ id: 3, store_id: 4, app_version: null, platform_version: null, state: 'silent' }),
    device({ id: 4, store_id: 4, active: false, state: 'behind', blocked: [tables], last_seen_at: '2026-10-01T08:00:00Z' }),
    device({ id: 5, shell: 'tablet', os: 'android', app_version: '2.11.0' }),
  ]);

  it('counts each view; a till not seen for a month is in none of the alarms', () => {
    expect(viewCounts(all.devices)).toEqual({ active: 4, blocked: 1, old: 2, away: 1, all: 5 });
    expect(isDeviceView('blocked')).toBe(true);
    expect(isDeviceView('nonsense')).toBe(false);
    expect(isDeviceView(null)).toBe(false);
  });

  it('lists a till that misses a module first, then by store, and finds a store by name or code', () => {
    // «Шабля» before «Sun City»: in Ukrainian order Cyrillic names come first.
    expect(deviceLines(all, 'active').map((l) => l.device.id)).toEqual([2, 1, 5, 3]);
    expect(deviceLines(all, 'blocked').map((l) => l.device.id)).toEqual([2]);
    expect(deviceLines(all, 'away').map((l) => l.device.id)).toEqual([4]);
    expect(deviceLines(all, 'all', 'sun').map((l) => l.device.id)).toEqual([3, 4]);
    expect(deviceLines(all, 'all', 'SHAB').map((l) => l.store?.slug)).toEqual(['shablya', 'shablya', 'shablya']);
    expect(deviceLines(all, 'all', 'nobody')).toEqual([]);
  });

  it('sums up each kind of till over the ones the shops work on', () => {
    expect(shellSummaries(all)).toEqual([
      { shell: 'cashier', active: 3, current: 1, behind: 1, silent: 1, newest: { app_version: '2.11.0', platform_version: 26 } },
      { shell: 'tablet', active: 1, current: 1, behind: 0, silent: 0, newest: null },
    ]);
  });

  it('says how many tills miss a module, or nothing', () => {
    expect(blockedSummary(all)).toBe('1 каса у 1 магазині не завантажує підключених модулів — потрібно оновити програму на касі.');
    expect(blockedSummary(fleet([device()]))).toBeNull();
  });

  it('counts as «Огляд» does: a demo store’s till is named apart, never in the alarm’s number', () => {
    expect(blockedSummary(fleet([device({ id: 1, blocked: [tables] }), device({ id: 2, store_id: 4, blocked: [tables] })]))).toBe(
      '1 каса у 1 магазині не завантажує підключених модулів — потрібно оновити програму на касі. Ще 1 каса — у демо, призупинених чи закритих магазинах, «Огляд» про них не каже.'
    );
    expect(blockedSummary(fleet([device({ id: 2, store_id: 4, blocked: [tables] })]))).toBe(
      '1 каса у демо, призупинених чи закритих магазинах не завантажує підключених модулів — «Огляд» про них не каже.'
    );
  });

  it('names a tablet apart from a desktop till, with its own cure', () => {
    expect(
      blockedSummary(
        fleet([
          device({ id: 1, blocked: [tables] }),
          device({ id: 2, shell: 'tablet', os: 'android', blocked: [tables] }),
          device({ id: 3, shell: 'tablet', os: 'ios', blocked: [tables] }),
        ])
      )
    ).toBe(
      '1 каса і 2 планшети у 1 магазині не завантажують підключених модулів — потрібно оновити програму на касі й перезапустити застосунок на планшетах.'
    );
  });
});

describe('a rollout against the tills the stores have', () => {
  const all = fleet([
    device({ id: 1, platform_version: 26 }),
    device({ id: 2, app_version: '2.10.0', platform_version: 25 }),
    device({ id: 3, app_version: null, platform_version: null }),
    device({ id: 4, store_id: 4, app_version: '2.10.0', platform_version: 25 }),
    device({ id: 5, store_id: 4, platform_version: 24, active: false }),
    device({ id: 6, store_id: 9, platform_version: 20 }),
  ]);

  it('counts the working tills of the moving stores that are below the release', () => {
    expect(tillsBelow(all, [3, 4], 26)).toEqual([
      { store_id: 3, tills: 2, tablets: 0, versions: ['2.10.0', 'версія невідома'] },
      { store_id: 4, tills: 1, tablets: 0, versions: ['2.10.0'] },
    ]);
    // Store 9 is not moving; a release with no stated platform asks nothing.
    expect(tillsBelow(all, [3], null)).toEqual([]);
  });

  it('claims nothing about a silent till when the release needs no more than such a till can have', () => {
    expect(tillsBelow(all, [3], 25)).toEqual([]);
    expect(tillsBelow(all, [3], 24)).toEqual([]);
  });

  it('names the stores in the dialog’s note', () => {
    const names: Record<number, string> = { 3: 'Шабля', 4: 'Sun City' };
    expect(tillsBelowText(tillsBelow(all, [3, 4], 26), 26, (id) => names[id])).toBe(
      'Цьому релізу потрібна платформа 26. 3 каси її не мають і модуль не завантажать — розділ звідти зникне: Шабля — 2 каси (2.10.0, версія невідома); Sun City — 1 каса (2.10.0). Спершу оновіть програму на цих касах або закріпіть такі магазини.'
    );
    expect(tillsBelowText(tillsBelow(all, [4], 26), 26, (id) => names[id])).toContain('1 каса її не має й модуль не завантажить');
    expect(tillsBelowText([], 26, () => '')).toBeNull();
  });

  it('a tablet below the release is a tablet, to be restarted', () => {
    const mixed = fleet([
      device({ id: 1, app_version: '2.10.0', platform_version: 25 }),
      device({ id: 2, shell: 'tablet', os: 'android', app_version: '2.10.0', platform_version: 25 }),
    ]);
    expect(tillsBelow(mixed, [3], 26)).toEqual([{ store_id: 3, tills: 2, tablets: 1, versions: ['2.10.0'] }]);
    expect(tillsBelowText(tillsBelow(mixed, [3], 26), 26, () => 'Шабля')).toBe(
      'Цьому релізу потрібна платформа 26. 1 каса і 1 планшет її не мають і модуль не завантажать — розділ звідти зникне: Шабля — 1 каса і 1 планшет (2.10.0). Спершу оновіть програму на цих касах й перезапустіть застосунок на цих планшетах або закріпіть такі магазини.'
    );
  });
});
