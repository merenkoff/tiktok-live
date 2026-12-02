// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The periods of «Усі магазини» — the same presets as the host's «Сьогодні»
// (СК3). Pure. «Сьогодні» asks for no dates: each store answers for its own
// today, which on the far side of a time zone is not the device's.

import type { SummaryWindow } from './summaryApi';

export type Preset = 'today' | '7d' | '30d' | 'month' | 'custom';

export const PRESETS: ReadonlyArray<{ id: Preset; label: string; title: string }> = [
  { id: 'today', label: 'Сьогодні', title: 'Сьогодні' },
  { id: '7d', label: '7 днів', title: 'Останні 7 днів' },
  { id: '30d', label: '30 днів', title: 'Останні 30 днів' },
  { id: 'month', label: 'Місяць', title: 'Цей місяць' },
  { id: 'custom', label: 'Період', title: 'Період' },
];

/** The device's calendar day, `YYYY-MM-DD`. */
export function deviceDay(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA').format(now);
}

export function addDays(day: string, days: number): string {
  const at = new Date(`${day}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

export function startOfMonth(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

/** The window a preset asks the server for. «Період» is the owner's own two dates. */
export function presetWindow(preset: Exclude<Preset, 'custom'>, today: string): SummaryWindow {
  switch (preset) {
    case 'today':
      return {};
    case '7d':
      return { from: addDays(today, -6), to: today };
    case '30d':
      return { from: addDays(today, -29), to: today };
    case 'month':
      return { from: startOfMonth(today), to: today };
  }
}

/** «четвер, 24 вересня» for one day, «1 — 24 вересня» for a window. */
export function periodLabel(from: string, to: string): string {
  const at = (d: string) => new Date(`${d}T12:00:00`);
  if (from === to) {
    return new Intl.DateTimeFormat('uk-UA', { weekday: 'long', day: 'numeric', month: 'long' }).format(at(from));
  }
  const day = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long' });
  return `${day.format(at(from))} — ${day.format(at(to))}`;
}
