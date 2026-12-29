// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The cabinet's quick search: type «латте» in the sidebar and land on the
// dish — or on its tech card — instead of opening «Товари» and searching
// there. Pure: the component only draws what this finds.

import type { Product } from '../types';

export interface SearchPage {
  label: string;
  to: string;
}

export interface SearchHit {
  key: string;
  kind: 'page' | 'product';
  title: string;
  /** «інгредієнт», «є рецепт», «арт. 0000102 · в архіві» — what the thing is, quietly. */
  hint?: string;
  to: string;
  /** A dish with a recipe also opens straight on its tech card. */
  recipeTo?: string;
}

function fold(text: string): string {
  return text.toLowerCase().replace(/[ʼ'`’]/g, '').trim();
}

/** Every typed word must be found; a name that STARTS with the query comes first. */
function score(name: string, words: string[]): number {
  const hay = fold(name);
  if (!words.every((word) => hay.includes(word))) return -1;
  if (hay.startsWith(words[0])) return 2;
  return hay.split(/\s+/).some((part) => part.startsWith(words[0])) ? 1 : 0;
}

/** A piece of an article shorter than this is a size or a number in a name, not an article. */
const MIN_CODE_PART = 4;

interface CodeMatch {
  /** The article, or the barcode of a variant that has none — what the archive is opened on. */
  code: string;
  /** «арт. 0000102», or the bare barcode. */
  said: string;
  exact: boolean;
  /** Only a variant in the archive of a live card holds it. */
  variantArchived: boolean;
}

/**
 * The variant whose article or barcode was typed: the whole code, or a piece of
 * an article. A barcode only whole — the store's own 29… codes hold every short
 * number inside. A card in the archive is read by all its variants (archiving
 * takes them down with it), a live one by the live variants first.
 */
function codeMatch(product: Product, typed: string): CodeMatch | null {
  if (typed === '' || /\s/.test(typed)) return null;
  let best: CodeMatch | null = null;
  for (const v of product.variants ?? []) {
    const sku = (v.sku ?? '').toLowerCase();
    const barcode = (v.barcode ?? '').toLowerCase();
    const exact = sku === typed || barcode === typed;
    if (!exact && !(typed.length >= MIN_CODE_PART && sku.includes(typed))) continue;
    const found: CodeMatch = {
      code: v.sku || v.barcode || '',
      said: v.sku ? `арт. ${v.sku}` : (v.barcode ?? ''),
      exact,
      variantArchived: product.is_active && v.is_active === false,
    };
    const better =
      !best ||
      (found.exact && !best.exact) ||
      (found.exact === best.exact && best.variantArchived && !found.variantArchived);
    if (better) best = found;
  }
  return best;
}

/**
 * Pages by their menu label first, then products by name — best match first,
 * then by the alphabet; the archived ones after every live one, saying so. A
 * whole article or barcode goes before any name: it means that one card.
 * `codes` is off for the marketer, who is shown no articles; `recipes` says
 * whether this person may open the tech cards at all (the marketer may not).
 */
export function searchSidebar(
  query: string,
  pages: readonly SearchPage[],
  products: readonly Product[],
  opts: { limit?: number; recipes?: boolean; codes?: boolean } = {}
): SearchHit[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const limit = opts.limit ?? 8;
  const typed = query.trim().toLowerCase();

  const pageHits: SearchHit[] = pages
    .map((page) => ({ page, rank: score(page.label, words) }))
    .filter((x) => x.rank >= 0)
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 3)
    .map(({ page }) => ({ key: `page:${page.to}`, kind: 'page' as const, title: page.label, hint: 'розділ', to: page.to }));

  const productHits: SearchHit[] = products
    .map((product) => ({
      product,
      rank: score(product.name, words),
      match: opts.codes === false ? null : codeMatch(product, typed),
    }))
    .filter((x) => x.rank >= 0 || x.match)
    .sort(
      (a, b) =>
        Number(b.match?.exact ?? false) - Number(a.match?.exact ?? false) ||
        Number(b.product.is_active) - Number(a.product.is_active) ||
        b.rank - a.rank ||
        a.product.name.localeCompare(b.product.name, 'uk')
    )
    .slice(0, Math.max(0, limit - pageHits.length))
    .map(({ product, match }) => {
      const hint = (what?: string) => [match?.said, what].filter(Boolean).join(' · ') || undefined;
      // An archived card has no page of its own: the hit opens the archive on
      // it, where «Повернути» is.
      if (!product.is_active) {
        return {
          key: `product:${product.id}`,
          kind: 'product' as const,
          title: product.name,
          hint: hint('в архіві'),
          to: `/admin/products?${new URLSearchParams({ tag: 'archived', q: match ? match.code : product.name }).toString()}`,
        };
      }
      const recipe = product.kind === 'composite';
      return {
        key: `product:${product.id}`,
        kind: 'product' as const,
        title: product.name,
        hint: hint(
          match?.variantArchived
            ? 'варіант в архіві'
            : product.sellable === false
              ? recipe
                ? 'заготовка'
                : 'інгредієнт'
              : recipe
                ? 'є рецепт'
                : undefined
        ),
        to: `/admin/products/${product.id}`,
        ...(recipe && opts.recipes ? { recipeTo: `/admin/tech-cards?open=${product.id}` } : {}),
      };
    });

  return [...pageHits, ...productHits];
}

/** How long a fetched catalogue is good for before the next focus asks again. */
const FRESH_MS = 60_000;
let kept: { at: number; products: Product[] } | null = null;

/** The catalogue the search last read, and whether it is still fresh enough not to ask again. */
export function freshCatalogue(now = Date.now()): { products: Product[]; fresh: boolean } | null {
  return kept ? { products: kept.products, fresh: now - kept.at < FRESH_MS } : null;
}

export function keepCatalogue(products: Product[], now = Date.now()): void {
  kept = { at: now, products };
}

/** Ask again on the next focus: a card was archived or brought back (and, in tests, between cases). */
export function forgetCatalogue(): void {
  kept = null;
}
