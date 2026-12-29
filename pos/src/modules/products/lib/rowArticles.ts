// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The articles on a product's row in the list: «арт. 0000184–0000187». They used
// to be only in the unfolded variants, so an owner looking for a stray number
// had to open card after card. A size run is usually numbered in a row, hence
// the range; only numbers that truly follow one another fold into it, so an odd
// one («0000109110» among «0000110…0000115») stands beside the range instead of
// disappearing into it.

import type { ProductVariant } from '@pos/platform';
import { matchesToken, searchTokens } from '../../../lib/searchTokens';
import { parseArticle } from './listNarrow';

/** Ranges and single articles named on a row; the rest is «ще N». */
const MAX_PIECES = 3;

/** The number after this one at the same width; itself for all nines, which no other article equals. */
function nextDigits(digits: string): string {
  return digits.replace(/([0-8])(9*)$/, (_all, d: string, nines: string) => `${Number(d) + 1}${'0'.repeat(nines.length)}`);
}

/**
 * The articles split into pieces: runs of consecutive numbers and single ones,
 * series in the order the card has them. Prefix and width are compared as
 * written — a Cyrillic «т» and a Latin «t» are two series, «099» and «0100» too.
 */
function piecesBySeries(skus: readonly string[]): string[][][] {
  const groups = new Map<string, string[]>();
  for (const sku of skus) {
    const parsed = parseArticle(sku);
    const key = parsed ? `${parsed.digits.length}:${parsed.prefix}` : `=${sku}`;
    const group = groups.get(key);
    if (group) group.push(sku);
    else groups.set(key, [sku]);
  }
  return [...groups.values()].map((group) => {
    const out: string[][] = [];
    // One prefix and one width, so the order of the strings is the order of the numbers.
    group.sort((a, b) => (a < b ? -1 : 1));
    let run: string[] = [];
    for (const sku of group) {
      const last = run[run.length - 1];
      // An unnumbered article is alone in its group, so both of these parse.
      const follows = last !== undefined && nextDigits(parseArticle(last)!.digits) === parseArticle(sku)!.digits;
      if (follows) run.push(sku);
      else out.push((run = [sku]));
    }
    return out;
  });
}

/**
 * «арт. 0000184–0000187, т00051», or null when no variant has an article (a
 * café's dishes), so such a row stays as it was. With more pieces than fit,
 * those the search words found are named first of all (a card that came up by
 * an article shows that article), then one of every series, so a number unlike
 * the others is not the one left out.
 */
export function rowArticles(variants: ReadonlyArray<Pick<ProductVariant, 'sku'>>, query = ''): string | null {
  const skus = [...new Set(variants.map((v) => (v.sku ?? '').trim()).filter(Boolean))];
  if (skus.length === 0) return null;
  const series = piecesBySeries(skus);
  const all = series.flat();
  const tokens = searchTokens(query);
  const found = (piece: string[]) =>
    piece.some((sku) => tokens.some((t) => matchesToken({ product_name: '', label: '', sku, barcode: null }, t, [])));
  const byWeight = new Set([...all.filter(found), ...series.map((s) => s[0]!), ...all]);
  const shown = new Set([...byWeight].slice(0, MAX_PIECES));
  const words = all
    .filter((piece) => shown.has(piece))
    .map((piece) => (piece.length === 1 ? piece[0]! : `${piece[0]!}–${piece[piece.length - 1]!}`));
  const rest = all.filter((piece) => !shown.has(piece)).reduce((n, piece) => n + piece.length, 0);
  if (rest > 0) words.push(`ще ${rest}`);
  return `арт. ${words.join(', ')}`;
}
