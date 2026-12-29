// What the «Evelin» pages read besides their own data (track ПШ3): the home
// page's shelves and the goods of «Схожі речі» — the storefront API's public
// reads. Whether a broadcast is on is the
// frame's own read, before every page (`template.ts`, `api.liveNow`).

import type { StorefrontApi } from '../../api.js';
import type { Shop, ShopPage, ShopProduct } from '../../types.js';
import { MAX_VALUES, type CatalogRequest } from '../../catalogQuery.js';
import { leadTag } from './categories.js';
import { sizeValues } from './choice.js';

/**
 * Goods of the same kind in stock, the ones that have a size of this product
 * first — a sold-out size counts too: whoever wears it needs something else.
 * Fewer than four of those, and the kind's other goods follow.
 */
export async function similarOf(api: StorefrontApi, shop: Shop, product: ShopProduct): Promise<ShopPage | null> {
  const { tag } = leadTag(shop, product);
  if (!tag) return null;
  const size = [...new Set(product.variants.flatMap(sizeValues))].sort().slice(0, MAX_VALUES);
  const ask: CatalogRequest = { tag: [tag.id], sort: 'new', available: true };
  const [all, matched] = await Promise.all([
    api.catalogKept(shop.code, ask),
    size.length ? api.catalogKept(shop.code, { ...ask, size }) : null,
  ]);
  if (!all?.applied?.available) return null;

  const picks = new Map<number, ShopProduct>();
  function add(items: ShopProduct[]) {
    for (const item of items) {
      if (picks.size === 8) break;
      if (item.available && item.id !== product.id && !picks.has(item.id)) picks.set(item.id, item);
    }
  }
  // An API that did not read the size would call the whole kind «fitting».
  if (matched?.applied?.size?.length) add(matched.products);
  if (picks.size < 4) add(all.products);
  return { ...all, products: [...picks.values()] };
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
