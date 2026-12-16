// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/menu-copy.service.ts — the menu from store to store (TechDocs/
// POS_STORE_GROUPS.md, СК4). The owner of several stores, signed in to store B,
// takes cards from store A of the same group: «Взяти з магазину… [Кухня]» →
// the cards → a preview → apply. Only ever INTO the session's store (Д13);
// across the store line A is only READ, after the group is checked.
//
// What makes a re-run safe is migration 140's maps — `pos_copy_products`,
// `_variants`, `_modifier_groups`, `_modifiers`: A's X became B's Y. A card
// copied once is UPDATED the next time, never made twice. A first match is
// looked for in this order: the map, the same barcode in B, the same article,
// the same name (and caption) — then a new card. The preview names each match
// («буде зв’язано з наявною «Маргарита»») and the owner may undo it
// (`links: { [sourceId]: 'new' }`) or point at another card of B.
//
// What is copied: the card (name, description, the guest's composition,
// allergens, labels, kcal, strength, time, kind, `stock_mode`, `sellable`, the
// photo BY REFERENCE — an uploaded file is never rewritten); its variants
// (caption, attributes, unit, the article and barcode when free in B — else
// dropped and named); the price when the card is created and, on an update,
// only with «Ціни теж» (Д12); the purchase price only on creation (B keeps its
// own by its receipts); tags by the path of their names, made in B when
// missing; the modifier questions and answers through their own maps (an
// answer's write-off through the variant map); recipes with their ingredients
// — a missing ingredient is copied as a card the till does not sell, through
// the same map, and one counted in another unit refuses the card.
//
// Never: stock (a new card has 0), the remote kitchen's links, «головна каси»,
// the QR menu's settings. A card of B the remote kitchen cooks is passed by
// with its reason; a card of A that is itself a remote kitchen's dish is
// refused. Same type of business only (Д20).
//
// One transaction for one apply, up to 200 cards (the client walks a longer
// list in parts — the maps make that safe), `lockRecipes` first and
// `recomputeFlat` last. Each card is its own SAVEPOINT: a card that cannot be
// copied is rolled back and named, and the others go on. The preview IS the
// apply, rolled back: what the owner reads is exactly what the button does,
// with `diffProduct`'s words for every change. B's menu journal gets the rows
// under the session's own owner row (`recordProductChanges`).
//
// Not «Імпорт меню кухні» (`importKitchenDishes`): that one means «the kitchen
// cooks it, the point sells a name at its own price»; this one means «B cooks
// it itself, with the recipe».

import type { PoolClient } from 'pg';
import { pool } from '../db.js';
import { logger } from '../logger.js';
import { lockRecipes, recomputeFlat, setComponents, type ComponentInput } from './composites.service.js';
import {
  diffGroup,
  diffProduct,
  loadProductNames,
  recordMenuChange,
  recordProductChanges,
  type MenuChange,
} from './menu-changes.js';
import { getGroup, type ModifierGroup } from './modifiers.service.js';
import { addVariantsInTx, assertExciseShape, createProductInTx, listProducts, type VariantInput } from './products.service.js';
import { invalidatePublicMenu } from './public-menu/menu.service.js';
import type { PosAuthContext } from './types.js';
import { verticalOrDefault } from './verticals/index.js';

type DbClient = { query: typeof pool.query };
type Card = Awaited<ReturnType<typeof listProducts>>[number];
type ProductView = Parameters<typeof diffProduct>[1];

/** One apply takes this many cards; a longer list goes in parts. */
export const MAX_COPY = 200;

/** How deep a recipe's ingredients are followed (the café's own depth, 3, plus the dish). */
const MAX_INGREDIENT_DEPTH = 4;

export class MenuCopyError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400
  ) {
    super(message);
    this.name = 'MenuCopyError';
  }
}

interface VariantRow {
  id: number;
  attributes: Record<string, unknown>;
  label: string;
  unit: string;
  sku: string | null;
  barcode: string | null;
  price_cents: number;
  cost_milli: number;
  compare_at_cents: number | null;
  is_active: boolean;
  components: Array<{ component_variant_id: number; quantity: number; loss_bps?: number }>;
  pack_qty: number | null;
  pack_label: string;
  prep_loss_bps: number | null;
  recipe_yield: number | null;
  bottle_ml: number | null;
}

const variantsOf = (card: Card): VariantRow[] => card.variants as VariantRow[];
const activeVariantsOf = (card: Card): VariantRow[] => variantsOf(card).filter((v) => v.is_active);
const lower = (text: string | null | undefined): string => (text ?? '').trim().toLowerCase();

// ── who may copy, and from where ─────────────────────────────────────────────

export interface CopySourceStore {
  id: number;
  name: string;
  vertical: string;
  /** Copying is only between stores of one type of business (Д20). */
  same_vertical: boolean;
  /** Active cards it has — what the list would show. */
  products: number;
}

interface GroupStore {
  id: number;
  name: string;
  vertical: string;
}

/** The person's other stores of the group (an active owner row there), the session's store left out. */
async function otherGroupStores(auth: PosAuthContext): Promise<GroupStore[]> {
  if (auth.personId == null || auth.role !== 'owner' || auth.support) return [];
  const result = await pool.query(
    `SELECT s.id, s.name, s.vertical
       FROM pos_people p
       JOIN pos_staff st ON st.person_id = p.id AND st.role = 'owner' AND st.is_active
       JOIN pos_stores s ON s.id = st.store_id AND s.store_group_id = p.store_group_id
      WHERE p.id = $1 AND p.is_active AND s.id <> $2
      ORDER BY lower(s.name), s.id`,
    [auth.personId, auth.storeId]
  );
  return result.rows.map((row) => ({
    id: Number(row.id),
    name: String(row.name),
    vertical: verticalOrDefault(row.vertical as string | null).id,
  }));
}

async function storeVertical(storeId: number): Promise<{ name: string; vertical: string }> {
  const row = (await pool.query(`SELECT name, vertical FROM pos_stores WHERE id = $1`, [storeId])).rows[0];
  return { name: String(row?.name ?? ''), vertical: verticalOrDefault(row?.vertical as string | null).id };
}

/** Store A, or a 404 that says nothing about why — a store outside the group is not to be guessed. */
async function sourceStore(auth: PosAuthContext, sourceStoreId: number): Promise<GroupStore & { target: { name: string } }> {
  const store = (await otherGroupStores(auth)).find((s) => s.id === sourceStoreId);
  if (!store) throw new MenuCopyError('Магазин не знайдено', 404);
  const target = await storeVertical(auth.storeId);
  if (store.vertical !== target.vertical) {
    throw new MenuCopyError(`Меню копіюється лише між магазинами одного типу: «${store.name}» — інший`, 409);
  }
  return { ...store, target: { name: target.name } };
}

/** The stores the owner may take cards from: the group's others, with their type of business. */
export async function listCopySources(auth: PosAuthContext): Promise<{ stores: CopySourceStore[] } | null> {
  if (auth.personId == null || auth.role !== 'owner' || auth.support) return null;
  const stores = await otherGroupStores(auth);
  const here = await storeVertical(auth.storeId);
  if (stores.length === 0) return { stores: [] };
  const counts = await pool.query(
    `SELECT store_id, count(*)::int AS n FROM pos_products
      WHERE store_id = ANY($1::bigint[]) AND is_active AND NOT one_off
      GROUP BY store_id`,
    [stores.map((s) => s.id)]
  );
  const count = new Map(counts.rows.map((r) => [Number(r.store_id), Number(r.n)]));
  return {
    stores: stores.map((s) => ({
      ...s,
      same_vertical: s.vertical === here.vertical,
      products: count.get(s.id) ?? 0,
    })),
  };
}

// ── store A's cards, as the owner chooses among them ────────────────────────

export interface SourceProduct {
  id: number;
  name: string;
  kind: 'simple' | 'composite';
  stock_mode: 'own' | 'derived';
  sellable: boolean;
  image_url: string | null;
  tags: string[];
  variants: number;
  price_min_cents: number | null;
  price_max_cents: number | null;
  has_recipe: boolean;
  /** What it became in this store, when it was copied before. */
  copied_to: { id: number; name: string; is_active: boolean } | null;
  /** Why it cannot be copied at all — a remote kitchen's dish of A. */
  refused: string | null;
}

/** SQL: is variant `v` a dish a remote kitchen cooks for store `$store`? */
const REMOTE_DISH_SQL = (variant: string, storeParam: string) => `EXISTS (
  SELECT 1 FROM pos_kitchen_link_items li
    JOIN pos_kitchen_links l ON l.id = li.link_id
   WHERE l.cafe_store_id = ${storeParam} AND l.status <> 'revoked' AND li.cafe_variant_id = ${variant}.id)`;

const REMOTE_REFUSAL = 'Цю страву для магазину готує віддалена кухня — копіюйте її з кухні';

export async function listSourceProducts(
  auth: PosAuthContext,
  sourceStoreId: number
): Promise<{ store: { id: number; name: string }; products: SourceProduct[] }> {
  const store = await sourceStore(auth, sourceStoreId);
  const cards = await pool.query(
    `SELECT p.id, p.name, p.kind, p.stock_mode, p.sellable, p.image_url,
            count(v.id) FILTER (WHERE v.is_active)::int AS variants,
            min(v.price_cents) FILTER (WHERE v.is_active) AS price_min,
            max(v.price_cents) FILTER (WHERE v.is_active) AS price_max,
            bool_or(EXISTS (SELECT 1 FROM pos_product_components c WHERE c.variant_id = v.id)) AS has_recipe,
            bool_or(${REMOTE_DISH_SQL('v', '$1')}) AS remote_dish,
            m.target_id, tp.name AS target_name, tp.is_active AS target_active
       FROM pos_products p
       LEFT JOIN pos_variants v ON v.product_id = p.id
       LEFT JOIN pos_copy_products m ON m.source_id = p.id AND m.target_store_id = $2
       LEFT JOIN pos_products tp ON tp.id = m.target_id
      WHERE p.store_id = $1 AND p.is_active AND NOT p.one_off
      GROUP BY p.id, m.target_id, tp.name, tp.is_active
      ORDER BY lower(p.name), p.id`,
    [store.id, auth.storeId]
  );
  const tagPaths = await tagPathsOf(
    pool,
    store.id,
    cards.rows.map((r) => Number(r.id))
  );
  return {
    store: { id: store.id, name: store.name },
    products: cards.rows.map((r) => ({
      id: Number(r.id),
      name: String(r.name),
      kind: r.kind === 'composite' ? 'composite' : 'simple',
      stock_mode: r.stock_mode === 'derived' ? 'derived' : 'own',
      sellable: r.sellable !== false,
      image_url: (r.image_url as string | null) ?? null,
      tags: (tagPaths.get(Number(r.id)) ?? []).map((path) => path.map((t) => t.name).join(' / ')),
      variants: Number(r.variants),
      price_min_cents: r.price_min == null ? null : Number(r.price_min),
      price_max_cents: r.price_max == null ? null : Number(r.price_max),
      has_recipe: r.has_recipe === true,
      copied_to:
        r.target_id == null
          ? null
          : { id: Number(r.target_id), name: String(r.target_name), is_active: r.target_active === true },
      refused: r.remote_dish === true ? REMOTE_REFUSAL : null,
    })),
  };
}

// ── tags by the path of their names ─────────────────────────────────────────

interface TagNode {
  id: number;
  name: string;
  sort_order: number;
  color: string | null;
  show_in_catalog_bar: boolean;
  station: string | null;
}

/** Each product's tags as paths from the root, in A. */
async function tagPathsOf(db: DbClient, storeId: number, productIds: number[]): Promise<Map<number, TagNode[][]>> {
  const out = new Map<number, TagNode[][]>();
  if (productIds.length === 0) return out;
  const tags = await db.query(`SELECT * FROM pos_tags WHERE store_id = $1`, [storeId]);
  const byId = new Map(tags.rows.map((t) => [Number(t.id), t]));
  const links = await db.query(
    `SELECT pt.product_id, pt.tag_id FROM pos_product_tags pt
       JOIN pos_tags t ON t.id = pt.tag_id
      WHERE t.store_id = $1 AND pt.product_id = ANY($2::bigint[])
      ORDER BY pt.product_id, pt.tag_id`,
    [storeId, productIds]
  );
  for (const link of links.rows) {
    const path: TagNode[] = [];
    let node = byId.get(Number(link.tag_id));
    const seen = new Set<number>();
    while (node && !seen.has(Number(node.id))) {
      seen.add(Number(node.id));
      path.unshift({
        id: Number(node.id),
        name: String(node.name),
        sort_order: Number(node.sort_order ?? 0),
        color: (node.color as string | null) ?? null,
        show_in_catalog_bar: node.show_in_catalog_bar === true,
        station: (node.station as string | null) ?? null,
      });
      node = node.parent_id == null ? undefined : byId.get(Number(node.parent_id));
    }
    const productId = Number(link.product_id);
    out.set(productId, [...(out.get(productId) ?? []), path]);
  }
  return out;
}

// ── the run ──────────────────────────────────────────────────────────────────

export interface CopyInput {
  product_ids?: unknown;
  /** «Ціни теж»: an update also takes A's prices (Д12). A new card always does. */
  prices?: unknown;
  /** Per A card: B's card to link to, or `'new'` to make a new one instead of the match. */
  links?: unknown;
}

export type CopyStatus = 'create' | 'update' | 'skip' | 'refuse';
export type MatchedBy = 'map' | 'barcode' | 'sku' | 'name' | 'chosen' | null;

export interface CopyProductResult {
  source_id: number;
  name: string;
  status: CopyStatus;
  /** B's card — null for a card the preview would create (it exists only inside the rolled-back run). */
  target: { id: number; name: string } | null;
  matched_by: MatchedBy;
  /** Why a card is passed by or refused. */
  reason: string | null;
  /** What else happened on the way, in words: a dropped article, an ingredient copied, a tag made. */
  notes: string[];
  /** `diffProduct`'s rows: what B's card will look like afterwards against what it was. */
  changes: MenuChange[];
}

export interface CopyResult {
  mode: 'preview' | 'apply';
  source: { id: number; name: string };
  prices: boolean;
  products: CopyProductResult[];
  counts: { create: number; update: number; skip: number; refuse: number };
  /** Ingredients copied as cards the till does not sell. */
  ingredients: string[];
  tags: string[];
  groups: string[];
}

interface Plan {
  source: Card;
  forced: number | 'new' | null;
}

function parseInput(input: CopyInput): { ids: number[]; prices: boolean; links: Map<number, number | 'new'> } {
  const raw = input.product_ids;
  if (!Array.isArray(raw) || raw.length === 0) throw new MenuCopyError('Оберіть картки, які взяти');
  if (raw.length > MAX_COPY) throw new MenuCopyError(`За раз — не більше ${MAX_COPY} карток`);
  const ids: number[] = [];
  for (const value of raw) {
    const id = Number(value);
    if (!Number.isInteger(id) || id < 1) throw new MenuCopyError('Некоректна картка');
    if (!ids.includes(id)) ids.push(id);
  }
  if (input.prices !== undefined && typeof input.prices !== 'boolean') throw new MenuCopyError('«Ціни теж» — так чи ні');
  const links = new Map<number, number | 'new'>();
  if (input.links !== undefined && input.links !== null) {
    if (typeof input.links !== 'object' || Array.isArray(input.links)) throw new MenuCopyError('Некоректні прив’язки');
    for (const [key, value] of Object.entries(input.links as Record<string, unknown>)) {
      const sourceId = Number(key);
      if (!Number.isInteger(sourceId) || sourceId < 1 || !ids.includes(sourceId)) continue;
      if (value === 'new') links.set(sourceId, 'new');
      else if (Number.isInteger(Number(value)) && Number(value) > 0) links.set(sourceId, Number(value));
      else throw new MenuCopyError('Некоректна прив’язка');
    }
  }
  return { ids, prices: input.prices === true, links };
}

/** A map of one kind: A's id → B's id, mirrored into its table as it grows. */
class CopyMap {
  readonly rows = new Map<number, number>();
  constructor(readonly table: 'pos_copy_products' | 'pos_copy_variants' | 'pos_copy_modifier_groups' | 'pos_copy_modifiers') {}
  get(source: number): number | undefined {
    return this.rows.get(source);
  }
  targets(): Set<number> {
    return new Set(this.rows.values());
  }
  async set(client: DbClient, sourceStore: number, targetStore: number, source: number, target: number): Promise<void> {
    this.rows.set(source, target);
    await client.query(
      `INSERT INTO ${this.table} (source_id, source_store_id, target_store_id, target_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (source_id, target_store_id) DO UPDATE SET target_id = EXCLUDED.target_id, updated_at = NOW()`,
      [source, sourceStore, targetStore, target]
    );
  }
  /** Back to what it was before a card that was rolled back. */
  rollback(previous: Map<number, number>): void {
    this.rows.clear();
    for (const [k, v] of previous) this.rows.set(k, v);
  }
}

class Run {
  readonly products = new CopyMap('pos_copy_products');
  readonly variants = new CopyMap('pos_copy_variants');
  readonly groups = new CopyMap('pos_copy_modifier_groups');
  readonly modifiers = new CopyMap('pos_copy_modifiers');
  /** Cards of A read so far, by id — the chosen ones and the ingredients they lead to. */
  readonly cards = new Map<number, Card>();
  /** A variant of A → its card. */
  readonly variantCard = new Map<number, number>();
  /** Cards of B this run touched — what the journal and the preview read back. */
  readonly touched = new Set<number>();
  /** Groups of B this run made or changed, with how they were before (null = made). */
  readonly groupsBefore = new Map<number, ModifierGroup | null>();
  /** Groups whose answers this run already brought in line. */
  readonly groupsDone = new Set<number>();
  readonly ingredients: string[] = [];
  readonly tagsMade: string[] = [];
  readonly groupsMade: string[] = [];
  /** A's tags as paths, by product. */
  tagPaths = new Map<number, TagNode[][]>();
  /** B's tag, by the key of its path. */
  readonly tagsByPath = new Map<string, number>();
  /**
   * B's cards as they were before this run first wrote to them — the
   * journal's and the preview's «було». A card made here has none.
   */
  readonly before = new Map<number, ProductView>();
  /** B's cards this run made — a card of A linked «створити нову» is made once, never twice. */
  readonly created = new Set<number>();

  constructor(
    readonly client: PoolClient,
    readonly sourceStoreId: number,
    readonly targetStoreId: number,
    readonly prices: boolean,
    /** The owner's links (`'new'` or B's card), honoured for an ingredient as for a chosen card. */
    readonly links: Map<number, number | 'new'> = new Map()
  ) {}

  snapshot() {
    return {
      products: new Map(this.products.rows),
      variants: new Map(this.variants.rows),
      groups: new Map(this.groups.rows),
      modifiers: new Map(this.modifiers.rows),
      touched: new Set(this.touched),
      created: new Set(this.created),
      groupsBefore: new Map(this.groupsBefore),
      groupsDone: new Set(this.groupsDone),
      ingredients: this.ingredients.length,
      tagsMade: this.tagsMade.length,
      groupsMade: this.groupsMade.length,
      tagsByPath: new Map(this.tagsByPath),
    };
  }

  /** Remember B's card as it is, before the first write to it. */
  async noteBefore(productId: number): Promise<void> {
    if (this.before.has(productId)) return;
    const [card] = await listProducts(this.targetStoreId, [productId], this.client);
    if (card) this.before.set(productId, card as ProductView);
  }

  restore(s: ReturnType<Run['snapshot']>): void {
    this.products.rollback(s.products);
    this.variants.rollback(s.variants);
    this.groups.rollback(s.groups);
    this.modifiers.rollback(s.modifiers);
    this.touched.clear();
    for (const id of s.touched) this.touched.add(id);
    this.created.clear();
    for (const id of s.created) this.created.add(id);
    this.groupsBefore.clear();
    for (const [k, v] of s.groupsBefore) this.groupsBefore.set(k, v);
    this.groupsDone.clear();
    for (const id of s.groupsDone) this.groupsDone.add(id);
    this.ingredients.length = s.ingredients;
    this.tagsMade.length = s.tagsMade;
    this.groupsMade.length = s.groupsMade;
    this.tagsByPath.clear();
    for (const [k, v] of s.tagsByPath) this.tagsByPath.set(k, v);
  }
}

async function loadMaps(run: Run): Promise<void> {
  for (const map of [run.products, run.variants, run.groups, run.modifiers]) {
    const rows = await run.client.query(
      `SELECT source_id, target_id FROM ${map.table} WHERE source_store_id = $1 AND target_store_id = $2`,
      [run.sourceStoreId, run.targetStoreId]
    );
    for (const row of rows.rows) map.rows.set(Number(row.source_id), Number(row.target_id));
  }
}

/** A's cards by id, read through the run's transaction and remembered. */
async function readSourceCards(run: Run, ids: number[]): Promise<void> {
  const wanted = ids.filter((id) => !run.cards.has(id));
  if (wanted.length === 0) return;
  for (const card of await listProducts(run.sourceStoreId, wanted, run.client)) {
    run.cards.set(card.id, card);
    for (const variant of variantsOf(card)) run.variantCard.set(variant.id, card.id);
  }
  const paths = await tagPathsOf(run.client, run.sourceStoreId, wanted);
  for (const [id, list] of paths) run.tagPaths.set(id, list);
}

// ── matching a card of A to one of B ─────────────────────────────────────────

interface TargetCard {
  id: number;
  name: string;
  kind: string;
  stock_mode: string;
  is_active: boolean;
}

async function targetCard(run: Run, id: number): Promise<TargetCard | null> {
  const row = (
    await run.client.query(
      `SELECT id, name, kind, stock_mode, is_active FROM pos_products WHERE id = $1 AND store_id = $2`,
      [id, run.targetStoreId]
    )
  ).rows[0];
  return row
    ? { id: Number(row.id), name: String(row.name), kind: String(row.kind), stock_mode: String(row.stock_mode), is_active: row.is_active === true }
    : null;
}

/** B's card another card of A already became — it is not free for this one. */
function takenByOther(run: Run, sourceId: number, targetId: number): boolean {
  for (const [source, target] of run.products.rows) if (target === targetId && source !== sourceId) return true;
  return false;
}

async function findMatch(run: Run, card: Card): Promise<{ id: number; by: MatchedBy } | null> {
  const variants = activeVariantsOf(card);
  const free = async (rows: Array<{ product_id: unknown }>): Promise<number | null> => {
    for (const row of rows) {
      const id = Number(row.product_id);
      if (!takenByOther(run, card.id, id)) return id;
    }
    return null;
  };
  const barcodes = variants.map((v) => v.barcode).filter((b): b is string => !!b && b.trim() !== '');
  if (barcodes.length > 0) {
    const rows = await run.client.query(
      `SELECT v.product_id FROM pos_variants v JOIN pos_products p ON p.id = v.product_id
        WHERE v.store_id = $1 AND v.barcode = ANY($2::text[]) AND p.is_active ORDER BY v.product_id`,
      [run.targetStoreId, barcodes]
    );
    const id = await free(rows.rows);
    if (id != null) return { id, by: 'barcode' };
  }
  const skus = variants.map((v) => v.sku).filter((s): s is string => !!s && s.trim() !== '');
  if (skus.length > 0) {
    const rows = await run.client.query(
      `SELECT v.product_id FROM pos_variants v JOIN pos_products p ON p.id = v.product_id
        WHERE v.store_id = $1 AND v.sku = ANY($2::text[]) AND p.is_active ORDER BY v.product_id`,
      [run.targetStoreId, skus]
    );
    const id = await free(rows.rows);
    if (id != null) return { id, by: 'sku' };
  }
  const rows = await run.client.query(
    `SELECT p.id AS product_id FROM pos_products p
      WHERE p.store_id = $1 AND p.is_active AND NOT p.one_off AND lower(p.name) = lower($2)
      ORDER BY p.id`,
    [run.targetStoreId, card.name]
  );
  const id = await free(rows.rows);
  return id == null ? null : { id, by: 'name' };
}

/** Does the remote kitchen cook one of this card's variants for its store? */
async function isRemoteDish(db: DbClient, storeId: number, productId: number): Promise<boolean> {
  const row = await db.query(
    `SELECT 1 FROM pos_variants v WHERE v.product_id = $2 AND ${REMOTE_DISH_SQL('v', '$1')} LIMIT 1`,
    [storeId, productId]
  );
  return row.rows.length > 0;
}

// ── the parts of a card ──────────────────────────────────────────────────────

/** Is this article / barcode free in B (not on another variant than `own`)? */
async function codeFree(run: Run, column: 'sku' | 'barcode', value: string, own: number | null): Promise<boolean> {
  const row = await run.client.query(
    `SELECT id FROM pos_variants WHERE store_id = $1 AND ${column} = $2 AND ($3::bigint IS NULL OR id <> $3) LIMIT 1`,
    [run.targetStoreId, value, own]
  );
  return row.rows.length === 0;
}

/** A's codes as B may take them; the ones taken in B are dropped and said. */
async function freeCodes(
  run: Run,
  variant: VariantRow,
  own: number | null,
  notes: string[],
  claimed: Set<string>
): Promise<{ sku: string | null; barcode: string | null }> {
  const out: { sku: string | null; barcode: string | null } = { sku: null, barcode: null };
  for (const column of ['sku', 'barcode'] as const) {
    const value = variant[column]?.trim();
    if (!value) continue;
    const key = `${column}:${value}`;
    if (!claimed.has(key) && (await codeFree(run, column, value, own))) {
      out[column] = value;
      claimed.add(key);
    } else {
      notes.push(
        column === 'sku'
          ? `Артикул «${value}» уже є в цьому магазині — не перенесено`
          : `Штрихкод «${value}» уже є в цьому магазині — не перенесено`
      );
    }
  }
  return out;
}

/**
 * A's ingredient in B: through the map, else a match (barcode, article, name
 * and caption), else copied as a card the till does not sell, its own recipe
 * with it. Returns B's variant id; throws in words when it cannot be.
 */
async function ensureVariant(run: Run, sourceVariantId: number, depth: number, notes: string[]): Promise<number> {
  // The map is trusted only while B's variant still sells on a live card: a
  // size or a card archived in B since the last copy is looked for afresh,
  // never written into a recipe or an answer's write-off (which refuse it).
  const mapped = run.variants.get(sourceVariantId);
  if (mapped != null && (await liveVariant(run, mapped))) return mapped;
  if (depth > MAX_INGREDIENT_DEPTH) throw new MenuCopyError('Рецепт вкладений надто глибоко');

  let productId = run.variantCard.get(sourceVariantId);
  if (productId == null) {
    const row = (
      await run.client.query(`SELECT product_id FROM pos_variants WHERE id = $1 AND store_id = $2`, [
        sourceVariantId,
        run.sourceStoreId,
      ])
    ).rows[0];
    if (!row) throw new MenuCopyError('Складник рецепта не знайдено');
    productId = Number(row.product_id);
  }
  await readSourceCards(run, [productId]);
  const card = run.cards.get(productId)!;
  const variant = variantsOf(card).find((v) => v.id === sourceVariantId)!;

  // B's card for it, as for a chosen card: the owner's link first, then the
  // map (unless that copy was archived in B), then a match. One of another
  // kind, or a dish the remote kitchen cooks here, is not used — the
  // ingredient is copied as a card of its own instead.
  const target = await ingredientTarget(run, card, notes);
  if (target) {
    await run.products.set(run.client, run.sourceStoreId, run.targetStoreId, card.id, target.id);
    const found = await matchVariant(run, variant, target.id);
    if (found != null) {
      await assertSameUnit(run, variant, found, card.name);
      await run.variants.set(run.client, run.sourceStoreId, run.targetStoreId, variant.id, found);
      return found;
    }
    await run.noteBefore(target.id);
    const [made] = await addVariantsInTx(
      run.client,
      run.targetStoreId,
      target.id,
      [await newVariantInput(run, variant, null, depth, notes, new Set())],
      { recompute: false }
    );
    await run.variants.set(run.client, run.sourceStoreId, run.targetStoreId, variant.id, made);
    run.touched.add(target.id);
    return made;
  }

  // Copied whole as an ingredient: the till does not sell it here.
  const created = await createCard(run, card, { sellable: false, depth, notes });
  run.ingredients.push(card.name);
  notes.push(`Складник «${card.name}» скопійовано окремою карткою (не продається на касі)`);
  const id = run.variants.get(sourceVariantId);
  if (id == null) throw new MenuCopyError(`Складник «${card.name}» не скопіювався`);
  run.touched.add(created);
  return id;
}

/** Is B's variant on sale on a live card of B? */
async function liveVariant(run: Run, variantId: number): Promise<boolean> {
  const row = await run.client.query(
    `SELECT 1 FROM pos_variants v JOIN pos_products p ON p.id = v.product_id
      WHERE v.id = $1 AND v.store_id = $2 AND v.is_active AND p.is_active`,
    [variantId, run.targetStoreId]
  );
  return row.rows.length > 0;
}

/** B's card an ingredient of A goes onto, or null for a new card. */
async function ingredientTarget(run: Run, card: Card, notes: string[]): Promise<TargetCard | null> {
  const link = run.links.get(card.id);
  const mappedId = run.products.get(card.id);
  let target: TargetCard | null = null;
  if (link === 'new') {
    // Only the card this run already made for it.
    if (mappedId != null && run.created.has(mappedId)) target = await targetCard(run, mappedId);
  } else if (typeof link === 'number') {
    const chosen = await targetCard(run, link);
    if (chosen?.is_active && !takenByOther(run, card.id, chosen.id)) target = chosen;
  } else {
    const mapped = mappedId != null ? await targetCard(run, mappedId) : null;
    if (mapped?.is_active) target = mapped;
    else {
      const match = await findMatch(run, card);
      if (match) target = await targetCard(run, match.id);
    }
  }
  if (!target?.is_active) return null;
  if (target.kind !== card.kind || target.stock_mode !== card.stock_mode) {
    notes.push(`«${target.name}» тут іншого виду (${kindWords(target)}) — складник «${card.name}» скопійовано окремою карткою`);
    return null;
  }
  if (await isRemoteDish(run.client, run.targetStoreId, target.id)) {
    notes.push(`«${target.name}» тут готує віддалена кухня — складник «${card.name}» скопійовано окремою карткою`);
    return null;
  }
  return target;
}

async function assertSameUnit(run: Run, variant: VariantRow, targetVariantId: number, name: string): Promise<void> {
  const row = (await run.client.query(`SELECT unit FROM pos_variants WHERE id = $1`, [targetVariantId])).rows[0];
  const unit = String(row?.unit ?? '');
  if (unit !== variant.unit) {
    throw new MenuCopyError(`«${name}» тут рахується в «${unit}», а в тому магазині — в «${variant.unit}»: рецепт не перенести`);
  }
}

/** B's variant of B's card that A's variant is: the map, the same barcode, article, caption. */
async function matchVariant(run: Run, variant: VariantRow, targetProductId: number): Promise<number | null> {
  const rows = await run.client.query(
    `SELECT id, barcode, sku, label FROM pos_variants WHERE product_id = $1 AND store_id = $2 AND is_active ORDER BY id`,
    [targetProductId, run.targetStoreId]
  );
  const mapped = run.variants.get(variant.id);
  if (mapped != null && rows.rows.some((r) => Number(r.id) === mapped)) return mapped;
  const taken = run.variants.targets();
  const pick = (test: (r: Record<string, unknown>) => boolean) =>
    rows.rows.find((r) => !taken.has(Number(r.id)) && test(r));
  const byBarcode = variant.barcode ? pick((r) => r.barcode === variant.barcode) : undefined;
  if (byBarcode) return Number(byBarcode.id);
  const bySku = variant.sku ? pick((r) => r.sku === variant.sku) : undefined;
  if (bySku) return Number(bySku.id);
  const byLabel = pick((r) => lower(r.label as string) === lower(variant.label));
  return byLabel ? Number(byLabel.id) : null;
}

async function componentsFor(run: Run, variant: VariantRow, depth: number, notes: string[]): Promise<ComponentInput[]> {
  const out: ComponentInput[] = [];
  for (const line of variant.components ?? []) {
    const target = await ensureVariant(run, line.component_variant_id, depth + 1, notes);
    const sourceUnit = (
      await run.client.query(`SELECT p.name, v.unit FROM pos_variants v JOIN pos_products p ON p.id = v.product_id WHERE v.id = $1`, [
        line.component_variant_id,
      ])
    ).rows[0];
    await assertSameUnit(run, { ...variant, unit: String(sourceUnit?.unit ?? '') }, target, String(sourceUnit?.name ?? ''));
    out.push({
      component_variant_id: target,
      quantity: line.quantity,
      ...(line.loss_bps == null ? {} : { loss_bps: line.loss_bps }),
    });
  }
  return out;
}

async function newVariantInput(
  run: Run,
  variant: VariantRow,
  own: number | null,
  depth: number,
  notes: string[],
  claimed: Set<string>
): Promise<VariantInput> {
  const codes = await freeCodes(run, variant, own, notes, claimed);
  return {
    attributes: variant.attributes,
    unit: variant.unit,
    sku: codes.sku,
    barcode: codes.barcode,
    price_cents: variant.price_cents,
    compare_at_cents: variant.compare_at_cents,
    cost_milli: variant.cost_milli,
    quantity: 0,
    pack_qty: variant.pack_qty,
    pack_label: variant.pack_qty == null ? null : variant.pack_label,
    prep_loss_bps: variant.prep_loss_bps,
    recipe_yield: variant.recipe_yield,
    bottle_ml: variant.bottle_ml ?? null,
    components: variant.components?.length ? await componentsFor(run, variant, depth, notes) : undefined,
  };
}

/** A new card in B: the card, its variants with their recipes, its tags and questions. */
async function createCard(
  run: Run,
  card: Card,
  options: { sellable: boolean; depth: number; notes: string[] }
): Promise<number> {
  const claimed = new Set<string>();
  const variants: VariantInput[] = [];
  const sources = activeVariantsOf(card);
  if (sources.length === 0) throw new MenuCopyError(`«${card.name}» не має жодного розміру`);
  for (const variant of sources) {
    variants.push(await newVariantInput(run, variant, null, options.depth, options.notes, claimed));
  }
  const made = await createProductInTx(
    run.client,
    run.targetStoreId,
    {
      name: card.name,
      description: card.description,
      // A card A has not checked yet keeps its flag: its description is internal
      // text («Створено з приходу ПР-12») that a guest must not read here either.
      needs_review: card.needs_review === true,
      composition: card.composition,
      allergens: card.allergens,
      menu_labels: card.menu_labels,
      kcal: card.kcal,
      strength_tenths: card.strength_tenths,
      prep_minutes: card.prep_minutes,
      image_url: card.image_url,
      kind: card.kind,
      stock_mode: card.stock_mode,
      sellable: options.sellable,
      menu_hidden: card.menu_hidden === true,
      online_hidden: card.online_hidden === true,
      online_name: card.online_name,
      fiscal_excise: card.fiscal_excise === true,
      excise_per_unit: card.excise_per_unit === true,
      fiscal_uktzed: card.fiscal_uktzed ?? null,
      variants,
    },
    // The expanded recipes are rebuilt once, at the end of the run.
    { recompute: false }
  );
  run.created.add(made.productId);
  await run.products.set(run.client, run.sourceStoreId, run.targetStoreId, card.id, made.productId);
  for (const [index, variant] of sources.entries()) {
    await run.variants.set(run.client, run.sourceStoreId, run.targetStoreId, variant.id, made.variantIds[index]);
  }
  run.touched.add(made.productId);
  await copyTags(run, card, made.productId, options.notes);
  await copyGroups(run, card, made.productId, options.depth, options.notes);
  return made.productId;
}

/** A chosen card onto B's card it matched: the card's words, the sizes, the recipes, tags and questions. */
async function updateCard(run: Run, card: Card, target: TargetCard, notes: string[]): Promise<void> {
  await run.noteBefore(target.id);
  await run.client.query(
    `UPDATE pos_products
        SET name = $3, description = CASE WHEN $13 THEN description ELSE $4 END,
            composition = $5, allergens = $6::text[], menu_labels = $7::text[],
            kcal = $8, strength_tenths = $9, prep_minutes = $10,
            image_url = COALESCE($11, image_url), sellable = $12,
            menu_hidden = $14, online_hidden = $15,
            fiscal_excise = $16, excise_per_unit = $17, fiscal_uktzed = $18,
            online_name = COALESCE($19, online_name),
            updated_at = NOW()
      WHERE id = $1 AND store_id = $2`,
    [
      target.id,
      run.targetStoreId,
      card.name,
      card.description,
      card.composition,
      card.allergens,
      card.menu_labels,
      card.kcal,
      card.strength_tenths,
      card.prep_minutes,
      card.image_url,
      card.sellable,
      // A's description is internal text while A's card waits for review: B keeps its own.
      card.needs_review === true,
      card.menu_hidden === true,
      card.online_hidden === true,
      card.fiscal_excise === true,
      card.excise_per_unit === true,
      card.fiscal_uktzed ?? null,
      // Like the photo: the website's name comes over only when A has one, so a
      // store that sells online loses none to one that does not (migration 153).
      card.online_name,
    ]
  );
  const claimed = new Set<string>();
  for (const variant of activeVariantsOf(card)) {
    const found = await matchVariant(run, variant, target.id);
    if (found == null) {
      const [made] = await addVariantsInTx(
        run.client,
        run.targetStoreId,
        target.id,
        [await newVariantInput(run, variant, null, 0, notes, claimed)],
        { recompute: false }
      );
      await run.variants.set(run.client, run.sourceStoreId, run.targetStoreId, variant.id, made);
      continue;
    }
    await run.variants.set(run.client, run.sourceStoreId, run.targetStoreId, variant.id, found);
    const current = (
      await run.client.query(`SELECT sku, barcode, unit FROM pos_variants WHERE id = $1`, [found])
    ).rows[0];
    if (String(current.unit) !== variant.unit) {
      throw new MenuCopyError(`Розмір «${variant.label || card.name}» тут рахується в «${current.unit}», а там — у «${variant.unit}»`);
    }
    // An empty code takes A's when B has it free; a code B already gave stays.
    const codes = await freeCodes(
      run,
      { ...variant, sku: current.sku ? null : variant.sku, barcode: current.barcode ? null : variant.barcode },
      found,
      notes,
      claimed
    );
    await run.client.query(
      `UPDATE pos_variants
          SET sku = COALESCE(sku, $2), barcode = COALESCE(barcode, $3),
              price_cents = CASE WHEN $4 THEN $5 ELSE price_cents END,
              compare_at_cents = CASE WHEN $4 THEN $6 ELSE compare_at_cents END,
              recipe_yield = $7, bottle_ml = $8, updated_at = NOW()
        WHERE id = $1`,
      [
        found,
        codes.sku,
        codes.barcode,
        run.prices,
        variant.price_cents,
        variant.compare_at_cents,
        variant.recipe_yield,
        variant.bottle_ml ?? null,
      ]
    );
    if (card.kind === 'composite') {
      await setComponents(run.client, run.targetStoreId, found, await componentsFor(run, variant, 0, notes), {
        recompute: false,
      });
    }
  }
  // The excise shape as it now stands — B's own sizes included (a bottle by
  // the ml on a card A says is not excise is refused in words).
  await assertExciseShape(run.client, run.targetStoreId, target.id);
  await run.products.set(run.client, run.sourceStoreId, run.targetStoreId, card.id, target.id);
  run.touched.add(target.id);
  await copyTags(run, card, target.id, notes);
  await copyGroups(run, card, target.id, 0, notes);
}

/** A's tags onto B's card by the path of their names; a missing tag is made. B's own tags stay. */
async function copyTags(run: Run, card: Card, targetId: number, notes: string[]): Promise<void> {
  for (const path of run.tagPaths.get(card.id) ?? []) {
    let parent: number | null = null;
    const names: string[] = [];
    for (const node of path) {
      names.push(node.name);
      const key = names.join('\u0000').toLowerCase();
      let id: number | undefined = run.tagsByPath.get(key);
      if (id == null) {
        const found: { rows: Array<{ id: unknown }> } = await run.client.query(
          `SELECT id FROM pos_tags WHERE store_id = $1 AND COALESCE(parent_id, 0) = $2 AND lower(name) = lower($3)`,
          [run.targetStoreId, parent ?? 0, node.name]
        );
        if (found.rows[0]) {
          id = Number(found.rows[0].id);
        } else {
          const made: { rows: Array<{ id: unknown }> } = await run.client.query(
            `INSERT INTO pos_tags (store_id, parent_id, name, sort_order, color, show_in_catalog_bar, station)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
            [run.targetStoreId, parent, node.name, node.sort_order, node.color, node.show_in_catalog_bar, node.station]
          );
          id = Number(made.rows[0].id);
          const label = names.join(' / ');
          run.tagsMade.push(label);
          notes.push(`Створено тег «${label}»`);
        }
        run.tagsByPath.set(key, id);
      }
      parent = id;
    }
    if (parent != null) {
      await run.client.query(
        `INSERT INTO pos_product_tags (product_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [targetId, parent]
      );
    }
  }
}

/**
 * A's questions onto B's card: each through its map, else B's question of the
 * same name, else made with its answers. An answer B lacks is added; B's own
 * answers stay; an answer's price follows A only on a new question or with
 * «Ціни теж»; its write-off goes through the variant map. The card asks A's
 * questions in A's order, then B's own.
 */
async function copyGroups(run: Run, card: Card, targetId: number, depth: number, notes: string[]): Promise<void> {
  const ordered: number[] = [];
  for (const sourceGroupId of card.modifier_group_ids ?? []) {
    ordered.push(await ensureGroup(run, sourceGroupId, depth, notes));
  }
  if (ordered.length === 0) return;
  const current = await run.client.query(
    `SELECT group_id FROM pos_product_modifier_groups WHERE store_id = $1 AND product_id = $2 ORDER BY sort_order, group_id`,
    [run.targetStoreId, targetId]
  );
  const own = current.rows.map((r) => Number(r.group_id)).filter((id) => !ordered.includes(id));
  await run.client.query(`DELETE FROM pos_product_modifier_groups WHERE store_id = $1 AND product_id = $2`, [
    run.targetStoreId,
    targetId,
  ]);
  for (const [index, groupId] of [...ordered, ...own].entries()) {
    await run.client.query(
      `INSERT INTO pos_product_modifier_groups (store_id, product_id, group_id, sort_order) VALUES ($1, $2, $3, $4)`,
      [run.targetStoreId, targetId, groupId, index]
    );
  }
}

async function ensureGroup(run: Run, sourceGroupId: number, depth: number, notes: string[]): Promise<number> {
  const source = await getGroup(run.sourceStoreId, sourceGroupId, run.client);
  let targetId = run.groups.get(sourceGroupId);
  if (targetId != null) {
    const alive = await run.client.query(`SELECT 1 FROM pos_modifier_groups WHERE id = $1 AND store_id = $2`, [
      targetId,
      run.targetStoreId,
    ]);
    if (alive.rows.length === 0) targetId = undefined;
  }
  let made = false;
  if (targetId == null) {
    const taken = run.groups.targets();
    const same = await run.client.query(
      `SELECT id FROM pos_modifier_groups WHERE store_id = $1 AND lower(name) = lower($2) ORDER BY id`,
      [run.targetStoreId, source.name]
    );
    const free = same.rows.find((r) => !taken.has(Number(r.id)));
    if (free) {
      targetId = Number(free.id);
    } else {
      const inserted = await run.client.query(
        `INSERT INTO pos_modifier_groups (store_id, name, min_select, max_select, sort_order, is_active)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [run.targetStoreId, source.name, source.min_select, source.max_select, source.sort_order, source.is_active]
      );
      targetId = Number(inserted.rows[0].id);
      made = true;
      run.groupsMade.push(source.name);
      notes.push(`Створено питання «${source.name}»`);
    }
    await run.groups.set(run.client, run.sourceStoreId, run.targetStoreId, sourceGroupId, targetId);
  }
  if (run.groupsDone.has(targetId)) return targetId;
  run.groupsDone.add(targetId);
  if (!run.groupsBefore.has(targetId)) {
    run.groupsBefore.set(targetId, made ? null : await getGroup(run.targetStoreId, targetId, run.client));
  }

  const existing = await run.client.query(
    `SELECT id, name, sort_order FROM pos_modifiers WHERE store_id = $1 AND group_id = $2 ORDER BY sort_order, id`,
    [run.targetStoreId, targetId]
  );
  const taken = run.modifiers.targets();
  let nextSort = existing.rows.reduce((max, r) => Math.max(max, Number(r.sort_order) + 1), 0);
  for (const answer of source.modifiers) {
    const component =
      answer.component_variant_id == null ? null : await ensureVariant(run, answer.component_variant_id, depth + 1, notes);
    const mapped = run.modifiers.get(answer.id);
    let target = mapped != null && existing.rows.some((r) => Number(r.id) === mapped) ? mapped : undefined;
    if (target == null) {
      const same = existing.rows.find((r) => !taken.has(Number(r.id)) && lower(r.name as string) === lower(answer.name));
      if (same) target = Number(same.id);
    }
    if (target == null) {
      const inserted = await run.client.query(
        `INSERT INTO pos_modifiers
           (store_id, group_id, name, price_delta_cents, label_deltas, component_variant_id, component_quantity,
            is_default, sort_order, is_active)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10) RETURNING id`,
        [
          run.targetStoreId,
          targetId,
          answer.name,
          answer.price_delta_cents,
          JSON.stringify(answer.label_deltas ?? []),
          component,
          component == null ? null : answer.component_quantity,
          answer.is_default && !made ? false : answer.is_default,
          made ? answer.sort_order : nextSort++,
          answer.is_active,
        ]
      );
      target = Number(inserted.rows[0].id);
    } else {
      await run.client.query(
        `UPDATE pos_modifiers
            SET price_delta_cents = CASE WHEN $3 THEN $4 ELSE price_delta_cents END,
                label_deltas = CASE WHEN $3 THEN $5::jsonb ELSE label_deltas END,
                component_variant_id = $6, component_quantity = $7, updated_at = NOW()
          WHERE id = $1 AND store_id = $2`,
        [
          target,
          run.targetStoreId,
          run.prices,
          answer.price_delta_cents,
          JSON.stringify(answer.label_deltas ?? []),
          component,
          component == null ? null : answer.component_quantity,
        ]
      );
    }
    await run.modifiers.set(run.client, run.sourceStoreId, run.targetStoreId, answer.id, target);
  }
  return targetId;
}

// ── one card ─────────────────────────────────────────────────────────────────

async function copyOne(run: Run, plan: Plan): Promise<CopyProductResult> {
  const card = plan.source;
  const result: CopyProductResult = {
    source_id: card.id,
    name: card.name,
    status: 'create',
    target: null,
    matched_by: null,
    reason: null,
    notes: [],
    changes: [],
  };
  if (await isRemoteDish(run.client, run.sourceStoreId, card.id)) {
    return { ...result, status: 'refuse', reason: REMOTE_REFUSAL };
  }

  let target: TargetCard | null = null;
  if (plan.forced === 'new') {
    // A card this run already made for it (an earlier dish's ingredient) is updated, not made twice.
    const made = run.products.get(card.id);
    if (made != null && run.created.has(made)) target = await targetCard(run, made);
    result.matched_by = null;
  } else if (typeof plan.forced === 'number') {
    target = await targetCard(run, plan.forced);
    if (!target || !target.is_active) return { ...result, status: 'refuse', reason: 'Обрану картку в цьому магазині не знайдено' };
    if (takenByOther(run, card.id, target.id)) {
      return { ...result, status: 'refuse', reason: `«${target.name}» уже зв’язана з іншою карткою того магазину` };
    }
    result.matched_by = 'chosen';
  } else {
    const mapped = run.products.get(card.id);
    if (mapped != null) {
      target = await targetCard(run, mapped);
      if (target && !target.is_active) {
        return {
          ...result,
          status: 'skip',
          target: { id: target.id, name: target.name },
          matched_by: 'map',
          reason: `Копія «${target.name}» тут в архіві — поверніть її або оберіть «створити нову»`,
        };
      }
      if (target) result.matched_by = 'map';
    }
    if (!target) {
      const match = await findMatch(run, card);
      if (match) {
        target = await targetCard(run, match.id);
        result.matched_by = match.by;
      }
    }
  }

  if (target) {
    result.target = { id: target.id, name: target.name };
    if (await isRemoteDish(run.client, run.targetStoreId, target.id)) {
      return { ...result, status: 'skip', reason: 'Цю страву тут готує віддалена кухня — її не змінюємо' };
    }
    if (target.kind !== card.kind || target.stock_mode !== card.stock_mode) {
      return {
        ...result,
        status: 'refuse',
        reason: `«${target.name}» тут іншого виду (${kindWords(target)}, а там — ${kindWords(card)}): оберіть «створити нову»`,
      };
    }
    await updateCard(run, card, target, result.notes);
    return { ...result, status: 'update' };
  }
  const created = await createCard(run, card, { sellable: card.sellable, depth: 0, notes: result.notes });
  return { ...result, status: 'create', target: { id: created, name: card.name } };
}

// ── a variant for a stock transfer (СК6) ─────────────────────────────────────

/** What `copyVariantsForTransfer` made in B, for the transfer's preview and B's menu journal. */
export interface TransferCopyResult {
  /** A's variant → B's variant it now is. */
  made: Map<number, number>;
  /** A's variant → why it could not be made (its own savepoint rolled back; the others stand). */
  failed: Map<number, string>;
  /** A's variant → what was done for it, in words. */
  notes: Map<number, string[]>;
  /** B's cards as they were before (none for a card made here) and after. */
  before: ProductView[];
  after: ProductView[];
}

/**
 * A's variants made in B because the owner said «створити копію» for a
 * transfer's line (TechDocs/POS_STORE_GROUPS.md СК6) — inside the transfer's
 * own transaction, the caller's client. A size of a card A's card already
 * became (the map) is added to that card; any other card is copied whole, as
 * «Меню з іншого закладу» would make it — sellable as A sells it, its other
 * sizes, recipe, tags and questions with it, stock 0 (the transfer brings the
 * goods). Never a guess by barcode or name: that is «зв'язати з наявною»,
 * which the owner chooses apart. Throws in words when a line cannot be made.
 */
export async function copyVariantsForTransfer(
  client: PoolClient,
  sourceStoreId: number,
  targetStoreId: number,
  variantIds: number[]
): Promise<TransferCopyResult> {
  const notes = new Map<number, string[]>();
  const made = new Map<number, number>();
  const failed = new Map<number, string>();
  if (variantIds.length === 0) return { made, failed, notes, before: [], after: [] };
  await lockRecipes(client, targetStoreId);
  const run = new Run(client, sourceStoreId, targetStoreId, false);
  await loadMaps(run);
  for (const variantId of variantIds) {
    const said: string[] = [];
    const saved = run.snapshot();
    await client.query('SAVEPOINT transfer_copy');
    try {
      made.set(variantId, await copyVariantInto(run, variantId, said));
      await client.query('RELEASE SAVEPOINT transfer_copy');
      notes.set(variantId, said);
    } catch (error) {
      await client.query('ROLLBACK TO SAVEPOINT transfer_copy');
      run.restore(saved);
      failed.set(variantId, error instanceof Error ? error.message : String(error));
    }
  }
  await recomputeFlat(client, targetStoreId);
  const touched = [...run.touched];
  const after = touched.length ? ((await listProducts(targetStoreId, touched, client)) as ProductView[]) : [];
  const before = touched.map((id) => run.before.get(id)).filter((c): c is ProductView => c != null);
  return { made, failed, notes, before, after };
}

async function copyVariantInto(run: Run, sourceVariantId: number, notes: string[]): Promise<number> {
  // A sibling size made a moment ago, with its card, is already mapped.
  const mapped = run.variants.get(sourceVariantId);
  if (mapped != null && (await liveVariant(run, mapped))) return mapped;
  const row = (
    await run.client.query(`SELECT product_id FROM pos_variants WHERE id = $1 AND store_id = $2`, [
      sourceVariantId,
      run.sourceStoreId,
    ])
  ).rows[0];
  if (!row) throw new MenuCopyError('Товар того магазину не знайдено', 404);
  const productId = Number(row.product_id);
  await readSourceCards(run, [productId]);
  const card = run.cards.get(productId)!;
  const variant = variantsOf(card).find((v) => v.id === sourceVariantId);
  if (!variant || !variant.is_active) throw new MenuCopyError(`«${card.name}»: цього розміру в тому магазині вже немає`);
  if (await isRemoteDish(run.client, run.sourceStoreId, card.id)) throw new MenuCopyError(REMOTE_REFUSAL);

  const mappedCard = run.products.get(card.id);
  const target = mappedCard != null ? await targetCard(run, mappedCard) : null;
  if (
    target?.is_active &&
    target.kind === card.kind &&
    target.stock_mode === card.stock_mode &&
    !(await isRemoteDish(run.client, run.targetStoreId, target.id))
  ) {
    await run.noteBefore(target.id);
    const [made] = await addVariantsInTx(
      run.client,
      run.targetStoreId,
      target.id,
      [await newVariantInput(run, variant, null, 0, notes, new Set())],
      { recompute: false }
    );
    await run.variants.set(run.client, run.sourceStoreId, run.targetStoreId, variant.id, made);
    run.touched.add(target.id);
    notes.push(`«${target.name}»: додано розмір «${variant.label || variant.unit}»`);
    return made;
  }
  if (activeVariantsOf(card).length === 0) throw new MenuCopyError(`«${card.name}» не має жодного розміру`);
  await createCard(run, card, { sellable: card.sellable, depth: 0, notes });
  notes.push(`Картку «${card.name}» скопійовано`);
  const id = run.variants.get(sourceVariantId);
  if (id == null) throw new MenuCopyError(`«${card.name}» не скопіювалась`);
  return id;
}

function kindWords(card: { kind: string; stock_mode: string }): string {
  if (card.kind !== 'composite') return 'простий товар';
  return card.stock_mode === 'derived' ? 'збирається при продажу' : 'робиться наперед';
}

// ── the whole run ────────────────────────────────────────────────────────────

/**
 * Preview or apply the copy of A's cards into the session's store. Both run
 * the same code in one transaction; the preview rolls it back.
 */
export async function copyMenu(
  auth: PosAuthContext,
  sourceStoreId: number,
  input: CopyInput,
  mode: 'preview' | 'apply'
): Promise<CopyResult> {
  const store = await sourceStore(auth, sourceStoreId);
  const { ids, prices, links } = parseInput(input);

  const client = await pool.connect();
  let result: CopyResult;
  let before: ProductView[];
  let after: ProductView[];
  let groupRows: Array<{ id: number; before: ModifierGroup | null }>;
  try {
    await client.query('BEGIN');
    await lockRecipes(client, auth.storeId);
    const run = new Run(client, store.id, auth.storeId, prices, links);
    await loadMaps(run);
    await readSourceCards(run, ids);
    const missing = ids.find((id) => {
      const card = run.cards.get(id);
      return !card || !card.is_active;
    });
    if (missing != null) throw new MenuCopyError('Картку того магазину не знайдено', 404);
    // A one-off showcase bouquet is a single object, not a menu card — the list never offers it.
    const oneOff = await client.query(
      `SELECT 1 FROM pos_products WHERE store_id = $1 AND id = ANY($2::bigint[]) AND one_off LIMIT 1`,
      [store.id, ids]
    );
    if (oneOff.rows.length > 0) throw new MenuCopyError('Картку того магазину не знайдено', 404);

    const products: CopyProductResult[] = [];
    for (const id of ids) {
      const card = run.cards.get(id)!;
      const saved = run.snapshot();
      await client.query('SAVEPOINT copy_card');
      try {
        const outcome = await copyOne(run, { source: card, forced: links.get(id) ?? null });
        if (outcome.status === 'skip' || outcome.status === 'refuse') {
          await client.query('ROLLBACK TO SAVEPOINT copy_card');
          run.restore(saved);
        } else {
          await client.query('RELEASE SAVEPOINT copy_card');
        }
        products.push(outcome);
      } catch (error) {
        await client.query('ROLLBACK TO SAVEPOINT copy_card');
        run.restore(saved);
        products.push({
          source_id: card.id,
          name: card.name,
          status: 'refuse',
          target: null,
          matched_by: null,
          reason: error instanceof Error ? error.message : String(error),
          notes: [],
          changes: [],
        });
      }
    }

    await recomputeFlat(client, auth.storeId);

    // «стало», read inside the run: what the preview shows is what apply leaves.
    const touched = [...run.touched];
    after = touched.length ? ((await listProducts(auth.storeId, touched, client)) as ProductView[]) : [];
    before = touched.map((id) => run.before.get(id)).filter((c): c is ProductView => c != null);
    const lookup = await loadProductNames(auth.storeId, [...before, ...after], client);
    const afterById = new Map(after.map((c) => [c.id, c]));
    for (const row of products) {
      if (row.target == null || (row.status !== 'create' && row.status !== 'update')) continue;
      const card = afterById.get(row.target.id);
      if (!card) continue;
      const was = run.before.get(card.id) ?? null;
      row.changes = diffProduct(was, card, lookup).changes;
      // The card the owner knows: B's name as it is now (a rename shows among the changes).
      row.target = { id: card.id, name: was?.name ?? card.name };
    }
    groupRows = [...run.groupsBefore.entries()].map(([id, was]) => ({ id, before: was }));

    const counts = { create: 0, update: 0, skip: 0, refuse: 0 };
    for (const row of products) counts[row.status] += 1;
    result = {
      mode,
      source: { id: store.id, name: store.name },
      prices,
      products: mode === 'preview' ? products.map((p) => (p.status === 'create' ? { ...p, target: null } : p)) : products,
      counts,
      ingredients: [...run.ingredients],
      tags: [...run.tagsMade],
      groups: [...run.groupsMade],
    };

    if (mode === 'preview') await client.query('ROLLBACK');
    else await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  if (mode === 'apply') {
    // The guest's QR menu shows the new and changed dishes at once, not after its cache turns.
    invalidatePublicMenu(auth.storeId);
    // B's menu journal, under the session's own owner row; never fails the copy.
    await recordProductChanges(auth, before, after);
    for (const row of groupRows) {
      try {
        const now = await getGroup(auth.storeId, row.id);
        const { action, changes } = diffGroup(row.before, now);
        await recordMenuChange(auth, { entity: 'modifier_group', entityId: row.id, entityName: now.name, action, changes });
      } catch (error) {
        logger.warn('Menu copy: group change not recorded', { storeId: auth.storeId, groupId: row.id, error: String(error) });
      }
    }
    logger.info('Menu copied from a group store', {
      storeId: auth.storeId,
      sourceStoreId: store.id,
      ...result.counts,
    });
  }
  return result;
}
