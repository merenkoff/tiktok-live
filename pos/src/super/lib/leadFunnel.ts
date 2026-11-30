// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Ліди»: the funnel and a lead's stores, in words (TechDocs/CRM_LEADS.md, L4;
// TechDocs/POS_SUPER_ADMIN_V2.md, СА7). The server counts; this file says.

import type { SuperLeadFunnel, SuperLeadStore, SuperStoreRow } from '../superApi';

function plural(n: number, one: string, few: string, many: string): string {
  const d = n % 10;
  const h = n % 100;
  return d === 1 && h !== 11 ? one : d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
}

/** «6 днів», «1 день», «у той самий день» for zero. */
export function daysText(n: number): string {
  return n === 0 ? 'у той самий день' : `${n} ${plural(n, 'день', 'дні', 'днів')}`;
}

/** «за 6 днів» / «того ж дня» — how long something took. */
export function withinText(n: number): string {
  return n === 0 ? 'того ж дня' : `за ${n} ${plural(n, 'день', 'дні', 'днів')}`;
}

/** A share as a whole percent; «—» when there is nothing to take a share of. */
export function percent(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)} %` : '—';
}

export interface FunnelStep {
  id: 'leads' | 'contacted' | 'demo' | 'client';
  label: string;
  count: number;
  /** Of everyone who wrote; null for the first step, which is everyone. */
  share: string | null;
  /** The bar's width, 0–100: the step against the first one. */
  width: number;
}

/** The four steps, each «reached at least this stage». */
export function funnelSteps(f: SuperLeadFunnel): FunnelStep[] {
  const step = (id: FunnelStep['id'], label: string, count: number): FunnelStep => ({
    id,
    label,
    count,
    share: id === 'leads' ? null : percent(count, f.leads),
    width: f.leads > 0 ? Math.max(count > 0 ? 4 : 0, Math.round((count / f.leads) * 100)) : 0,
  });
  return [
    step('leads', 'Заявок', f.leads),
    step('contacted', 'Зв’язались', f.contacted),
    step('demo', 'Показали демо', f.demo),
    step('client', 'Стали клієнтами', f.client),
  ];
}

/** The lines under the funnel: how long the road takes. Only what there is something to say about. */
export function medianLines(f: SuperLeadFunnel): string[] {
  const out: string[] = [];
  const m = f.median_days;
  if (m.lead_to_store !== null) out.push(`Від заявки до магазину — ${withinText(m.lead_to_store)} (медіана)`);
  if (m.store_to_first_sale !== null) out.push(`Від магазину до першого чека — ${withinText(m.store_to_first_sale)}`);
  if (m.lead_to_first_sale !== null) out.push(`Від заявки до першого чека — ${withinText(m.lead_to_first_sale)}`);
  return out;
}

/** «Нові магазини: 5, продають 3 — перший чек за 2 дні» for the window's new shops. */
export function onboardingLine(f: SuperLeadFunnel): string | null {
  const o = f.onboarding;
  if (o.opened === 0) return null;
  const sold = o.selling > 0 ? `продають ${o.selling}` : 'ще жоден не продає';
  const median = o.median_days_to_first_sale === null ? '' : ` — перший чек ${withinText(o.median_days_to_first_sale)} (медіана)`;
  return `Нових магазинів за період: ${o.opened}, ${sold}${median}`;
}

const dayMonth = (iso: string): string => new Date(iso).toLocaleDateString('uk-UA', { day: 'numeric', month: 'short' });
const DAY_MS = 24 * 60 * 60 * 1000;

/** «відкрито 12 лист. · перший чек за 3 дні» / «…· ще без продажів, 5 днів» for one of a lead's stores. */
export function storeLine(store: SuperLeadStore, now = Date.now()): string {
  const opened = new Date(store.opened_at).getTime();
  const head = `відкрито ${dayMonth(store.opened_at)}`;
  if (store.first_sale_at) {
    const days = Math.max(0, Math.floor((new Date(store.first_sale_at).getTime() - opened) / DAY_MS));
    return `${head} · перший чек ${withinText(days)}`;
  }
  const waiting = Math.max(0, Math.floor((now - opened) / DAY_MS));
  return `${head} · ще без продажів${waiting > 0 ? `, ${daysText(waiting)}` : ''}`;
}

/** What a lead asked about → the type of business a store of theirs would be. */
const VERTICAL_OF_INTEREST: Record<string, string> = {
  odyah: 'clothing',
  kvity: 'flowers',
  kafe: 'cafe',
  restoran: 'cafe',
  produkty: 'grocery',
};

/**
 * The store «Новий магазин» should copy its settings from for this lead: one
 * of the right type of business — a restaurant from a store that has tables, a
 * café from one that has none — and a demo before a client's store, since a
 * demo is what was set up to be copied. Null — nothing fits; the operator picks.
 */
export function templateFor(interest: string | null, stores: readonly SuperStoreRow[]): number | null {
  const vertical = interest ? VERTICAL_OF_INTEREST[interest] : undefined;
  if (!vertical) return null;
  const hasTables = (s: SuperStoreRow) => Object.prototype.hasOwnProperty.call(s.module_remotes ?? {}, 'tables');
  const fits = stores.filter((s) => s.vertical === vertical);
  const exact = interest === 'restoran' ? fits.filter(hasTables) : interest === 'kafe' ? fits.filter((s) => !hasTables(s)) : fits;
  const pool = exact.length > 0 ? exact : fits;
  const demo = pool.find((s) => s.status === 'demo' && s.slug.startsWith('demo-'));
  return (demo ?? pool.find((s) => s.status === 'demo') ?? pool[0])?.id ?? null;
}
