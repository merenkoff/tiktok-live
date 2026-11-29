// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The search at the top of the super admin's sidebar (Ctrl/⌘+K): a section by
// its name, a store by its name, its code or its number. The phone rings, the
// owner says «Шабля» — three letters and Enter open that store.
//
// Pure, so the ranking is pinned by a test: the owner's `searchSidebar`
// (`lib/sidebarSearch.ts`) is the pattern, with stores in place of products.

import { verticalTitle } from '../../lib/vertical';
import type { SuperStoreRow } from '../superApi';
import { fold } from './storeList';

export interface SuperSearchPage {
  label: string;
  to: string;
}

export interface SuperSearchHit {
  key: string;
  kind: 'page' | 'store';
  title: string;
  hint?: string;
  to: string;
}

/**
 * How well `text` answers every word: 3 — the text starts with the query,
 * 2 — every word starts a word of the text, 1 — every word is somewhere in it,
 * -1 — not a match.
 */
function score(text: string, words: readonly string[]): number {
  const hay = fold(text);
  if (!words.every((w) => hay.includes(w))) return -1;
  if (hay.startsWith(words.join(' '))) return 3;
  const starts = hay.split(/[\s\-_.]+/);
  return words.every((w) => starts.some((s) => s.startsWith(w))) ? 2 : 1;
}

export function searchSuper(
  query: string,
  pages: readonly SuperSearchPage[],
  stores: readonly SuperStoreRow[],
  limit = 8
): SuperSearchHit[] {
  const raw = fold(query);
  const words = raw.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const pageHits: SuperSearchHit[] = pages
    .map((page) => ({ page, rank: score(page.label, words) }))
    .filter((x) => x.rank >= 0)
    .sort((a, b) => b.rank - a.rank)
    .map(({ page }) => ({ key: `page:${page.to}`, kind: 'page' as const, title: page.label, hint: 'розділ', to: page.to }));

  // «#12» or «12» is a store's number, and that store comes first.
  const id = /^#?(\d+)$/.exec(raw)?.[1];
  const storeHits: SuperSearchHit[] = stores
    .map((store) => {
      const rank = id && store.id === Number(id) ? 4 : Math.max(score(store.name, words), score(store.slug, words));
      return { store, rank };
    })
    .filter((x) => x.rank >= 0)
    .sort((a, b) => b.rank - a.rank || a.store.name.localeCompare(b.store.name, 'uk'))
    .slice(0, Math.max(0, limit - pageHits.length))
    .map(({ store }) => ({
      key: `store:${store.id}`,
      kind: 'store' as const,
      title: store.name,
      hint: `${store.slug} · #${store.id} · ${verticalTitle(store.vertical)}`,
      to: `/super/stores/${store.id}`,
    }));

  return [...pageHits, ...storeHits];
}
