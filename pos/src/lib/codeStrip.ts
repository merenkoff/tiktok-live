// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Точний збіг» on the till (track ТП, phase ТП2, TechDocs/POS_TILL_SEARCH.md
// §3–§4): what one word in the search box found as a CODE — a barcode, a whole
// article, a number in one of the shop's series, a corrected series letter, a
// «код продажу» — drawn apart from the grid, and what Enter does with it.
//
// Pure, so the rule that decides whether Enter rings a product is a table of
// cases rather than a screen: Enter rings only one exact, unambiguous hit
// (ТП-Д1); a number of up to three digits that is also a size asks (ТП-Д4);
// two hits ask to be chosen; a fragment of the grid is never rung.

import { foldSeparators } from './searchTokens';
import { saleCodeKey } from './saleCode';
import { MAX_CODE_LENGTH } from './searchCode';
import type { CatalogItem } from '../types';

export type CodeMatch = NonNullable<CatalogItem['code_match']>;

/** One card of the strip: a product and the variants of it the code found. */
export interface CodeCard {
  productId: number;
  variants: CatalogItem[];
  /** The card's best reading — what its row says it was found by. */
  match: CodeMatch;
  /** «шукаю т00052» when a series letter was corrected. */
  note?: string;
}

/** What the code reading answered, and for which word. */
export interface CodeHits {
  query: string;
  rows: CatalogItem[];
}

/** A box holding one word the till may read as a code (`MAX_CODE_LENGTH` is the server's, pinned by `searchCode`). */
export function isCodeWord(query: string): boolean {
  const word = query.trim();
  return word !== '' && word.length <= MAX_CODE_LENGTH && !/\s/.test(word);
}

/** 1–3 digits: a size as much as an article's tail («164», «86»). */
export function isShortNumber(query: string): boolean {
  return /^\d{1,3}$/.test(query.trim());
}

const RANK: Record<CodeMatch, number> = { barcode: 0, article: 1, sale_code: 2, series: 3 };

/**
 * The answer's rows as cards, in the answer's order. Only rows that say why
 * they are there: an API older than the code reading ignores `code` and sends
 * the catalogue back, and none of that may become «Точний збіг».
 */
export function codeCards(rows: readonly CatalogItem[]): CodeCard[] {
  const cards: CodeCard[] = [];
  const byProduct = new Map<number, CodeCard>();
  for (const row of rows) {
    if (!row.code_match) continue;
    let card = byProduct.get(row.product_id);
    if (!card) {
      card = { productId: row.product_id, variants: [], match: row.code_match };
      byProduct.set(row.product_id, card);
      cards.push(card);
    }
    card.variants.push(row);
    if (RANK[row.code_match] < RANK[card.match]) card.match = row.code_match;
    if (row.code_note && !card.note) card.note = row.code_note;
  }
  return cards;
}

/** The hits for the word now in the box, or null while they are not in yet. */
export function freshCards(query: string, hits: CodeHits | null): CodeCard[] | null {
  if (!hits || hits.query !== query.trim()) return null;
  return codeCards(hits.rows);
}

export type EnterAction =
  /** Ring this variant. */
  | { kind: 'ring'; item: CatalogItem }
  /** One card, several of its variants: ask which. */
  | { kind: 'pick'; variants: CatalogItem[] }
  /** Several cards: the cashier chooses with ↑↓ or a tap. */
  | { kind: 'choose' }
  /** A short number that is a size too: the cashier says which. */
  | { kind: 'ambiguous' }
  /** The reading for this word is not in yet. */
  | { kind: 'wait' }
  /** Nothing to ring — words, an empty box, nothing found. */
  | { kind: 'none' };

/** What a tap on a card, or Enter on a chosen one, does. */
export function cardAction(card: CodeCard): EnterAction {
  return card.variants.length === 1
    ? { kind: 'ring', item: card.variants[0]! }
    : { kind: 'pick', variants: card.variants };
}

/**
 * What the grid on screen is: the products it holds and the search it answered
 * ('' — no search; null — none yet). `failedFor` is a search whose read failed:
 * the grid on screen is then an older one, and nothing is known of sizes.
 */
export interface GridState {
  productIds: readonly number[];
  query: string | null;
  failedFor?: string | null;
}

/** The grid answered the word now in the box (not the previous one, still on screen). */
export function gridIsFor(query: string, grid: GridState): boolean {
  return grid.query === query.trim();
}

/** The word's grid could not be read: Enter may not wait for it. */
function gridFailedFor(query: string, grid: GridState): boolean {
  return grid.failedFor != null && grid.failedFor === query.trim();
}

/**
 * A short number whose own grid holds goods besides the strip's: a size as
 * much as an article (ТП-Д4). Judged only on the grid that answered THIS word
 * — the last word's grid stays on screen while this one's is read — and never
 * on the strip's own products: an article that IS «52» is found by the words
 * too, and that is no size.
 */
export function isAmbiguous(query: string, grid: GridState, cards: readonly CodeCard[]): boolean {
  if (!isShortNumber(query) || !gridIsFor(query, grid)) return false;
  const strip = new Set(cards.map((card) => card.productId));
  return grid.productIds.some((id) => !strip.has(id));
}

/**
 * What Enter in the search box does. `grid` is what the words found — a short
 * number with goods of its own grid besides the strip's is a size too, and
 * until that grid is in (or its read failed) Enter waits rather than guess;
 * `selected` is the row the cashier moved to with the arrows, which Enter
 * always takes.
 */
export function enterAction(input: {
  query: string;
  hits: CodeHits | null;
  grid: GridState;
  selected: number | null;
}): EnterAction {
  if (!isCodeWord(input.query)) return { kind: 'none' };
  const cards = freshCards(input.query, input.hits);
  if (cards === null) return { kind: 'wait' };
  if (cards.length === 0) return { kind: 'none' };
  if (input.selected != null && cards[input.selected]) return cardAction(cards[input.selected]!);
  if (isShortNumber(input.query) && !gridIsFor(input.query, input.grid) && !gridFailedFor(input.query, input.grid)) {
    return { kind: 'wait' };
  }
  if (isAmbiguous(input.query, input.grid, cards)) return { kind: 'ambiguous' };
  if (cards.length > 1) return { kind: 'choose' };
  return cardAction(cards[0]!);
}

/** The strip's row Enter would take now, or null — what «↵ Додати» marks. */
export function enterRow(action: EnterAction, selected: number | null): number | null {
  if (action.kind !== 'ring' && action.kind !== 'pick') return null;
  return selected ?? 0;
}

/** The words on a card's row: what it was found by. */
export function matchCaption(card: CodeCard, query: string): string {
  const { label, code } = matchParts(card, query);
  return `${label} ${code}`;
}

/**
 * The same, in two parts: the word, which the strip may set in capitals, and
 * the code exactly as stored — in capitals a Cyrillic «т00052» and a Latin
 * «t00052» would be the one «Т00052».
 */
export function matchParts(card: CodeCard, query: string): { label: string; code: string } {
  const one = card.variants.length === 1 ? card.variants[0]! : null;
  if (card.match === 'barcode') return { label: 'Штрихкод', code: one?.barcode ?? query.trim() };
  if (card.match === 'sale_code') return { label: 'Код продажу', code: saleCodeKey(query) || query.trim() };
  return { label: 'Артикул', code: one?.sku ?? card.variants.find((v) => v.sku)?.sku ?? query.trim() };
}

/** «Додано: Боді «Зайчик» · 86 (арт. 0000164)» — what the line under the box says after a ring. */
export function addedLine(item: CatalogItem): string {
  const label = item.label ? ` · ${item.label}` : '';
  const sku = item.sku ? ` (арт. ${item.sku})` : '';
  return `Додано: ${item.product_name}${label}${sku}`;
}

/**
 * «арт. 0001640» on a grid tile whose article holds the word being searched —
 * why a card is under «Ще схоже» (ТП-Д8: only while searching).
 */
export function tileArticleNote(variants: readonly CatalogItem[], query: string): string | undefined {
  if (!isCodeWord(query)) return undefined;
  const word = foldSeparators(query.trim().toLowerCase());
  // A short number finds an article only when it IS the article (the words'
  // own rule, `searchTokens`): a tile it found by its size has no such note.
  const short = isShortNumber(query);
  const hit = variants.find((v) => {
    if (!v.sku) return false;
    const sku = foldSeparators(v.sku.toLowerCase());
    return short ? sku === word : sku.includes(word);
  });
  return hit?.sku ? `арт. ${hit.sku}` : undefined;
}
