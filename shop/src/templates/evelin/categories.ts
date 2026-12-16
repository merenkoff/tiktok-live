import type { Shop, ShopCategory, ShopProduct } from '../../types.js';

/** The folders the home page lays out as tiles, by their name in the till (a client's taxonomy, kept here). */
export const TYPE_FOLDER = 'Тип';
export const AGE_FOLDER = 'Вік';
export const SIZE_FOLDER = 'Розмір';

export function children(shop: Shop, name: string): ShopCategory[] {
  const parent = shop.categories.find((c) => c.parent_id == null && c.name.trim().toLowerCase() === name.toLowerCase());
  return parent ? shop.categories.filter((c) => c.parent_id === parent.id) : [];
}

export function leadTag(shop: Shop, product: ShopProduct) {
  const types = children(shop, TYPE_FOLDER);
  const tags = product.tag_ids.map((id) => shop.categories.find((c) => c.id === id));
  const type = tags.find((tag) => tag && types.includes(tag));
  return { tag: type ?? tags.find(Boolean), type };
}
