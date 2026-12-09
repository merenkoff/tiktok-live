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
