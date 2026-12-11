// The catalogue a storefront page asks the API for (track ПШ, ПШ4-А): the
// order, sizes, price, extra categories, the owner's ticks and markdowns,
// read from the page's own address and checked before they go on — a value
// that is not one of ours is dropped, never sent. Pure: no request, no API.
//
// Only a template that asks for it (`StoreTemplate.catalog`) reads these: the
// base template sends what it always sent, so other stores' pages and their
// snapshots stay byte for byte as they were.

export const CATALOG_SORTS = ['new', 'price_asc', 'price_desc'] as const;
export type CatalogSort = (typeof CATALOG_SORTS)[number];

export const SHOP_LABELS = ['new', 'hit', 'recommended'] as const;
export type ShopLabel = (typeof SHOP_LABELS)[number];

/** What a page asks of the catalogue. Absent = not asked. */
export interface CatalogRequest {
  tag?: number | number[];
  q?: string;
  page?: number;
  sort?: CatalogSort;
  size?: string[];
  price_min?: number;
  price_max?: number;
  label?: ShopLabel;
  sale?: boolean;
  available?: boolean;
}

/** The filters a buyer chose on a list page (not the category in its path, not the page). */
export interface ListFilters {
  sort: CatalogSort;
  size: string[];
  price_min?: number;
  price_max?: number;
  tag: number[];
  /** One of the owner's ticks — a home-page shelf's «Усі» opens the list of it. */
  label?: ShopLabel;
  /** Only goods with a markdown. */
  sale: boolean;
  available: boolean;
}

/** How many values of one kind the API takes (it refuses more with a 400). */
export const MAX_VALUES = 20;
const MAX_PRICE = 1_000_000;

function values(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : raw === undefined || raw === null ? [] : [raw];
  return list.filter((v): v is string => typeof v === 'string').map((v) => v.trim()).filter(Boolean);
}

function whole(raw: unknown): number | undefined {
  const [v] = values(raw).slice(-1);
  if (v === undefined || !/^\d{1,7}$/.test(v)) return undefined;
  const n = Number(v);
  return n <= MAX_PRICE ? n : undefined;
}

/**
 * A list page's filters from its address. `defaultSort` is the template's order
 * when the address names none; anything unreadable is left out.
 */
export function readListFilters(query: Record<string, unknown>, defaultSort: CatalogSort): ListFilters {
  const [sortRaw] = values(query.sort).slice(-1);
  const sort = (CATALOG_SORTS as readonly string[]).includes(sortRaw ?? '') ? (sortRaw as CatalogSort) : defaultSort;
  const size = [...new Set(values(query.size).filter((s) => s.length <= 30))].slice(0, MAX_VALUES);
  const tag = [
    ...new Set(
      values(query.tag)
        .filter((t) => /^\d{1,9}$/.test(t))
        .map(Number)
        .filter((n) => n > 0)
    ),
  ].slice(0, MAX_VALUES);
  let priceMin = whole(query.price_min);
  let priceMax = whole(query.price_max);
  if (priceMin !== undefined && priceMax !== undefined && priceMin > priceMax) [priceMin, priceMax] = [priceMax, priceMin];
  const [availableRaw] = values(query.available).slice(-1);
  const [labelRaw] = values(query.label).slice(-1);
  const [saleRaw] = values(query.sale).slice(-1);
  return {
    sort,
    size,
    ...(priceMin !== undefined ? { price_min: priceMin } : {}),
    ...(priceMax !== undefined ? { price_max: priceMax } : {}),
    tag,
    ...((SHOP_LABELS as readonly string[]).includes(labelRaw ?? '') ? { label: labelRaw as ShopLabel } : {}),
    sale: saleRaw === '1',
    available: availableRaw === '1',
  };
}

/**
 * The filters as the API understood them (`applied`), where it tidies what it
 * reads: a size «M» is its «m», «98/104» its «98-104» — the values its facets
 * use, so the chosen chip is ticked and the next «Показати» keeps it. The
 * categories stay the page's own (the API's list also has the one in the path).
 */
export function withApplied(f: ListFilters, applied: { size: string[] } | undefined): ListFilters {
  return applied ? { ...f, size: [...applied.size] } : f;
}

/** Whether a buyer narrowed or reordered the list — such a page is not one to index. */
export function isFiltered(f: ListFilters, defaultSort: CatalogSort): boolean {
  return (
    f.sort !== defaultSort ||
    f.size.length > 0 ||
    f.price_min !== undefined ||
    f.price_max !== undefined ||
    f.tag.length > 0 ||
    f.label !== undefined ||
    f.sale ||
    f.available
  );
}

/** How many filters are on — what «Фільтри (N)» says. The order is not one of them. */
export function filterCount(f: ListFilters): number {
  return (
    f.size.length +
    f.tag.length +
    (f.price_min !== undefined || f.price_max !== undefined ? 1 : 0) +
    (f.label ? 1 : 0) +
    (f.sale ? 1 : 0) +
    (f.available ? 1 : 0)
  );
}

/**
 * The filters as an address's query, in a fixed order — for the pager's links,
 * so «Наступна» keeps what the buyer chose. The template's own order is left
 * out, so an unfiltered page's links stay as they were.
 */
export function listParams(f: ListFilters, defaultSort: CatalogSort): URLSearchParams {
  const out = new URLSearchParams();
  if (f.sort !== defaultSort) out.set('sort', f.sort);
  for (const s of f.size) out.append('size', s);
  if (f.price_min !== undefined) out.set('price_min', String(f.price_min));
  if (f.price_max !== undefined) out.set('price_max', String(f.price_max));
  for (const t of f.tag) out.append('tag', String(t));
  if (f.label) out.set('label', f.label);
  if (f.sale) out.set('sale', '1');
  if (f.available) out.set('available', '1');
  return out;
}

/** The API's query for a catalogue request, repeated keys repeated. */
export function catalogParams(req: CatalogRequest): URLSearchParams {
  const params = new URLSearchParams();
  const tags = req.tag === undefined ? [] : Array.isArray(req.tag) ? req.tag : [req.tag];
  for (const t of tags) if (t) params.append('tag', String(t));
  if (req.q) params.set('q', req.q);
  if (req.page && req.page > 1) params.set('page', String(req.page));
  if (req.sort) params.set('sort', req.sort);
  for (const s of req.size ?? []) params.append('size', s);
  if (req.price_min !== undefined) params.set('price_min', String(req.price_min));
  if (req.price_max !== undefined) params.set('price_max', String(req.price_max));
  if (req.label) params.set('label', req.label);
  if (req.sale) params.set('sale', '1');
  if (req.available) params.set('available', '1');
  return params;
}
