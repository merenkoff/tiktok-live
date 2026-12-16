// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { matchesToken, searchTokens } from '../lib/searchTokens';
import { codeQuery, matchesCode, orderCodeHits, seriesOf } from '../lib/searchCode';
import type { CatalogItem, PosTag } from '../types';

export function flattenTags(tags: PosTag[]): PosTag[] {
  const out: PosTag[] = [];
  for (const t of tags) {
    out.push(t);
    if (t.children?.length) out.push(...flattenTags(t.children));
  }
  return out;
}

/** Tag id + every descendant — matches backend `resolveTagFilterIds`. */
export function tagFilterIds(tags: PosTag[], tagId: number): number[] {
  const flat = flattenTags(tags);
  const byParent = new Map<number, number[]>();
  for (const t of flat) {
    if (t.parent_id == null) continue;
    const siblings = byParent.get(t.parent_id) ?? [];
    siblings.push(t.id);
    byParent.set(t.parent_id, siblings);
  }
  const ids: number[] = [];
  const stack = [tagId];
  while (stack.length) {
    const id = stack.pop() as number;
    ids.push(id);
    for (const childId of byParent.get(id) ?? []) stack.push(childId);
  }
  return ids;
}

/**
 * ONE word read as a code — the server's `getCatalog({ code })`, from the
 * snapshot (track ТП, `lib/searchCode.ts`): the series are read off the same
 * rows the code is looked for in (the menu, the folder when one is asked), the
 * hits come best reading first, each with `code_match`. `order` puts the
 * matched rows in catalogue order before that — the repository's
 * `orderCatalog`, as IndexedDB hands rows back by id.
 */
export function findCode(
  all: CatalogItem[],
  tags: PosTag[],
  opts: { code: string; scan?: boolean; tag_id?: number; include_unsellable?: boolean },
  order: (rows: CatalogItem[]) => CatalogItem[] = (rows) => rows
): CatalogItem[] {
  let base = opts.include_unsellable ? all : all.filter((item) => item.sellable !== false);
  if (opts.tag_id) {
    const ids = new Set(tagFilterIds(tags, opts.tag_id));
    base = base.filter((item) => (item.tag_ids ?? []).some((id) => ids.has(id)));
  }
  const code = codeQuery(opts.code, seriesOf(base.map((item) => item.sku)), { scan: opts.scan });
  if (!code) return [];
  return orderCodeHits(order(base.filter((item) => matchesCode(item, code) !== null)), code);
}

export function filterCatalog(
  all: CatalogItem[],
  tags: PosTag[],
  opts?: {
    q?: string;
    barcode?: string;
    tag_id?: number;
    include_unsellable?: boolean;
    home?: boolean;
    code?: string;
    scan?: boolean;
  },
  /**
   * Attribute keys the store's vertical marks searchable. Mirrors the server's
   * `searchableAttributeKeys` — the offline till must find what the online one
   * finds, or a cashier learns not to trust the search box.
   */
  searchKeys: readonly string[] = []
): CatalogItem[] {
  // The menu, unless asked for everything: an ingredient is in the snapshot so
  // the stock count can find it, and this is the one place it is kept off the
  // sell screen — before the barcode branch, or a wedge scan rings up milk.
  const items = opts?.include_unsellable ? all : all.filter((item) => item.sellable !== false);
  const barcode = opts?.barcode?.trim();
  if (barcode) {
    return items.filter((item) => (item.barcode ?? '') === barcode);
  }
  if (opts?.code != null) return findCode(all, tags, { ...opts, code: opts.code });

  let next = items;
  // Every WORD of the query has to match something about the variant, in any
  // order — the mirror of the server's per-word condition (`searchTokens`).
  const tokens = searchTokens(opts?.q);
  if (tokens.length) {
    next = next.filter((item) => tokens.every((token) => matchesToken(item, token, searchKeys)));
  }

  if (opts?.tag_id) {
    const ids = new Set(tagFilterIds(tags, opts.tag_id));
    next = next.filter((item) => (item.tag_ids ?? []).some((id) => ids.has(id)));
  }

  // The till's home screen (migration 112): what the owner ticked and what
  // sells most — the server's `?home=1`, from the snapshot.
  if (opts?.home) {
    next = next.filter((item) => item.till_home === true || item.popular_rank != null);
  }

  return next;
}

/**
 * `limit` cards from the `offset`-th of rows already in catalogue order — the
 * server's page of products, never a cut through one card's variants.
 */
export function pageOfCards(rows: CatalogItem[], offset: number, limit: number): CatalogItem[] {
  const out: CatalogItem[] = [];
  let card = -1;
  let last: number | null = null;
  for (const row of rows) {
    if (row.product_id !== last) {
      card += 1;
      last = row.product_id;
    }
    if (card >= offset + limit) break;
    if (card >= offset) out.push(row);
  }
  return out;
}
