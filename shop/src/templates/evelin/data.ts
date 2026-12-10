// What the «Evelin» pages read besides their own data (track ПШ3): the
// broadcast's «on air» for the home page, and the goods of the product's first
// category for «Схожі речі». Both are the storefront API's public reads.

import type { StorefrontApi } from '../../api.js';
import type { LiveVerifyInfo, Shop, ShopPage, ShopProduct } from '../../types.js';

/** Whether the shop is on air now; null for a shop without the broadcast. */
export function liveSafe(api: StorefrontApi, code: string): Promise<LiveVerifyInfo | null> {
  return api.liveVerifyInfo(code);
}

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
  const page = await api.catalog(code, { ...ask, sort: 'new', available: true });
  if (!page?.applied?.available) return null;
  if ('label' in ask && page.applied.label !== ask.label) return null;
  if ('sale' in ask && !page.applied.sale) return null;
  return page;
}
