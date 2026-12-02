// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/store-group-summary.ts — the arithmetic of the consolidated «Сьогодні»
// of a store group (TechDocs/POS_STORE_GROUPS.md, СК3). Pure: every store's own
// `getSalesSummary` comes in, read on its own calendar, and one sum comes out.
//
// The rules that are easy to get backwards:
//   - the average check is Σ net / Σ receipts, never the mean of the stores'
//     averages (a café of 300 receipts and a kitchen of 3 are not equals);
//   - money is summed only within one currency: a group mixing currencies gets
//     its rows and no total at all, rather than a sum of hryvnias and złoty;
//   - payments are merged by method, days by date, and nothing else is merged:
//     the top products and the registers stay each store's own (Д11).

import type { SalesSummary } from './analytics.service.js';
import type { PaymentMethod } from './types.js';

/** One store of the group with its own day's figures. */
export interface GroupStoreSummary {
  id: number;
  name: string;
  slug: string;
  vertical: string;
  currency: string;
  timezone: string;
  /** The session's own store. */
  current: boolean;
  summary: SalesSummary;
}

/** The group's figures summed over its stores, in their one currency. */
export interface GroupTotals {
  currency: string;
  sales_count: number;
  gross_cents: number;
  refunded_cents: number;
  net_cents: number;
  avg_check_cents: number;
  rounding_cents: number;
  refund_rounding_cents: number;
  payments: Array<{ method: PaymentMethod; amount_cents: number; unconfirmed_cents: number }>;
  daily: Array<{ date: string; gross_cents: number; refunded_cents: number; net_cents: number; sales_count: number }>;
}

/** Totals over the stores' summaries, or null when they are not in one currency (or there are none). */
export function sumGroup(stores: readonly GroupStoreSummary[]): GroupTotals | null {
  if (stores.length === 0) return null;
  const currency = stores[0].currency;
  if (stores.some((store) => store.currency !== currency)) return null;

  const totals: GroupTotals = {
    currency,
    sales_count: 0,
    gross_cents: 0,
    refunded_cents: 0,
    net_cents: 0,
    avg_check_cents: 0,
    rounding_cents: 0,
    refund_rounding_cents: 0,
    payments: [],
    daily: [],
  };
  const payments = new Map<PaymentMethod, { amount_cents: number; unconfirmed_cents: number }>();
  const daily = new Map<string, GroupTotals['daily'][number]>();

  for (const { summary } of stores) {
    totals.sales_count += summary.sales_count;
    totals.gross_cents += summary.gross_cents;
    totals.refunded_cents += summary.refunded_cents;
    totals.net_cents += summary.net_cents;
    totals.rounding_cents += summary.rounding_cents;
    totals.refund_rounding_cents += summary.refund_rounding_cents;
    for (const payment of summary.payments) {
      const sum = payments.get(payment.method) ?? { amount_cents: 0, unconfirmed_cents: 0 };
      sum.amount_cents += payment.amount_cents;
      sum.unconfirmed_cents += payment.unconfirmed_cents;
      payments.set(payment.method, sum);
    }
    for (const day of summary.daily) {
      const sum = daily.get(day.date) ?? { date: day.date, gross_cents: 0, refunded_cents: 0, net_cents: 0, sales_count: 0 };
      sum.gross_cents += day.gross_cents;
      sum.refunded_cents += day.refunded_cents;
      sum.net_cents += day.net_cents;
      sum.sales_count += day.sales_count;
      daily.set(day.date, sum);
    }
  }

  // The same rule as one store's average: net over the window's receipts.
  totals.avg_check_cents = totals.sales_count > 0 ? Math.round(totals.net_cents / totals.sales_count) : 0;
  totals.payments = [...payments.entries()]
    .map(([method, sum]) => ({ method, ...sum }))
    .sort((a, b) => b.amount_cents - a.amount_cents || a.method.localeCompare(b.method));
  totals.daily = [...daily.values()].sort((a, b) => a.date.localeCompare(b.date));
  return totals;
}
