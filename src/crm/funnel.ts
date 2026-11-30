// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/crm/funnel.ts — how leads become shops that sell (TechDocs/CRM_LEADS.md,
// L4; TechDocs/POS_SUPER_ADMIN_V2.md, СА7).
//
// Two questions the super admin could not answer from a list of leads:
//
//   - of the people who wrote to us, how many did we reach, show a demo to and
//     open a shop for — and from which source did the ones who stayed come;
//   - once a shop is opened, how many days pass before its first receipt — the
//     one number that says whether connecting a client works («time to first
//     sale»), and who is still waiting for theirs.
//
// A funnel counts «reached AT LEAST this stage», so a later stage implies the
// earlier ones: a client was contacted, whatever the buttons were pressed in.
// A lead reached a stage if its stamp says so (migration 124), or its status
// is that stage or a later one, or — for «client» — it has a store.
//
// Counts, names of our own clients' shops and days. Never a phone, a receipt
// or a sum: this is read by the page that draws the funnel, not the CRM card.

import { pool } from '../db.js';
import type { Journey } from './journey.js';
import { sourceOf } from './sources.js';
import type { LeadStatus } from './leads.service.js';

/** The windows the page offers, in days. Anything else is refused. */
export const FUNNEL_WINDOWS = [30, 90, 365] as const;

export interface FunnelLead {
  status: LeadStatus;
  created_at: Date;
  contacted_at: Date | null;
  demo_at: Date | null;
  client_at: Date | null;
  /** The source of the person's FIRST form, in words. */
  source: string;
  interest: string | null;
  stores: Array<{ opened_at: Date; first_sale_at: Date | null }>;
}

export interface FunnelStore {
  id: number;
  name: string;
  slug: string;
  opened_at: Date;
  first_sale_at: Date | null;
}

export interface LeadFunnel {
  days: number;
  /** People who wrote in the window. */
  leads: number;
  contacted: number;
  demo: number;
  client: number;
  /** Marked «Відмова» today — not a stage, so it is not part of the funnel's steps. */
  lost: number;
  /** Clients whose shop exists here, and of those the ones whose shop has sold. */
  with_store: number;
  selling: number;
  /** Medians in whole days; null while there is nothing to take a median of. */
  median_days: {
    lead_to_store: number | null;
    store_to_first_sale: number | null;
    lead_to_first_sale: number | null;
  };
  /** Where the people came from, the busiest source first; `clients` — how many of them stayed. */
  sources: Array<{ source: string; leads: number; clients: number }>;
  interests: Array<{ interest: string | null; leads: number; clients: number }>;
  /** Every real shop opened in the window, from a lead or not. */
  onboarding: {
    opened: number;
    selling: number;
    median_days_to_first_sale: number | null;
    /** Opened and not selling yet, the longest wait first. */
    waiting: Array<{ id: number; name: string; slug: string; days: number }>;
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days from `from` to `to`; null when `to` is the earlier one (a shop that predates its lead). */
export function daysBetween(from: Date, to: Date): number | null {
  const ms = to.getTime() - from.getTime();
  return ms < 0 ? null : Math.floor(ms / DAY_MS);
}

/** The middle value, rounded to a whole day; null for an empty list. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export function reachedClient(lead: FunnelLead): boolean {
  return lead.client_at !== null || lead.status === 'client' || lead.stores.length > 0;
}

export function reachedDemo(lead: FunnelLead): boolean {
  return lead.demo_at !== null || lead.status === 'demo' || reachedClient(lead);
}

export function reachedContacted(lead: FunnelLead): boolean {
  return lead.contacted_at !== null || lead.status === 'contacted' || reachedDemo(lead);
}

function tally<K extends string | null>(
  leads: FunnelLead[],
  keyOf: (lead: FunnelLead) => K
): Array<{ key: K; leads: number; clients: number }> {
  const byKey = new Map<K, { leads: number; clients: number }>();
  for (const lead of leads) {
    const key = keyOf(lead);
    const row = byKey.get(key) ?? { leads: 0, clients: 0 };
    row.leads += 1;
    if (reachedClient(lead)) row.clients += 1;
    byKey.set(key, row);
  }
  return [...byKey.entries()]
    .map(([key, row]) => ({ key, ...row }))
    .sort((a, b) => b.leads - a.leads || b.clients - a.clients || String(a.key).localeCompare(String(b.key), 'uk'));
}

/** The whole answer from the rows — pure, so the arithmetic is tested without a database. */
export function summarizeFunnel(days: number, leads: FunnelLead[], stores: FunnelStore[], now = new Date()): LeadFunnel {
  const toStore: number[] = [];
  const storeToSale: number[] = [];
  const toSale: number[] = [];
  let withStore = 0;
  let selling = 0;
  for (const lead of leads) {
    if (lead.stores.length === 0) continue;
    withStore += 1;
    if (lead.stores.some((s) => s.first_sale_at !== null)) selling += 1;
    // The days are measured on the shop opened FOR this lead — the first one
    // opened after the form. A shop that predates the form («Прив’язати
    // наявний» for an old client) says nothing of how long winning them took,
    // nor of how fast a NEW shop sells: it would drag every median with it.
    const won = [...lead.stores]
      .sort((a, b) => a.opened_at.getTime() - b.opened_at.getTime())
      .find((s) => daysBetween(lead.created_at, s.opened_at) !== null);
    if (!won) continue;
    toStore.push(daysBetween(lead.created_at, won.opened_at) as number);
    if (won.first_sale_at) {
      const afterOpening = daysBetween(won.opened_at, won.first_sale_at);
      if (afterOpening !== null) storeToSale.push(afterOpening);
      const afterLead = daysBetween(lead.created_at, won.first_sale_at);
      if (afterLead !== null) toSale.push(afterLead);
    }
  }

  const sold = stores.filter((s) => s.first_sale_at !== null);
  const waiting = stores
    .filter((s) => s.first_sale_at === null)
    .map((s) => ({ id: s.id, name: s.name, slug: s.slug, days: daysBetween(s.opened_at, now) ?? 0 }))
    .sort((a, b) => b.days - a.days || a.id - b.id)
    .slice(0, 12);

  return {
    days,
    leads: leads.length,
    contacted: leads.filter(reachedContacted).length,
    demo: leads.filter(reachedDemo).length,
    client: leads.filter(reachedClient).length,
    lost: leads.filter((l) => l.status === 'lost').length,
    with_store: withStore,
    selling,
    median_days: {
      lead_to_store: median(toStore),
      store_to_first_sale: median(storeToSale),
      lead_to_first_sale: median(toSale),
    },
    sources: tally(leads, (l) => l.source)
      .slice(0, 8)
      .map(({ key, leads: n, clients }) => ({ source: key, leads: n, clients })),
    interests: tally(leads, (l) => l.interest).map(({ key, leads: n, clients }) => ({ interest: key, leads: n, clients })),
    onboarding: {
      opened: stores.length,
      selling: sold.length,
      median_days_to_first_sale: median(
        sold.map((s) => daysBetween(s.opened_at, s.first_sale_at as Date)).filter((d): d is number => d !== null)
      ),
      waiting,
    },
  };
}

export class FunnelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FunnelError';
  }
}

const date = (value: unknown): Date | null => (value ? new Date(String(value)) : null);

/** The funnel of the last `days` days — one of `FUNNEL_WINDOWS`. */
export async function leadFunnel(rawDays: unknown): Promise<LeadFunnel> {
  const days = rawDays === undefined || rawDays === '' ? 90 : Number(rawDays);
  if (!(FUNNEL_WINDOWS as readonly number[]).includes(days)) {
    throw new FunnelError(`Період — ${FUNNEL_WINDOWS.join(', ')} днів`);
  }
  const [leadRows, storeRows] = await Promise.all([
    pool.query(
      `SELECT l.status, l.created_at, l.contacted_at, l.demo_at, l.client_at,
              ft.journey AS first_journey, ft.form_id AS first_form,
              (SELECT COALESCE(t.business, t.product) FROM crm_lead_touches t
                WHERE t.lead_id = l.id AND COALESCE(t.business, t.product) IS NOT NULL
                ORDER BY t.created_at DESC, t.id DESC LIMIT 1) AS interest,
              (SELECT COALESCE(json_agg(json_build_object(
                        'opened_at', st.created_at,
                        'first_sale_at', (SELECT MIN(sa.created_at) FROM pos_sales sa
                                           WHERE sa.store_id = st.id AND sa.status <> 'voided'))), '[]'::json)
                 FROM crm_lead_stores ls JOIN pos_stores st ON st.id = ls.store_id
                WHERE ls.lead_id = l.id) AS stores
         FROM crm_leads l
         LEFT JOIN LATERAL (
           SELECT t.journey, t.form_id FROM crm_lead_touches t
            WHERE t.lead_id = l.id ORDER BY t.created_at, t.id LIMIT 1
         ) ft ON TRUE
        WHERE l.created_at > NOW() - make_interval(days => $1)`,
      [days]
    ),
    // Real shops only: a demo is opened to be looked at, not to sell.
    pool.query(
      `SELECT s.id, s.name, s.slug, s.created_at,
              (SELECT MIN(sa.created_at) FROM pos_sales sa
                WHERE sa.store_id = s.id AND sa.status <> 'voided') AS first_sale_at
         FROM pos_stores s
         LEFT JOIN pos_super_store_cards c ON c.store_id = s.id
        WHERE s.created_at > NOW() - make_interval(days => $1)
          AND COALESCE(c.status, 'live') NOT IN ('demo', 'left')`,
      [days]
    ),
  ]);

  const leads: FunnelLead[] = leadRows.rows.map((row) => {
    const journey = (row.first_journey ?? {}) as Journey;
    const stores = (Array.isArray(row.stores) ? row.stores : []) as Array<Record<string, unknown>>;
    return {
      status: row.status as LeadStatus,
      created_at: new Date(row.created_at),
      contacted_at: date(row.contacted_at),
      demo_at: date(row.demo_at),
      client_at: date(row.client_at),
      source: row.first_form === 'imported' ? 'Стара таблиця (до 070)' : sourceOf(journey.first ?? journey.last),
      interest: (row.interest as string | null) ?? null,
      stores: stores.map((s) => ({ opened_at: new Date(String(s.opened_at)), first_sale_at: date(s.first_sale_at) })),
    };
  });
  const stores: FunnelStore[] = storeRows.rows.map((row) => ({
    id: Number(row.id),
    name: String(row.name),
    slug: String(row.slug),
    opened_at: new Date(row.created_at),
    first_sale_at: date(row.first_sale_at),
  }));
  return summarizeFunnel(days, leads, stores);
}
