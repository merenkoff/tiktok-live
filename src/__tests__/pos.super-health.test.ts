// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.super-health.test.ts — how a store is doing, in a word and
// a reason (TechDocs/POS_SUPER_ADMIN_V2.md, СА2): the formula, the overview's
// list built from it, and the steps of connecting a client. No database.

import { describe, expect, it } from 'vitest';
import { storeHealth, type HealthInput } from '../pos/super-health.js';
import { buildOverview, fiscalAttentionText, onboardingSteps } from '../pos/super-card.service.js';
import type { SuperStoreRow } from '../pos/super.service.js';

const input = (over: Partial<HealthInput>): HealthInput => ({
  status: 'live',
  daysSinceCreated: 120,
  daysSilent: 0,
  receipts7d: 40,
  receiptsPrev28d: 160,
  ...over,
});

describe('storeHealth', () => {
  it('does not measure a demo, a store on pause or one that left', () => {
    for (const status of ['demo', 'paused', 'left'] as const) {
      const h = storeHealth(input({ status, daysSilent: 90, receipts7d: 0 }));
      expect(h).toMatchObject({ band: 'off', tone: 'neutral', attention: false });
    }
    expect(storeHealth(input({ status: 'demo' })).reason).toBe('демо — не оцінюється');
  });

  it('says a store sells as usual, with the week’s receipts as the reason', () => {
    expect(storeHealth(input({}))).toEqual({ band: 'ok', tone: 'ok', reason: 'продає як зазвичай · 40 чеків за тиждень', attention: false });
  });

  it('does not call anything «usual» for a store too young or too small to have a usual week', () => {
    expect(storeHealth(input({ receipts7d: 2, receiptsPrev28d: 5 }))).toMatchObject({ band: 'ok', reason: 'продає · 2 чеків за тиждень' });
  });

  it('measures a store against its own last four weeks, not against the others', () => {
    // 6 a week is this kiosk's usual week…
    expect(storeHealth(input({ receipts7d: 6, receiptsPrev28d: 24 })).band).toBe('ok');
    // …and a collapse for a place that usually rings 50.
    expect(storeHealth(input({ receipts7d: 6, receiptsPrev28d: 200 }))).toEqual({
      band: 'cooling',
      tone: 'warn',
      reason: 'за тиждень 6 чеків проти звичних 50',
      attention: true,
    });
  });

  it('lets a day off pass and raises the alarm on the third silent day of a daily seller', () => {
    expect(storeHealth(input({ daysSilent: 2 })).band).toBe('ok');
    expect(storeHealth(input({ daysSilent: 3, receipts7d: 20 }))).toEqual({
      band: 'cliff',
      tone: 'danger',
      reason: 'продавав щодня й мовчить 3 дн.',
      attention: true,
    });
  });

  it('is only amber for a store that never sold every day', () => {
    expect(storeHealth(input({ daysSilent: 5, receipts7d: 1, receiptsPrev28d: 9 }))).toMatchObject({ band: 'cooling', tone: 'warn', reason: 'не продає 5 дн.' });
    expect(storeHealth(input({ daysSilent: 12, receipts7d: 0, receiptsPrev28d: 9 }))).toMatchObject({ band: 'cold', tone: 'warn', attention: true });
  });

  it('stops nagging about a store silent for over a month — that is a status to change, not an alarm', () => {
    expect(storeHealth(input({ daysSilent: 45, receipts7d: 0, receiptsPrev28d: 0 }))).toEqual({
      band: 'dormant',
      tone: 'neutral',
      reason: 'не продає понад місяць (45 дн.)',
      attention: false,
    });
  });

  it('gives a new store a fortnight to make its first sale before it is «stuck»', () => {
    const fresh = storeHealth(input({ status: 'onboarding', daysSinceCreated: 3, daysSilent: null, receipts7d: 0, receiptsPrev28d: 0 }));
    expect(fresh).toEqual({ band: 'setup', tone: 'neutral', reason: 'ще не продавав · відкрито 3 дн. тому', attention: false });
    const stuck = storeHealth(input({ status: 'onboarding', daysSinceCreated: 20, daysSilent: null, receipts7d: 0, receiptsPrev28d: 0 }));
    expect(stuck).toMatchObject({ band: 'setup', tone: 'warn', attention: true });
    expect(storeHealth(input({ daysSinceCreated: 0, daysSilent: null })).reason).toBe('відкрито сьогодні, ще не продавав');
  });
});

const row = (over: Partial<SuperStoreRow> & { id: number; name: string }): SuperStoreRow => {
  const status = over.status ?? 'live';
  const activity = {
    receipts_today: 5,
    receipts_7d: 40,
    receipts_prev_28d: 160,
    turnover_7d_cents: 1_200_000,
    first_sale_at: '2026-08-01T10:00:00.000Z',
    days_silent: 0 as number | null,
    products: 120,
    last_login_at: '2026-11-29T08:00:00.000Z',
    ...over.activity,
  };
  return {
    slug: `s${over.id}`,
    currency: 'UAH',
    created_at: '2026-08-01T09:00:00.000Z',
    vertical: 'cafe',
    enabled_modules: [],
    module_remotes: {},
    live_tiktok_username: null,
    attribution: false,
    fiscal: { enabled: false, provider: null },
    staff_count: 3,
    last_sale_at: '2026-11-29T10:00:00.000Z',
    contact: null,
    note: null,
    fiscal_attention: { docs: 0, sessions: 0, shifts: 0 },
    ...over,
    status,
    activity,
    health:
      over.health ??
      storeHealth({ status, daysSinceCreated: 120, daysSilent: activity.days_silent, receipts7d: activity.receipts_7d, receiptsPrev28d: activity.receipts_prev_28d }),
  };
};

describe('buildOverview', () => {
  const stores = [
    row({ id: 1, name: 'Шабля' }),
    row({ id: 2, name: 'Evelin', activity: { receipts_today: 0, receipts_7d: 20, receipts_prev_28d: 120, days_silent: 4 } as SuperStoreRow['activity'] }),
    row({ id: 3, name: 'Квіткова лавка', activity: { receipts_today: 0, receipts_7d: 1, receipts_prev_28d: 8, days_silent: 6 } as SuperStoreRow['activity'] }),
    row({ id: 4, name: 'Sun City', status: 'demo', activity: { receipts_today: 9, days_silent: 0 } as SuperStoreRow['activity'] }),
    row({ id: 5, name: 'Пульчинелла', fiscal: { enabled: true, provider: 'checkbox' }, fiscal_attention: { docs: 3, sessions: 1, shifts: 0 } }),
    row({
      id: 6,
      name: 'Нова кав’ярня',
      status: 'onboarding',
      created_at: new Date(Date.now() - 20 * 86_400_000).toISOString(),
      activity: { receipts_today: 0, receipts_7d: 0, receipts_prev_28d: 0, first_sale_at: null, days_silent: null } as SuperStoreRow['activity'],
      health: storeHealth({ status: 'onboarding', daysSinceCreated: 20, daysSilent: null, receipts7d: 0, receiptsPrev28d: 0 }),
    }),
  ];
  const overview = buildOverview(stores, { pinLocked: new Set([1, 4]), leadsNew: 2, printerReports: 1 });

  it('counts the stores by status and measures only clients — a demo’s sales are not «sold today»', () => {
    expect(overview.counts).toMatchObject({ stores: 6, measured: 5, sold_today: 2, receipts_today: 10 });
    expect(overview.counts.by_status).toEqual({ live: 4, demo: 1, onboarding: 1 });
  });

  it('lists what needs a look, the red first, each with its sentence', () => {
    expect(overview.attention.map((a) => [a.name, a.kind, a.tone, a.text])).toEqual([
      // Within one tone, by name the Ukrainian way: Cyrillic before Latin.
      ['Пульчинелла', 'fiscal', 'danger', '3 документи ПРРО не зареєстровано · 1 офлайн-сесія чекає власника'],
      ['Evelin', 'health', 'danger', 'продавав щодня й мовчить 4 дн.'],
      ['Квіткова лавка', 'health', 'warn', 'не продає 6 дн.'],
      ['Шабля', 'pin', 'warn', 'вхід за PIN заблоковано після невдалих спроб'],
    ]);
    expect(overview.counts.attention).toBe(4);
  });

  it('keeps a client being connected in its own list, not among the alarms', () => {
    expect(overview.attention.some((a) => a.store_id === 6)).toBe(false);
    expect(overview.onboarding).toEqual([
      { store_id: 6, name: 'Нова кав’ярня', slug: 's6', days: 20, reason: 'ще не продавав · відкрито 20 дн. тому' },
    ]);
  });

  it('passes the other queues through', () => {
    expect(overview.inbox).toEqual({ leads_new: 2, printer_reports: 1 });
  });
});

describe('fiscalAttentionText', () => {
  it('counts in Ukrainian and says nothing when there is nothing', () => {
    expect(fiscalAttentionText({ docs: 0, sessions: 0, shifts: 0 })).toBeNull();
    expect(fiscalAttentionText({ docs: 1, sessions: 0, shifts: 0 })).toBe('1 документ ПРРО не зареєстровано');
    expect(fiscalAttentionText({ docs: 5, sessions: 2, shifts: 1 })).toBe(
      '5 документів ПРРО не зареєстровано · 2 офлайн-сесії чекають власника · зміна ПРРО з помилкою'
    );
  });
});

describe('onboardingSteps', () => {
  it('ticks what the store has done and says what each tick stands on', () => {
    const steps = onboardingSteps({
      store: row({ id: 1, name: 'Шабля', fiscal: { enabled: true, provider: 'cashalot' } }),
      sellers: 2,
      printers: 1,
      activeDays14: 12,
    });
    expect(steps.map((s) => [s.id, s.done])).toEqual([
      ['catalog', true],
      ['staff', true],
      ['printer', true],
      ['fiscal', true],
      ['first_sale', true],
      ['steady', true],
    ]);
    expect(steps[0].detail).toBe('120 товарів');
    expect(steps[5].detail).toBe('12 з останніх 14 днів із продажами');
  });

  it('leaves a new store’s steps open, and marks the ones not every shop needs', () => {
    const fresh = row({
      id: 2,
      name: 'Нова',
      status: 'onboarding',
      activity: { products: 0, first_sale_at: null, days_silent: null, receipts_7d: 0, receipts_prev_28d: 0 } as SuperStoreRow['activity'],
    });
    const steps = onboardingSteps({ store: fresh, sellers: 0, printers: 0, activeDays14: 0 });
    expect(steps.every((s) => !s.done)).toBe(true);
    expect(steps.filter((s) => s.optional).map((s) => s.id)).toEqual(['staff', 'printer', 'fiscal']);
  });
});
