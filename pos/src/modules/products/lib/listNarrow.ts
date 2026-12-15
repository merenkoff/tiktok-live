// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Відбір» above the product list (TechDocs/POS_CLOTHING.md, «Відбір за
// артикулом і датою»): the goods that came since the last time price tags were
// printed. A shop that numbers its goods knows them as «everything from 0000200
// in one series and from т00052 in the other», or as «what was entered this
// week» — neither of which a search box or a tag can say.
//
// It narrows by VARIANT, not by card: in a size run every size has its own
// article and a size may be added to a card months after the card was made, so
// the card is listed when at least one of its variants fits and the price tags
// are printed for the fitting variants only.
//
// The series are read back out of the articles, the way the server's
// `sku-series.ts` reads them for «Наступний»: non-digits, then digits. The
// prefix is compared verbatim, so a Cyrillic «т» and a Latin «t» are two rows
// here as well — they are two series in the unique index too.
//
// Beside the ranges, «Точний артикул» (2026-12-15): one article or several,
// each matched WHOLE. The search box reads words, and a longer number there is
// a fragment — «0000164» also finds «00001640» and a barcode holding it — so a
// shop that wants exactly that size of exactly that card says it here.

/** One series' bounds as typed: digit strings, `''` for an open end. */
export interface ArticleRange {
  prefix: string;
  from: string;
  to: string;
}

/** The whole «Відбір»: article bounds per series and the days the goods were entered. */
export interface Narrow {
  ranges: ArticleRange[];
  /** `YYYY-MM-DD` on the device's calendar, `''` for an open end. */
  madeFrom: string;
  madeTo: string;
  /**
   * «Точний артикул» as typed: articles separated by commas, semicolons or
   * spaces, each compared whole (case aside). Absent or blank — no such bound.
   */
  exact?: string;
}

export const NO_NARROW: Narrow = { ranges: [], madeFrom: '', madeTo: '' };

/** A series the store's articles fall into, for one row of the panel. */
export interface ArticleSeries {
  prefix: string;
  count: number;
  /** The lowest and the highest article, as written — what the row shows. */
  first: string;
  last: string;
}

interface NarrowVariant {
  sku?: string | null;
  is_active?: boolean;
  created_at?: string | null;
}

interface NarrowProduct<V extends NarrowVariant = NarrowVariant> {
  is_active?: boolean;
  created_at?: string | null;
  variants: readonly V[];
}

/** Non-digits, then digits, then nothing — `068-130` is not a numbered article. */
const SERIES_RE = /^([^0-9]*)([0-9]+)$/;
/** A series is two articles at least: one stray code is not a numbering. */
const MIN_SERIES = 2;
/** A shop has one or two series; more rows than this would be stray codes. */
const SERIES_LIMIT = 6;
const MAX_DIGITS = 20;
const MAX_PREFIX = 32;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Enough for a pasted list of a hundred articles; an address has to carry it. */
const MAX_EXACT = 2000;
const EXACT_SPLIT_RE = /[\s,;]+/;

export function parseArticle(sku: string | null | undefined): { prefix: string; digits: string } | null {
  const match = SERIES_RE.exec((sku ?? '').trim());
  if (!match) return null;
  return { prefix: match[1] ?? '', digits: match[2] ?? '' };
}

/**
 * Two runs of digits as numbers, without making them numbers: an article is
 * up to 64 characters, and «0000200» must equal «200».
 */
export function compareDigits(a: string, b: string): number {
  const x = a.replace(/^0+(?=\d)/, '');
  const y = b.replace(/^0+(?=\d)/, '');
  if (x.length !== y.length) return x.length < y.length ? -1 : 1;
  return x < y ? -1 : x > y ? 1 : 0;
}

/** The series among the live variants of the live cards, the biggest first. */
export function articleSeries(products: readonly NarrowProduct[]): ArticleSeries[] {
  const groups = new Map<string, { first: string; last: string; firstDigits: string; lastDigits: string; count: number }>();
  for (const product of products) {
    if (product.is_active === false) continue;
    for (const variant of product.variants) {
      if (variant.is_active === false) continue;
      const parsed = parseArticle(variant.sku);
      if (!parsed) continue;
      const sku = (variant.sku ?? '').trim();
      const group = groups.get(parsed.prefix);
      if (!group) {
        groups.set(parsed.prefix, { first: sku, last: sku, firstDigits: parsed.digits, lastDigits: parsed.digits, count: 1 });
        continue;
      }
      group.count += 1;
      if (compareDigits(parsed.digits, group.firstDigits) < 0) {
        group.first = sku;
        group.firstDigits = parsed.digits;
      }
      if (compareDigits(parsed.digits, group.lastDigits) > 0) {
        group.last = sku;
        group.lastDigits = parsed.digits;
      }
    }
  }
  return [...groups.entries()]
    .filter(([, group]) => group.count >= MIN_SERIES)
    .map(([prefix, group]) => ({ prefix, count: group.count, first: group.first, last: group.last }))
    .sort((a, b) => b.count - a.count || a.prefix.localeCompare(b.prefix))
    .slice(0, SERIES_LIMIT);
}

/** The ranges that actually bound something. */
export function activeRanges(narrow: Narrow): ArticleRange[] {
  return narrow.ranges.filter((range) => range.from !== '' || range.to !== '');
}

/** The articles «Точний артикул» names, folded for comparison, each once. */
export function exactArticles(narrow: Narrow): string[] {
  const words = (narrow.exact ?? '').split(EXACT_SPLIT_RE).map(foldArticle).filter((word) => word !== '');
  return [...new Set(words)];
}

function foldArticle(sku: string | null | undefined): string {
  return (sku ?? '').trim().toLowerCase();
}

/** Whether any live variant of a live card carries an article at all — the panel's exact field needs nothing more. */
export function hasArticles(products: readonly NarrowProduct[]): boolean {
  return products.some(
    (product) =>
      product.is_active !== false &&
      product.variants.some((variant) => variant.is_active !== false && foldArticle(variant.sku) !== '')
  );
}

export function isNarrowed(narrow: Narrow): boolean {
  return (
    activeRanges(narrow).length > 0 ||
    exactArticles(narrow).length > 0 ||
    narrow.madeFrom !== '' ||
    narrow.madeTo !== ''
  );
}

/** The device's calendar day of a server timestamp, or `''` when there is none to read. */
export function localDay(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** A day `daysBack` days before `now`, on the device's calendar. */
export function dayBefore(now: Date, daysBack: number): string {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysBack);
  return localDay(date.toISOString());
}

function fitsArticle(sku: string | null | undefined, ranges: readonly ArticleRange[]): boolean {
  if (ranges.length === 0) return true;
  const parsed = parseArticle(sku);
  if (!parsed) return false;
  return ranges.some(
    (range) =>
      range.prefix === parsed.prefix &&
      (range.from === '' || compareDigits(parsed.digits, range.from) >= 0) &&
      (range.to === '' || compareDigits(parsed.digits, range.to) <= 0)
  );
}

function fitsExact(sku: string | null | undefined, exact: readonly string[]): boolean {
  if (exact.length === 0) return true;
  const folded = foldArticle(sku);
  return folded !== '' && exact.includes(folded);
}

function fitsDays(day: string, narrow: Narrow): boolean {
  if (narrow.madeFrom === '' && narrow.madeTo === '') return true;
  // A day nobody told us (an older server sends none for a variant AND the
  // card has none) fits no window: better a missing tag than a wrong hundred.
  if (day === '') return false;
  return (narrow.madeFrom === '' || day >= narrow.madeFrom) && (narrow.madeTo === '' || day <= narrow.madeTo);
}

/**
 * The live variants of a card that the «Відбір» keeps. A variant's own day
 * wins over the card's: a size added to last year's card is new goods.
 */
export function fittingVariants<V extends NarrowVariant>(product: NarrowProduct<V>, narrow: Narrow): V[] {
  const ranges = activeRanges(narrow);
  const exact = exactArticles(narrow);
  return product.variants.filter(
    (variant) =>
      variant.is_active !== false &&
      fitsArticle(variant.sku, ranges) &&
      fitsExact(variant.sku, exact) &&
      fitsDays(localDay(variant.created_at ?? product.created_at), narrow)
  );
}

/** The same narrow with one series' bounds replaced (both empty — the series leaves it). */
export function withRange(narrow: Narrow, next: ArticleRange): Narrow {
  const rest = narrow.ranges.filter((range) => range.prefix !== next.prefix);
  const from = onlyDigits(next.from);
  const to = onlyDigits(next.to);
  return { ...narrow, ranges: from === '' && to === '' ? rest : [...rest, { prefix: next.prefix, from, to }] };
}

export function onlyDigits(text: string): string {
  return text.replace(/\D+/g, '').slice(0, MAX_DIGITS);
}

// ---- the address ----
//
// `art=<from>-<to>:<prefix>` once per series (the numbers first, so the prefix
// may be any text at all), `made=<from>..<to>`, `sku=<the exact field as
// typed>` — as typed, so a comma or a space being typed between two articles
// survives the round trip through the address. Defaults are left out, so the
// plain `/admin/products` stays plain.

const ART = 'art';
const MADE = 'made';
const EXACT = 'sku';
const ART_RE = /^(\d*)-(\d*):(.*)$/s;
const MADE_RE = /^(\d{4}-\d{2}-\d{2})?\.\.(\d{4}-\d{2}-\d{2})?$/;

export function readNarrow(sp: URLSearchParams): Narrow {
  let narrow: Narrow = NO_NARROW;
  for (const raw of sp.getAll(ART)) {
    const match = ART_RE.exec(raw);
    if (!match) continue;
    const [, from = '', to = '', prefix = ''] = match;
    if (from.length > MAX_DIGITS || to.length > MAX_DIGITS || prefix.length > MAX_PREFIX || /\d/.test(prefix)) continue;
    narrow = withRange(narrow, { prefix, from, to });
  }
  const made = MADE_RE.exec(sp.get(MADE) ?? '');
  if (made) narrow = { ...narrow, madeFrom: made[1] ?? '', madeTo: made[2] ?? '' };
  const exact = sp.get(EXACT);
  if (exact !== null && exact.trim() !== '') narrow = { ...narrow, exact: exact.slice(0, MAX_EXACT) };
  return narrow;
}

/** The same params with the «Відбір» written in — every other key left as it is. */
export function writeNarrow(prev: URLSearchParams, narrow: Narrow): URLSearchParams {
  const out = new URLSearchParams(prev);
  out.delete(ART);
  out.delete(MADE);
  out.delete(EXACT);
  for (const range of activeRanges(narrow)) out.append(ART, `${range.from}-${range.to}:${range.prefix}`);
  const from = DAY_RE.test(narrow.madeFrom) ? narrow.madeFrom : '';
  const to = DAY_RE.test(narrow.madeTo) ? narrow.madeTo : '';
  if (from !== '' || to !== '') out.set(MADE, `${from}..${to}`);
  const exact = (narrow.exact ?? '').slice(0, MAX_EXACT);
  if (exact.trim() !== '') out.set(EXACT, exact);
  return out;
}
