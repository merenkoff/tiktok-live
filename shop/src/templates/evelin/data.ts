// What the «Evelin» pages read besides their own data (track ПШ3): the home
// page's shelves and related goods for «Схожі
// речі» — the storefront API's public reads. Whether a broadcast is on is the
// frame's own read, before every page (`template.ts`, `api.liveNow`).

import type { StorefrontApi } from '../../api.js';
import type { Shop, ShopPage, ShopProduct } from '../../types.js';
import { AGE_FOLDER, children, leadTag } from './categories.js';

export async function similarOf(api: StorefrontApi, shop: Shop, product: ShopProduct): Promise<ShopPage | null> {
  const { tag, type } = leadTag(shop, product);
  if (!tag) return null;
  const ages = type ? children(shop, AGE_FOLDER).filter((c) => product.tag_ids.includes(c.id)).map((c) => c.id) : [];
  const read = (ids: number[]) => api.catalogKept(shop.code, { tag: ids, sort: 'new', available: true });
  const [all, matched] = await Promise.all([read([tag.id]), ages.length ? read([tag.id, ...ages]) : null]);
  if (!all?.applied?.available || (ages.length && !matched?.applied?.available)) return null;

  const picks = new Map<number, ShopProduct>();
  function add(items: ShopProduct[]) {
    for (const item of items) {
      if (picks.size === 8) break;
      if (item.available && item.id !== product.id && !picks.has(item.id)) picks.set(item.id, item);
    }
  }
  if (matched) add(matched.products);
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
