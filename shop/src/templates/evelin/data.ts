// What the «Evelin» pages read besides their own data (track ПШ3): the home
// page's shelves and the goods of the product's first category for «Схожі
// речі» — the storefront API's public reads. Whether a broadcast is on is the
// frame's own read, before every page (`template.ts`, `api.liveNow`).

import type { StorefrontApi } from '../../api.js';
import type { Shop, ShopPage, ShopProduct } from '../../types.js';

/** The first page of the product's first category, or null when it has none. */
export function similarOf(api: StorefrontApi, shop: Shop, product: ShopProduct): Promise<ShopPage | null> {
  const tag = product.tag_ids.find((id) => shop.categories.some((c) => c.id === id));
  return tag ? api.catalog(shop.code, { tag }) : Promise.resolve(null);
}

/**
 * A home-page shelf (ПШ4-А): goods in stock the owner ticked «Рекомендуємо» or
 * «Хіт», or marked down — null unless the API says it understood the ask
 * (`applied`), so an older API that ignores the filter never fills a shelf
 * with the whole catalogue. Sold-out goods stay off a shelf: one of «немає»
 * cards is not something to recommend.
 */
export async function shelfOf(
  api: StorefrontApi,
  code: string,
  ask: { label: 'recommended' | 'hit' } | { sale: true }
): Promise<ShopPage | null> {
  // Every view of the home page reads its three shelves: kept as long as the page may be (`catalogKept`).
  const page = await api.catalogKept(code, { ...ask, sort: 'new', available: true });
  if (!page?.applied?.available) return null;
  if ('label' in ask && page.applied.label !== ask.label) return null;
  if ('sale' in ask && !page.applied.sale) return null;
  return page;
}
