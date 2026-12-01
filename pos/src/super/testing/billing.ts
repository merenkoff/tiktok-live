// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// A store of the operator's ledger as `GET /super/billing` sends it, for the
// super admin's tests.

import type { SuperBillingOverview, SuperBillingRow, SuperBillingSummary, SuperStoreBilling } from '../superApi';

export const PLANS = [
  { id: 'external-prro', title: 'Каса + Checkbox', price_cents: 20_000 },
  { id: 'cashalot-prro', title: 'Каса + Cashalot', price_cents: 20_000 },
  { id: 'custom', title: 'Своя домовленість', price_cents: null },
];

export const PRICES = [
  { module_id: 'debts', title: 'Борги', price_cents: 40_000, period: 'once' as const, extra_devices: 0 },
  { module_id: 'pass', title: 'Роздача', price_cents: 10_000, period: 'month' as const, extra_devices: 4 },
  { module_id: 'tables', title: 'Столи', price_cents: 15_000, period: 'month' as const, extra_devices: 0 },
];

export function billingRow(over: Partial<SuperBillingRow> = {}): SuperBillingRow {
  return {
    store_id: 3,
    name: 'Шабля',
    slug: 'shablya',
    status: 'live',
    measured: true,
    account: {
      plan: 'external-prro',
      plan_title: 'Каса + Checkbox',
      price_cents: 20_000,
      tills_included: 4,
      paid_until: '2026-12-31',
      launch_free: false,
      launch_until: null,
      note: null,
      created_at: '2026-11-01T08:00:00Z',
    },
    addons: [],
    unbilled: [],
    usage: { tills: 2, tablets: 1 },
    devices_included: 4,
    state: 'paid',
    monthly_cents: 20_000,
    recurring_cents: 20_000,
    days_left: 30,
    launch_over: false,
    launch_once: [],
    issues: [],
    notice: null,
    suggested_notice: '',
    ...over,
  };
}

/** A row in its free launch (Д21): nothing charged now, `recurring` a month after it. */
export const inLaunch = (until: string | null, over: Partial<SuperBillingRow> = {}): SuperBillingRow =>
  billingRow({
    account: { ...billingRow().account!, paid_until: null, launch_free: true, launch_until: until },
    state: 'launch',
    monthly_cents: 0,
    recurring_cents: 20_000,
    days_left: until ? 30 : null,
    ...over,
  });

/** A row with no account: «облік не ведеться». */
export const untracked = (over: Partial<SuperBillingRow> = {}): SuperBillingRow =>
  billingRow({ account: null, state: 'untracked', monthly_cents: 0, days_left: null, ...over });

export const overdueIssue = {
  kind: 'overdue' as const,
  text: 'оплату прострочено на 1 день (оплачено до 30.11.2026)',
  hint: 'оплату прострочено з 01.12.2026',
};
export const tablesIssue = {
  kind: 'addon' as const,
  module_id: 'tables',
  text: 'модуль «Столи» підключено, а в тарифі його немає',
  hint: 'модуль «Столи» не входить у тариф',
};

export function summary(over: Partial<SuperBillingSummary> = {}): SuperBillingSummary {
  return { mrr_cents: 0, tracked: 0, untracked: 0, paying: 0, overdue: 0, due_soon: 0, over: 0, notices: 0, stale_notices: 0, ...over };
}

export function billingOverview(stores: SuperBillingRow[], over: Partial<SuperBillingOverview> = {}): SuperBillingOverview {
  return {
    today: '2026-12-01',
    stores,
    summary: summary(),
    prices: PRICES,
    plans: PLANS,
    defaults: { tills_included: 4, due_soon_days: 7, active_days: 30 },
    ...over,
  };
}

export function storeBilling(over: Partial<SuperStoreBilling> = {}): SuperStoreBilling {
  return { ...billingRow(), today: '2026-12-01', payments: [], prices: PRICES, plans: PLANS, ...over };
}
