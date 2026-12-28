// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The product card's two halves (C1e): what the server has and what the owner
// typed, and the comparison that decides which rows are written at all.

import { describe, expect, it } from 'vitest';
import type { Product, ProductVariant } from '@pos/platform';
import {
  centsToInput,
  createDirty,
  detailsOf,
  detailsPatch,
  diffProduct,
  draftOf,
  emptyDraft,
  isDirty,
  recipeYieldOf,
  rowName,
  variantChanged,
  costMilliOfDraft,
  variantDraftOf,
  variantPayload,
  clearedArticles,
} from './productDraft';

function variant(over: Partial<ProductVariant> = {}): ProductVariant {
  return {
    id: 70,
    product_id: 7,
    attributes: { color: 'блакитний', size: '86' },
    label: 'блакитний / 86',
    unit: 'шт',
    sku: 'KZ-86',
    barcode: '2900000000070',
    price_cents: 40000,
    cost_cents: 0,
    compare_at_cents: null,
    is_active: true,
    quantity: 2,
    ...over,
  };
}

function product(over: Partial<Product> = {}): Product {
  return {
    id: 7,
    name: 'Костюмчик Зайчик',
    description: null,
    image_url: null,
    is_active: true,
    tag_ids: [2, 1],
    variants: [variant(), variant({ id: 71, label: 'блакитний / 92', attributes: { color: 'блакитний', size: '92' } })],
    ...over,
  } as Product;
}

describe('centsToInput', () => {
  it('writes whole hryvnias without kopiykas and keeps two places otherwise', () => {
    expect(centsToInput(40000)).toBe('400');
    expect(centsToInput(40050)).toBe('400.50');
    expect(centsToInput(5)).toBe('0.05');
    expect(centsToInput(0)).toBe('0');
  });
});

describe('draftOf — the one place that reads a raw product', () => {
  it('normalises what an older payload may lack, and keeps only active variants', () => {
    const d = draftOf(
      product({
        composition: undefined,
        allergens: undefined,
        menu_labels: undefined,
        modifier_group_ids: undefined,
        sellable: undefined,
        menu_hidden: undefined,
        variants: [variant(), variant({ id: 99, is_active: false })],
      })
    );
    expect(d.description).toBe('');
    expect(d.composition).toBe('');
    expect(d.allergens).toEqual([]);
    expect(d.menuLabels).toEqual([]);
    expect(d).toMatchObject({ kcal: '', strength: '', prepMinutes: '' });
    expect(d.groupIds).toEqual([]);
    expect(d.sellable).toBe(true);
    expect(d.menuHidden).toBe(false);
    expect(d.tillHome).toBe(false);
    expect(d.fiscalRegister).toBe(1);
    expect(d.shape).toBe('');
    expect(d.variants.map((v) => v.id)).toEqual([70]);
  });

  it('reads the facts line’s numbers as text — the strength as a percent with a comma (F14)', () => {
    const d = draftOf(product({ kcal: 420, strength_tenths: 45, prep_minutes: 25 }));
    expect(d).toMatchObject({ kcal: '420', strength: '4,5', prepMinutes: '25' });
    expect(draftOf(product({ kcal: 0, strength_tenths: 400, prep_minutes: null }))).toMatchObject({ kcal: '0', strength: '40', prepMinutes: '' });
  });

  it('reads a variant as text the owner can type over, and «not said» cost as empty', () => {
    const v = variantDraftOf(variant({ cost_cents: 12050, pack_qty: 12, pack_label: 'ящик', compare_at_cents: 50000 }));
    expect(v.price).toBe('400');
    expect(v.cost).toBe('120.50');
    expect(v.compareAtCents).toBe(50000);
    expect(v.pack).toEqual({ qty: '12', label: 'ящик' });
    expect(variantDraftOf(variant()).cost).toBe('');
    expect(variantDraftOf(variant({ sku: null, barcode: null })).sku).toBe('');
  });

  it('names a row by its caption, or «Варіант» when it has none', () => {
    expect(rowName({ label: 'блакитний / 86' })).toBe('блакитний / 86');
    expect(rowName({ label: '' })).toBe('Варіант');
  });
});

describe('variantChanged — by what the text means', () => {
  const base = variantDraftOf(variant());

  it('ignores a different spelling of the same price, and whitespace around a code', () => {
    expect(variantChanged(base, { ...base, price: '400,00' })).toBe(false);
    expect(variantChanged(base, { ...base, price: '400.0' })).toBe(false);
    expect(variantChanged(base, { ...base, sku: ' KZ-86 ' })).toBe(false);
    expect(variantChanged(base, { ...base, cost: '0' })).toBe(false);
  });

  it('sees every field the server stores', () => {
    expect(variantChanged(base, { ...base, price: '450' })).toBe(true);
    expect(variantChanged(base, { ...base, cost: '120' })).toBe(true);
    expect(variantChanged(base, { ...base, compareAtCents: 50000 })).toBe(true);
    expect(variantChanged(base, { ...base, sku: 'KZ-92' })).toBe(true);
    expect(variantChanged(base, { ...base, barcode: '' })).toBe(true);
    expect(variantChanged(base, { ...base, unit: 'г' })).toBe(true);
    expect(variantChanged(base, { ...base, pack: { qty: '12', label: 'ящик' } })).toBe(true);
    expect(variantChanged(base, { ...base, attributes: { color: 'рожевий', size: '86' } })).toBe(true);
    expect(variantChanged(base, { ...base, attributes: { color: 'блакитний', size: '86', fit: '' } })).toBe(false);
    expect(variantChanged(base, { ...base, components: [{ component_variant_id: 1, quantity: 2 }] })).toBe(true);
    expect(variantChanged(base, { ...base, bottleMl: '500' })).toBe(true);
    expect(variantChanged(base, { ...base, bottleMl: ' ' })).toBe(false);
  });
});

describe('the purchase price: typed per kilogram, litre or piece, kept to the kopeck', () => {
  it('reads grams by the kilogram and sends thousandths of a kopeck a gram', () => {
    // 35,50 ₴/кг — what whole kopecks a gram stored as «4», i.e. 40 ₴/кг.
    const sugar = variantDraftOf(variant({ unit: 'г', cost_cents: 4, cost_milli: 3550 }));
    expect(sugar.cost).toBe('35.50');
    expect(costMilliOfDraft(sugar)).toBe(3550);
    expect(costMilliOfDraft({ ...sugar, cost: '36,20' })).toBe(3620);
    expect(variantChanged(sugar, { ...sugar, cost: '36,20' })).toBe(true);
    expect(variantChanged(sugar, { ...sugar, cost: '35,5' })).toBe(false);
  });

  it('reads a server that knows only whole kopecks per base unit', () => {
    const old = variantDraftOf(variant({ unit: 'г', cost_cents: 4 }));
    expect(old.cost).toBe('40');
    expect(costMilliOfDraft(old)).toBe(4000);
  });

  it('does not round a figure finer than the box shows while the box is untouched', () => {
    // 100 ₴ for a pack of 24: 4,1666… ₴ a piece, received as 416 667 thousandths.
    const napkin = variantDraftOf(variant({ cost_cents: 417, cost_milli: 416_667 }));
    expect(napkin.cost).toBe('4.17');
    // Saving the card's other fields sends what is stored, not what the box rounds to.
    expect(variantPayload({ ...napkin, sku: 'NEW' }, 'omit').cost_milli).toBe(416_667);
    expect(variantChanged(napkin, { ...napkin })).toBe(false);
    // A price that IS typed is taken as typed.
    expect(variantPayload({ ...napkin, cost: '4,20' }, 'omit').cost_milli).toBe(420_000);
    // And clearing the box clears the price.
    expect(variantPayload({ ...napkin, cost: '' }, 'omit').cost_milli).toBe(0);
  });

  it('re-reads the same text under a new unit — the box is per kilogram from then on', () => {
    const v = variantDraftOf(variant({ cost_cents: 3550, cost_milli: 3_550_000 }));
    expect(v.cost).toBe('35.50');
    expect(costMilliOfDraft({ ...v, unit: 'г' })).toBe(3550);
  });
});

describe('variantPayload — the whole row, as the server replaces it', () => {
  const v = { ...variantDraftOf(variant()), cost: '120', components: [{ component_variant_id: 1, quantity: 2 }] };

  it('sends the composition only for a composite, and an empty one to clear it', () => {
    expect(variantPayload(v, 'keep').components).toEqual([{ component_variant_id: 1, quantity: 2 }]);
    expect(variantPayload(v, 'clear').components).toEqual([]);
    expect(variantPayload(v, 'omit')).not.toHaveProperty('components');
  });

  it('parses the text once, clears an emptied code, and sends the pack as a pair', () => {
    const body = variantPayload({ ...v, sku: '', pack: { qty: '', label: '' } }, 'omit');
    // 120 ₴ a piece, in thousandths of a kopeck.
    expect(body).toMatchObject({ price_cents: 40000, cost_milli: 12_000_000, sku: '', pack_qty: null, pack_label: '' });
    expect(body).not.toHaveProperty('cost_cents');
    expect(variantPayload({ ...v, pack: { qty: '12', label: 'ящик' } }, 'omit')).toMatchObject({
      pack_qty: 12,
      pack_label: 'ящик',
    });
  });

  it('sends a code only when this card changed it, once it knows what the card read', () => {
    const read = { ...v, sku: '', barcode: '4820000000017' };
    // The card read no article; only the price was typed — neither code goes.
    const body = variantPayload({ ...read, price: '450' }, 'omit', false, read);
    expect(body).not.toHaveProperty('sku');
    expect(body).not.toHaveProperty('barcode');
    expect(body).toMatchObject({ price_cents: 45000 });
    // Spaces around a code are not a change.
    expect(variantPayload({ ...read, barcode: ' 4820000000017 ' }, 'omit', false, read)).not.toHaveProperty('barcode');
    // A typed article goes, alone; an emptied barcode goes as the empty string that clears it.
    expect(variantPayload({ ...read, sku: ' 0000164 ' }, 'omit', false, read)).toMatchObject({ sku: '0000164' });
    expect(variantPayload({ ...read, barcode: '' }, 'omit', false, read)).toMatchObject({ barcode: '' });
  });

  it('names the stored articles a draft would erase — and only those', () => {
    const row = (id: number, sku: string) => ({ ...variantDraftOf(variant()), id, label: `р${id}`, sku });
    const snapshot = { variants: [row(1, '0000164'), row(2, '0000165'), row(3, ''), row(4, '0000166')] } as never;
    const draft = { variants: [row(1, '  '), row(2, '0000999'), row(3, ''), /* 4 archived meanwhile */] } as never;
    expect(clearedArticles(snapshot, draft)).toEqual([{ id: 1, label: 'р1', sku: '0000164' }]);
  });

  it('reads and sends the bottle’s size (ДК5): an emptied box clears it, never left out', () => {
    expect(variantDraftOf(variant({ unit: 'мл', bottle_ml: 500 })).bottleMl).toBe('500');
    expect(variantDraftOf(variant()).bottleMl).toBe('');
    expect(variantPayload({ ...v, bottleMl: '700' }, 'omit').bottle_ml).toBe(700);
    expect(variantPayload({ ...v, bottleMl: '' }, 'omit')).toHaveProperty('bottle_ml', null);
  });
});

describe('the «вихід» of a recipe written for a batch (migration 116)', () => {
  const v = variantDraftOf(variant({ unit: 'г', components: [{ component_variant_id: 1, quantity: 2000 } as never], recipe_yield: 1900 }));

  it('reads it as text and sends it with the composition, cleared with it, never alone', () => {
    expect(v.recipeYield).toBe('1900');
    expect(variantDraftOf(variant()).recipeYield).toBe('');
    expect(variantPayload(v, 'keep')).toMatchObject({ recipe_yield: 1900 });
    expect(variantPayload({ ...v, recipeYield: '' }, 'keep')).toHaveProperty('recipe_yield', null);
    expect(variantPayload(v, 'clear')).toMatchObject({ components: [], recipe_yield: null });
    expect(variantPayload(v, 'omit')).not.toHaveProperty('recipe_yield');
    // The marketer sends no recipe, so no «вихід» either.
    expect(variantPayload(v, 'keep', true)).not.toHaveProperty('recipe_yield');
  });

  it('treats empty, 0 and 1 as «for one unit», and sees a change', () => {
    expect(recipeYieldOf('')).toBeNull();
    expect(recipeYieldOf('0')).toBeNull();
    expect(recipeYieldOf('1')).toBeNull();
    expect(recipeYieldOf(undefined)).toBeNull();
    expect(recipeYieldOf('1675')).toBe(1675);
    expect(variantChanged(v, { ...v, recipeYield: '1000' })).toBe(true);
    expect(variantChanged({ ...v, recipeYield: '' }, { ...v, recipeYield: '1' })).toBe(false);
  });
});

describe('diffProduct — what a save has to write', () => {
  const snapshot = draftOf(product());

  it('is clean against itself', () => {
    expect(isDirty(diffProduct(snapshot, snapshot))).toBe(false);
  });

  it('flags each class once, and lists only the rows that changed', () => {
    const d = diffProduct(snapshot, {
      ...snapshot,
      name: 'Зайчик',
      variants: [snapshot.variants[0]!, { ...snapshot.variants[1]!, price: '450' }],
    });
    expect(d.details).toBe(true);
    expect(d.shape).toBe(false);
    expect(d.tags).toBe(false);
    expect(d.groups).toBe(false);
    expect(d.variants.map((v) => v.id)).toEqual([71]);
    expect(isDirty(d)).toBe(true);
  });

  it('reads tags as a set and modifier groups as an ordered list', () => {
    expect(diffProduct(snapshot, { ...snapshot, tagIds: [1, 2] }).tags).toBe(false);
    expect(diffProduct(snapshot, { ...snapshot, tagIds: [1] }).tags).toBe(true);
    const asked = { ...snapshot, groupIds: [3, 4] };
    expect(diffProduct(asked, { ...asked, groupIds: [4, 3] }).groups).toBe(true);
  });

  it('sees the shape, the photo and the sell-screen switch', () => {
    expect(diffProduct(snapshot, { ...snapshot, shape: 'own' }).shape).toBe(true);
    expect(diffProduct(snapshot, { ...snapshot, imageUrl: '/pos-uploads/a.jpg' }).details).toBe(true);
    expect(diffProduct(snapshot, { ...snapshot, sellable: false }).details).toBe(true);
    expect(diffProduct(snapshot, { ...snapshot, menuHidden: true }).details).toBe(true);
    expect(diffProduct(snapshot, { ...snapshot, tillHome: true }).details).toBe(true);
    expect(diffProduct(snapshot, { ...snapshot, fiscalRegister: 2 }).details).toBe(true);
  });

  it('reads and sends the excise questions, a stamp per unit only with excise (ДК4)', () => {
    const d = draftOf(product({ fiscal_excise: true, excise_per_unit: true, fiscal_uktzed: '2208601100' }));
    expect(d).toMatchObject({ fiscalExcise: true, excisePerUnit: true, uktzed: '2208601100' });
    expect(detailsOf(d)).toMatchObject({ fiscal_excise: true, excise_per_unit: true, fiscal_uktzed: '2208601100' });
    expect(detailsOf({ ...d, fiscalExcise: false })).toMatchObject({ fiscal_excise: false, excise_per_unit: false });
    expect(detailsOf({ ...d, uktzed: '  ' }).fiscal_uktzed).toBeNull();
    expect(diffProduct(d, { ...d, uktzed: '2203000100' }).details).toBe(true);
  });

  it('keeps a register 2 as stored and sends it back (track ДК)', () => {
    const d = draftOf(product({ fiscal_register: 2 }));
    expect(d.fiscalRegister).toBe(2);
    expect(detailsOf(d).fiscal_register).toBe(2);
    expect(detailsOf(draftOf(product({ fiscal_register: null }))).fiscal_register).toBe(1);
  });

  it('sees a number typed or emptied, and sends it as typed — null for an emptied box (F14)', () => {
    expect(diffProduct(snapshot, { ...snapshot, kcal: '420' }).details).toBe(true);
    expect(diffProduct(snapshot, { ...snapshot, strength: ' ' }).details).toBe(false);
    const numbered = { ...snapshot, kcal: '420', strength: '4,5', prepMinutes: '25' };
    expect(diffProduct(numbered, { ...numbered, prepMinutes: '' }).details).toBe(true);
    expect(detailsOf(numbered)).toMatchObject({ kcal: '420', strength_percent: '4,5', prep_minutes: '25' });
    expect(detailsOf(snapshot)).toMatchObject({ kcal: null, strength_percent: null, prep_minutes: null });
    expect(createDirty({ ...emptyDraft(), strength: '0' }, false)).toBe(true);
  });

  it('sees a label ticked or taken off, and sends the set with the details', () => {
    expect(diffProduct(snapshot, { ...snapshot, menuLabels: ['spicy'] }).details).toBe(true);
    const labelled = { ...snapshot, menuLabels: ['spicy', 'hit'] };
    expect(diffProduct(labelled, { ...labelled, menuLabels: ['spicy', 'hit'] }).details).toBe(false);
    expect(diffProduct(labelled, { ...labelled, menuLabels: ['hit'] }).details).toBe(true);
    expect(detailsOf(labelled).menu_labels).toEqual(['spicy', 'hit']);
    expect(detailsOf(snapshot).menu_labels).toEqual([]);
  });
});

describe('createDirty — a new card with anything on it', () => {
  it('is clean while blank, and dirty from the first field or the first variant', () => {
    const blank = emptyDraft();
    expect(createDirty(blank, false)).toBe(false);
    expect(createDirty({ ...blank, name: ' ' }, false)).toBe(false);
    expect(createDirty({ ...blank, name: 'Реглан' }, false)).toBe(true);
    expect(createDirty({ ...blank, sellable: false }, false)).toBe(true);
    expect(createDirty({ ...blank, menuHidden: true }, false)).toBe(true);
    expect(createDirty({ ...blank, tillHome: true }, false)).toBe(true);
    expect(createDirty({ ...blank, fiscalRegister: 2 }, false)).toBe(true);
    expect(createDirty({ ...blank, menuLabels: ['new'] }, false)).toBe(true);
    expect(createDirty({ ...blank, shape: 'own' }, false)).toBe(true);
    expect(createDirty({ ...blank, tagIds: [1] }, false)).toBe(true);
    expect(createDirty({ ...blank, imageUrl: '/pos-uploads/a.jpg' }, false)).toBe(true);
    expect(createDirty(blank, true)).toBe(true);
  });
});

describe('detailsPatch — what an edit sends about the card itself', () => {
  it('leaves out the labels and the allergens the card did not change', () => {
    const before = { ...emptyDraft(), name: 'Сукня', menuLabels: ['new'], allergens: ['milk'] };
    const patch = detailsPatch(before, { ...before, description: 'Льон' });
    expect(patch).toMatchObject({ name: 'Сукня', description: 'Льон' });
    expect(patch).not.toHaveProperty('menu_labels');
    expect(patch).not.toHaveProperty('allergens');
  });

  it('sends a set the card changed, whole — an emptied one too', () => {
    const before = { ...emptyDraft(), name: 'Сукня', menuLabels: ['new'], allergens: ['milk'] };
    expect(detailsPatch(before, { ...before, menuLabels: ['new', 'recommended'] })).toMatchObject({
      menu_labels: ['new', 'recommended'],
    });
    const cleared = detailsPatch(before, { ...before, menuLabels: [], allergens: [] });
    expect(cleared.menu_labels).toEqual([]);
    expect(cleared.allergens).toEqual([]);
  });

  it('is everything else detailsOf sends', () => {
    const d = { ...emptyDraft(), name: 'Сукня' };
    const { menu_labels: _l, allergens: _a, online_name: _o, image_url: _photo, ...rest } = detailsOf(d);
    expect(detailsPatch(d, d)).toEqual(rest);
  });

  it('sends the website’s name only when this card changed it (migration 153)', () => {
    // A tab opened before the names were written for the website must not
    // write its empty box back with the next price change.
    const before = { ...emptyDraft(), name: 'Чоловічок' };
    expect(detailsPatch(before, { ...before, description: 'Фліс' })).not.toHaveProperty('online_name');
    expect(detailsPatch(before, { ...before, onlineName: ' Комбінезон «Хмаринка» ' }).online_name).toBe(
      'Комбінезон «Хмаринка»'
    );
    const written = { ...before, onlineName: 'Комбінезон' };
    expect(detailsPatch(written, { ...written, onlineName: '  ' }).online_name).toBeNull();
    expect(diffProduct(written, { ...written, onlineName: 'Комбінезон ' }).details).toBe(false);
    expect(diffProduct(written, { ...written, onlineName: 'Боді' }).details).toBe(true);
  });

  it('reads the website’s name off the card, and a new card with one is typed into', () => {
    expect(draftOf(product({ online_name: 'Комбінезон' })).onlineName).toBe('Комбінезон');
    expect(draftOf(product({})).onlineName).toBe('');
    expect(createDirty({ ...emptyDraft(), onlineName: 'Боді' }, false)).toBe(true);
    expect(detailsOf({ ...emptyDraft(), name: 'Боді' }).online_name).toBeNull();
  });
});
