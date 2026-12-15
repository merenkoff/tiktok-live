// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { normalizeSaleCode } from './sale-code.js';

/** The word as a «код продажу», '' when it cannot be one. */
function saleCodeOf(word: string): string {
  try {
    return normalizeSaleCode(word) ?? '';
  } catch {
    return '';
  }
}

// How the till reads ONE word as a code (track ТП, TechDocs/POS_TILL_SEARCH.md
// §3): beside the words — which still fill the grid exactly as before — a
// single word is also tried as a barcode, a whole article, a number within one
// of the store's own article series («т52» is «т00052», «164» is «0000164»),
// an article whose series letter was typed in Latin or on the wrong keyboard
// layout («t00052», «n00052» → «т00052»), and a «код продажу». What it finds
// is drawn apart, as «Точний збіг», and only an unambiguous hit is ever rung by
// Enter (that is the till's half, ТП2).
//
// Pure, and the same on both sides: the server runs it over the store's rows,
// the offline till over its snapshot, and both test files read ONE table of
// cases (`src/__tests__/fixtures/catalog-code-cases.json`). The two copies of
// this file differ only in their imports.

/** A code is one word; a longer «word» is pasted text, not a code. */
export const MAX_CODE_LENGTH = 64;

/**
 * At most this many cards are shown as «Точний збіг», each WHOLE: a card cut
 * in half would hide sizes the cashier came for.
 */
export const MAX_CODE_CARDS = 10;

/** Non-digits, then digits: the shape an article series has (`sku-series.ts`). */
const SERIES_RE = /^([^0-9]*)([0-9]+)$/;

/** One stray code is not a numbering: a series is two articles at least. */
const MIN_SERIES = 2;

/** «т52» needs two digits: «7» is a size (or nothing), never «т00007». */
const MIN_SERIES_DIGITS = 2;

/**
 * Lower-case letters drawn alike in Latin and Cyrillic — what a cashier copying
 * «т00052» off a tag may type «on sight». Lower case only: H/Н and B/В look alike
 * only as capitals, and an article is compared without case.
 */
const LOOKALIKE: Record<string, string> = {
  a: 'а', c: 'с', e: 'е', i: 'і', k: 'к', o: 'о', p: 'р', t: 'т', x: 'х', y: 'у',
  а: 'a', с: 'c', е: 'e', і: 'i', к: 'k', о: 'o', р: 'p', т: 't', х: 'x', у: 'y',
};

/**
 * The same KEY on the English and the Ukrainian layout: «т» is on N, so a
 * cashier who forgot to switch types «n00052». Both ways, the Russian letters
 * of those keys included (ы э ъ ё).
 */
const LAYOUT_PAIRS = 'qй wц eу rк tе yн uг iш oщ pз [х ]ї aф sі dв fа gп hр jо kл lд ;ж \'є zя xч cс vм bи nт mь ,б .ю';
const LAYOUT: Record<string, string> = {};
for (const pair of LAYOUT_PAIRS.split(' ')) {
  const [latin, cyr] = [pair[0]!, pair.slice(1)];
  LAYOUT[latin] = cyr;
  LAYOUT[cyr] = latin;
}
Object.assign(LAYOUT, { ы: 's', э: "'", ъ: ']', ё: '`' });

/** What a variant is matched on. */
export interface CodeTarget {
  sku?: string | null;
  barcode?: string | null;
  sale_code?: string | null;
  sale_codes?: readonly string[] | null;
}

export type CodeMatch = 'barcode' | 'article' | 'series' | 'sale_code';

export interface CodeHit {
  match: CodeMatch;
  /** The article was found through a corrected series letter: say so («шукаю т00052»). */
  corrected: boolean;
}

/** One series' number to look for: the prefix as the store writes it (lower case) and the digits without leading zeros. */
interface SeriesNumber {
  prefix: string;
  number: string;
  corrected: boolean;
}

/** A word read as a code. `null` when it cannot be one (empty, several words, too long). */
export interface CodeQuery {
  /** As typed, trimmed. */
  raw: string;
  /**
   * The word as a barcode: compared whole with what the store stored, whatever
   * its shape — an in-house «1001» or a code with a wrong check digit is still
   * the store's own barcode, and a word no variant carries finds nothing.
   */
  barcode: string;
  /** Whole articles to compare with (folded), the typed one first. */
  articles: Array<{ sku: string; corrected: boolean }>;
  /** Numbers within the store's series. Empty for a scan. */
  series: SeriesNumber[];
  /** The word folded as a «код продажу», '' when it cannot be one or for a scan. */
  saleCode: string;
}

/** Lower case, «98–104» / «98—104» / «98/104» spelled «98-104», no outer spaces. */
function fold(text: string | null | undefined): string {
  return String(text ?? '').trim().toLowerCase().replace(/[–—/]/g, '-');
}

function stripZeros(digits: string): string {
  return digits.replace(/^0+(?=\d)/, '');
}

function mapChars(text: string, table: Record<string, string>): string {
  let out = '';
  for (const ch of text) out += table[ch] ?? ch;
  return out;
}

/**
 * The series of the store's articles: lower-cased prefixes («» for digits only,
 * «т» for т00052) that at least two articles share. Built from the same rows
 * the code is looked for in, so the server and the offline till agree.
 */
export function seriesOf(skus: Iterable<string | null | undefined>): string[] {
  const count = new Map<string, number>();
  for (const sku of skus) {
    const match = SERIES_RE.exec(fold(sku));
    if (!match) continue;
    const prefix = match[1] ?? '';
    count.set(prefix, (count.get(prefix) ?? 0) + 1);
  }
  return [...count.entries()]
    .filter(([, n]) => n >= MIN_SERIES)
    .map(([prefix]) => prefix)
    .sort();
}

/**
 * The prefixes a typed one may have meant, each a store series and other than
 * the typed one: the letters «on sight», the other keyboard layout, and both.
 */
function correctedPrefixes(prefix: string, series: ReadonlySet<string>): string[] {
  if (prefix === '') return [];
  const look = mapChars(prefix, LOOKALIKE);
  const lay = mapChars(prefix, LAYOUT);
  const out = new Set<string>();
  for (const candidate of [look, lay, mapChars(lay, LOOKALIKE), mapChars(look, LAYOUT)]) {
    if (candidate !== prefix && series.has(candidate)) out.add(candidate);
  }
  return [...out];
}

/**
 * The word in the box → what to look for. `scan` is the scanner's (and blind
 * typing's) path: only a barcode and a whole article, because nobody sees what
 * was found before it rings.
 */
export function codeQuery(
  raw: string | null | undefined,
  series: readonly string[],
  opts: { scan?: boolean } = {}
): CodeQuery | null {
  const typed = String(raw ?? '').trim();
  if (typed === '' || typed.length > MAX_CODE_LENGTH || /\s/.test(typed)) return null;
  const word = fold(typed);
  const known = new Set(series);
  const scan = Boolean(opts.scan);

  const barcode = typed;
  const articles: CodeQuery['articles'] = [{ sku: word, corrected: false }];
  const numbers: SeriesNumber[] = [];

  const parts = SERIES_RE.exec(word);
  if (parts) {
    const prefix = parts[1] ?? '';
    const digits = parts[2] ?? '';
    const fixed = correctedPrefixes(prefix, known);
    for (const p of fixed) articles.push({ sku: p + digits, corrected: true });
    if (!scan && digits.length >= MIN_SERIES_DIGITS) {
      const number = stripZeros(digits);
      if (prefix === '') {
        // Bare digits: the number in EVERY series (ТП-Д3) — «52» is 0000052 and т00052.
        for (const p of series) numbers.push({ prefix: p, number, corrected: false });
      } else {
        if (known.has(prefix)) numbers.push({ prefix, number, corrected: false });
        for (const p of fixed) numbers.push({ prefix: p, number, corrected: true });
      }
    }
  }

  return {
    raw: typed,
    barcode,
    articles,
    series: numbers,
    saleCode: scan ? '' : saleCodeOf(typed),
  };
}

/** Does this variant answer the code, and how? The best reading wins. */
export function matchesCode(item: CodeTarget, cq: CodeQuery): CodeHit | null {
  if (item.barcode && item.barcode === cq.barcode) return { match: 'barcode', corrected: false };
  const sku = fold(item.sku);
  if (sku !== '') {
    const article = cq.articles.find((a) => a.sku === sku);
    if (article && !article.corrected) return { match: 'article', corrected: false };
    if (article) return { match: 'article', corrected: true };
  }
  if (cq.saleCode !== '') {
    const codes = item.sale_codes ?? (item.sale_code ? [item.sale_code] : []);
    if (codes.includes(cq.saleCode) || item.sale_code === cq.saleCode) return { match: 'sale_code', corrected: false };
  }
  if (sku !== '' && cq.series.length > 0) {
    const parts = SERIES_RE.exec(sku);
    if (parts) {
      const prefix = parts[1] ?? '';
      const number = stripZeros(parts[2] ?? '');
      const hit = cq.series.find((s) => s.prefix === prefix && s.number === number);
      if (hit) return { match: 'series', corrected: hit.corrected };
    }
  }
  return null;
}

const RANK: Record<CodeMatch, number> = { barcode: 0, article: 1, sale_code: 2, series: 3 };

function rankOf(hit: CodeHit): number {
  // An article found as typed before one found through a corrected letter.
  return RANK[hit.match] * 2 + (hit.corrected ? 1 : 0);
}

/** What the till says under a hit found through a corrected letter. */
export function codeNote(item: CodeTarget, hit: CodeHit): string | undefined {
  return hit.corrected && item.sku ? `шукаю ${item.sku}` : undefined;
}

/** Code-point order: the same on the server and the till, unlike the names' collations. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The hits, best reading first, a card's variants kept together and in the
 * order they came (the catalogue's size order), at most `MAX_CODE_CARDS`
 * cards. Cards of one rank go by their best-matching article, then by id —
 * never by name, which Postgres and the till's collator sort differently.
 * Each row gets its OWN `code_match` and, where a letter was corrected,
 * `code_note`: one card's sizes may have matched in different ways, and the
 * card is placed by its best row while its sizes keep their order.
 */
export function orderCodeHits<T extends CodeTarget & { product_id: number }>(
  rows: readonly T[],
  cq: CodeQuery
): Array<T & { code_match: CodeMatch; code_note?: string }> {
  const hits: Array<{ row: T; hit: CodeHit; at: number }> = [];
  rows.forEach((row, at) => {
    const hit = matchesCode(row, cq);
    if (hit) hits.push({ row, hit, at });
  });
  const cards = new Map<number, { rank: number; sku: string }>();
  for (const { row, hit } of hits) {
    const rank = rankOf(hit);
    const sku = fold(row.sku);
    const card = cards.get(row.product_id);
    if (!card || rank < card.rank || (rank === card.rank && byCodePoint(sku, card.sku) < 0)) {
      cards.set(row.product_id, { rank, sku });
    }
  }
  const order = [...cards.entries()]
    .sort(([idA, a], [idB, b]) => a.rank - b.rank || byCodePoint(a.sku, b.sku) || idA - idB)
    .slice(0, MAX_CODE_CARDS);
  const place = new Map(order.map(([id], i) => [id, i]));
  return hits
    .filter(({ row }) => place.has(row.product_id))
    .sort((a, b) => place.get(a.row.product_id)! - place.get(b.row.product_id)! || a.at - b.at)
    .map(({ row, hit }) => {
      const note = codeNote(row, hit);
      return { ...row, code_match: hit.match, ...(note ? { code_note: note } : {}) };
    });
}
