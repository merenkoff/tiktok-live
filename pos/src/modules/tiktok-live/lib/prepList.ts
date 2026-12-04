// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Підготовка до ефіру» (ЕФ4, TechDocs/POS_LIVE_DESK.md §6.2), as pure
// functions: the list of goods for the next broadcast, in the order they will
// be shown, kept on this device — a plan for an evening, not a record the shop
// keeps. A product appears once per code, so a dress with a code per colour can
// be shown colour by colour.

import type { LiveFrame } from '../types';

export interface PrepItem {
  productId: number;
  /** The code shown on the card and narrowed to in the frame; null — the whole product. */
  code: string | null;
  name: string;
}

/** How many goods one list holds — a broadcast, not a catalogue. */
export const PREP_LIMIT = 60;

export function prepStorageKey(storeId: number | null): string {
  return `tiktok-live:prep:${storeId ?? 'store'}`;
}

/** The list as stored; anything unreadable is left out rather than failing the screen. */
export function parsePrep(raw: string | null): PrepItem[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: PrepItem[] = [];
    for (const x of parsed) {
      if (!x || typeof x !== 'object') continue;
      const item = x as Partial<PrepItem>;
      if (typeof item.productId !== 'number' || !Number.isInteger(item.productId) || item.productId <= 0) continue;
      out.push({
        productId: item.productId,
        code: typeof item.code === 'string' && item.code.trim() !== '' ? item.code : null,
        name: typeof item.name === 'string' ? item.name : '',
      });
    }
    return dedupe(out).slice(0, PREP_LIMIT);
  } catch {
    return [];
  }
}

export function prepKey(item: Pick<PrepItem, 'productId' | 'code'>): string {
  return `${item.productId}:${item.code ?? ''}`;
}

function dedupe(list: PrepItem[]): PrepItem[] {
  const seen = new Set<string>();
  return list.filter((i) => {
    const k = prepKey(i);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Added at the end; the same product and code twice stays once. */
export function addPrep(list: readonly PrepItem[], item: PrepItem): PrepItem[] {
  if (list.some((i) => prepKey(i) === prepKey(item))) return [...list];
  if (list.length >= PREP_LIMIT) return [...list];
  return [...list, item];
}

export function removePrep(list: readonly PrepItem[], index: number): PrepItem[] {
  return list.filter((_, i) => i !== index);
}

/** One place up (`delta` −1) or down (+1); off the ends it stays put. */
export function movePrep(list: readonly PrepItem[], index: number, delta: -1 | 1): PrepItem[] {
  const to = index + delta;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}

export type PrepStock = 'ok' | 'some_gone' | 'empty' | 'no_sizes';

/** What «Перевірити залишки» says of one item. */
export function prepStock(frame: Pick<LiveFrame, 'variants'>): PrepStock {
  if (frame.variants.length === 0) return 'no_sizes';
  const free = frame.variants.filter((v) => v.free > 0).length;
  if (free === 0) return 'empty';
  return free < frame.variants.length ? 'some_gone' : 'ok';
}

/** «Готово: 12 товарів, у 2 немає нічого вільного». */
export function prepSummary(stocks: ReadonlyArray<PrepStock | undefined>): string {
  const n = stocks.length;
  const empty = stocks.filter((s) => s === 'empty' || s === 'no_sizes').length;
  const word = n % 10 === 1 && n % 100 !== 11 ? 'товар' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'товари' : 'товарів';
  if (empty === 0) return `У списку ${n} ${word}.`;
  return `У списку ${n} ${word}, у ${empty} немає нічого вільного.`;
}
