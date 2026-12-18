// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The product card's two halves (TechDocs/POS_CLOTHING.md, phase C1e): what
// the server has (the snapshot) and what the owner typed (the draft), both in
// one shape, so «what changed» is a comparison and not a set of flags.
//
// Money and quantities are kept as TEXT in the draft: the old form stored
// cents and re-rendered `toFixed(2)` on every keystroke, so typing «4», «40»,
// «400» snapped back after each digit. The text is parsed once, on save.
//
// Pure, no I/O: `productDraft.test.ts` pins every rule here.

import { uahInputToCents } from '@pos/platform';
import type { AttributeValues, Product, ProductComponentInput, ProductVariant } from '@pos/platform';
import { samePhotos, type Photo } from './gallery';
import { costMilliOf } from '../../../lib/costUnits';
import { shapeOf, type ProductShape } from './productShape';
import { baseMilliToHumanPrice, humanPriceToBaseMilli } from './recipeCost';
import { recipeLineOf } from './recipeLoss';
import { countToInput, numberInputToWire, strengthInputToWire, tenthsToInput } from './dishNumbers';

export interface VariantDraft {
  id: number;
  /** The caption the server built; read-only here — it rederives it on save. */
  label: string;
  /** Read-only: stock moves through documents, never through this card. */
  quantity: number;
  attributes: AttributeValues;
  unit: string;
  /** Raw text — «400», «400,50». */
  price: string;
  compareAtCents: number | null;
  /**
   * Raw text of the purchase price, in hryvnias per PRICING unit — a kilogram
   * for grams, a litre for millilitres, one piece otherwise (`costUnits.ts`),
   * the way the owner reads it on a delivery note. Empty means «not said».
   */
  cost: string;
  /**
   * The stored price behind that text, thousandths of a kopeck per base unit.
   * A receipt by the pack can leave a figure finer than the kopeck the box
   * shows (100 ₴ for 24 pieces), and saving the card's OTHER fields must not
   * round it: while the text still reads what this figure reads, this figure
   * is what is sent (`costMilliOfDraft`).
   */
  costMilli?: number;
  sku: string;
  barcode: string;
  pack: { qty: string; label: string };
  /**
   * The bottle's size in ml when this variant pours from a bottle opened by
   * its excise stamp (track ДК, ДК5) — raw text, '' = not one.
   */
  bottleMl: string;
  /**
   * A tech card's «вихід» as typed (migration 116): the composition is for this
   * many base units — '' = for one.
   */
  recipeYield: string;
  components: ProductComponentInput[];
}

export interface ProductDraft {
  name: string;
  /**
   * The name the website shows (migration 153); '' = the till's name. Asked
   * only where the store sells online; the till never reads it.
   */
  onlineName: string;
  description: string;
  composition: string;
  allergens: string[];
  /** The chips under the dish on the guest menu («Гостре», «Хіт»…, F9), canonical order. */
  menuLabels: string[];
  /**
   * The facts line's numbers (F14) as text, so they are typed digit by digit
   * like a price: calories of the portion, the strength as a PERCENT («4,5»;
   * the server stores tenths), minutes to prepare. '' = not said.
   */
  kcal: string;
  strength: string;
  prepMinutes: string;
  imageUrl: string | null;
  photos: Photo[];
  hasImages?: boolean;
  imagesVersion?: number;
  imagesConflict?: boolean;
  sellable: boolean;
  /** Sold at the till, never listed to a guest (the cork fee, a bag). */
  menuHidden: boolean;
  /** «Не показувати на сайті» (the online store, migration 131). */
  onlineHidden: boolean;
  /** On the till's home screen, before any folder (migration 112). */
  tillHome: boolean;
  /**
   * The register it is sold through (track ДК): 1, or 2 — another ФОП's,
   * where a restaurant's alcohol goes. Kept as stored even while register 2
   * is off, when the field is not shown and the server sells it through 1.
   */
  fiscalRegister: number;
  /**
   * Excise goods (track ДК, ДК4): beer, alcohol — the register's excise rate
   * goes on the receipt line, which also carries the УКТ ЗЕД below.
   */
  fiscalExcise: boolean;
  /** Each unit sold needs its own stamp scanned (a bottle sold whole). */
  excisePerUnit: boolean;
  /** УКТ ЗЕД as typed; '' = none. */
  uktzed: string;
  shape: ProductShape;
  tagIds: number[];
  groupIds: number[];
  /** Active variants only, in the server's order. */
  variants: VariantDraft[];
}

/** 40000 → «400», 40050 → «400.50»: what an input shows for a stored amount. */
export function centsToInput(cents: number): string {
  if (!Number.isFinite(cents)) return '';
  if (cents % 100 === 0) return String(cents / 100);
  return (cents / 100).toFixed(2);
}

export function variantDraftOf(v: ProductVariant): VariantDraft {
  return {
    id: v.id,
    label: v.label ?? '',
    quantity: v.quantity ?? 0,
    attributes: { ...(v.attributes ?? {}) },
    unit: v.unit,
    price: centsToInput(v.price_cents),
    compareAtCents: v.compare_at_cents ?? null,
    cost: costMilliOf(v) > 0 ? centsToInput(baseMilliToHumanPrice(costMilliOf(v), v.unit)) : '',
    costMilli: costMilliOf(v),
    sku: v.sku ?? '',
    barcode: v.barcode ?? '',
    pack: { qty: v.pack_qty == null ? '' : String(v.pack_qty), label: v.pack_label ?? '' },
    bottleMl: v.bottle_ml == null ? '' : String(v.bottle_ml),
    recipeYield: v.recipe_yield == null ? '' : String(v.recipe_yield),
    components: (v.components ?? []).map(recipeLineOf),
  };
}

/**
 * The ONE place that reads a raw `Product`: every optional field an older
 * payload may lack (`composition`, `allergens`, `menu_labels`,
 * `modifier_group_ids`, `tag_ids`, `sellable`) is normalised here and nowhere
 * else.
 */
export function draftOf(product: Product): ProductDraft {
  return {
    name: product.name,
    onlineName: product.online_name ?? '',
    description: product.description ?? '',
    composition: product.composition ?? '',
    allergens: [...(product.allergens ?? [])],
    menuLabels: [...(product.menu_labels ?? [])],
    kcal: countToInput(product.kcal),
    strength: tenthsToInput(product.strength_tenths),
    prepMinutes: countToInput(product.prep_minutes),
    imageUrl: product.image_url ?? null,
    photos: (product.images ?? []).map(p => ({ ...p, key: p.url })),
    hasImages: Array.isArray(product.images),
    imagesVersion: product.images_version,
    imagesConflict: product.images_conflict,
    sellable: product.sellable !== false,
    menuHidden: product.menu_hidden === true,
    onlineHidden: product.online_hidden === true,
    tillHome: product.till_home === true,
    fiscalRegister: product.fiscal_register ?? 1,
    fiscalExcise: product.fiscal_excise === true,
    excisePerUnit: product.excise_per_unit === true,
    uktzed: product.fiscal_uktzed ?? '',
    shape: shapeOf(product),
    tagIds: [...(product.tag_ids ?? [])],
    groupIds: [...(product.modifier_group_ids ?? [])],
    variants: product.variants.filter((v) => v.is_active).map(variantDraftOf),
  };
}

/** A card with nothing on it yet — what `/admin/products/new` starts from. */
export function emptyDraft(): ProductDraft {
  return {
    name: '',
    onlineName: '',
    description: '',
    composition: '',
    allergens: [],
    menuLabels: [],
    kcal: '',
    strength: '',
    prepMinutes: '',
    imageUrl: null,
    photos: [],
    sellable: true,
    menuHidden: false,
    onlineHidden: false,
    tillHome: false,
    fiscalRegister: 1,
    fiscalExcise: false,
    excisePerUnit: false,
    uktzed: '',
    shape: '',
    tagIds: [],
    groupIds: [],
    variants: [],
  };
}

/**
 * Whether a NEW card has anything typed into it — the leave guard and the
 * «Створити» button read this, since there is no snapshot to diff against.
 * `variantsTyped` is what the variants half says (matrix picks, or a filled
 * one-variant form).
 */
export function createDirty(draft: ProductDraft, variantsTyped: boolean): boolean {
  return (
    draft.name.trim() !== '' ||
    draft.onlineName.trim() !== '' ||
    draft.description.trim() !== '' ||
    draft.composition.trim() !== '' ||
    draft.allergens.length > 0 ||
    draft.menuLabels.length > 0 ||
    draft.kcal.trim() !== '' ||
    draft.strength.trim() !== '' ||
    draft.prepMinutes.trim() !== '' ||
    draft.imageUrl != null ||
    draft.photos.length > 0 ||
    !draft.sellable ||
    draft.menuHidden ||
    draft.onlineHidden ||
    draft.tillHome ||
    draft.fiscalRegister !== 1 ||
    draft.fiscalExcise ||
    draft.uktzed.trim() !== '' ||
    draft.shape !== '' ||
    draft.tagIds.length > 0 ||
    draft.groupIds.length > 0 ||
    variantsTyped
  );
}

/** «Рожевий / 86», or «Варіант» for a card whose one variant has no caption. */
export function rowName(v: Pick<VariantDraft, 'label'>): string {
  return v.label || 'Варіант';
}

function sameAttributes(a: AttributeValues, b: AttributeValues): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    const left = a[key];
    const right = b[key];
    const leftBlank = left == null || left === '';
    const rightBlank = right == null || right === '';
    if (leftBlank && rightBlank) continue;
    if (String(left) !== String(right)) return false;
  }
  return true;
}

function sameComponents(a: ProductComponentInput[], b: ProductComponentInput[]): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (row, i) =>
      row.component_variant_id === b[i]!.component_variant_id &&
      row.quantity === b[i]!.quantity &&
      (row.loss_bps ?? 0) === (b[i]!.loss_bps ?? 0)
  );
}

function packQty(qty: string): number | null {
  return qty.trim() === '' ? null : Number(qty);
}

/** The bottle's size as the server takes it: '' (or an older draft without one) clears it. */
function bottleMlOf(text: string | undefined): number | null {
  return text == null || text.trim() === '' ? null : Number(text);
}

/**
 * Whether the owner changed anything the server would store. Text is compared
 * by what it MEANS — «400» and «400,00» are one price, « KZ-86 » is «KZ-86».
 */
/** The «вихід» as the server takes it: '', 0 and 1 all mean «for one unit». */
export function recipeYieldOf(text: string | undefined): number | null {
  const value = text == null || text.trim() === '' ? null : Number(text);
  return value == null || !Number.isFinite(value) || value === 0 || value === 1 ? null : value;
}

export function variantChanged(a: VariantDraft, b: VariantDraft): boolean {
  if (uahInputToCents(a.price) !== uahInputToCents(b.price)) return true;
  if (costMilliOfDraft(a) !== costMilliOfDraft(b)) return true;
  if ((a.compareAtCents ?? null) !== (b.compareAtCents ?? null)) return true;
  if (a.sku.trim() !== b.sku.trim()) return true;
  if (a.barcode.trim() !== b.barcode.trim()) return true;
  if (a.unit !== b.unit) return true;
  if (packQty(a.pack.qty) !== packQty(b.pack.qty)) return true;
  if (a.pack.label.trim() !== b.pack.label.trim()) return true;
  if (bottleMlOf(a.bottleMl) !== bottleMlOf(b.bottleMl)) return true;
  if (recipeYieldOf(a.recipeYield) !== recipeYieldOf(b.recipeYield)) return true;
  if (!sameAttributes(a.attributes, b.attributes)) return true;
  if (!sameComponents(a.components, b.components)) return true;
  return false;
}

/**
 * Whether the composition rides along: `keep` sends the draft's (a composite),
 * `clear` sends an empty one (the product is becoming simple), `omit` leaves
 * it out (a simple product may not carry one, so it is never mentioned).
 */
/**
 * The purchase price a row will send: what was typed, per kilogram, litre or
 * piece — or the stored figure untouched while the box still shows it.
 */
export function costMilliOfDraft(v: Pick<VariantDraft, 'cost' | 'costMilli' | 'unit'>): number {
  const typedCents = uahInputToCents(v.cost);
  if (v.costMilli != null && baseMilliToHumanPrice(v.costMilli, v.unit) === typedCents) return v.costMilli;
  return humanPriceToBaseMilli(typedCents, v.unit);
}

export type ComponentsMode = 'keep' | 'clear' | 'omit';

export interface VariantPayload {
  attributes: AttributeValues;
  unit: string;
  price_cents: number;
  compare_at_cents: number | null;
  /**
   * Thousandths of a kopeck per base unit (migration 103). Left out for the
   * café's marketer, who is never sent it (track МР).
   */
  cost_milli?: number;
  /** Absent = the server keeps what it has (see `variantPayload`'s `was`). */
  sku?: string;
  barcode?: string;
  pack_qty: number | null;
  pack_label: string;
  bottle_ml: number | null;
  /** Sent with the composition and cleared with it; absent = the server keeps it. */
  recipe_yield?: number | null;
  components?: ProductComponentInput[];
}

/**
 * The body of `PATCH /variants/:id` for one row — the whole row, as the server
 * replaces it, EXCEPT the two codes: with `was` (the row as this card read it)
 * the article and the barcode travel only when this card changed them. A card
 * opened before another tab or device gave the variant its article holds an
 * empty box that nobody emptied, and sending it with a new price erased the
 * article without a word. The server keeps a code that is absent.
 */
export function variantPayload(
  v: VariantDraft,
  components: ComponentsMode,
  /** The café's marketer: the purchase price is not its to send (track МР). */
  menuOnly = false,
  was?: VariantDraft
): VariantPayload {
  const sku = v.sku.trim();
  const barcode = v.barcode.trim();
  return {
    attributes: v.attributes,
    unit: v.unit,
    price_cents: uahInputToCents(v.price),
    compare_at_cents: v.compareAtCents ?? null,
    ...(menuOnly ? {} : { cost_milli: costMilliOfDraft(v) }),
    // An empty string clears the field, which is what an emptied box means —
    // but only a box THIS card emptied.
    ...(was && was.sku.trim() === sku ? {} : { sku }),
    ...(was && was.barcode.trim() === barcode ? {} : { barcode }),
    // Sent as a pair every time: the form owns both halves, and sending one
    // alone is what the server refuses by name.
    pack_qty: packQty(v.pack.qty),
    pack_label: v.pack.label.trim(),
    // Always sent: an emptied box clears it (the server keeps it when absent).
    bottle_ml: bottleMlOf(v.bottleMl),
    // The marketer reads a recipe as names without grams (МР5): what she holds
    // is not a recipe, and the server would drop it — so it is not sent.
    ...(menuOnly
      ? {}
      : components === 'keep'
        ? // The «вихід» is part of the recipe: it rides with the composition
          // and is cleared with it.
          { components: v.components, recipe_yield: recipeYieldOf(v.recipeYield) }
        : components === 'clear'
          ? { components: [], recipe_yield: null }
          : {}),
  };
}

/** The product-level fields `PATCH /products/:id` takes, from the draft. */
export function detailsOf(d: ProductDraft) {
  return {
    name: d.name.trim(),
    // Blank = the till's name on the website too.
    online_name: d.onlineName.trim() || null,
    description: d.description,
    composition: d.composition,
    allergens: d.allergens,
    menu_labels: d.menuLabels,
    // As typed: the server parses the text and names a bad value in words.
    kcal: numberInputToWire(d.kcal),
    strength_percent: strengthInputToWire(d.strength),
    prep_minutes: numberInputToWire(d.prepMinutes),
    image_url: d.imageUrl,
    sellable: d.sellable,
    menu_hidden: d.menuHidden,
    online_hidden: d.onlineHidden,
    till_home: d.tillHome,
    fiscal_register: d.fiscalRegister,
    // Excise goods (ДК4): a stamp per unit only on excise goods — the server
    // says so too; sent together so a product un-marked loses both at once.
    fiscal_excise: d.fiscalExcise,
    excise_per_unit: d.fiscalExcise && d.excisePerUnit,
    fiscal_uktzed: d.uktzed.trim() || null,
  };
}

/**
 * What an EDIT sends: `detailsOf` without unchanged sets, cover and website name
 * the card did not change. The server reads an absent `menu_labels` /
 * `allergens` / `online_name` as «leave», so a tab opened before someone else
 * ticked «Рекомендуємо» (or an allergen, or wrote the website's names in bulk)
 * cannot write the old value back by saving a new price or description.
 */
export function detailsPatch(before: ProductDraft, current: ProductDraft) {
  const { menu_labels, allergens, online_name, image_url, ...rest } = detailsOf(current);
  return {
    ...rest,
    ...(before.imageUrl === current.imageUrl ? {} : { image_url }),
    ...(sameStrings(before.menuLabels, current.menuLabels) ? {} : { menu_labels }),
    ...(sameStrings(before.allergens, current.allergens) ? {} : { allergens }),
    ...(before.onlineName.trim() === current.onlineName.trim() ? {} : { online_name }),
  };
}

function sameStrings(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function sameSet(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort((x, y) => x - y);
  const right = [...b].sort((x, y) => x - y);
  return left.every((x, i) => x === right[i]);
}

export interface ProductDiff {
  /** Name, description, composition, allergens, labels, the facts line's numbers, photo, sellable, hidden from the guest menu, register. */
  details: boolean;
  gallery: boolean;
  shape: boolean;
  tags: boolean;
  /** Order matters: the chips' order is the till's order. */
  groups: boolean;
  /** The rows the server will be asked to write. */
  variants: VariantDraft[];
}

/**
 * The variants whose stored article this draft would erase. The page asks
 * before it saves them: an article is the one code the shop invents itself, so
 * once it is gone nothing can say what it was.
 */
export function clearedArticles(
  snapshot: ProductDraft,
  draft: ProductDraft
): { id: number; label: string; sku: string }[] {
  const now = new Map(draft.variants.map((v) => [v.id, v]));
  return snapshot.variants.flatMap((was) => {
    const sku = was.sku.trim();
    const v = now.get(was.id);
    return sku !== '' && v && v.sku.trim() === '' ? [{ id: was.id, label: v.label, sku }] : [];
  });
}

export function diffProduct(snapshot: ProductDraft, draft: ProductDraft): ProductDiff {
  const before = new Map(snapshot.variants.map((v) => [v.id, v]));
  return {
    gallery: !samePhotos(snapshot.photos, draft.photos),
    details:
      snapshot.name.trim() !== draft.name.trim() ||
      snapshot.onlineName.trim() !== draft.onlineName.trim() ||
      snapshot.description !== draft.description ||
      snapshot.composition !== draft.composition ||
      !sameStrings(snapshot.allergens, draft.allergens) ||
      !sameStrings(snapshot.menuLabels, draft.menuLabels) ||
      snapshot.kcal.trim() !== draft.kcal.trim() ||
      snapshot.strength.trim() !== draft.strength.trim() ||
      snapshot.prepMinutes.trim() !== draft.prepMinutes.trim() ||
      (snapshot.imageUrl ?? null) !== (draft.imageUrl ?? null) ||
      snapshot.sellable !== draft.sellable ||
      snapshot.menuHidden !== draft.menuHidden ||
      snapshot.onlineHidden !== draft.onlineHidden ||
      snapshot.tillHome !== draft.tillHome ||
      snapshot.fiscalRegister !== draft.fiscalRegister ||
      snapshot.fiscalExcise !== draft.fiscalExcise ||
      snapshot.excisePerUnit !== draft.excisePerUnit ||
      snapshot.uktzed.trim() !== draft.uktzed.trim(),
    shape: snapshot.shape !== draft.shape,
    tags: !sameSet(snapshot.tagIds, draft.tagIds),
    groups: !sameStrings(snapshot.groupIds.map(String), draft.groupIds.map(String)),
    variants: draft.variants.filter((v) => {
      const was = before.get(v.id);
      return !was || variantChanged(was, v);
    }),
  };
}

export function isDirty(diff: ProductDiff): boolean {
  return diff.gallery || diff.details || diff.shape || diff.tags || diff.groups || diff.variants.length > 0;
}
