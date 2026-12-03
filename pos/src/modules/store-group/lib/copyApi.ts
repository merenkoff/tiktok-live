// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The menu from store to store (TechDocs/POS_STORE_GROUPS.md, СК4): what
// `/api/pos/store-group/menu/*` answers, and the calls. Always INTO the store
// the owner is in; the server reads the other store only after it checked the
// group.

import { api } from '@pos/platform';
import type { MenuChange } from '@host/modules/products/data/menuChangesApi';

/** One apply takes this many cards; a longer choice goes in parts (`runCopy`). */
export const COPY_CHUNK = 200;

export interface CopySource {
  id: number;
  name: string;
  vertical: string;
  /** Copying is only between stores of one type of business (Д20). */
  same_vertical: boolean;
  products: number;
}

export interface SourceProduct {
  id: number;
  name: string;
  kind: 'simple' | 'composite';
  stock_mode: 'own' | 'derived';
  /** False for an ingredient or a prep — the till does not sell it. */
  sellable: boolean;
  image_url: string | null;
  tags: string[];
  variants: number;
  price_min_cents: number | null;
  price_max_cents: number | null;
  has_recipe: boolean;
  /** What it became here when it was copied before. */
  copied_to: { id: number; name: string; is_active: boolean } | null;
  /** Why it cannot be copied at all. */
  refused: string | null;
}

export type CopyStatus = 'create' | 'update' | 'skip' | 'refuse';
export type MatchedBy = 'map' | 'barcode' | 'sku' | 'name' | 'chosen' | null;

export interface CopyRow {
  source_id: number;
  name: string;
  status: CopyStatus;
  target: { id: number; name: string } | null;
  matched_by: MatchedBy;
  reason: string | null;
  notes: string[];
  changes: MenuChange[];
}

export interface CopyCounts {
  create: number;
  update: number;
  skip: number;
  refuse: number;
}

export interface CopyResult {
  mode: 'preview' | 'apply';
  source: { id: number; name: string };
  prices: boolean;
  products: CopyRow[];
  counts: CopyCounts;
  ingredients: string[];
  tags: string[];
  groups: string[];
}

/** Per card of the other store: a card here to link to, or `'new'` to make a new one. */
export type CopyLinks = Record<number, number | 'new'>;

/**
 * `api.posRequest`, called as a METHOD: it reaches its axios client through
 * `this`, and a detached call fails inside the host before any request leaves.
 */
export async function fetchCopySources(): Promise<CopySource[]> {
  const answer = await api.posRequest<{ stores: CopySource[] }>('get', '/store-group/menu/sources');
  return answer.stores;
}

export async function fetchSourceProducts(storeId: number): Promise<{ store: { id: number; name: string }; products: SourceProduct[] }> {
  return api.posRequest('get', `/store-group/menu/sources/${storeId}/products`);
}

/** Cut a list into parts of `size`. */
export function chunks<T>(list: readonly T[], size = COPY_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** Several answers as one: the rows in order, the counts summed, the names once each. */
export function mergeResults(parts: readonly CopyResult[]): CopyResult | null {
  if (parts.length === 0) return null;
  const unique = (lists: string[][]) => [...new Set(lists.flat())];
  return {
    ...parts[0],
    products: parts.flatMap((p) => p.products),
    counts: parts.reduce<CopyCounts>(
      (sum, p) => ({
        create: sum.create + p.counts.create,
        update: sum.update + p.counts.update,
        skip: sum.skip + p.counts.skip,
        refuse: sum.refuse + p.counts.refuse,
      }),
      { create: 0, update: 0, skip: 0, refuse: 0 }
    ),
    ingredients: unique(parts.map((p) => p.ingredients)),
    tags: unique(parts.map((p) => p.tags)),
    groups: unique(parts.map((p) => p.groups)),
  };
}

/**
 * Preview or apply the copy of these cards, in parts of 200 one after another —
 * each part is the server's one transaction, and its maps make a part that ran
 * before safe to run again. A refused part stops the rest and throws.
 */
export async function runCopy(
  storeId: number,
  mode: 'preview' | 'apply',
  productIds: readonly number[],
  options: { prices: boolean; links: CopyLinks }
): Promise<CopyResult | null> {
  const parts: CopyResult[] = [];
  for (const part of chunks(productIds)) {
    const links: CopyLinks = {};
    for (const id of part) if (options.links[id] !== undefined) links[id] = options.links[id];
    parts.push(
      await api.posRequest<CopyResult>('post', `/store-group/menu/sources/${storeId}/${mode}`, {
        product_ids: part,
        prices: options.prices,
        links,
      })
    );
  }
  return mergeResults(parts);
}
