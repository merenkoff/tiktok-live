// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The ledger's words (СА8): money and days as the pages print them, the day a
// payment pays until, and which stores a view of «Білінг» shows.

import { describe, expect, it } from 'vitest';
import { billingRow, inLaunch, overdueIssue, summary, tablesIssue, untracked } from '../testing/billing';
import {
  accountDraftOf,
  addMonths,
  addonPriceText,
  billingLines,
  daysWord,
  inView,
  launchEndsSoon,
  nextPaidUntil,
  noticeIsStale,
  paidThroughOf,
  paidUntilText,
  parseUah,
  rebaseAccountDraft,
  recurringOf,
  summaryLine,
  uaDay,
  uah,
  uahInput,
  viewCounts,
} from './billing';

const nbsp = (text: string) => text.replace(/ /g, String.fromCharCode(160));

describe('money', () => {
  it('prints kopecks as hryvnias, with kopecks only when there are any', () => {
    expect(uah(20_000)).toBe(nbsp('200 ₴'));
    expect(uah(12_350)).toBe(nbsp('123,50 ₴'));
    expect(uah(1_250_000)).toBe(nbsp('12 500 ₴'));
    expect(uah(5)).toBe(nbsp('0,05 ₴'));
    expect(uah(0)).toBe(nbsp('0 ₴'));
  });

  it('reads what the operator typed, a comma or a dot, and refuses what is not a sum', () => {
    expect(parseUah('200')).toBe(20_000);
    expect(parseUah(' 199,50 ₴ ')).toBe(19_950);
    expect(parseUah('1 200.5')).toBe(120_050);
    expect(parseUah('0')).toBe(0);
    for (const bad of ['', 'двісті', '-5', '12,345', '1.2.3']) expect(parseUah(bad)).toBeNull();
    expect(uahInput(20_000)).toBe('200');
    expect(uahInput(19_950)).toBe('199,50');
    expect(parseUah(uahInput(19_905))).toBe(19_905);
  });

  it('says an extra’s price with how it is paid', () => {
    expect(addonPriceText({ price_cents: 15_000, period: 'month' })).toBe(`${uah(15_000)} на місяць`);
    expect(addonPriceText({ price_cents: 40_000, period: 'once' })).toBe(`${uah(40_000)} один раз`);
  });
});

describe('days', () => {
  it('adds calendar months without spilling into the month after', () => {
    expect(addMonths('2026-11-30', 1)).toBe('2026-12-30');
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2026-12-15', 3)).toBe('2027-03-15');
    expect(addMonths('2026-08-31', 6)).toBe('2027-02-28');
    expect(addMonths('2026-12-31', 12)).toBe('2027-12-31');
  });

  it('proposes «paid until»: on from the paid day, late or not; from today when there is none', () => {
    // Paid until 30 November: the month paid next is the whole of December.
    expect(nextPaidUntil('2026-11-30', '2026-12-01', 1)).toBe('2026-12-31');
    // Paying late gives no free day: it still goes on from the paid one.
    expect(nextPaidUntil('2026-11-30', '2026-12-20', 1)).toBe('2026-12-31');
    // Paying early extends from the paid day too.
    expect(nextPaidUntil('2026-12-31', '2026-12-01', 3)).toBe('2027-03-31');
    // A day clamped to the end of February does not stick to the months after it.
    expect(nextPaidUntil('2027-01-31', '2027-01-20', 1)).toBe('2027-02-28');
    expect(nextPaidUntil('2027-02-28', '2027-02-20', 1)).toBe('2027-03-31');
    expect(nextPaidUntil('2027-03-31', '2027-03-20', 1)).toBe('2027-04-30');
    // Mid-month: the 15th to the 14th, whatever the month's length.
    expect(nextPaidUntil('2027-01-14', '2027-01-10', 1)).toBe('2027-02-14');
    // A year from a leap day's neighbour.
    expect(nextPaidUntil('2027-02-28', '2027-02-01', 12)).toBe('2028-02-29');
    // A first payment: today is the first paid day, so a month ends the day before the same date.
    expect(nextPaidUntil(null, '2026-12-01', 1)).toBe('2026-12-31');
    expect(nextPaidUntil(null, '2026-12-15', 12)).toBe('2027-12-14');
  });

  it('agrees a number of days the Ukrainian way and prints a day as people write it', () => {
    expect([1, 2, 5, 11, 21, 22, 30].map(daysWord)).toEqual(['1 день', '2 дні', '5 днів', '11 днів', '21 день', '22 дні', '30 днів']);
    expect(uaDay('2026-11-30')).toBe('30.11.2026');
    expect(paidUntilText(billingRow())).toBe('до 31.12.2026 · ще 30 днів');
    expect(paidUntilText(billingRow({ days_left: 0 }))).toBe('до 31.12.2026 · сьогодні останній день');
    expect(paidUntilText(billingRow({ state: 'overdue', days_left: null }))).toBe('до 31.12.2026');
    expect(paidUntilText(untracked())).toBe('—');
  });
});

describe('the views of «Білінг»', () => {
  const notice = { text: 'Оплату прострочено.', audience: 'owner' as const, created_at: '2026-12-01T08:00:00Z' };
  const rows = [
    billingRow({ store_id: 1, name: 'Бета' }),
    billingRow({ store_id: 2, name: 'Альфа', state: 'overdue', days_left: null, issues: [overdueIssue], notice }),
    billingRow({ store_id: 3, name: 'Гамма', state: 'due_soon', days_left: 3 }),
    billingRow({ store_id: 4, name: 'Дельта', issues: [tablesIssue] }),
    untracked({ store_id: 5, name: 'Епсилон' }),
    untracked({ store_id: 6, name: 'Демо', slug: 'demo-cafe', status: 'demo', measured: false }),
    billingRow({ store_id: 7, name: 'Пауза', status: 'paused', measured: false, notice }),
  ];

  it('«Клієнти» are the stores that work, plus any other the ledger holds something about', () => {
    expect(rows.filter((r) => inView(r, 'clients')).map((r) => r.store_id)).toEqual([1, 2, 3, 4, 5, 7]);
    expect(viewCounts(rows)).toEqual({ clients: 6, attention: 2, overdue: 1, due_soon: 1, launch: 0, notices: 2, untracked: 1, all: 7 });
  });

  it('shows the free launch as its own view, and one that ends within a week among «Спливає» (Д21)', () => {
    const open = inLaunch(null, { store_id: 11 });
    const soon = inLaunch('2026-12-05', { store_id: 12, days_left: 4 });
    const later = inLaunch('2027-01-31', { store_id: 13, days_left: 61 });
    expect([open, soon, later].filter((r) => inView(r, 'launch')).map((r) => r.store_id)).toEqual([11, 12, 13]);
    expect([open, soon, later].filter((r) => inView(r, 'due_soon')).map((r) => r.store_id)).toEqual([12]);
    expect(launchEndsSoon(soon)).toBe(true);
    expect(launchEndsSoon(later)).toBe(false);
    expect(paidUntilText(open)).toBe('без дати кінця');
    expect(paidUntilText(soon)).toBe('до 05.12.2026 · ще 4 дні');
    expect(recurringOf(open)).toBe(20_000);
    // An older server sends no `recurring_cents`: what is charged now is all it says.
    expect(recurringOf({ monthly_cents: 15_000 })).toBe(15_000);
  });

  it('starts the first paid month after the launch, never before it (Д21)', () => {
    const acc = billingRow().account!;
    expect(paidThroughOf({ ...acc, paid_until: null, launch_free: true, launch_until: '2026-12-31' })).toBe('2026-12-31');
    expect(paidThroughOf({ ...acc, paid_until: '2027-01-31', launch_free: true, launch_until: '2026-12-31' })).toBe('2027-01-31');
    expect(paidThroughOf({ ...acc, paid_until: '2026-10-31', launch_free: true, launch_until: '2026-12-31' })).toBe('2026-12-31');
    // A launch that is off says nothing, whatever day it kept.
    expect(paidThroughOf({ ...acc, paid_until: null, launch_free: false, launch_until: '2026-12-31' })).toBeNull();
    expect(paidThroughOf(null)).toBeNull();
    expect(nextPaidUntil(paidThroughOf({ ...acc, paid_until: null, launch_free: true, launch_until: '2026-12-31' }), '2026-12-01', 1)).toBe('2027-01-31');
  });

  it('calls an extra priced at nothing for this store «безкоштовно»', () => {
    expect(addonPriceText({ price_cents: 0, period: 'month' })).toBe('безкоштовно');
    expect(addonPriceText({ price_cents: 10_000, period: 'month' })).toBe(`${uah(10_000)} на місяць`);
  });

  it('puts a store that is over its account first, then by how soon it needs a look, then by name', () => {
    expect(billingLines(rows, 'clients', '').map((r) => r.name)).toEqual(['Альфа', 'Дельта', 'Гамма', 'Бета', 'Пауза', 'Епсилон']);
    expect(billingLines(rows, 'all', 'demo').map((r) => r.store_id)).toEqual([6]);
    expect(billingLines(rows, 'all', '#3').map((r) => r.store_id)).toEqual([3]);
    expect(billingLines(rows, 'overdue', 'нема такого')).toEqual([]);
  });

  it('calls a notice stale when the store is over nothing', () => {
    expect(noticeIsStale(rows[1])).toBe(false);
    expect(noticeIsStale(rows[6])).toBe(true);
    expect(noticeIsStale(rows[0])).toBe(false);
  });

  it('says the sums in one line, leaving out what is zero', () => {
    expect(summaryLine(summary({ mrr_cents: 140_000 }))).toBe(`${uah(140_000)} на місяць`);
    expect(summaryLine(summary({ mrr_cents: 140_000, overdue: 2, due_soon: 1, over: 1, notices: 1 }))).toBe(
      `${uah(140_000)} на місяць · прострочено: 2 · спливає за тиждень: 1 · понад тариф: 1 · з натяком: 1`
    );
  });
});

describe('the tariff form', () => {
  const account = { plan: 'external-prro', plan_title: '', price_cents: 20_000, tills_included: 4, paid_until: '2026-11-30', note: null, created_at: '' };
  const base = accountDraftOf(account);

  it('fills itself from the account, and with none starts a free launch on the tariff it goes on to (Д21)', () => {
    expect(base).toEqual({ plan: 'external-prro', price: '200', tills: '4', paidUntil: '2026-11-30', launchFree: '', launchUntil: '', note: '' });
    expect(accountDraftOf(null)).toEqual({ plan: 'external-prro', price: '200', tills: '4', paidUntil: '', launchFree: 'yes', launchUntil: '', note: '' });
    expect(accountDraftOf(null, { plan: 'cashalot-prro', price_cents: 20_000, tills: 4 }).plan).toBe('cashalot-prro');
    expect(accountDraftOf({ ...account, launch_free: true, launch_until: '2027-01-31' })).toMatchObject({ launchFree: 'yes', launchUntil: '2027-01-31' });
  });

  it('lets an untouched field follow the account, and keeps what the operator typed', () => {
    // A payment moved «оплачено до» while a new price and a note were being typed.
    const typed = { ...base, price: '175', note: 'знижка на рік' };
    const stored = accountDraftOf({ ...account, paid_until: '2026-12-31' });
    expect(rebaseAccountDraft(typed, base, stored)).toEqual({
      draft: { ...typed, paidUntil: '2026-12-31' },
      conflicts: [],
    });
  });

  it('names a typed field whose stored value changed to something else meanwhile', () => {
    const typed = { ...base, paidUntil: '2027-01-15' };
    const stored = accountDraftOf({ ...account, paid_until: '2026-12-31' });
    expect(rebaseAccountDraft(typed, base, stored)).toEqual({ draft: typed, conflicts: ['paidUntil'] });
  });

  it('after its own save follows the account again: «200,00» typed is the «200» stored', () => {
    const typed = { ...base, price: '199,5', tills: ' 6 ' };
    const stored = accountDraftOf({ ...account, price_cents: 19_950, tills_included: 6 });
    const saved = rebaseAccountDraft(typed, base, stored);
    expect(saved.conflicts).toEqual([]);
    // The next change of the account replaces the fields that are now the same as stored.
    const later = accountDraftOf({ ...account, price_cents: 19_950, tills_included: 6, paid_until: '2026-12-31' });
    expect(rebaseAccountDraft(saved.draft, stored, later).draft).toEqual(later);
  });
});
