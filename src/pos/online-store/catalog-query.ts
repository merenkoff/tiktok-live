// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/online-store/catalog-query.ts
//
// What a storefront asks of the catalogue beyond words and one category: an
// order, the sizes a child needs in stock, a price, several categories at once,
// the owner's ticks («Новинка», «Хіт», «Рекомендуємо») and markdowns — plus,
// for the filters a page draws, what each of them would still find (facets).
//
// Pure: the store's visible goods come in already read (one SQL in
// storefront.service.ts), and this module filters, orders, counts and cuts a
// page in memory — a clothing shop's catalogue is hundreds of variants, not
// millions. A request with none of the new parameters gets the answer it got
// before this module existed: the same goods in the same order (by name).
//
// Sizes go through the till's ladder (verticals/sizeLadder.ts): a size filter
// names a rung in centimetres («74»), and «68-74» or «6–9 міс» are on it; a
// size the ladder does not read («M», a shoe) is its own value, by its label.

import { parseSize, SIZE_LADDER, sizeHint } from '../verticals/sizeLadder.js';

/** The owner's ticks a storefront shows; the café's dish labels never leave. */
export const SHOP_LABELS = ['new', 'hit', 'recommended'] as const;
export type ShopLabel = (typeof SHOP_LABELS)[number];

/** `name` is the order of a request that names none — the catalogue's order before sorting existed. */
export const CATALOG_SORTS = ['name', 'new', 'price_asc', 'price_desc'] as const;
export type CatalogSort = (typeof CATALOG_SORTS)[number];

export const PAGE_SIZE = 48;
/** Above this many visible variants a store's answer carries no facets (the filters still work). */
export const FACET_VARIANT_LIMIT = 20_000;
const MAX_VALUES = 20;
const MAX_PRICE_UAH = 1_000_000;

export class CatalogQueryError extends Error {}

export interface CatalogQuery {
  sort: CatalogSort;
  /** Rungs as centimetres («74») or a size label the ladder does not read, tidied. */
  sizes: string[];
  /** Whole hryvnias. */
  priceMin: number | null;
  priceMax: number | null;
  tags: number[];
  label: ShopLabel | null;
  sale: boolean;
  available: boolean;
  page: number;
}

/** What the server understood — a storefront draws its filters only when it sees this. */
export interface CatalogApplied {
  sort: CatalogSort;
  size: string[];
  price_min: number | null;
  price_max: number | null;
  tag: number[];
  label: ShopLabel | null;
  sale: boolean;
  available: boolean;
}

export interface SizeFacet {
  value: string;
  label: string;
  /** The same size in the other system («6–9 міс» under «74»); null off the ladder. */
  hint: string | null;
  /** Products, not pieces (stock counts never leave — Д17 of track ІМ). */
  count: number;
}

export interface CatalogFacets {
  sizes: SizeFacet[];
  /** Whole hryvnias; null when nothing is left to price. */
  price: { min: number; max: number } | null;
  labels: Record<ShopLabel, number>;
  sale: number;
}

/** One visible variant of the store, as the catalogue query reads it. */
export interface CatalogRow {
  product_id: number;
  created_at: Date | string;
  menu_labels: unknown;
  size: string | null;
  price_cents: number;
  compare_at_cents: number | null;
  free: number;
}

interface Variant {
  /** The sizes it answers to: rungs as cm, else its own tidied label; none without a size. */
  sizes: string[];
  /** Its size as the owner wrote it — what a size off the ladder is shown as. */
  label: string | null;
  price: number;
  /** The price before a markdown, only when it is higher. */
  compareAt: number | null;
  sale: boolean;
  inStock: boolean;
}

interface Item {
  id: number;
  /** Its place in the catalogue's order by name (the order the rows came in). */
  nameRank: number;
  createdAt: number;
  labels: ShopLabel[];
  tags: number[];
  variants: Variant[];
  available: boolean;
}

/**
 * The price a list shows on a card and orders by (ПШ4-А): the cheapest variant
 * that answers the size and price asked, in stock — else, with no such ask, the
 * cheapest in stock, else the cheapest at all. One rule for the card and the
 * order, so «Спочатку дешевші» reads in order and «74, до 400 ₴» never shows
 * a card «від 120 ₴» that is size 68's.
 */
export interface ListPrice {
  cents: number;
  /** The old price of that cheapest variant (all of them at that price agreeing), else null. */
  compare_at_cents: number | null;
  /** Whether the variants the price is taken from cost differently — the card says «від». */
  from: boolean;
}

// ── query ────────────────────────────────────────────────────────────────────

function values(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : raw === undefined || raw === null ? [] : [raw];
  return list.map((v) => (typeof v === 'string' ? v.trim() : String(v))).filter((v) => v !== '');
}

function one(raw: unknown): string | null {
  const list = values(raw);
  return list.length ? list[list.length - 1] : null;
}

function flag(raw: unknown, what: string): boolean {
  const v = one(raw);
  if (v === null || v === '0' || v === 'false') return false;
  if (v === '1' || v === 'true') return true;
  throw new CatalogQueryError(`Некоректне значення «${what}»`);
}

function hryvnias(raw: unknown): number | null {
  const v = one(raw);
  if (v === null) return null;
  const n = Number(v);
  if (!/^\d+$/.test(v) || !Number.isSafeInteger(n) || n > MAX_PRICE_UAH) throw new CatalogQueryError('Некоректна ціна');
  return n;
}

/** `98/104`, `98–104` are one size; case and spaces do not matter. */
function tidySize(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[–—/]/g, '-')
    .replace(/\s*-\s*/g, '-')
    .replace(/\s+/g, ' ');
}

const RUNG_CM = new Set(SIZE_LADDER.map((r) => String(r.cm)));

/** Read a storefront's catalogue request; a value it cannot read is a 400 in words. */
export function parseCatalogQuery(query: Record<string, unknown>): CatalogQuery {
  const sortRaw = one(query.sort);
  if (sortRaw !== null && !(CATALOG_SORTS as readonly string[]).includes(sortRaw)) {
    throw new CatalogQueryError('Некоректне сортування');
  }

  const sizes = values(query.size);
  if (sizes.length > MAX_VALUES || sizes.some((s) => s.length > 30)) throw new CatalogQueryError('Некоректний розмір');

  const tags = values(query.tag).map((t) => {
    const n = Number(t);
    if (!/^\d+$/.test(t) || !Number.isSafeInteger(n) || n <= 0) throw new CatalogQueryError('Некоректна категорія');
    return n;
  });
  if (tags.length > MAX_VALUES) throw new CatalogQueryError('Некоректна категорія');

  const label = one(query.label);
  if (label !== null && !(SHOP_LABELS as readonly string[]).includes(label)) {
    throw new CatalogQueryError('Некоректна позначка');
  }

  let priceMin = hryvnias(query.price_min);
  let priceMax = hryvnias(query.price_max);
  if (priceMin !== null && priceMax !== null && priceMin > priceMax) [priceMin, priceMax] = [priceMax, priceMin];

  let page = 1;
  const pageRaw = one(query.page);
  if (pageRaw !== null) {
    page = Number(pageRaw);
    if (!Number.isInteger(page) || page < 1 || page > 1000) throw new CatalogQueryError('Некоректна сторінка');
  }

  return {
    sort: (sortRaw as CatalogSort | null) ?? 'name',
    sizes: [...new Set(sizes.map((s) => (RUNG_CM.has(s) ? s : tidySize(s))))],
    priceMin,
    priceMax,
    tags: [...new Set(tags)],
    label: label as ShopLabel | null,
    sale: flag(query.sale, 'розпродаж'),
    available: flag(query.available, 'у наявності'),
    page,
  };
}

export function appliedOf(q: CatalogQuery): CatalogApplied {
  return {
    sort: q.sort,
    size: q.sizes,
    price_min: q.priceMin,
    price_max: q.priceMax,
    tag: q.tags,
    label: q.label,
    sale: q.sale,
    available: q.available,
  };
}

// ── sizes on the ladder ──────────────────────────────────────────────────────

/**
 * The sizes a variant's label answers to: the ladder's rungs it covers
 * («68-74» → 68 and 74, «6–9 міс» → 74), a height between two rungs taking
 * the next one up («100» → 104 — it fits a child up to about 100 cm); a label
 * off the ladder is its own value; no label, no size.
 */
export function sizeValues(label: string | null): string[] {
  if (!label || !label.trim()) return [];
  const parsed = parseSize(label);
  if (!parsed) return [tidySize(label)];
  const covered = SIZE_LADDER.filter((r) => r.cm >= parsed.low && r.cm <= parsed.high).map((r) => String(r.cm));
  if (covered.length) return covered;
  const up = SIZE_LADDER.find((r) => r.cm >= parsed.high);
  return up ? [String(up.cm)] : [tidySize(label)];
}

// ── goods ────────────────────────────────────────────────────────────────────

/** The owner's site ticks of a card, in their fixed order; anything else is dropped. */
export function shopLabelsOf(raw: unknown): ShopLabel[] {
  if (!Array.isArray(raw)) return [];
  return SHOP_LABELS.filter((code) => raw.includes(code));
}

/** The store's visible goods as items, in the order the rows came in (by name). */
export function itemsOf(rows: readonly CatalogRow[], tagsByProduct: Map<number, number[]>): Item[] {
  const byId = new Map<number, Item>();
  const out: Item[] = [];
  for (const row of rows) {
    let item = byId.get(row.product_id);
    if (!item) {
      item = {
        id: row.product_id,
        nameRank: out.length,
        createdAt: new Date(row.created_at).getTime(),
        labels: shopLabelsOf(row.menu_labels),
        tags: tagsByProduct.get(row.product_id) ?? [],
        variants: [],
        available: false,
      };
      byId.set(row.product_id, item);
      out.push(item);
    }
    const inStock = row.free > 0;
    item.variants.push({
      sizes: sizeValues(row.size),
      label: row.size?.trim() || null,
      price: row.price_cents,
      compareAt: row.compare_at_cents !== null && row.compare_at_cents > row.price_cents ? row.compare_at_cents : null,
      sale: row.compare_at_cents !== null && row.compare_at_cents > row.price_cents,
      inStock,
    });
    item.available ||= inStock;
  }
  return out;
}

// ── filters ──────────────────────────────────────────────────────────────────

/** A store's categories by id: the folder each sits under at the top, and everything under each. */
export interface TagTree {
  rootOf: Map<number, number>;
  subtreeOf: Map<number, Set<number>>;
}

export function tagTree(tags: ReadonlyArray<{ id: number; parent_id: number | null }>): TagTree {
  const parent = new Map(tags.map((t) => [t.id, t.parent_id]));
  const children = new Map<number, number[]>();
  for (const t of tags) {
    if (t.parent_id !== null) children.set(t.parent_id, [...(children.get(t.parent_id) ?? []), t.id]);
  }
  const rootOf = new Map<number, number>();
  const subtreeOf = new Map<number, Set<number>>();
  for (const t of tags) {
    let root = t.id;
    const seen = new Set<number>([root]);
    for (let up = parent.get(root); up !== null && up !== undefined && !seen.has(up); up = parent.get(root)) {
      root = up;
      seen.add(up);
    }
    rootOf.set(t.id, root);
    const all = new Set<number>();
    const stack = [t.id];
    while (stack.length) {
      const id = stack.pop()!;
      if (all.has(id)) continue;
      all.add(id);
      stack.push(...(children.get(id) ?? []));
    }
    subtreeOf.set(t.id, all);
  }
  return { rootOf, subtreeOf };
}

type Dimension = 'size' | 'price' | 'label' | 'sale';

/**
 * The variants in stock that answer the query's size and price (but `skip`);
 * null when the query asks neither — then any variant will do.
 */
function fitting(item: Item, q: CatalogQuery, skip?: Dimension): Variant[] | null {
  const wanted = skip === 'size' ? [] : q.sizes;
  const low = skip === 'price' ? null : q.priceMin === null ? null : q.priceMin * 100;
  const high = skip === 'price' ? null : q.priceMax === null ? null : q.priceMax * 100;
  if (!wanted.length && low === null && high === null) return null;
  return item.variants.filter(
    (v) =>
      v.inStock &&
      (!wanted.length || v.sizes.some((s) => wanted.includes(s))) &&
      (low === null || v.price >= low) &&
      (high === null || v.price <= high)
  );
}

/**
 * Whether an item passes every filter of the query but `skip` — the one a
 * facet counts for, so a chosen size never hides the other sizes.
 */
function passes(item: Item, q: CatalogQuery, groups: Array<Set<number>>, skip?: Dimension): boolean {
  if (q.available && !item.available) return false;
  for (const group of groups) {
    if (!item.tags.some((t) => group.has(t))) return false;
  }
  if (skip !== 'label' && q.label && !item.labels.includes(q.label)) return false;
  if (skip !== 'sale' && q.sale && !item.variants.some((v) => v.sale)) return false;
  // One variant in stock must answer the size and the price together.
  const fits = fitting(item, q, skip);
  return fits === null || fits.length > 0;
}

/** The variants an item's list price is read from (see `ListPrice`). */
function priced(item: Item, q: CatalogQuery, skip?: Dimension): Variant[] {
  const fits = fitting(item, q, skip);
  if (fits?.length) return fits;
  return item.available ? item.variants.filter((v) => v.inStock) : item.variants;
}

/** What a card of this item shows under this query, and what the list orders it by. */
function listPriceOf(item: Item, q: CatalogQuery, skip?: Dimension): ListPrice {
  const pool = priced(item, q, skip);
  const cents = Math.min(...pool.map((v) => v.price));
  const cheapest = pool.filter((v) => v.price === cents);
  const old = cheapest[0]?.compareAt ?? null;
  return {
    cents,
    compare_at_cents: old !== null && cheapest.every((v) => v.compareAt === old) ? old : null,
    from: new Set(pool.map((v) => v.price)).size > 1,
  };
}

/**
 * The categories a query names, one group per top folder: within a folder any
 * of them («літо» or «весна-осінь»), across folders all («і 1 рік»). A
 * category the store does not have finds nothing, as it always did.
 */
function tagGroups(q: CatalogQuery, tree: TagTree): Array<Set<number>> {
  const byRoot = new Map<number, Set<number>>();
  for (const tag of q.tags) {
    const root = tree.rootOf.get(tag);
    if (root === undefined) return [new Set()];
    const group = byRoot.get(root) ?? new Set<number>();
    for (const id of tree.subtreeOf.get(tag) ?? []) group.add(id);
    byRoot.set(root, group);
  }
  return [...byRoot.values()];
}

// ── order ────────────────────────────────────────────────────────────────────

function compare(sort: CatalogSort, price: (item: Item) => number): (a: Item, b: Item) => number {
  if (sort === 'name') return (a, b) => a.nameRank - b.nameRank;
  const stock = (a: Item, b: Item) => Number(b.available) - Number(a.available);
  if (sort === 'new') return (a, b) => stock(a, b) || b.createdAt - a.createdAt || b.id - a.id;
  const sign = sort === 'price_asc' ? 1 : -1;
  return (a, b) => stock(a, b) || sign * (price(a) - price(b)) || a.nameRank - b.nameRank;
}

// ── facets ───────────────────────────────────────────────────────────────────

const LABEL_ORDER = new Intl.Collator('uk', { numeric: true, sensitivity: 'base' });

function facetsOf(items: readonly Item[], q: CatalogQuery, groups: Array<Set<number>>): CatalogFacets {
  const sizeCounts = new Map<string, number>();
  const shownAs = new Map<string, string>();
  const labels: Record<ShopLabel, number> = { new: 0, hit: 0, recommended: 0 };
  let sale = 0;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const item of items) {
    if (passes(item, q, groups, 'size')) {
      const found = new Set<string>();
      for (const v of item.variants) {
        if (!v.inStock) continue;
        for (const size of v.sizes) {
          found.add(size);
          if (!RUNG_CM.has(size) && v.label && !shownAs.has(size)) shownAs.set(size, v.label);
        }
      }
      for (const size of found) sizeCounts.set(size, (sizeCounts.get(size) ?? 0) + 1);
    }
    if (passes(item, q, groups, 'price')) {
      // What its card would say with the price filter off — the chosen sizes still count.
      const { cents } = listPriceOf(item, q, 'price');
      min = Math.min(min, cents);
      max = Math.max(max, cents);
    }
    if (passes(item, q, groups, 'label')) for (const l of item.labels) labels[l] += 1;
    if (passes(item, q, groups, 'sale') && item.variants.some((v) => v.sale)) sale += 1;
  }
  // A size a buyer chose stays in the list even when nothing is left in it.
  for (const s of q.sizes) if (!sizeCounts.has(s)) sizeCounts.set(s, 0);
  const sizes = [...sizeCounts.entries()]
    .map(([value, count]) => ({ value, count, rung: RUNG_CM.has(value) }))
    .sort((a, b) =>
      a.rung && b.rung ? Number(a.value) - Number(b.value) : a.rung !== b.rung ? (a.rung ? -1 : 1) : LABEL_ORDER.compare(a.value, b.value)
    )
    .map(({ value, count, rung }) => ({ value, label: shownAs.get(value) ?? value, hint: rung ? sizeHint(value) : null, count }));
  return {
    sizes,
    price: Number.isFinite(min) ? { min: Math.floor(min / 100), max: Math.ceil(max / 100) } : null,
    labels,
    sale,
  };
}

// ── the page ─────────────────────────────────────────────────────────────────

export interface CatalogPick {
  /** The page's products, in order. */
  ids: number[];
  /** Each page product's list price, by id. */
  prices: Map<number, ListPrice>;
  total: number;
  pages: number;
  facets: CatalogFacets | null;
}

/** Filter, order, count and cut one page of a store's goods. */
export function pickCatalogPage(
  items: readonly Item[],
  q: CatalogQuery,
  tree: TagTree,
  opts: { variantCount: number }
): CatalogPick {
  const groups = tagGroups(q, tree);
  const prices = new Map<number, ListPrice>();
  const priceOf = (item: Item) => {
    let price = prices.get(item.id);
    if (!price) prices.set(item.id, (price = listPriceOf(item, q)));
    return price;
  };
  const found = items.filter((item) => passes(item, q, groups)).sort(compare(q.sort, (item) => priceOf(item).cents));
  const start = (q.page - 1) * PAGE_SIZE;
  const shown = found.slice(start, start + PAGE_SIZE);
  return {
    ids: shown.map((item) => item.id),
    prices: new Map(shown.map((item) => [item.id, priceOf(item)])),
    total: found.length,
    pages: Math.max(1, Math.ceil(found.length / PAGE_SIZE)),
    facets: opts.variantCount > FACET_VARIANT_LIMIT ? null : facetsOf(items, q, groups),
  };
}
