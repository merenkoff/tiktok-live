// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/online-store/storefront.service.ts — what a buyer's browser reads
// (track ІМ, phase ІМ2).
//
// A PROJECTION, the QR menu's rule (POS_QR_MENU.md): the till's catalogue
// carries the stock figure, cost, barcodes and articles, and none of that is a
// buyer's business. Every field that leaves is named in `PublicShopProduct`;
// `pos.online-store.test.ts` pins the exact key set. Stock leaves as one bit
// per size — «є / немає» (Д17) — computed as the shelf less what parked carts
// and live orders hold.
//
// What v1 sells (§11 «Межі v1»): simple products counted in pieces, priced
// per piece, with no required question — every card a clothing shop has. A
// bouquet, a weighed product, a dish with a required answer, excise goods (a
// stamp is scanned at the till) and a one-off showcase card are not offered:
// the order's reserve is then exactly its lines.

import { GALLERY_SQL, visibleImages, type ProductImage } from '../product-images.js';
import { pool } from '../../db.js';
import { logger } from '../../logger.js';
import { escapeLike, foldSeparators, searchTokens } from '../searchTokens.js';
import { imageSetOf, thumbUrlOf, type ImageSet } from '../uploads.service.js';
import { sortVariantRuns } from '../verticals/variantOrder.js';
import { sizeHint } from '../verticals/sizeLadder.js';
import { getStoreProfile, safeImageUrl } from '../public-menu/menu.service.js';
import { primaryDomainOf } from '../store-domains.service.js';
import { publicStorefront } from './storefront-content.js';
import type { AcquiringProviderId } from '../acquiring/types.js';
import { CARD_HOLD_MINUTES } from './orders.service.js';
import type { ShopStore } from './settings.service.js';
import { FREE_QTY_SQL, SHOP_NAME_SQL, SHOP_VISIBLE_SQL } from './sql.js';
import {
  appliedOf,
  CatalogQueryError,
  itemsOf,
  parseCatalogQuery,
  pickCatalogPage,
  shopLabelsOf,
  tagTree,
  type CatalogApplied,
  type CatalogFacets,
  type CatalogRow,
  type ListPrice,
  type ShopLabel,
} from './catalog-query.js';

export { FREE_QTY_SQL, SHOP_VISIBLE_SQL };

const DESCRIPTION_MAX = 2000;

export interface PublicShopVariant {
  id: number;
  label: string;
  color: string | null;
  size: string | null;
  /**
   * The other name of a child's size from the till's ladder — «12–18 міс»
   * under 86, «≈ 104 см» under «3–4 роки»; null for anything not on it.
   */
  size_hint: string | null;
  price_cents: number;
  /** The price before a markdown — only when it is higher. */
  compare_at_cents: number | null;
  available: boolean;
  /**
   * The shop's own article, which a buyer names to the shop. Only in a product's
   * own answer: a list, like the barcode and the stock, never carries it.
   */
  sku?: string | null;
}

export interface PublicShopProduct {
  id: number;
  /** The website's own name of the goods (migration 153), else the till's. */
  name: string;
  description: string | null;
  image_url: string | null;
  thumb_url: string | null;
  /**
   * The photo with its size and the smaller copies a page picks from
   * (ПШ1-В); null when the server does not know it — the page then loads
   * `image_url`, as before.
   */
  image: ImageSet | null;
  /** Detail only. Lists keep the cover projection. */
  images?: Array<ProductImage & { thumb_url: string | null; image: ImageSet | null }>;
  /** The owner's site ticks — «Новинка», «Хіт», «Рекомендуємо» (ПШ4-А); never a café's dish labels. */
  labels: ShopLabel[];
  tag_ids: number[];
  price_from_cents: number;
  available: boolean;
  variants: PublicShopVariant[];
  /**
   * In a catalogue answer only (ПШ4-А): the price the list shows on the card and
   * orders by — the cheapest variant in stock that answers the size and price
   * asked (catalog-query.ts `ListPrice`). Absent from a product's own answer.
   */
  list_price?: ListPrice;
}

export interface PublicShopCategory {
  id: number;
  parent_id: number | null;
  name: string;
}

export interface PublicShop {
  code: string;
  name: string;
  currency: 'UAH';
  logo_url: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  instagram: string | null;
  facebook: string | null;
  tiktok: string | null;
  /** The store's Telegram and Viber (track ПШ), addresses the profile built itself — the storefront links them as they are. */
  telegram: string | null;
  viber: string | null;
  storefront?: ReturnType<typeof publicStorefront>;
  texts: ShopStore['settings']['texts'];
  delivery_methods: ShopStore['settings']['delivery_methods'];
  payment_methods: ShopStore['settings']['payment_methods'];
  /** Hours an unpaid order holds its goods — said to the buyer before ordering. */
  hold_hours: number;
  /**
   * With card payment offered (ОП4-А): may the storefront say the state child
   * payment cards are accepted, and the old «пакунок малюка» ones? null when
   * card payment is not offered. Read by a `shop/` older than ОП5; the newer one
   * reads `card` — drop this once no such `shop/` runs.
   */
  card_programs: { child_cards: boolean; old_packet: boolean } | null;
  /**
   * Card payment as offered to THIS request (ОП5-А), or null: whose page it is
   * paid on, whether nothing is really charged there, for how many minutes an
   * unpaid order holds its goods, and the two switches above. `testing` is what
   * the «Тестова оплата» strip goes by — a kept test link says nothing once the
   * owner has put the real keys in.
   */
  card: {
    provider: AcquiringProviderId;
    testing: boolean;
    hold_minutes: number;
    child_cards: boolean;
    old_packet: boolean;
  } | null;
  /** Who sells (migration 158), or null while the owner has not said. */
  seller: { name: string; tax_id: string | null; address: string | null } | null;
  /** The public offer's text, or null — then the storefront has no such page. */
  offer: string | null;
  categories: PublicShopCategory[];
  /**
   * The store's primary domain (ІМ6), or null. While there is one, the
   * storefront sends the shared address and the store's other domains there.
   */
  domain: string | null;
}

export interface PublicShopPage {
  products: PublicShopProduct[];
  page: number;
  pages: number;
  total: number;
  /** What the server understood of the request (ПШ4-А) — a storefront draws its filters only when it sees it. */
  applied: CatalogApplied;
  /** What each filter would still find; null for a store too large to count it on every request. */
  facets: CatalogFacets | null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function attribute(attrs: unknown, key: string): string | null {
  if (!attrs || typeof attrs !== 'object' || Array.isArray(attrs)) return null;
  return text((attrs as Record<string, unknown>)[key]);
}

const TAG_NAME_ORDER = new Intl.Collator('uk', { numeric: true, sensitivity: 'base' });

/** The categories that lead somewhere: a tag with a visible product in it or under it. */
async function visibleCategories(storeId: number): Promise<PublicShopCategory[]> {
  const tags = await pool.query(
    `SELECT t.id, t.parent_id, t.name, t.sort_order,
            EXISTS (
              SELECT 1 FROM pos_product_tags pt
              JOIN pos_products p ON p.id = pt.product_id
              JOIN pos_variants v ON v.product_id = p.id
              WHERE pt.tag_id = t.id AND p.store_id = $1 AND ${SHOP_VISIBLE_SQL}
            ) AS has_own
     FROM pos_tags t
     WHERE t.store_id = $1
     ORDER BY t.sort_order, t.name, t.id`,
    [storeId]
  );
  const parentOf = new Map<number, number | null>();
  for (const row of tags.rows) {
    parentOf.set(Number(row.id), row.parent_id == null ? null : Number(row.parent_id));
  }
  const keep = new Set<number>();
  for (const row of tags.rows) {
    if (!row.has_own) continue;
    // The tag and every folder above it: a buyer reaches it through them.
    let id: number | null = Number(row.id);
    const seen = new Set<number>();
    while (id != null && !seen.has(id)) {
      seen.add(id);
      keep.add(id);
      id = parentOf.get(id) ?? null;
    }
  }
  // Sizes and ages are tags named by numbers: «50, 56 … 104, 110», never the
  // text order «104, 110 … 50, 56». The till's own tag tree keeps its order.
  return [...tags.rows]
    .sort(
      (a, b) =>
        Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) ||
        TAG_NAME_ORDER.compare(String(a.name), String(b.name)) ||
        Number(a.id) - Number(b.id)
    )
    .filter((row) => keep.has(Number(row.id)))
    .map((row) => ({
      id: Number(row.id),
      parent_id: row.parent_id == null || !keep.has(Number(row.parent_id)) ? null : Number(row.parent_id),
      name: String(row.name),
    }));
}

export async function shopInfo(store: ShopStore): Promise<PublicShop> {
  const [profile, categories, domain] = await Promise.all([
    getStoreProfile(store.id),
    visibleCategories(store.id),
    primaryDomainOf(store.id),
  ]);
  return {
    code: store.code,
    name: store.settings.title ?? store.name,
    currency: 'UAH',
    logo_url: safeImageUrl(profile.logo_url),
    phone: profile.phone,
    email: profile.email,
    address: profile.address,
    instagram: profile.instagram,
    facebook: profile.facebook,
    tiktok: profile.tiktok,
    telegram: profile.telegram,
    viber: profile.viber,
    storefront: publicStorefront(store.storefront, profile.tiktok, store.timezone),
    texts: store.settings.texts,
    delivery_methods: store.settings.delivery_methods,
    payment_methods: store.settings.payment_methods,
    hold_hours: Math.round(store.settings.hold_minutes / 60),
    card_programs: store.card ? { child_cards: store.card.child_cards, old_packet: store.card.old_packet } : null,
    card: store.card
      ? {
          provider: store.card.provider,
          testing: store.card.testing,
          hold_minutes: CARD_HOLD_MINUTES,
          child_cards: store.card.child_cards,
          old_packet: store.card.old_packet,
        }
      : null,
    seller: store.settings.seller.name
      ? {
          name: store.settings.seller.name,
          tax_id: store.settings.seller.tax_id ?? null,
          address: store.settings.seller.address ?? null,
        }
      : null,
    offer: store.settings.offer,
    categories,
    domain,
  };
}

interface VariantRow {
  gallery: ProductImage[];
  product_id: number;
  /** What the buyer reads: the website's own name, else the till's (`SHOP_NAME_SQL`). */
  product_name: string;
  description: string | null;
  needs_review: boolean;
  image_url: string | null;
  menu_labels: unknown;
  variant_id: number;
  label: string;
  attributes: unknown;
  price_cents: number;
  compare_at_cents: number | null;
  /** Read for a product's own answer only. */
  sku?: string | null;
  free: number;
}

function projectProducts(rows: VariantRow[], tagsByProduct: Map<number, number[]>): PublicShopProduct[] {
  const sorted = sortVariantRuns(rows, (row) => row.product_id, (row) => row.label);
  const out: PublicShopProduct[] = [];
  let current: PublicShopProduct | null = null;
  for (const row of sorted) {
    if (!current || current.id !== row.product_id) {
      const image = safeImageUrl(row.image_url);
      current = {
        id: row.product_id,
        name: row.product_name,
        // A card made from a receiving document or at the bench carries
        // internal words there («Створено з приходу ПР-12»).
        description: row.needs_review ? null : text(row.description)?.slice(0, DESCRIPTION_MAX) ?? null,
        image_url: image,
        thumb_url: image ? thumbUrlOf(image) : null,
        image: image ? imageSetOf(image) : null,
        labels: shopLabelsOf(row.menu_labels),
        tag_ids: tagsByProduct.get(row.product_id) ?? [],
        price_from_cents: row.price_cents,
        available: false,
        variants: [],
      };
      out.push(current);
    }
    const available = row.free > 0;
    const size = attribute(row.attributes, 'size');
    current.variants.push({
      id: row.variant_id,
      label: row.label,
      color: attribute(row.attributes, 'color'),
      size,
      size_hint: size ? sizeHint(size) : null,
      price_cents: row.price_cents,
      compare_at_cents:
        row.compare_at_cents != null && row.compare_at_cents > row.price_cents ? row.compare_at_cents : null,
      available,
      ...(row.sku !== undefined ? { sku: row.sku } : {}),
    });
    current.available ||= available;
    current.price_from_cents = Math.min(current.price_from_cents, row.price_cents);
  }
  return out;
}

async function readVariants(storeId: number, productIds: number[], detail = false): Promise<VariantRow[]> {
  if (productIds.length === 0) return [];
  const result = await pool.query(
    `SELECT p.id AS product_id, ${SHOP_NAME_SQL} AS product_name, p.description, p.needs_review,
            p.image_url, p.menu_labels,
            ${detail ? `CASE WHEN row_number() OVER (PARTITION BY p.id ORDER BY v.label, v.id) = 1
                         THEN ${GALLERY_SQL} END` : 'NULL'} AS gallery,
            v.id AS variant_id, v.label, v.attributes, v.price_cents, v.compare_at_cents,
            ${detail ? 'v.sku,' : ''} ${FREE_QTY_SQL}::int AS free
     FROM pos_products p
     JOIN pos_variants v ON v.product_id = p.id
     LEFT JOIN pos_stock s ON s.variant_id = v.id
     LEFT JOIN pos_stock_reserved res ON res.variant_id = v.id AND res.store_id = p.store_id
     WHERE p.store_id = $1 AND p.id = ANY($2::bigint[]) AND ${SHOP_VISIBLE_SQL}
     ORDER BY ${SHOP_NAME_SQL}, p.id, v.label, v.id`,
    [storeId, productIds]
  );
  return result.rows.map((row) => ({
    product_id: Number(row.product_id),
    product_name: String(row.product_name),
    description: row.description ?? null,
    needs_review: row.needs_review === true,
    image_url: row.image_url ?? null,
    gallery: row.gallery ?? [],
    menu_labels: row.menu_labels,
    variant_id: Number(row.variant_id),
    label: String(row.label ?? ''),
    attributes: row.attributes,
    price_cents: Number(row.price_cents),
    compare_at_cents: row.compare_at_cents == null ? null : Number(row.compare_at_cents),
    ...(detail ? { sku: text(row.sku) } : {}),
    free: Number(row.free),
  }));
}

async function readTags(productIds: number[]): Promise<Map<number, number[]>> {
  const out = new Map<number, number[]>();
  if (productIds.length === 0) return out;
  const result = await pool.query(
    `SELECT product_id, tag_id FROM pos_product_tags WHERE product_id = ANY($1::bigint[]) ORDER BY tag_id`,
    [productIds]
  );
  for (const row of result.rows) {
    const id = Number(row.product_id);
    out.set(id, [...(out.get(id) ?? []), Number(row.tag_id)]);
  }
  return out;
}

export class ShopQueryError extends Error {}

/**
 * One page of the catalogue: words in SQL, everything else — categories, sizes
 * in stock, price, the owner's ticks, markdowns, the order and the facets — in
 * memory over the store's visible goods (catalog-query.ts, ПШ4-А). A request
 * with none of the new parameters gets today's goods in today's order.
 */
export async function listShopCatalog(store: ShopStore, query: Record<string, unknown>): Promise<PublicShopPage> {
  let q;
  try {
    q = parseCatalogQuery(query);
  } catch (error) {
    if (error instanceof CatalogQueryError) throw new ShopQueryError(error.message);
    throw error;
  }

  const params: unknown[] = [store.id];
  const words: string[] = [];
  for (const token of searchTokens(typeof query.q === 'string' ? query.q : '')) {
    params.push(`%${escapeLike(foldSeparators(token.text))}%`);
    const n = params.length;
    // Both names: a buyer types the one they read here or the one they heard
    // from the sellers in a broadcast. The page shows the website's.
    words.push(`(translate(LOWER(p.name), '–—/', '---') LIKE $${n}
                 OR translate(LOWER(p.online_name), '–—/', '---') LIKE $${n}
                 OR translate(LOWER(v.label), '–—/', '---') LIKE $${n})`);
  }

  const [goods, tagRows, storeTags] = await Promise.all([
    pool.query(
      `SELECT p.id AS product_id, p.created_at, p.menu_labels,
              v.attributes->>'size' AS size, v.price_cents, v.compare_at_cents,
              ${FREE_QTY_SQL}::int AS free
       FROM pos_products p
       JOIN pos_variants v ON v.product_id = p.id
       LEFT JOIN pos_stock s ON s.variant_id = v.id
       LEFT JOIN pos_stock_reserved res ON res.variant_id = v.id AND res.store_id = p.store_id
       WHERE p.store_id = $1 AND ${SHOP_VISIBLE_SQL}${words.length ? ` AND ${words.join(' AND ')}` : ''}
       ORDER BY ${SHOP_NAME_SQL}, p.id, v.id`,
      params
    ),
    pool.query(
      `SELECT pt.product_id, pt.tag_id
       FROM pos_product_tags pt JOIN pos_products p ON p.id = pt.product_id
       WHERE p.store_id = $1`,
      [store.id]
    ),
    pool.query(`SELECT id, parent_id FROM pos_tags WHERE store_id = $1`, [store.id]),
  ]);

  const tagsByProduct = new Map<number, number[]>();
  for (const row of tagRows.rows) {
    const id = Number(row.product_id);
    tagsByProduct.set(id, [...(tagsByProduct.get(id) ?? []), Number(row.tag_id)]);
  }
  const rows: CatalogRow[] = goods.rows.map((row) => ({
    product_id: Number(row.product_id),
    created_at: row.created_at,
    menu_labels: row.menu_labels,
    size: typeof row.size === 'string' && row.size.trim() ? row.size.trim() : null,
    price_cents: Number(row.price_cents),
    compare_at_cents: row.compare_at_cents == null ? null : Number(row.compare_at_cents),
    free: Number(row.free),
  }));
  const tree = tagTree(
    storeTags.rows.map((t) => ({ id: Number(t.id), parent_id: t.parent_id == null ? null : Number(t.parent_id) }))
  );
  const pick = pickCatalogPage(itemsOf(rows, tagsByProduct), q, tree, { variantCount: rows.length });
  if (pick.facets === null) {
    logger.warn('Storefront catalogue: too many variants to count facets', { storeId: store.id, variants: rows.length });
  }

  const [pageRows, tags] = await Promise.all([readVariants(store.id, pick.ids), readTags(pick.ids)]);
  const products = projectProducts(pageRows, tags);
  // In the page's own order; a product whose every size was hidden between the two reads drops out.
  const byId = new Map(products.map((p) => [p.id, p]));
  return {
    products: pick.ids
      .map((id) => {
        const product = byId.get(id);
        const price = pick.prices.get(id);
        return product && price ? { ...product, list_price: price } : product;
      })
      .filter((p): p is PublicShopProduct => !!p),
    page: q.page,
    pages: pick.pages,
    total: pick.total,
    applied: appliedOf(q),
    facets: pick.facets,
  };
}

export async function getShopProduct(store: ShopStore, rawId: unknown): Promise<PublicShopProduct | null> {
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) return null;
  const [rows, tags] = await Promise.all([readVariants(store.id, [id], true), readTags([id])]);
  const product = projectProducts(rows, tags)[0];
  if (!product) return null;
  const colors = new Set(product.variants.map(v => v.color));
  product.images = visibleImages(rows[0]).flatMap(photo => {
    const url = safeImageUrl(photo.url);
    if (!url) return [];
    return [{
      url,
      color: colors.has(photo.color) ? photo.color : null,
      thumb_url: thumbUrlOf(url),
      image: imageSetOf(url),
    }];
  });
  return product;
}
