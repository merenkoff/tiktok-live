// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// What `GET /api/pos/store-group/summary` answers (TechDocs/POS_STORE_GROUPS.md,
// СК3): every store of the owner's group with its own day, and their sum.

import type { PaymentMethod, SalesSummary } from '@host/types';

/** One store of the group with its own figures, read on its own calendar. */
export interface GroupStore {
  id: number;
  name: string;
  slug: string;
  vertical: string;
  currency: string;
  timezone: string;
  /** The store this session is in. */
  current: boolean;
  summary: SalesSummary;
}

/** The group's sum — present only when the stores share one currency. */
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

export interface GroupSummary {
  group: { id: number; name: string };
  /** The window asked for; null — each store's own today. */
  from: string | null;
  to: string | null;
  mixed_currency: boolean;
  totals: GroupTotals | null;
  stores: GroupStore[];
}
