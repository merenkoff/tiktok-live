// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// A group's day as the server answers it — for the module's tests only.

import type { SalesSummary } from '@host/types';
import type { GroupStore, GroupSummary } from './types';

export function storeDay(overrides: Partial<SalesSummary> = {}): SalesSummary {
  return {
    from: '2026-12-02',
    to: '2026-12-02',
    sales_count: 0,
    gross_cents: 0,
    refunded_cents: 0,
    net_cents: 0,
    avg_check_cents: 0,
    rounding_cents: 0,
    refund_rounding_cents: 0,
    top_items: [],
    payments: [],
    daily: [],
    ...overrides,
  } as SalesSummary;
}

export function groupStore(id: number, name: string, summary: SalesSummary, extra: Partial<GroupStore> = {}): GroupStore {
  return {
    id,
    name,
    slug: `s${id}`,
    vertical: 'cafe',
    currency: 'UAH',
    timezone: 'Europe/Kyiv',
    current: false,
    summary,
    ...extra,
  };
}

/** «Пульчинелла»: the cafe in the park (this session's) and its kitchen. */
export function pulcinella(overrides: Partial<GroupSummary> = {}): GroupSummary {
  return {
    group: { id: 3, name: 'Пульчинелла' },
    from: null,
    to: null,
    mixed_currency: false,
    totals: {
      currency: 'UAH',
      sales_count: 3,
      gross_cents: 18_000,
      refunded_cents: 0,
      net_cents: 18_000,
      avg_check_cents: 6_000,
      rounding_cents: 0,
      refund_rounding_cents: 0,
      payments: [
        { method: 'cash', amount_cents: 13_000, unconfirmed_cents: 0 },
        { method: 'card', amount_cents: 5_000, unconfirmed_cents: 0 },
      ],
      daily: [{ date: '2026-12-02', gross_cents: 18_000, refunded_cents: 0, net_cents: 18_000, sales_count: 3 }],
    },
    stores: [
      groupStore(
        7,
        'Кафе в парку',
        storeDay({
          sales_count: 1,
          gross_cents: 10_000,
          net_cents: 10_000,
          avg_check_cents: 10_000,
          top_items: [
            { product_name: 'Лате', variant_label: '', qty_sold: 1, revenue_cents: 10_000, image_url: null },
          ] as SalesSummary['top_items'],
        }),
        { current: true }
      ),
      groupStore(9, 'Кухня', storeDay({ sales_count: 2, gross_cents: 8_000, net_cents: 8_000, avg_check_cents: 4_000 })),
    ],
    ...overrides,
  };
}
