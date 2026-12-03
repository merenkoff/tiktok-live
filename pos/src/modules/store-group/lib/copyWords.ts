// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The words of «Взяти меню з магазину» (СК4). Pure.

import type { CopyCounts, CopyRow, MatchedBy, SourceProduct } from './copyApi';

export const STATUS_WORDS: Record<CopyRow['status'], string> = {
  create: 'Нова картка',
  update: 'Оновиться',
  skip: 'Пропущено',
  refuse: 'Не скопіюється',
};

const MATCH_WORDS: Record<Exclude<MatchedBy, null>, string> = {
  map: 'уже копіювали раніше',
  barcode: 'той самий штрихкод',
  sku: 'той самий артикул',
  name: 'та сама назва',
  chosen: 'обрано вами',
};

/** «Буде зв’язано з наявною «Маргарита» — той самий артикул», or null for a new card. */
export function linkText(row: CopyRow, mode: 'preview' | 'apply'): string | null {
  if (!row.target || row.status === 'create' || row.status === 'refuse') return null;
  const how = row.matched_by ? ` — ${MATCH_WORDS[row.matched_by]}` : '';
  if (row.status === 'skip') return `Тут: «${row.target.name}»${how}`;
  return mode === 'preview'
    ? `Буде зв’язано з наявною «${row.target.name}»${how}`
    : `Оновлено «${row.target.name}»${how}`;
}

/** May the owner ask for a new card instead of this match? Only a match the server found by itself. */
export function canMakeNew(row: CopyRow): boolean {
  return row.status === 'update' && row.matched_by !== null && row.matched_by !== 'chosen';
}

function plural(n: number, one: string, few: string, many: string): string {
  const d = n % 10;
  const h = n % 100;
  if (d === 1 && h !== 11) return one;
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return few;
  return many;
}

export function cardsText(n: number): string {
  return `${n} ${plural(n, 'картка', 'картки', 'карток')}`;
}

/** «2 нові картки, 1 оновиться, 1 не скопіюється» — or what was done. */
export function countsText(counts: CopyCounts, mode: 'preview' | 'apply'): string {
  const parts: string[] = [];
  if (counts.create) {
    parts.push(mode === 'preview' ? `${counts.create} ${plural(counts.create, 'нова', 'нові', 'нових')}` : `створено ${counts.create}`);
  }
  if (counts.update) parts.push(mode === 'preview' ? `${counts.update} оновиться` : `оновлено ${counts.update}`);
  if (counts.skip) parts.push(`${counts.skip} ${mode === 'preview' ? 'буде пропущено' : 'пропущено'}`);
  if (counts.refuse) parts.push(`${counts.refuse} не ${mode === 'preview' ? 'скопіюється' : 'скопійовано'}`);
  return parts.length ? parts.join(', ') : 'Нічого не змінюється';
}

export type ProductFilter = 'dishes' | 'ingredients' | 'all';

/** The list the owner chooses from: dishes the till sells, or ingredients and preps, by name. */
export function visibleProducts(products: readonly SourceProduct[], filter: ProductFilter, query: string): SourceProduct[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return products.filter((p) => {
    if (filter === 'dishes' && !p.sellable) return false;
    if (filter === 'ingredients' && p.sellable) return false;
    const text = `${p.name} ${p.tags.join(' ')}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** «до 2 розмірів · 200,00–300,00 ₴» is the page's; here the count of sizes. */
export function sizesText(n: number): string {
  return `${n} ${plural(n, 'розмір', 'розміри', 'розмірів')}`;
}
