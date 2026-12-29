// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/products.service.ts

import { editorImages, GALLERY_ENABLED_SQL, GALLERY_SQL, writeImages, type GalleryInput } from './product-images.js';
import { thumbUrlOf } from './uploads.service.js';
import { pool } from '../db.js';
import { buildInternalBarcode } from './gtin/internal-code.js';
import { skuSeries, type SkuSeries } from './sku-series.js';
import { normalizeSaleCode } from './sale-code.js';
import {
  archiveProductSaleCodes,
  restoreProductSaleCodes,
  saleCodeMatchSql,
  saleCodesByProduct,
  saleCodesSql,
} from './sale-codes.service.js';
import type { CatalogItem, ProductKind, ProductStockMode } from './types.js';

export type { ProductKind, ProductStockMode };
import { getProductTagIds, resolveTagFilterIds } from './tags.service.js';
import { loadStoreVertical, normalizeVariant, searchableAttributeKeys } from './verticals/index.js';
import type { VerticalDefinition } from './verticals/types.js';
import { sortVariantRuns } from './verticals/variantOrder.js';
import { escapeLike, searchTokens } from './searchTokens.js';
import { codeQuery, matchesCode, orderCodeHits, seriesOf, type CodeQuery } from './searchCode.js';
import { storeClock } from './core/storeClock.js';
import { normalizeAllergens, normalizeComposition } from './allergens.js';
import { normalizeMenuLabels } from './menu-labels.js';
import { normalizeOnlineName } from './online-name.js';
import { normalizeKcal, normalizePrepMinutes, normalizeStrengthTenths } from './dish-facts.js';
import {
  CompositeError,
  listComponentsForStore,
  lockRecipes,
  recomputeFlat,
  setComponents,
} from './composites.service.js';
import {
  groupsForVariant,
  listProductGroupIds,
  loadGroupsForProducts,
  toCatalogGroup,
} from './modifiers.service.js';
import { normalizeLossBps } from './composites.service.js';
import type { ComponentInput } from './composites.service.js';
import { activeRegisters, effectiveRegister } from './fiscal/routing.js';
import { bottleSourcesOf, type BottleSource } from './bottles.service.js';
import { normalizeUktzed } from './excise.js';
import { costMilliFromInput } from './cost.js';

export interface VariantInput {
  /**
   * Vertical-defined attribute bag (clothing: `{ color, size }`; flowers:
   * `{ color, length_cm, country }`). Validated against the store's schema and
   * turned into the stored `label` by `normalizeVariant` — a client never sends
   * a label. On update the bag replaces the row's wholesale.
   */
  attributes?: unknown;
  /** Base unit of quantity; must be one the store's vertical sells in. */
  unit?: string;
  sku?: string | null;
  barcode?: string | null;
  /**
   * ІМ1's «код продажу» of one variant (migration 134). IGNORED since ЕФ1:
   * codes are the card's own list (`PUT /products/:id/sale-codes`, migration
   * 138); an older client still sends the field with every variant save.
   */
  sale_code?: string | null;
  price_cents: number;
  /**
   * The purchase price in whole kopecks per base unit — the ROUNDED figure,
   * kept for clients built before migration 103. `cost_milli` wins over it.
   */
  cost_cents?: number;
  /** The purchase price in thousandths of a kopeck per base unit (`cost.ts`). */
  cost_milli?: number;
  quantity?: number;
  compare_at_cents?: number | null;
  /**
   * Composition of a composite variant — what one of it is assembled from.
   * Only meaningful when the product is `kind: 'composite'`; replaced wholesale
   * on update, exactly like the attribute bag.
   */
  components?: ComponentInput[];
  /**
   * How the variant ARRIVES, as opposed to how it is counted (migration 054):
   * `pack_qty` base units per purchase pack, `pack_label` what it is called.
   * Both or neither — see `normalizePack`. A typing aid for the receiving
   * screens; stock, recipes and documents stay in base units.
   */
  pack_qty?: number | null;
  pack_label?: string | null;
  /**
   * Poured by the millilitre from a bottle opened by its excise stamp (ДК5,
   * migration 093): the bottle's size in ml. Null — not poured that way.
   * Its own field (Д10): a receiving pack may be a case of six bottles.
   */
  bottle_ml?: number | null;
  /**
   * The ingredient's usual preparation loss — peel, bones — in basis points
   * (migration 104). A typing aid: the recipe editor offers it when the
   * ingredient is added to a recipe; no sum reads it. Null = not said.
   */
  prep_loss_bps?: number | null;
  /**
   * The composition is written for this many base units of the variant — a
   * kitchen tech card's «вихід» (migration 116, POS_VERTICALS.md §7u): «шия
   * 2000 г … вихід 1900 г». Null = for one unit. Absent on an update = keep.
   */
  recipe_yield?: number | null;
}

/** `undefined` leaves it, `null` or '' clears it, anything else must be 0…99 %. */
function normalizePrepLoss(raw: unknown, current: number | null): number | null {
  if (raw === undefined) return current;
  if (raw === null || raw === '') return null;
  return normalizeLossBps(raw);
}

/** The stored tenths from whichever the client sent: the form's percent («4,5») or the importer's tenths. */
function strengthTenthsOf(input: Pick<CreateProductInput, 'strength_tenths' | 'strength_percent'>): number | null {
  return input.strength_percent !== undefined
    ? normalizeStrengthTenths(input.strength_percent, { percent: true })
    : normalizeStrengthTenths(input.strength_tenths);
}

export interface CreateProductInput extends GalleryInput {
  name: string;
  description?: string | null;
  /**
   * One line the guest reads under the dish's name — what is in it, written by
   * the owner (migration 060). Not the recipe. See `allergens.ts`.
   */
  composition?: string | null;
  /** Codes of the allergens the owner ticked; empty means «not said», not «none». */
  allergens?: string[];
  /**
   * The chips under the dish's name on the guest menu — «Гостре», «Хіт», … —
   * from the fixed set in `menu-labels.ts` (migration 086); empty = none.
   */
  menu_labels?: string[];
  /**
   * The three numbers the guest reads on the dish's facts line (migration
   * 087, F14): the calories of the portion as served, the strength in tenths
   * of a percent (45 = 4,5 %; the form may send the percent as text) and the
   * time in minutes. Each `null` or absent = «not said». See `dish-facts.ts`.
   */
  kcal?: number | string | null;
  strength_tenths?: number | string | null;
  /** The owner's form sends the PERCENT as typed («4,5»); it wins over `strength_tenths` when both are sent. */
  strength_percent?: number | string | null;
  prep_minutes?: number | string | null;
  variants: VariantInput[];
  needs_review?: boolean;
  created_from_document_id?: number | null;
  /** `composite` is a bouquet or a tech card: assembled from other variants. */
  kind?: ProductKind;
  /** Where a composite's stock lives. See composites.service.ts. */
  stock_mode?: ProductStockMode;
  /**
   * This card exists for ONE physical object — a bouquet made at the bench for
   * the window, not a product line that repeats. See migration `041` and
   * `TechDocs/POS_FLORIST_BENCH.md` §11.
   */
  one_off?: boolean;
  /**
   * On the sell screen. `false` for an ingredient or a semi-finished product:
   * the shelf, the documents, the stock count and every recipe still see it,
   * only the till does not (migration `044`, `TechDocs/POS_CAFE.md` §4.8).
   * Defaults to `true` — every product a clothing or flower shop has is sold.
   */
  sellable?: boolean;
  /**
   * Sold at the till but never listed in the guest's QR menu (migration 083):
   * the cork fee the waiter rings, a bag, a deposit, a service charge. Read
   * by the guest menu only; the till, the shelf and the documents see it.
   */
  menu_hidden?: boolean;
  /**
   * «Не показувати на сайті» (migration 131, track ІМ): kept off the store's
   * website; the till, the shelf and the documents still see it.
   */
  online_hidden?: boolean;
  /**
   * The name the WEBSITE shows (migration 153, track ІМ); null or blank = the
   * till's `name`. The till, the receipts and the price tags never read it.
   * See `online-name.ts`.
   */
  online_name?: string | null;
  /**
   * On the till's home screen (migration 112): the cashier sees it before any
   * folder. Nothing ticked means the home screen is what sells most.
   */
  till_home?: boolean;
  /**
   * The store register this product is sold through (migration 089, ДК2):
   * null or 1 = register 1, 2 = the second ФОП's register. Honoured only
   * while that register is switched on (`fiscal/routing.ts`).
   */
  fiscal_register?: number | null;
  /**
   * Excise goods (track ДК, ДК4-Б, migration 092): beer, alcohol — the
   * register's excise rate is added to the receipt line. Requires a УКТ ЗЕД.
   */
  fiscal_excise?: boolean;
  /** Every unit sold carries its own stamp (a bottle sold whole); only on an excise product. */
  excise_per_unit?: boolean;
  /** УКТ ЗЕД (migration 024 reserved it; ДК4-Б makes it editable): 4–10 digits, or null. */
  fiscal_uktzed?: string | null;
}

/**
 * Excise goods need their УКТ ЗЕД (the receipt line carries it), and a stamp
 * per unit means nothing on goods that are not excise. Checked on the row as
 * it stands after a write, so a create and a partial update are judged alike.
 */
export async function assertExciseShape(client: Pick<typeof pool, 'query'>, storeId: number, productId: number) {
  const row = (
    await client.query(
      `SELECT fiscal_excise, excise_per_unit, fiscal_uktzed FROM pos_products WHERE id = $1 AND store_id = $2`,
      [productId, storeId]
    )
  ).rows[0];
  if (!row) return;
  if (row.excise_per_unit && !row.fiscal_excise) {
    throw new Error('Марка на кожну одиницю — лише для підакцизного товару');
  }
  if (row.fiscal_excise && !row.fiscal_uktzed) {
    throw new Error('Підакцизному товару потрібен код УКТ ЗЕД — він друкується в чеку');
  }
  // A bottle poured by the millilitre (ДК5) is excise goods whose stamp goes on
  // the first pour from it — never one sold whole with a stamp per unit (Д7).
  const bottles = await client.query(
    `SELECT 1 FROM pos_variants WHERE product_id = $1 AND store_id = $2 AND bottle_ml IS NOT NULL LIMIT 1`,
    [productId, storeId]
  );
  if (bottles.rows.length > 0) {
    if (!row.fiscal_excise) {
      throw new Error('Пляшка за маркою — лише для підакцизного товару з кодом УКТ ЗЕД');
    }
    if (row.excise_per_unit) {
      throw new Error(
        'Пляшка, яку відкривають за маркою, не продається з маркою на кожну одиницю — для цілої пляшки заведіть окремий товар'
      );
    }
  }
}

/**
 * A bottle's size in ml (ДК5, migration 093), or null: only for a variant
 * counted in millilitres, whole, and within a sane size.
 */
/**
 * A tech card's «вихід»: whole base units, only on a composite, only where a
 * recipe may hold a recipe (the café) — a florist's bouquet is priced as the
 * sum of its stems (`priceOfComposition`), and a bouquet «per 1900 bouquets»
 * would break that sum. 1 is the same as «for one unit», so it is stored as
 * null and a row never carries two spellings of one fact.
 */
function normalizeRecipeYield(
  raw: unknown,
  current: number | null,
  kind: ProductKind,
  vertical: VerticalDefinition
): number | null {
  const value = raw === undefined ? current : raw === null || raw === '' || raw === 0 ? null : Number(raw);
  if (value == null || value === 1) return null;
  if (!Number.isInteger(value) || value <= 0 || value > 1_000_000) {
    throw new Error('Вихід техкарти — ціле число від 1 до 1000000 в одиниці товару');
  }
  if (kind !== 'composite') throw new Error('Вихід буває лише в техкарти — у складеного товару');
  if (vertical.maxCompositionDepth <= 1) {
    throw new Error('Техкарта на вихід (напівфабрикат на варку) — лише для кафе');
  }
  return value;
}

function normalizeBottleMl(raw: unknown, current: number | null, unit: string): number | null {
  const value = raw === undefined ? current : raw === null || raw === '' || raw === 0 ? null : Number(raw);
  if (value == null) return null;
  if (!Number.isInteger(value) || value <= 0 || value > 100000) {
    throw new Error('Об\'єм пляшки — ціле число мл, від 1 до 100000');
  }
  if (unit !== 'мл') throw new Error('Пляшка за маркою — лише для товару, який рахують у мл');
  return value;
}

/**
 * A composite is only as good as its composition, and a derived one keeps no
 * stock of its own — so the two ways to end up with a silently wrong catalogue
 * (a bouquet made of nothing, a bouquet carrying stock nobody will ever see)
 * are refused at the write, not discovered at the till.
 */
function resolveCompositeShape(
  kind: ProductKind | undefined,
  stockMode: ProductStockMode | undefined,
  fallback: { kind: ProductKind; stock_mode: ProductStockMode } = {
    kind: 'simple',
    stock_mode: 'own',
  }
): { kind: ProductKind; stock_mode: ProductStockMode } {
  const resolvedKind = kind ?? fallback.kind;
  if (resolvedKind !== 'simple' && resolvedKind !== 'composite') {
    throw new CompositeError(`Unknown product kind: ${String(kind)}`);
  }
  if (resolvedKind === 'simple') {
    if (stockMode === 'derived') {
      throw new CompositeError('Only a composite product can have derived stock');
    }
    return { kind: 'simple', stock_mode: 'own' };
  }
  const resolvedMode = stockMode ?? fallback.stock_mode;
  if (resolvedMode !== 'own' && resolvedMode !== 'derived') {
    throw new CompositeError(`Unknown stock_mode: ${String(stockMode)}`);
  }
  return { kind: 'composite', stock_mode: resolvedMode };
}

function assertVariantShape(
  shape: { kind: ProductKind; stock_mode: ProductStockMode },
  components: ComponentInput[] | undefined,
  quantity: number,
  pricePer = 1
): void {
  // A bouquet of weighed stems or a tech card priced by the kilo would need a
  // second arithmetic for the composite's price and its cost — so a weighed
  // variant is a simple product, full stop (TechDocs/grocery/G4_WEIGHED.md).
  if (pricePer > 1 && shape.kind !== 'simple') {
    throw new CompositeError('Складений товар не продається на вагу — зробіть його простим або в штуках');
  }
  if (shape.kind === 'simple') {
    if (components?.length) {
      throw new CompositeError('Only a composite product can have components');
    }
    return;
  }
  if (shape.stock_mode === 'derived') {
    if (!components?.length) {
      throw new CompositeError('A derived composite needs at least one component');
    }
    if (quantity !== 0) {
      throw new CompositeError(
        'A derived composite has no stock of its own — its quantity must be 0'
      );
    }
  }
}

type DbClient = { query: typeof pool.query };

function emptyToNull(value?: string | null): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * The purchase pack: both halves or neither (migration 054). A pack with no
 * name cannot be read off a screen and a name with no number cannot be
 * converted, so half a pair is refused rather than quietly dropped — the
 * receiving clerk would otherwise see a toggle that multiplies by nothing.
 *
 * Takes what the row has today so an update that mentions neither field keeps
 * it, and one that mentions either resolves against the other.
 */
function normalizePack(
  input: { pack_qty?: number | null; pack_label?: string | null },
  current: { pack_qty: number | null; pack_label: string } = { pack_qty: null, pack_label: '' }
): { pack_qty: number | null; pack_label: string } {
  const qty = input.pack_qty === undefined ? current.pack_qty : input.pack_qty;
  const rawLabel = input.pack_label === undefined ? current.pack_label : input.pack_label;
  const label = (rawLabel ?? '').trim();

  if (qty == null && label === '') return { pack_qty: null, pack_label: '' };
  if (qty == null) {
    throw new Error('Вкажіть, скільки одиниць в упаковці, або приберіть її назву');
  }
  if (!Number.isInteger(qty) || qty <= 0) {
    throw new Error('Кількість в упаковці має бути цілим числом більше нуля');
  }
  if (label === '') {
    throw new Error('Вкажіть назву упаковки — наприклад «пляшка»');
  }
  if (label.length > 32) throw new Error('Назва упаковки задовга');
  return { pack_qty: qty, pack_label: label };
}

function normalizeCompareAt(
  priceCents: number,
  compareAt: number | null | undefined
): number | null {
  if (compareAt == null) return null;
  if (compareAt < 0) throw new Error('compare_at_cents must be >= 0');
  if (compareAt <= priceCents) {
    throw new Error('compare_at_cents must be greater than price_cents');
  }
  return compareAt;
}

/**
 * Every product of the store with its variants — or, with `onlyIds`, just
 * those (the menu-change journal reads one card before and after a write and
 * must not read the whole catalogue twice for it).
 */
export async function listProducts(storeId: number, onlyIds?: readonly number[], db: DbClient = pool) {
  const ids = onlyIds ? [...onlyIds] : null;
  const products = await db.query(
    `SELECT p.*, ${GALLERY_ENABLED_SQL} AS gallery_enabled,
            CASE WHEN p.images_version > 0 THEN ${GALLERY_SQL} ELSE '[]'::jsonb END AS gallery
     FROM pos_products p
     WHERE store_id = $1 AND ($2::bigint[] IS NULL OR id = ANY($2::bigint[]))
     ORDER BY name ASC`,
    [storeId, ids]
  );

  const variants = await db.query(
    `SELECT v.*,
            -- Same rule as the catalog: a derived composite's quantity is what
            -- its leaves allow (the recipe expanded, migration 045), not the 0
            -- sitting on its own stock row.
            CASE
              -- A semi-finished written for a batch (116) is counted in its
              -- grams: how many of THOSE the shelves allow is the exact share,
              -- not the per-unit write-off rounded up to a whole gram of salt.
              WHEN p.kind = 'composite' AND p.stock_mode = 'derived' THEN COALESCE((
                SELECT MIN(FLOOR(COALESCE(cs.quantity, 0)::numeric / CASE
                         WHEN v.recipe_yield IS NULL THEN f.quantity_per_unit
                         ELSE COALESCE(f.quantity_exact, f.quantity_per_unit)
                       END))
                FROM pos_product_components_flat f
                LEFT JOIN pos_stock cs
                  ON cs.variant_id = f.leaf_variant_id AND cs.store_id = f.store_id
                WHERE f.store_id = v.store_id AND f.variant_id = v.id
              ), 0)
              ELSE COALESCE(s.quantity, 0)
            END::int AS quantity,
            ${saleCodesSql('v')} AS sale_codes
     FROM pos_variants v
     JOIN pos_products p ON p.id = v.product_id
     LEFT JOIN pos_stock s ON s.variant_id = v.id
     WHERE v.store_id = $1 AND ($2::bigint[] IS NULL OR v.product_id = ANY($2::bigint[]))
     ORDER BY v.product_id, v.label, v.id`,
    [storeId, ids]
  );

  const components = await listComponentsForStore(storeId, db);

  const byProduct = new Map<number, unknown[]>();
  // A size run reads S, M, L, XL — not the alphabet (see verticals/variantOrder.ts).
  for (const row of sortVariantRuns(
    variants.rows,
    (r) => Number(r.product_id),
    (r) => String(r.label ?? '')
  )) {
    const productId = Number(row.product_id);
    const list = byProduct.get(productId) ?? [];
    list.push({
      id: Number(row.id),
      product_id: productId,
      attributes: row.attributes ?? {},
      label: row.label ?? '',
      unit: row.unit ?? '',
      sku: row.sku,
      barcode: row.barcode,
      // The codes covering this variant, most specific first (ЕФ1, migration 138);
      // `sale_code` is the first, as ІМ1's single field read.
      sale_code: (row.sale_codes as string[])[0] ?? null,
      sale_codes: row.sale_codes as string[],
      price_cents: Number(row.price_cents),
      cost_cents: Number(row.cost_cents),
      cost_milli: Number(row.cost_milli),
      compare_at_cents:
        row.compare_at_cents == null ? null : Number(row.compare_at_cents),
      is_active: row.is_active,
      // When the variant was entered: a size added to an old card is newer
      // than the card — what the list's «Відбір» by day reads.
      created_at: row.created_at,
      quantity: Number(row.quantity),
      components: components.get(Number(row.id)) ?? [],
      // How it arrives, not how it is counted (migration 054).
      pack_qty: row.pack_qty == null ? null : Number(row.pack_qty),
      pack_label: String(row.pack_label ?? ''),
      // Poured from a bottle opened by its stamp (ДК5, migration 093).
      bottle_ml: row.bottle_ml == null ? null : Number(row.bottle_ml),
      // The ingredient's usual preparation loss, offered by the recipe editor (migration 104).
      prep_loss_bps: row.prep_loss_bps == null ? null : Number(row.prep_loss_bps),
      // The recipe is written for this many units — a tech card's «вихід» (116).
      recipe_yield: row.recipe_yield == null ? null : Number(row.recipe_yield),
      // What the price is for: 1000 = per kg/l, a weighed variant (migration 075).
      price_per: Number(row.price_per ?? 1),
    });
    byProduct.set(productId, list);
  }

  const productIds = products.rows.map((p) => Number(p.id));
  const tagMap = await getProductTagIds(storeId, productIds, db);
  const groupMap = await listProductGroupIds(storeId, productIds, db);
  const codeMap = await saleCodesByProduct(storeId, ids, db);

  return products.rows.map((p) => ({
    id: Number(p.id),
    name: p.name,
    description: p.description,
    composition: p.composition ?? null,
    allergens: Array.isArray(p.allergens) ? (p.allergens as string[]) : [],
    menu_labels: Array.isArray(p.menu_labels) ? (p.menu_labels as string[]) : [],
    kcal: p.kcal == null ? null : Number(p.kcal),
    strength_tenths: p.strength_tenths == null ? null : Number(p.strength_tenths),
    prep_minutes: p.prep_minutes == null ? null : Number(p.prep_minutes),
    image_url: p.image_url,
    ...editorImages(p),
    is_active: p.is_active,
    needs_review: Boolean(p.needs_review),
    created_from_document_id:
      p.created_from_document_id == null ? null : Number(p.created_from_document_id),
    created_at: p.created_at,
    updated_at: p.updated_at,
    kind: (p.kind === 'composite' ? 'composite' : 'simple') as ProductKind,
    stock_mode: (p.stock_mode === 'derived' ? 'derived' : 'own') as ProductStockMode,
    sellable: p.sellable !== false,
    menu_hidden: p.menu_hidden === true,
    online_hidden: p.online_hidden === true,
    // What the website calls it; null = the till's name (153).
    online_name: (p.online_name as string | null) ?? null,
    till_home: p.till_home === true,
    fiscal_register: p.fiscal_register == null ? null : Number(p.fiscal_register),
    fiscal_excise: p.fiscal_excise === true,
    excise_per_unit: p.excise_per_unit === true,
    fiscal_uktzed: (p.fiscal_uktzed as string | null) ?? null,
    stop_listed_on: dateOnly(p.stop_listed_on),
    tag_ids: tagMap.get(Number(p.id)) ?? [],
    modifier_group_ids: groupMap.get(Number(p.id)) ?? [],
    // The broadcast's codes (ЕФ1, migration 138): each names a set of the variants.
    sale_codes: codeMap.get(Number(p.id)) ?? [],
    variants: byProduct.get(Number(p.id)) ?? [],
  }));
}

export async function getProduct(storeId: number, productId: number) {
  const products = await listProducts(storeId, [productId]);
  return products.find((p) => p.id === productId) ?? null;
}

/** One card as `listProducts` reads it. */
export type ProductView = Awaited<ReturnType<typeof listProducts>>[number];

/**
 * One variant of an existing product: the row, its stock row, the seed movement
 * and — for a composite — its composition. Shared by creating a product, adding
 * a variant and adding a batch of them, so the three cannot drift apart.
 *
 * A variant that arrives without a barcode gets one of the store's own when its
 * vertical says so (`autoBarcode`): the owner of a clothing shop prints a tag
 * for every garment and forgets the button that makes the number. An explicit
 * barcode is never replaced.
 */
async function insertVariantTx(
  client: DbClient,
  storeId: number,
  productId: number,
  shape: { kind: ProductKind; stock_mode: ProductStockMode },
  vertical: VerticalDefinition,
  variant: VariantInput,
  options: { recompute?: boolean } = {}
): Promise<number> {
  if (variant.price_cents == null || variant.price_cents < 0) {
    throw new Error('Variant price must be >= 0');
  }
  const quantity = variant.quantity ?? 0;
  if (quantity < 0) throw new Error('Quantity must be >= 0');
  const derived = normalizeVariant(vertical, variant);
  assertVariantShape(shape, variant.components, quantity, derived.price_per);

  const compareAt = normalizeCompareAt(variant.price_cents, variant.compare_at_cents);
  const pack = normalizePack(variant);
  const bottleMl = normalizeBottleMl(variant.bottle_ml, null, derived.unit);
  // Before the recipe is set below: `setComponents` rebuilds the expanded
  // recipes, and they must already divide by this.
  const recipeYield = normalizeRecipeYield(variant.recipe_yield, null, shape.kind, vertical);
  const barcode =
    emptyToNull(variant.barcode) ??
    (vertical.autoBarcode ? await generateInternalBarcode(storeId, client) : null);
  const variantResult = await client.query(
    `INSERT INTO pos_variants
       (store_id, product_id, attributes, label, unit, sku, barcode, price_cents, cost_milli, compare_at_cents,
        pack_qty, pack_label, price_per, bottle_ml, prep_loss_bps, recipe_yield)
     VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
     RETURNING id`,
    [
      storeId,
      productId,
      JSON.stringify(derived.attributes),
      derived.label,
      derived.unit,
      emptyToNull(variant.sku),
      barcode,
      variant.price_cents,
      // The rounded `cost_cents` follows by the trigger of migration 103.
      costMilliFromInput(variant) ?? 0,
      compareAt,
      pack.pack_qty,
      pack.pack_label,
      // Per kilogram or litre for a unit the vertical weighs (migration 075).
      derived.price_per,
      bottleMl,
      normalizePrepLoss(variant.prep_loss_bps, null),
      recipeYield,
    ]
  );
  const variantId = Number(variantResult.rows[0].id);
  // A bottle poured by the ml only on excise goods (ДК5) — judged now that the row is there.
  if (bottleMl != null) await assertExciseShape(client, storeId, productId);

  await client.query(
    `INSERT INTO pos_stock (variant_id, store_id, quantity)
     VALUES ($1, $2, $3)`,
    [variantId, storeId, quantity]
  );

  if (quantity > 0) {
    await client.query(
      `INSERT INTO pos_stock_movements
         (store_id, variant_id, delta, reason, note)
       VALUES ($1, $2, $3, 'seed', 'Initial stock')`,
      [storeId, variantId, quantity]
    );
  }

  if (shape.kind === 'composite') {
    await setComponents(client, storeId, variantId, variant.components ?? [], options);
  }
  return variantId;
}

/** Insert product+variants+stock inside an open transaction. qty>0 writes seed movement. */
export async function createProductInTx(
  client: DbClient,
  storeId: number,
  input: CreateProductInput,
  /** `recompute: false` — the caller rebuilds the expanded recipes once, at the end (the menu copy). */
  options: { recompute?: boolean } = {}
): Promise<{ productId: number; variantIds: number[] }> {
  if (!input.name?.trim()) throw new Error('Product name is required');
  if (!input.variants?.length) throw new Error('At least one variant is required');

  const shape = resolveCompositeShape(input.kind, input.stock_mode);
  // Said in words before the row's CHECK would say it in SQL (ДК4-Б).
  if (input.excise_per_unit === true && input.fiscal_excise !== true) {
    throw new Error('Марка на кожну одиницю — лише для підакцизного товару');
  }

  const productResult = await client.query(
    `INSERT INTO pos_products
       (store_id, name, description, image_url, needs_review, created_from_document_id,
        kind, stock_mode, one_off, sellable, composition, allergens, menu_hidden, menu_labels,
        kcal, strength_tenths, prep_minutes, fiscal_register, fiscal_excise, excise_per_unit, fiscal_uktzed,
        till_home, online_hidden, online_name)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::text[], $13, $14::text[], $15, $16, $17,
             $18, $19, $20, $21, $22, $23, $24)
     RETURNING id`,
    [
      storeId,
      input.name.trim(),
      emptyToNull(input.description),
      emptyToNull(input.image_url),
      input.needs_review ?? false,
      input.created_from_document_id ?? null,
      shape.kind,
      shape.stock_mode,
      input.one_off ?? false,
      input.sellable ?? true,
      normalizeComposition(input.composition),
      normalizeAllergens(input.allergens),
      input.menu_hidden === true,
      normalizeMenuLabels(input.menu_labels),
      normalizeKcal(input.kcal),
      strengthTenthsOf(input),
      normalizePrepMinutes(input.prep_minutes),
      normalizeFiscalRegister(input.fiscal_register),
      input.fiscal_excise === true,
      input.excise_per_unit === true,
      normalizeUktzed(input.fiscal_uktzed),
      input.till_home === true,
      input.online_hidden === true,
      normalizeOnlineName(input.online_name),
    ]
  );
  const productId = Number(productResult.rows[0].id);
  await assertExciseShape(client, storeId, productId);
  const variantIds: number[] = [];
  const vertical = await loadStoreVertical(client, storeId);

  for (const variant of input.variants) {
    variantIds.push(await insertVariantTx(client, storeId, productId, shape, vertical, variant, options));
  }

  return { productId, variantIds };
}

/**
 * Variants onto an EXISTING product inside an open transaction — what a
 * receipt's stubs on a card become when the document is posted (clothing S1,
 * `stock-documents.service.ts`). Same row, stock row and barcode rules as the
 * owner's batch (`addVariants`), minus the transaction, which is the caller's.
 * Ids come back in input order. A composite is refused: its variants carry a
 * recipe no receipt line can describe.
 */
/**
 * Variants onto an existing product of ANY shape inside an open transaction —
 * a composite's carry their recipe (`components`). The store group's menu copy
 * (СК4, `menu-copy.service.ts`) adds A's sizes to B's card through it; the
 * receipt's stubs keep `insertVariantsTx`, which refuses a composite.
 */
export async function addVariantsInTx(
  client: DbClient,
  storeId: number,
  productId: number,
  variants: VariantInput[],
  options: { recompute?: boolean } = {}
): Promise<number[]> {
  const product = await client.query(`SELECT kind, stock_mode FROM pos_products WHERE id = $1 AND store_id = $2`, [
    productId,
    storeId,
  ]);
  if (product.rows.length === 0) throw new Error('Product not found');
  const shape = resolveCompositeShape(product.rows[0].kind, product.rows[0].stock_mode);
  const vertical = await loadStoreVertical(client, storeId);
  const ids: number[] = [];
  for (const variant of variants) {
    ids.push(await insertVariantTx(client, storeId, productId, shape, vertical, variant, options));
  }
  return ids;
}

export async function insertVariantsTx(
  client: DbClient,
  storeId: number,
  productId: number,
  variants: VariantInput[]
): Promise<number[]> {
  const product = await client.query(
    `SELECT id, name, kind, stock_mode FROM pos_products WHERE id = $1 AND store_id = $2`,
    [productId, storeId]
  );
  if (product.rows.length === 0) throw new Error('Product not found');
  if (product.rows[0].kind !== 'simple') {
    throw new Error(`«${String(product.rows[0].name)}» — складений товар, варіант з приходу до нього не додати`);
  }
  const shape = resolveCompositeShape(product.rows[0].kind, product.rows[0].stock_mode);
  const vertical = await loadStoreVertical(client, storeId);
  const ids: number[] = [];
  for (const variant of variants) {
    ids.push(await insertVariantTx(client, storeId, productId, shape, vertical, variant));
  }
  return ids;
}

export async function createProduct(storeId: number, input: CreateProductInput) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { productId } = await createProductInTx(client, storeId, { ...input, image_url: null });
    await writeImages(client, storeId, productId, input, true);
    await client.query('COMMIT');
    return getProduct(storeId, productId);
  } catch (error) {
    await client.query('ROLLBACK');
    throw await explainTaken(client, storeId, error);
  } finally {
    client.release();
  }
}

/**
 * Reshaping an existing product is where stock can quietly vanish: switching a
 * product to `derived` hides whatever its own `pos_stock` rows hold, and
 * switching away from `composite` orphans the compositions. Both are refused
 * unless the owner has already emptied the thing they would strand.
 */
async function resolveProductShapeChange(
  client: DbClient,
  storeId: number,
  productId: number,
  input: { kind?: ProductKind; stock_mode?: ProductStockMode }
): Promise<{ kind: ProductKind; stock_mode: ProductStockMode }> {
  // Scalar subqueries, not joins: one variant with two components would appear
  // twice in a join, doubling `on_hand` and inflating the variant count past
  // the composed one — so the check would fire on a product that is fine.
  const current = await client.query(
    `SELECT p.kind, p.stock_mode,
            (SELECT COALESCE(SUM(st.quantity), 0)::int
               FROM pos_variants v
               LEFT JOIN pos_stock st ON st.variant_id = v.id
              WHERE v.product_id = p.id AND v.is_active = TRUE) AS on_hand,
            (SELECT COUNT(*)::int FROM pos_variants v
              WHERE v.product_id = p.id AND v.is_active = TRUE) AS variant_count,
            (SELECT COUNT(DISTINCT c.variant_id)::int
               FROM pos_product_components c
               JOIN pos_variants v ON v.id = c.variant_id
              WHERE v.product_id = p.id AND v.is_active = TRUE) AS composed_variants,
            (SELECT COUNT(*)::int FROM pos_variants v
              WHERE v.product_id = p.id AND v.is_active = TRUE AND v.price_per > 1) AS weighed_variants
     FROM pos_products p
     WHERE p.id = $1 AND p.store_id = $2`,
    [productId, storeId]
  );
  if (current.rows.length === 0) throw new Error('Product not found');
  const row = current.rows[0];
  const shape = resolveCompositeShape(input.kind, input.stock_mode, {
    kind: row.kind === 'composite' ? 'composite' : 'simple',
    stock_mode: row.stock_mode === 'derived' ? 'derived' : 'own',
  });

  if (shape.kind === 'composite' && Number(row.weighed_variants) > 0) {
    throw new CompositeError('Складений товар не продається на вагу — спершу переведіть варіанти в штуки');
  }
  if (shape.stock_mode === 'derived' && Number(row.on_hand) !== 0) {
    throw new CompositeError(
      'Sell or write off the remaining stock before switching to derived stock'
    );
  }
  if (shape.kind === 'composite' && shape.stock_mode === 'derived') {
    if (Number(row.composed_variants) < Number(row.variant_count)) {
      throw new CompositeError('Every variant of a derived composite needs a composition');
    }
  }
  if (shape.kind === 'simple' && Number(row.composed_variants) > 0) {
    // Deleting the compositions here would be silent data loss, and they are
    // exactly the thing that is tedious to re-enter. Make it the owner's call.
    throw new CompositeError('Clear the composition of every variant before making it simple');
  }
  return shape;
}

export async function updateProduct(
  storeId: number,
  productId: number,
  input: Partial<
    Pick<
      CreateProductInput,
      | 'name'
      | 'description'
      | 'composition'
      | 'allergens'
      | 'menu_labels'
      | 'kcal'
      | 'strength_tenths'
      | 'strength_percent'
      | 'prep_minutes'
      | 'kind'
      | 'stock_mode'
      | 'sellable'
      | 'menu_hidden'
      | 'online_hidden'
      | 'online_name'
      | 'till_home'
      | 'fiscal_register'
      | 'fiscal_excise'
      | 'excise_per_unit'
      | 'fiscal_uktzed'
    >
  > & GalleryInput & {
    is_active?: boolean;
    needs_review?: boolean;
  }
) {
  const sets: string[] = ['updated_at = NOW()'];
  const values: unknown[] = [];
  let i = 1;
  const reshaping = input.kind !== undefined || input.stock_mode !== undefined;

  // A reshape is a recipe write in disguise: flipping a semi-finished product
  // between made-in-advance and made-when-sold changes whether every dish
  // above it sees a leaf or an expansion. So it runs in a transaction, under
  // the store's recipe lock, and rebuilds the expanded recipes before commit.
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (reshaping) {
      await lockRecipes(client, storeId);
      const shape = await resolveProductShapeChange(client, storeId, productId, input);
      sets.push(`kind = $${i++}`);
      values.push(shape.kind);
      sets.push(`stock_mode = $${i++}`);
      values.push(shape.stock_mode);
    }

    if (input.name !== undefined) {
      sets.push(`name = $${i++}`);
      values.push(input.name.trim());
    }
    if (input.description !== undefined) {
      sets.push(`description = $${i++}`);
      values.push(emptyToNull(input.description));
    }
    if (input.composition !== undefined) {
      sets.push(`composition = $${i++}`);
      values.push(normalizeComposition(input.composition));
    }
    if (input.allergens !== undefined) {
      sets.push(`allergens = $${i++}::text[]`);
      values.push(normalizeAllergens(input.allergens));
    }
    if (input.menu_labels !== undefined) {
      // Replaced wholesale, like `allergens`: «take this label off» is `[]`.
      sets.push(`menu_labels = $${i++}::text[]`);
      values.push(normalizeMenuLabels(input.menu_labels));
    }
    // The facts line's numbers (F14): absent = leave, null or '' = clear.
    if (input.kcal !== undefined) {
      sets.push(`kcal = $${i++}`);
      values.push(normalizeKcal(input.kcal));
    }
    if (input.strength_tenths !== undefined || input.strength_percent !== undefined) {
      sets.push(`strength_tenths = $${i++}`);
      values.push(strengthTenthsOf(input));
    }
    if (input.prep_minutes !== undefined) {
      sets.push(`prep_minutes = $${i++}`);
      values.push(normalizePrepMinutes(input.prep_minutes));
    }
    await writeImages(client, storeId, productId, input);
    if (input.is_active !== undefined) {
      sets.push(`is_active = $${i++}`);
      values.push(input.is_active);
    }
    if (input.sellable !== undefined) {
      sets.push(`sellable = $${i++}`);
      values.push(Boolean(input.sellable));
    }
    if (input.menu_hidden !== undefined) {
      sets.push(`menu_hidden = $${i++}`);
      values.push(Boolean(input.menu_hidden));
    }
    if (input.online_hidden !== undefined) {
      sets.push(`online_hidden = $${i++}`);
      values.push(Boolean(input.online_hidden));
    }
    // The website's name (153): absent = leave, blank = «the till's name». It
    // clears no review flag — it says nothing about the card itself.
    if (input.online_name !== undefined) {
      sets.push(`online_name = $${i++}`);
      values.push(normalizeOnlineName(input.online_name));
    }
    if (input.till_home !== undefined) {
      sets.push(`till_home = $${i++}`);
      values.push(Boolean(input.till_home));
    }
    if (input.fiscal_register !== undefined) {
      sets.push(`fiscal_register = $${i++}`);
      values.push(normalizeFiscalRegister(input.fiscal_register));
    }
    // Excise goods (ДК4-Б). Switching excise off takes the per-unit stamp
    // with it, so the CHECK never trips on a product the owner un-marks.
    if (input.fiscal_excise !== undefined) {
      sets.push(`fiscal_excise = $${i++}`);
      values.push(Boolean(input.fiscal_excise));
      if (input.fiscal_excise === false && input.excise_per_unit === undefined) {
        sets.push(`excise_per_unit = FALSE`);
      }
    }
    if (input.excise_per_unit !== undefined) {
      if (input.excise_per_unit === true && input.fiscal_excise === false) {
        throw new Error('Марка на кожну одиницю — лише для підакцизного товару');
      }
      sets.push(`excise_per_unit = $${i++}`);
      values.push(Boolean(input.excise_per_unit));
    }
    if (input.fiscal_uktzed !== undefined) {
      sets.push(`fiscal_uktzed = $${i++}`);
      values.push(normalizeUktzed(input.fiscal_uktzed));
    }
    if (input.needs_review !== undefined) {
      sets.push(`needs_review = $${i++}`);
      values.push(input.needs_review);
    } else if (
      input.name !== undefined ||
      input.description !== undefined ||
      input.composition !== undefined ||
      input.allergens !== undefined ||
      input.menu_labels !== undefined ||
      input.kcal !== undefined ||
      input.strength_tenths !== undefined ||
      input.strength_percent !== undefined ||
      input.prep_minutes !== undefined
    ) {
      // A cover or gallery edit alone must not publish internal receiving notes.
      sets.push(`needs_review = FALSE`);
    }

    values.push(productId, storeId);
    const result = await client.query(
      `UPDATE pos_products
       SET ${sets.join(', ')}
       WHERE id = $${i++} AND store_id = $${i}
       RETURNING id`,
      values
    );
    if (result.rows.length === 0) throw new Error('Product not found');
    await assertExciseShape(client, storeId, productId);
    if (reshaping) {
      // A simple product has no recipe, so no «вихід» either (the composition
      // itself had to be cleared before this shape change was allowed).
      await client.query(
        `UPDATE pos_variants SET recipe_yield = NULL, updated_at = NOW()
         WHERE product_id = $1 AND store_id = $2 AND recipe_yield IS NOT NULL
           AND (SELECT kind FROM pos_products WHERE id = $1) = 'simple'`,
        [productId, storeId]
      );
      await recomputeFlat(client, storeId);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  return getProduct(storeId, productId);
}

/** The product a variant is being added to, with the shape every variant must fit. */
async function loadProductShape(storeId: number, productId: number) {
  const product = await pool.query(
    `SELECT id, kind, stock_mode FROM pos_products WHERE id = $1 AND store_id = $2`,
    [productId, storeId]
  );
  if (product.rows.length === 0) throw new Error('Product not found');
  return resolveCompositeShape(product.rows[0].kind, product.rows[0].stock_mode);
}

export async function addVariant(storeId: number, productId: number, variant: VariantInput) {
  const shape = await loadProductShape(storeId, productId);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const vertical = await loadStoreVertical(client, storeId);
    await insertVariantTx(client, storeId, productId, shape, vertical, variant);
    await client.query('COMMIT');
    return getProduct(storeId, productId);
  } catch (error) {
    await client.query('ROLLBACK');
    throw await explainTaken(client, storeId, error);
  } finally {
    client.release();
  }
}

/** The most variants one batch may add — a colour × size matrix is a few dozen. */
export const MAX_VARIANT_BATCH = 200;

/**
 * Several variants in ONE transaction — the size × colour matrix of a garment
 * (TechDocs/POS_CLOTHING.md, C1). All of them or none: a clash on the fortieth
 * leaves nothing half-added, and the answer says WHICH article or barcode was
 * taken (`describeUniqueViolation`) so the owner can fix that one row.
 */
export async function addVariants(storeId: number, productId: number, variants: VariantInput[]) {
  if (!Array.isArray(variants) || variants.length === 0) {
    throw new Error('Додайте хоча б один варіант');
  }
  if (variants.length > MAX_VARIANT_BATCH) {
    throw new Error(`За один раз можна додати не більше ${MAX_VARIANT_BATCH} варіантів`);
  }
  const shape = await loadProductShape(storeId, productId);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const vertical = await loadStoreVertical(client, storeId);
    for (const variant of variants) {
      await insertVariantTx(client, storeId, productId, shape, vertical, variant);
    }
    await client.query('COMMIT');
    return getProduct(storeId, productId);
  } catch (error) {
    await client.query('ROLLBACK');
    throw await explainTaken(client, storeId, error);
  } finally {
    client.release();
  }
}

/**
 * A unique-index violation on an article or a barcode, in the owner's words and
 * naming the value; anything else comes back unchanged. The index is the
 * authority (`idx_pos_variants_store_sku` / `_barcode`) — this only reads its
 * complaint. The error keeps its pg `code`, so the route still answers 409.
 */
function describeUniqueViolation(error: unknown): unknown {
  const e = error as { code?: string; detail?: string; constraint?: string };
  if (e?.code !== '23505') return error;
  const value = /=\((?:[^,]*,\s*)?([^)]*)\)/.exec(e.detail ?? '')?.[1]?.trim();
  const what = /barcode/.test(e.constraint ?? '')
    ? 'Штрихкод'
    : /sale_code/.test(e.constraint ?? '')
      ? 'Код продажу'
      : /sku/.test(e.constraint ?? '')
        ? 'Артикул'
        : null;
  if (!what) return error;
  const out = new Error(`${what}${value ? ` «${value}»` : ''} вже є в магазині`) as Error & { code?: string };
  out.code = '23505';
  return out;
}

/**
 * The same sentence, plus WHO holds the code when the owner cannot see them:
 * `idx_pos_variants_store_sku` / `_barcode` do not look at `is_active`, so an
 * archived variant (or a whole archived card) keeps its article and barcode,
 * and neither the list's search nor the card shows it. Read after the
 * rollback on the SAME client — it is idle and still checked out, and taking
 * a second connection while holding the first is how a busy pool answers the
 * plain sentence two seconds late. A failed read leaves the plain sentence.
 */
async function explainTaken(client: DbClient, storeId: number, error: unknown): Promise<unknown> {
  const out = describeUniqueViolation(error);
  const e = error as { code?: string; detail?: string; constraint?: string };
  if (e?.code !== '23505' || out === error || !(out instanceof Error)) return out;
  const column = /barcode/.test(e.constraint ?? '') ? 'barcode' : /sku/.test(e.constraint ?? '') ? 'sku' : null;
  const value = /=\((?:[^,]*,\s*)?([^)]*)\)/.exec(e.detail ?? '')?.[1]?.trim();
  if (!column || !value) return out;
  try {
    const holder = await client.query(
      `SELECT v.label, v.is_active, p.name, p.is_active AS product_active
         FROM pos_variants v
         JOIN pos_products p ON p.id = v.product_id
        WHERE v.store_id = $1 AND v.${column} = $2
        LIMIT 1`,
      [storeId, value]
    );
    const row = holder.rows[0];
    if (!row || (row.is_active && row.product_active)) return out;
    const label = String(row.label ?? '').trim();
    out.message += !row.product_active
      ? ` — у товарі «${String(row.name)}», який в архіві. Поверніть товар з архіву або дайте інший код.`
      : ` — в архівному варіанті${label ? ` «${label}»` : ''} товару «${String(row.name)}». Поверніть варіант з архіву в картці товару або дайте інший код.`;
  } catch {
    /* the plain sentence stands */
  }
  return out;
}

export async function updateVariant(
  storeId: number,
  variantId: number,
  input: Partial<VariantInput> & { is_active?: boolean }
) {
  const current = await pool.query(
    `SELECT v.*, p.kind, p.stock_mode
     FROM pos_variants v
     JOIN pos_products p ON p.id = v.product_id
     WHERE v.id = $1 AND v.store_id = $2`,
    [variantId, storeId]
  );
  if (current.rows.length === 0) throw new Error('Variant not found');
  const row = current.rows[0];
  const shape = resolveCompositeShape(row.kind, row.stock_mode);
  if (input.components !== undefined && shape.kind === 'simple') {
    throw new CompositeError('Only a composite product can have components');
  }
  if (
    input.components !== undefined &&
    shape.stock_mode === 'derived' &&
    input.components.length === 0
  ) {
    throw new CompositeError('A derived composite needs at least one component');
  }

  const price =
    input.price_cents !== undefined ? input.price_cents : Number(row.price_cents);
  if (price < 0) throw new Error('Variant price must be >= 0');

  let compareAt: number | null =
    row.compare_at_cents == null ? null : Number(row.compare_at_cents);
  if (input.compare_at_cents !== undefined) {
    compareAt = normalizeCompareAt(price, input.compare_at_cents);
  } else if (compareAt != null && compareAt <= price) {
    throw new Error('compare_at_cents must be greater than price_cents');
  }

  // The attribute bag is replaced wholesale, never merged key by key: the admin
  // form sends the whole set, and merging would make "clear this attribute"
  // unexpressible — the same trap the COALESCE form below fell into for `sku`.
  // `label` is always recomputed; it is a projection of the bag, not an input.
  const pack = normalizePack(input, {
    pack_qty: row.pack_qty == null ? null : Number(row.pack_qty),
    pack_label: String(row.pack_label ?? ''),
  });

  const vertical = await loadStoreVertical(pool, storeId);
  const derived = normalizeVariant(vertical, {
    attributes: input.attributes === undefined ? (row.attributes ?? {}) : input.attributes,
    unit: input.unit === undefined ? row.unit : input.unit,
  });
  if (derived.price_per > 1 && shape.kind !== 'simple') {
    throw new CompositeError('Складений товар не продається на вагу — зробіть його простим або в штуках');
  }
  const bottleMl = normalizeBottleMl(
    input.bottle_ml,
    row.bottle_ml == null ? null : Number(row.bottle_ml),
    derived.unit
  );
  const currentYield = row.recipe_yield == null ? null : Number(row.recipe_yield);
  const recipeYield = normalizeRecipeYield(input.recipe_yield, currentYield, shape.kind, vertical);

  // Resolve every column against the row we already read, then write them all.
  // The previous COALESCE form could not express "clear this field": an empty
  // sku/barcode became NULL, which COALESCE then read as "keep the old value",
  // so a SKU could be set but never removed.
  const client = await pool.connect();
  let productId: number;
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `UPDATE pos_variants
       SET
         attributes = $1::jsonb,
         label = $2,
         unit = $3,
         sku = $4,
         barcode = $5,
         price_cents = $6,
         cost_milli = $7,
         is_active = $8,
         compare_at_cents = $9,
         pack_qty = $10,
         pack_label = $11,
         price_per = $14,
         bottle_ml = $15,
         prep_loss_bps = $16,
         recipe_yield = $17,
         updated_at = NOW()
       WHERE id = $12 AND store_id = $13
       RETURNING product_id`,
      [
        JSON.stringify(derived.attributes),
        derived.label,
        derived.unit,
        input.sku === undefined ? (row.sku ?? null) : emptyToNull(input.sku),
        input.barcode === undefined ? (row.barcode ?? null) : emptyToNull(input.barcode),
        price,
        // An older client sends back the rounded figure it read: that is not
        // a new price, and the precise one stays (`costMilliFromInput`).
        costMilliFromInput(input, Number(row.cost_milli)) ?? Number(row.cost_milli),
        input.is_active === undefined ? row.is_active : input.is_active,
        compareAt,
        pack.pack_qty,
        pack.pack_label,
        variantId,
        storeId,
        // Re-derived with the unit: the price means per kg exactly while the
        // variant is in a unit the vertical weighs (migration 075).
        derived.price_per,
        bottleMl,
        normalizePrepLoss(input.prep_loss_bps, row.prep_loss_bps == null ? null : Number(row.prep_loss_bps)),
        recipeYield,
      ]
    );
    productId = Number(result.rows[0].product_id);
    if (input.components !== undefined) {
      await setComponents(client, storeId, variantId, input.components);
    } else if (recipeYield !== currentYield) {
      // A new «вихід» changes every share below it, in this recipe and in
      // every dish that holds it — a recipe write with no composition in it.
      await lockRecipes(client, storeId);
      await recomputeFlat(client, storeId);
    }
    await assertExciseShape(client, storeId, productId);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw await explainTaken(client, storeId, error);
  } finally {
    client.release();
  }
  return getProduct(storeId, productId);
}

export async function archiveProduct(storeId: number, productId: number) {
  const result = await pool.query(
    `UPDATE pos_products
     SET is_active = FALSE, updated_at = NOW()
     WHERE id = $1 AND store_id = $2
     RETURNING id`,
    [productId, storeId]
  );
  if (result.rows.length === 0) throw new Error('Product not found');
  await pool.query(
    `UPDATE pos_variants SET is_active = FALSE, updated_at = NOW()
     WHERE product_id = $1 AND store_id = $2`,
    [productId, storeId]
  );
  // An archived card gives its «коди продажу» back (ЕФ1, migration 138).
  await archiveProductSaleCodes(pool, storeId, productId);
  return getProduct(storeId, productId);
}

/**
 * Back from the archive: the card and every variant on it, in one transaction.
 * The mirror of `archiveProduct`, which takes all the variants down with the
 * card — so all of them come back, including one archived on its own before;
 * the owner archives that one again from the card. Stock, prices and barcodes
 * were never touched by archiving and are not touched here.
 */
export async function restoreProduct(storeId: number, productId: number) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `UPDATE pos_products
       SET is_active = TRUE, updated_at = NOW()
       WHERE id = $1 AND store_id = $2
       RETURNING id`,
      [productId, storeId]
    );
    if (result.rows.length === 0) throw new Error('Product not found');
    await client.query(
      `UPDATE pos_variants SET is_active = TRUE, updated_at = NOW()
       WHERE product_id = $1 AND store_id = $2 AND is_active = FALSE`,
      [productId, storeId]
    );
    await restoreProductSaleCodes(client, storeId, productId);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    // An archived card gave its «коди продажу» back (138); if another took one
    // meanwhile, bringing this one back says which code, never a pg error.
    throw describeUniqueViolation(error);
  } finally {
    client.release();
  }
  return getProduct(storeId, productId);
}

/**
 * «На головну» / «Прибрати з головної» for many cards at once (migration 112).
 * Another store's ids and archived cards are left alone; the answer is the ids
 * that actually changed, which is what the menu journal records.
 */
export async function setTillHome(
  storeId: number,
  productIds: readonly number[],
  on: boolean
): Promise<number[]> {
  const ids = [...new Set(productIds.map(Number))].filter((id) => Number.isInteger(id) && id > 0);
  if (ids.length === 0) return [];
  const result = await pool.query(
    `UPDATE pos_products SET till_home = $3, updated_at = NOW()
     WHERE store_id = $1 AND id = ANY($2::bigint[]) AND is_active AND till_home <> $3
     RETURNING id`,
    [storeId, ids, on]
  );
  return result.rows.map((row) => Number(row.id));
}

/** How many of the store's sellers the till's home screen ranks (`popularRanks`). */
export const POPULAR_LIMIT = 24;
/** Over how many days of the store's calendar, today included. */
export const POPULAR_DAYS = 30;

/**
 * What sold most in the last 30 days of the store's calendar, 1 = most — the
 * till's home screen while the owner has ticked nothing (migration 112).
 * Counted the way «Популярні товари» count: purchases, a weighing being one,
 * refunded units not counted, voided receipts not at all; a tie goes to what
 * sold last. Only live cards on the menu are ranked.
 */
export async function popularRanks(
  storeId: number,
  clock: { timezone: string; today: string }
): Promise<Map<number, number>> {
  const purchases = `SUM(CASE WHEN si.price_per > 1 THEN (si.quantity > si.refunded_quantity)::int
                              ELSE si.quantity - si.refunded_quantity END)`;
  const result = await pool.query(
    `SELECT v.product_id
     FROM pos_sale_items si
     JOIN pos_sales s ON s.id = si.sale_id
     JOIN pos_variants v ON v.id = si.variant_id
     JOIN pos_products p ON p.id = v.product_id
     WHERE s.store_id = $1
       AND s.status <> 'voided'
       AND s.created_at >= (($2::date - ($4::int - 1))::timestamp AT TIME ZONE $3)
       AND p.is_active AND p.sellable AND NOT p.one_off
     GROUP BY v.product_id
     HAVING ${purchases} > 0
     ORDER BY ${purchases} DESC, MAX(s.created_at) DESC, v.product_id
     LIMIT $5`,
    [storeId, clock.today, clock.timezone, POPULAR_DAYS, POPULAR_LIMIT]
  );
  return new Map(result.rows.map((row, i) => [Number(row.product_id), i + 1]));
}

export async function archiveVariant(storeId: number, variantId: number) {
  const result = await pool.query(
    `UPDATE pos_variants
     SET is_active = FALSE, updated_at = NOW()
     WHERE id = $1 AND store_id = $2
     RETURNING product_id`,
    [variantId, storeId]
  );
  if (result.rows.length === 0) throw new Error('Variant not found');
  return getProduct(storeId, Number(result.rows[0].product_id));
}

/**
 * Mint a store-local barcode for an item whose tag will not scan.
 *
 * The counter is global and non-transactional, so a code handed out and never
 * saved is simply a gap — nothing is reserved or held. The authority for
 * uniqueness stays where it belongs, on `idx_pos_variants_store_barcode` at
 * INSERT time.
 *
 * The retry loop is not there for sequence collisions, which cannot happen. It
 * covers the two ways a `29…` code can already exist: an operator typing one in
 * by hand, and a database restored from a partial dump with a rewound sequence.
 */
export async function generateInternalBarcode(
  storeId: number,
  db: DbClient = pool
): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const seq = await db.query<{ n: string }>(
      `SELECT nextval('pos_internal_barcode_seq')::bigint AS n`
    );
    const barcode = buildInternalBarcode(Number(seq.rows[0].n));
    const taken = await db.query(
      `SELECT 1 FROM pos_variants WHERE store_id = $1 AND barcode = $2 LIMIT 1`,
      [storeId, barcode]
    );
    if (taken.rows.length === 0) return barcode;
  }
  throw new Error('Не вдалося згенерувати вільний штрихкод');
}

/**
 * What the shop's article numbering looks like, and what the next number in
 * each series would be (`sku-series.ts` for why this is a suggestion rather
 * than a mint).
 *
 * `tagIds` are the card's own categories, when it has any: the strongest answer
 * to "which series was this kind of goods in?" is what every other product in
 * the same category uses, and it costs one EXISTS to find out. Sharing ANY tag
 * counts — a card usually carries several (a type and an age), and only one of
 * them is the one the numbering follows.
 *
 * Archived variants are read too, marked as such. Their articles are still
 * taken — `idx_pos_variants_store_sku` does not look at `is_active` — so the
 * suggestion steps over them; but the numbering itself is what the live goods
 * carry. A variant is out of it when either it or its card is archived.
 */
export async function listSkuSeries(
  storeId: number,
  tagIds: number[] = [],
  db: DbClient = pool
): Promise<SkuSeries[]> {
  const inTag =
    tagIds.length === 0
      ? 'FALSE'
      : 'EXISTS (SELECT 1 FROM pos_product_tags pt ' +
        'WHERE pt.product_id = p.id AND pt.tag_id = ANY($2))';
  const result = await db.query<{ sku: string; name: string; in_tag: boolean; archived: boolean }>(
    `SELECT v.sku, p.name, ${inTag} AS in_tag,
            NOT (v.is_active AND p.is_active) AS archived
       FROM pos_variants v
       JOIN pos_products p ON p.id = v.product_id
      WHERE v.store_id = $1
        -- Non-digits then digits, the same shape \`skuSeries\` groups on, so an
        -- article like «068-130» never reaches it and never becomes a series.
        AND v.sku ~ '^[^0-9]*[0-9]+$'`,
    tagIds.length === 0 ? [storeId] : [storeId, tagIds]
  );
  return skuSeries(
    result.rows.map((row) => ({
      sku: row.sku,
      productName: row.name,
      inTag: row.in_tag,
      archived: row.archived,
    }))
  );
}

/**
 * A DATE column as `YYYY-MM-DD`, whether pg handed it over as text (a `::text`
 * cast) or as the local-midnight Date its default parser makes of a DATE.
 */
function dateOnly(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) {
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${value.getFullYear()}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}

/** The most cards one page of the till's catalogue may ask for. */
export const CATALOG_PAGE_MAX = 500;

export async function getCatalog(
  storeId: number,
  opts: {
    q?: string;
    barcode?: string;
    tag_id?: number;
    snapshot?: boolean;
    /**
     * Also return products that are not on the menu (`sellable = FALSE`).
     * The stock count on the till finds what it counts through this same
     * endpoint, and a café counts its milk — without this the one screen
     * that must see an ingredient would be the one that cannot.
     */
    includeUnsellable?: boolean;
    /** The store's vertical, when the caller already has it. Read otherwise. */
    vertical?: VerticalDefinition;
    /**
     * The till's home screen (migration 112): the ticked products and the
     * ranked sellers, every variant of each, uncapped. The till chooses
     * between the two itself, offline as online.
     */
    home?: boolean;
    /**
     * A page of PRODUCTS, never a cut through one: `limit` cards from the
     * `offset`-th, in the catalogue's order. Without `limit` the answer keeps
     * the old 200-variant cap an older till expects.
     */
    limit?: number;
    offset?: number;
    /**
     * ONE word read as a code (track ТП, `searchCode.ts`): a barcode, a whole
     * article, a number in one of the store's series, a corrected series
     * letter, a «код продажу». Only the hits, best reading first, each with
     * `code_match`; `barcode` wins over it and it wins over `q`.
     */
    code?: string;
    /** The scanner's path: only a barcode and a whole article (`codeQuery`'s `scan`). */
    scan?: boolean;
  } = {}
): Promise<CatalogItem[]> {
  // One read for the vertical and «today»: the stop-list below is a day.
  const clock = await storeClock(pool, storeId);
  const vertical = opts.vertical ?? clock.vertical;
  const params: unknown[] = [storeId];
  const conditions = [
    'p.store_id = $1',
    'p.is_active = TRUE',
    'v.is_active = TRUE',
  ];
  // The one place `sellable` is read (migration 044): an ingredient exists for
  // the shelf, the documents and the recipes, and this query is the till.
  if (!opts.includeUnsellable) conditions.push('p.sellable = TRUE');

  const snapshot = Boolean(opts.snapshot);

  if (!snapshot && opts.tag_id) {
    const tagIds = await resolveTagFilterIds(storeId, opts.tag_id);
    params.push(tagIds);
    conditions.push(
      `EXISTS (
         SELECT 1 FROM pos_product_tags pt
         WHERE pt.product_id = p.id AND pt.tag_id = ANY($${params.length}::bigint[])
       )`
    );
  }

  let code: CodeQuery | null = null;
  if (!snapshot && opts.barcode?.trim()) {
    params.push(opts.barcode.trim());
    conditions.push(`v.barcode = $${params.length}`);
  } else if (!snapshot && opts.code != null) {
    // The series and the code are judged on the rows the till may sell — the
    // same rows the offline till holds — by the same pure functions, so both
    // find the same thing. One store's articles are a few thousand short
    // strings, and this runs for one word only — what can never be a code
    // (empty, two words, a pasted paragraph) reads nothing at all.
    if (!codeQuery(opts.code, [])) return [];
    const where = conditions.join(' AND ');
    const scope = params.slice();
    const base = await pool.query<{ id: string; sku: string | null; barcode: string | null }>(
      `SELECT v.id, v.sku, v.barcode
         FROM pos_variants v
         JOIN pos_products p ON p.id = v.product_id
        WHERE ${where}`,
      scope
    );
    code = codeQuery(opts.code, seriesOf(base.rows.map((row) => row.sku)), { scan: opts.scan });
    if (!code) return [];
    const read = code;
    const ids = base.rows.filter((row) => matchesCode(row, read) !== null).map((row) => Number(row.id));
    if (read.saleCode !== '') {
      const bySale = await pool.query<{ id: string }>(
        `SELECT v.id FROM pos_variants v JOIN pos_products p ON p.id = v.product_id
          WHERE ${where} AND ${saleCodeMatchSql(scope.length + 1)}`,
        [...scope, read.saleCode]
      );
      ids.push(...bySale.rows.map((row) => Number(row.id)));
    }
    if (ids.length === 0) return [];
    params.push(ids);
    conditions.push(`v.id = ANY($${params.length}::bigint[])`);
  } else if (!snapshot && searchTokens(opts.q).length > 0) {
    // Every WORD has to match something about the variant (`searchTokens`), in
    // any order: «зайчик 86» is a product and a size, and no single field holds
    // both. The label covers whatever the vertical puts in it; the `inSearch`
    // attributes cover what it does not (a florist searching by country). A
    // range typed «98/104» finds the one saved «98-104» — both sides are folded
    // the same way — and a short number is a size, never an EAN fragment.
    // `pos/src/offline/catalog-filter.ts` mirrors all of this for the offline till.
    const searchKeys = searchableAttributeKeys(vertical);
    params.push(searchKeys);
    const keysIdx = params.length;
    const fold = (column: string) => `translate(lower(${column}), '–—/', '---')`;
    for (const token of searchTokens(opts.q)) {
      params.push(`%${escapeLike(token.text)}%`);
      const idx = params.length;
      // A short number is a size: it finds an article or a barcode only when
      // that IS the number, never as a fragment of an EAN.
      // A «код продажу» (ІМ1) is matched whole, folded as it is stored, so
      // «а12» finds «A12» and «A1» never finds «A12».
      let saleCode: string;
      try {
        saleCode = normalizeSaleCode(token.text) ?? '';
      } catch {
        saleCode = '';
      }
      params.push(saleCode);
      const codeIdx = params.length;
      // A code names a set of the card's variants (ЕФ1, migration 138): every
      // variant in it is found.
      const bySaleCode = `OR ($${codeIdx} <> '' AND ${saleCodeMatchSql(codeIdx)})
        `;
      let codes: string;
      if (token.shortNumber) {
        params.push(token.text);
        const exact = params.length;
        codes = `OR lower(COALESCE(v.sku, '')) = $${exact}
        OR COALESCE(v.barcode, '') = $${exact}
        `;
      } else {
        codes = `OR ${fold("COALESCE(v.sku, '')")} LIKE $${idx}
        OR ${fold("COALESCE(v.barcode, '')")} LIKE $${idx}
        `;
      }
      conditions.push(
        `(${fold('p.name')} LIKE $${idx}
        OR ${fold('v.label')} LIKE $${idx}
        ${codes}${bySaleCode}OR EXISTS (
             SELECT 1 FROM jsonb_each_text(v.attributes) attr
             WHERE attr.key = ANY($${keysIdx}::text[]) AND ${fold('attr.value')} LIKE $${idx}
           ))`
      );
    }
  }

  // Read for the two answers a till builds its home screen from — the
  // snapshot and `home` — and left out of every other (a scan, a folder), so
  // a scan costs no aggregate over 30 days of sales.
  // A code's hits are never the home screen nor a page of it.
  const home = Boolean(opts.home) && !code;
  const ranks = snapshot || home ? await popularRanks(storeId, clock) : new Map<number, number>();
  if (!snapshot && home) {
    params.push([...ranks.keys()]);
    conditions.push(`(p.till_home OR p.id = ANY($${params.length}::bigint[]))`);
  }

  const paged = !snapshot && !home && !code && opts.limit != null;
  if (paged) {
    const pageSize = Math.min(Math.max(Math.trunc(Number(opts.limit)) || 1, 1), CATALOG_PAGE_MAX);
    const offset = Math.max(Math.trunc(Number(opts.offset ?? 0)) || 0, 0);
    // Which cards, first; then every variant of them. The conditions name only
    // `p` and `v`, so the same WHERE serves both reads.
    const page = await pool.query(
      `SELECT p.id
       FROM pos_variants v
       JOIN pos_products p ON p.id = v.product_id
       WHERE ${conditions.join(' AND ')}
       GROUP BY p.id, p.name
       ORDER BY p.name ASC, p.id ASC
       LIMIT ${pageSize} OFFSET ${offset}`,
      params
    );
    params.push(page.rows.map((row) => Number(row.id)));
    conditions.push(`p.id = ANY($${params.length}::bigint[])`);
  }

  // A code's hits are ranked and cut to whole cards by `orderCodeHits` below,
  // so the 200-row cap — which cuts by NAME — must not reach them first.
  const limit = snapshot || home || paged || code ? 10000 : 200;

  const result = await pool.query(
    `SELECT
       v.id AS variant_id,
       p.id AS product_id,
       p.name AS product_name,
       v.attributes,
       v.label,
       v.unit,
       -- How it arrives, beside how it is counted (migration 054). The till
       -- needs it because the stock count is the one screen there that types a
       -- quantity in, and it rides into the offline snapshot for free.
       v.pack_qty,
       v.pack_label,
       v.bottle_ml,
       v.sku,
       v.barcode,
       ${saleCodesSql('v')} AS sale_codes,
       v.price_cents,
       v.compare_at_cents,
       -- 1000 for a weighed variant: the price is per kg/l over whole grams
       -- (migration 075). The till prices the line from it and never merges
       -- two weighings, so it rides into the offline snapshot like the price.
       v.price_per,
       -- What the till may offer, which is not the same as what is on the
       -- shelf: a parked cart holds its stems (migration 042), and a bouquet
       -- waiting on the counter has already taken its roses out of the fridge
       -- as far as the next customer is concerned. GREATEST(…, 0) because a
       -- sale is allowed to drive stock negative and a negative offer is not
       -- a fact about anything.
       --
       -- A derived composite has no stock of its own: what it can sell is what
       -- its leaves allow (the recipe expanded to shelves, migration 045),
       -- each of them net of what they are holding. An empty composition is
       -- 0, never unlimited.
       CASE
         WHEN p.kind = 'composite' AND p.stock_mode = 'derived' THEN COALESCE((
           SELECT MIN(FLOOR(
                    GREATEST(COALESCE(cs.quantity, 0) - COALESCE(cres.reserved, 0), 0)::numeric
                    / f.quantity_per_unit
                  ))
           FROM pos_product_components_flat f
           LEFT JOIN pos_stock cs
             ON cs.variant_id = f.leaf_variant_id AND cs.store_id = f.store_id
           LEFT JOIN pos_stock_reserved cres
             ON cres.variant_id = f.leaf_variant_id AND cres.store_id = f.store_id
           WHERE f.store_id = p.store_id AND f.variant_id = v.id
         ), 0)
         ELSE GREATEST(COALESCE(s.quantity, 0) - COALESCE(res.reserved, 0), 0)
       END::int AS quantity,
       p.image_url,
       p.kind,
       p.stock_mode,
       -- A card that exists for ONE physical bouquet, not for a product line.
       -- The till needs it to tell the window apart from the catalogue: both
       -- are composite+own, and only the one-off may be written off from here.
       p.one_off,
       p.sellable,
       p.till_home,
       p.fiscal_register,
       p.fiscal_excise,
       p.excise_per_unit,
       -- As text: node-postgres would parse a DATE into a local-midnight
       -- Date, and the store's day is a string everywhere else.
       p.stop_listed_on::text AS stop_listed_on,
       -- The till needs the recipe, not just the fact of one: the florist's
       -- bench starts a custom bouquet from the catalogue card's composition,
       -- and a composite it cannot read is a card it cannot sell from. Only
       -- composites carry it, so this is a handful of rows.
       CASE WHEN p.kind = 'composite' THEN COALESCE((
         SELECT jsonb_agg(
                  jsonb_build_object(
                    'component_variant_id', c.component_variant_id,
                    'quantity', c.quantity,
                    'product_name', cp.name,
                    'label', cv.label,
                    'unit', cv.unit
                  ) ORDER BY c.sort_order, c.id
                )
         FROM pos_product_components c
         JOIN pos_variants cv ON cv.id = c.component_variant_id
         JOIN pos_products cp ON cp.id = cv.product_id
         WHERE c.store_id = p.store_id AND c.variant_id = v.id
       ), '[]'::jsonb) END AS components,
       COALESCE(
         (SELECT array_agg(pt.tag_id) FROM pos_product_tags pt WHERE pt.product_id = p.id),
         '{}'::bigint[]
       ) AS tag_ids
     FROM pos_variants v
     JOIN pos_products p ON p.id = v.product_id
     LEFT JOIN pos_stock s ON s.variant_id = v.id
     LEFT JOIN pos_stock_reserved res
       ON res.variant_id = v.id AND res.store_id = p.store_id
     WHERE ${conditions.join(' AND ')}
     -- p.id between the name and the label: two cards called «Костюмчик Зайчик» must
     -- not interleave their variants, or the size order (applied per product after
     -- this query) would see one product's rows split by another's.
     ORDER BY p.name ASC, p.id ASC, v.label ASC, v.id ASC
     LIMIT ${limit}`,
    params
  );

  // The questions the till asks about each product. One query for the whole
  // answer, and absent (not empty) on a product that asks none — the till
  // opens the modifier sheet only when there is something to choose.
  const groupsByProduct = await loadGroupsForProducts(
    pool,
    storeId,
    [...new Set(result.rows.map((row) => Number(row.product_id)))],
    { activeOnly: true }
  );
  const activeExtra = await activeRegisters(pool, storeId);
  // A pour goes where its bottle goes (ДК5, Д20) — what the till splits by.
  const pours =
    activeExtra.size > 0
      ? await bottleSourcesOf(pool, storeId, result.rows.map((row) => Number(row.variant_id)))
      : new Map<number, BottleSource[]>();
  // Sold only to an adult (migration 102, TechDocs/POS_AGE_CHECK.md): excise
  // goods themselves, anything whose recipe pours from them, and an answer that
  // does. One query over the variants and the answers' components together.
  const answerVariants = [...groupsByProduct.values()]
    .flat()
    .flatMap((g) => g.modifiers.map((m) => m.component_variant_id))
    .filter((id): id is number => id != null);
  const adultOnly = await ageRestrictedVariants(storeId, [
    ...result.rows.map((row) => Number(row.variant_id)),
    ...answerVariants,
  ]);
  const registerOf = (row: Record<string, unknown>): number => {
    const bottles = pours.get(Number(row.variant_id)) ?? [];
    const found = [...new Set(bottles.map((b) => effectiveRegister(b.fiscal_register, activeExtra)))];
    return found.length === 1 ? found[0] : effectiveRegister(row.fiscal_register as number | null, activeExtra);
  };

  const items: CatalogItem[] = sortVariantRuns(
    result.rows,
    (r) => Number(r.product_id),
    (r) => String(r.label ?? '')
  ).map((row) => ({
    variant_id: Number(row.variant_id),
    product_id: Number(row.product_id),
    product_name: row.product_name,
    attributes: row.attributes ?? {},
    label: row.label ?? '',
    unit: row.unit ?? '',
    sku: row.sku,
    barcode: row.barcode,
    // The broadcast's codes covering this variant, most specific first (ЕФ1,
    // migration 138) — the till finds a thing by any of them; `sale_code` is the
    // first, as ІМ1's single field read.
    sale_code: (row.sale_codes as string[])[0] ?? null,
    sale_codes: row.sale_codes as string[],
    price_cents: Number(row.price_cents),
    compare_at_cents:
      row.compare_at_cents == null ? null : Number(row.compare_at_cents),
    quantity: Number(row.quantity),
    image_url: row.image_url,
    // The tile draws the small copy; the original stays for the product card.
    thumb_url: thumbUrlOf(row.image_url),
    kind: (row.kind === 'composite' ? 'composite' : 'simple') as ProductKind,
    stock_mode: (row.stock_mode === 'derived' ? 'derived' : 'own') as ProductStockMode,
    one_off: Boolean(row.one_off),
    sellable: row.sellable !== false,
    // The till's home screen (migration 112): ticked by the owner, or among
    // the 30 days' best sellers — both ride into the offline snapshot. The
    // rank is read only for the snapshot and `home`; elsewhere it is null.
    till_home: row.till_home === true,
    popular_rank: ranks.get(Number(row.product_id)) ?? null,
    // Which register the line goes to (ДК2) — what a till splits a cart by.
    fiscal_register: registerOf(row),
    // Excise goods (ДК4-Б): a till asks for a stamp per unit before payment.
    ...(row.fiscal_excise ? { fiscal_excise: true } : {}),
    ...(row.excise_per_unit ? { excise_per_unit: true } : {}),
    // Asks «Покупцю є 18 років?» once per receipt where the owner switched it on (102).
    ...(adultOnly.has(Number(row.variant_id)) ? { age_restricted: true } : {}),
    pack_qty: row.pack_qty == null ? null : Number(row.pack_qty),
    pack_label: String(row.pack_label ?? ''),
    // Poured from a bottle opened by its stamp (ДК5); absent otherwise.
    ...(row.bottle_ml != null ? { bottle_ml: Number(row.bottle_ml) } : {}),
    price_per: Number(row.price_per ?? 1),
    // The day's stop-list (migration 050): the row stays in the answer so the
    // tile greys with a caption instead of vanishing (§3 «видно, а не
    // зникло»); the raw day travels too, so an offline till can un-grey it at
    // midnight on its own.
    stop_listed: row.stop_listed_on === clock.today,
    stop_listed_on: row.stop_listed_on ?? null,
    // Absent for a simple product rather than an empty array: "this card has
    // no recipe" and "this bouquet's recipe is empty" are different facts, and
    // only the second one is a problem.
    ...(row.kind === 'composite'
      ? {
          components: (row.components ?? []).map((c: Record<string, unknown>) => ({
            component_variant_id: Number(c.component_variant_id),
            quantity: Number(c.quantity),
            product_name: String(c.product_name ?? ''),
            label: String(c.label ?? ''),
            unit: String(c.unit ?? ''),
          })),
        }
      : {}),
    ...(groupsByProduct.has(Number(row.product_id))
      ? {
          // Per row, because an answer may cost more on the bigger size (066):
          // each variant's row carries what the answers cost on IT.
          modifier_groups: groupsForVariant(
            groupsByProduct.get(Number(row.product_id))!,
            String(row.label ?? '')
          )
            .map(toCatalogGroup)
            .map((group) => ({
              ...group,
              modifiers: group.modifiers.map((m) =>
                m.component_variant_id != null && adultOnly.has(m.component_variant_id)
                  ? { ...m, age_restricted: true }
                  : m
              ),
            })),
        }
      : {}),
    tag_ids: Array.isArray(row.tag_ids) ? row.tag_ids.map((id: string | number) => Number(id)) : [],
  }));
  // A code's hits: best reading first, each saying why it is there — judged
  // again on the whole row (its sale codes included), the offline till's way.
  return code ? orderCodeHits(items, code) : items;
}

/**
 * The variants sold only to an adult (migration 102): excise goods, and
 * anything whose recipe — expanded to its leaves — holds excise goods (a pour,
 * a cocktail, a set with a beer in it). Absent variants are simply not in the set.
 */
export async function ageRestrictedVariants(storeId: number, variantIds: readonly number[]): Promise<Set<number>> {
  const ids = [...new Set(variantIds)];
  if (ids.length === 0) return new Set();
  const result = await pool.query(
    `SELECT v.id
     FROM pos_variants v
     JOIN pos_products p ON p.id = v.product_id
     WHERE v.store_id = $1 AND v.id = ANY($2::bigint[])
       AND (p.fiscal_excise OR EXISTS (
         SELECT 1
         FROM pos_product_components_flat f
         JOIN pos_variants lv ON lv.id = f.leaf_variant_id
         JOIN pos_products lp ON lp.id = lv.product_id
         WHERE f.store_id = v.store_id AND f.variant_id = v.id AND lp.fiscal_excise
       ))`,
    [storeId, ids]
  );
  return new Set(result.rows.map((row) => Number(row.id)));
}

/** `fiscal_register` as the owner sent it: null (register 1), 1 or 2 — nothing else is stored. */
function normalizeFiscalRegister(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  if (n === 1 || n === 2) return n;
  throw new Error('Каса товару — 1 або 2');
}
