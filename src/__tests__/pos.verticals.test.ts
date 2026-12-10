// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.verticals.test.ts — the sales-vertical registry and the
// attribute normalisation every variant write goes through.
// See TechDocs/POS_VERTICALS.md.

import { afterEach, describe, expect, it } from 'vitest';
import {
  cafeVertical,
  clothingVertical,
  DEFAULT_VERTICAL_ID,
  flowersVertical,
  getVertical,
  groceryVertical,
  hasVertical,
  listVerticals,
  normalizeAttributes,
  normalizeUnit,
  normalizeVariant,
  pricePerFor,
  publicConfigOf,
  registerVertical,
  resetVerticals,
  searchableAttributeKeys,
  verticalOrDefault,
  VerticalValidationError,
} from '../pos/verticals/index.js';
import type { VerticalDefinition } from '../pos/verticals/types.js';

afterEach(() => {
  resetVerticals();
});

describe('vertical registry', () => {
  it('ships clothing, flowers, café and groceries, with clothing as the default', () => {
    expect(hasVertical('clothing')).toBe(true);
    expect(hasVertical('flowers')).toBe(true);
    expect(hasVertical('cafe')).toBe(true);
    expect(hasVertical('grocery')).toBe(true);
    expect(hasVertical('bakery')).toBe(false);
    expect(DEFAULT_VERTICAL_ID).toBe('clothing');
    expect(listVerticals().map((v) => v.id)).toEqual(['clothing', 'flowers', 'cafe', 'grocery']);
  });

  it('falls back to clothing for a column this build does not know', () => {
    // A newer build wrote 'bakery', or somebody typed into psql: every login
    // of that store must still work, on the generic catalog.
    expect(verticalOrDefault('bakery').id).toBe('clothing');
    expect(verticalOrDefault(null).id).toBe('clothing');
    expect(verticalOrDefault('').id).toBe('clothing');
    expect(verticalOrDefault('flowers').id).toBe('flowers');
  });

  it('throws for an unknown id on the strict lookup', () => {
    expect(() => getVertical('bakery' as never)).toThrow();
  });

  it('knows which verticals cook after the sale, and keeps that off the wire', () => {
    // Migration 049: only a kitchen vertical puts a sale on the board.
    expect(cafeVertical.kitchen).toBe(true);
    expect(clothingVertical.kitchen).toBe(false);
    expect(flowersVertical.kitchen).toBe(false);
    expect(groceryVertical.kitchen).toBe(false);
    expect('kitchen' in publicConfigOf(cafeVertical)).toBe(false);
  });

  it('strips the rules from the client config', () => {
    const config = publicConfigOf(flowersVertical);
    expect(config).toEqual({
      id: 'flowers',
      title: 'Квіти',
      attributes: flowersVertical.attributes,
      units: ['шт', 'см', 'мл', 'л'],
      defaultUnit: 'шт',
      weighedUnits: [],
      maxCompositionDepth: 1,
      writeoffReasons: [
        { code: 'damaged', label: 'Брак' },
        { code: 'lost', label: 'Втрата' },
        { code: 'gift', label: 'Подарунок' },
        { code: 'other', label: 'Інше' },
      ],
      productKinds: ['simple', 'composite'],
      dishFacts: false,
      autoBarcode: false,
      exciseGoods: false,
      staffRoles: [],
    });
    expect('labelOf' in config).toBe(false);
  });

  it('tells the product form what to ask: a boutique is not asked about composites or allergens', () => {
    // TechDocs/POS_CLOTHING.md phase C0. `dishFacts` is what a kitchen vertical
    // earns (a guest menu), sent as its own field so `kitchen` itself stays off
    // the wire.
    expect(publicConfigOf(clothingVertical)).toMatchObject({ productKinds: ['simple'], dishFacts: false });
    expect(publicConfigOf(flowersVertical)).toMatchObject({ productKinds: ['simple', 'composite'], dishFacts: false });
    expect(publicConfigOf(cafeVertical)).toMatchObject({ productKinds: ['simple', 'composite'], dishFacts: true });
  });

  it('says which vertical mints a barcode for a new variant: the boutique does, the others do not', () => {
    // TechDocs/POS_CLOTHING.md phase C1. A garment carries a printed tag and its
    // owner forgets the button; a florist's stems and a café's drinks come with
    // their own codes (or none that is ever scanned).
    expect(publicConfigOf(clothingVertical).autoBarcode).toBe(true);
    expect(publicConfigOf(flowersVertical).autoBarcode).toBe(false);
    expect(publicConfigOf(cafeVertical).autoBarcode).toBe(false);
    // A grocery's weighed cheese has no maker's code, and its price tag needs one.
    expect(publicConfigOf(groceryVertical).autoBarcode).toBe(true);
  });

  it('says where the product card asks «Підакцизний»: a bar and a grocery, never a boutique or a florist', () => {
    // ПШ4-А (2026-12-10): a children's clothing shop was asked about beer and
    // tobacco on every card. The server still accepts an excise product
    // anywhere — this is only the question.
    expect(publicConfigOf(cafeVertical).exciseGoods).toBe(true);
    expect(publicConfigOf(groceryVertical).exciseGoods).toBe(true);
    expect(publicConfigOf(clothingVertical).exciseGoods).toBe(false);
    expect(publicConfigOf(flowersVertical).exciseGoods).toBe(false);
  });

  it('sends a copy of the shapes, not the definition\'s own array', () => {
    const config = publicConfigOf(cafeVertical);
    config.productKinds.push('simple');
    expect(cafeVertical.productKinds).toEqual(['simple', 'composite']);
  });

  it('takes a registered vertical and restores the built-ins on reset', () => {
    const fake: VerticalDefinition = {
      id: 'flowers',
      title: 'Тест',
      attributes: [],
      units: ['шт'],
      weighedUnits: [],
      writeoffReasons: [{ code: 'other', label: 'Інше' }],
      labelOf: () => 'x',
      productKinds: ['simple'],
      maxCompositionDepth: 1,
      kitchen: false,
      autoBarcode: false,
    };
    registerVertical(fake);
    expect(getVertical('flowers').title).toBe('Тест');
    resetVerticals();
    expect(getVertical('flowers').title).toBe('Квіти');
  });
});

describe('labelOf', () => {
  it('reproduces the pre-verticals clothing label byte for byte', () => {
    // `[color, size].filter(Boolean).join(' / ')` — what sales.service.ts did
    // and what migration 035 backfills. A change here silently relabels every
    // existing variant of every clothing store.
    expect(clothingVertical.labelOf({ color: 'Синій', size: 'M' })).toBe('Синій / M');
    expect(clothingVertical.labelOf({ size: 'M' })).toBe('M');
    expect(clothingVertical.labelOf({ color: 'Синій' })).toBe('Синій');
    expect(clothingVertical.labelOf({})).toBe('');
  });

  it('builds the flowers label from colour and length', () => {
    expect(flowersVertical.labelOf({ color: 'Червона', length_cm: 60 })).toBe('Червона · 60 см');
    expect(flowersVertical.labelOf({ length_cm: 60 })).toBe('60 см');
    expect(flowersVertical.labelOf({})).toBe('');
  });

  it('labels a café variant by its size alone, and a dish by nothing', () => {
    expect(cafeVertical.labelOf({ size: 'M · 350 мл' })).toBe('M · 350 мл');
    expect(cafeVertical.labelOf({})).toBe('');
  });
});

describe('café vertical', () => {
  it('counts ingredients in grams and millilitres, pieces by default', () => {
    // 200 ml of milk is quantity 200 in unit 'мл' — quantities stay whole
    // (TechDocs/POS_CAFE.md §9.3), so the small unit is the base unit.
    expect([...cafeVertical.units]).toEqual(['шт', 'г', 'мл']);
    expect(normalizeUnit(cafeVertical, undefined)).toBe('шт');
    expect(normalizeUnit(cafeVertical, 'мл')).toBe('мл');
    expect(() => normalizeUnit(cafeVertical, 'л')).toThrow(VerticalValidationError);
    // A florist still cannot sell by the gram.
    expect(() => normalizeUnit(flowersVertical, 'г')).toThrow(VerticalValidationError);
  });
});

describe('flowers vertical', () => {
  it('counts stems by the piece and consumables in centimetres, millilitres and litres, none weighed', () => {
    // Ribbon in centimetres, Hi-Float in millilitres, helium in litres — whole
    // numbers in the small unit, as the café counts grams; a litre of helium
    // is priced per litre (price_per 1), never per thousand litres.
    expect([...flowersVertical.units]).toEqual(['шт', 'см', 'мл', 'л']);
    expect([...flowersVertical.weighedUnits]).toEqual([]);
    expect(normalizeUnit(flowersVertical, undefined)).toBe('шт');
    expect(normalizeUnit(flowersVertical, 'л')).toBe('л');
    expect(normalizeVariant(flowersVertical, { unit: 'л', attributes: {} }).price_per).toBe(1);
    expect(normalizeVariant(flowersVertical, { unit: 'см', attributes: {} }).price_per).toBe(1);
    expect(() => normalizeUnit(flowersVertical, 'г')).toThrow(VerticalValidationError);
    expect(() => normalizeUnit(flowersVertical, 'м')).toThrow(VerticalValidationError);
    expect(publicConfigOf(flowersVertical).units).toEqual(['шт', 'см', 'мл', 'л']);
  });

  it('is the only vertical that allows a recipe inside a recipe', () => {
    // A bouquet holds stems, never another bouquet; a dish holds a sauce that
    // is itself a recipe. The depth is a property of the vertical, not of the
    // composites service, because `validateComponents` is shared.
    expect(clothingVertical.maxCompositionDepth).toBe(1);
    expect(flowersVertical.maxCompositionDepth).toBe(1);
    expect(cafeVertical.maxCompositionDepth).toBe(3);
    expect(cafeVertical.productKinds).toEqual(['simple', 'composite']);
  });

  it('puts the depth on the wire, so the composition editor can offer a recipe as a component', () => {
    expect(publicConfigOf(cafeVertical).maxCompositionDepth).toBe(3);
    expect(publicConfigOf(clothingVertical).maxCompositionDepth).toBe(1);
  });
});

describe('grocery vertical', () => {
  // TechDocs/grocery/G4_WEIGHED.md §6: packed goods by the piece, weighed goods
  // in grams or millilitres priced per kilogram or litre.
  it('sells grams and millilitres by the kilogram and the litre, pieces by default', () => {
    expect([...groceryVertical.units]).toEqual(['шт', 'г', 'мл']);
    expect([...groceryVertical.weighedUnits]).toEqual(['г', 'мл']);
    expect(normalizeUnit(groceryVertical, undefined)).toBe('шт');
    expect(normalizeVariant(groceryVertical, { unit: 'г', attributes: {} }).price_per).toBe(1000);
    expect(normalizeVariant(groceryVertical, { unit: 'мл', attributes: {} }).price_per).toBe(1000);
    expect(normalizeVariant(groceryVertical, { unit: 'шт', attributes: {} }).price_per).toBe(1);
    expect(() => normalizeUnit(groceryVertical, 'кг')).toThrow(VerticalValidationError);
  });

  it('labels a good by its variety and what its pack holds, and searches both', () => {
    expect(groceryVertical.labelOf({ variety: 'Гауда' })).toBe('Гауда');
    expect(groceryVertical.labelOf({ packaging: '900 г' })).toBe('900 г');
    expect(groceryVertical.labelOf({ variety: '2,5 %', packaging: '900 г' })).toBe('2,5 % · 900 г');
    expect(groceryVertical.labelOf({})).toBe('');
    expect(searchableAttributeKeys(groceryVertical)).toEqual(['variety', 'packaging']);
    expect(
      normalizeVariant(groceryVertical, { unit: 'шт', attributes: { packaging: ' 1,5 л ' } }).label
    ).toBe('1,5 л');
  });

  it('writes off «Прострочено» first and keeps «Інше» last', () => {
    const codes = groceryVertical.writeoffReasons.map((r) => r.code);
    expect(groceryVertical.writeoffReasons[0]).toEqual({ code: 'expired', label: 'Прострочено' });
    expect(codes.at(-1)).toBe('other');
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes).toEqual(expect.arrayContaining(['spoiled', 'damaged', 'shrinkage', 'lost', 'gift']));
  });

  it('allows a case of single bottles as a composite, never a case of cases', () => {
    expect(groceryVertical.productKinds).toEqual(['simple', 'composite']);
    expect(groceryVertical.maxCompositionDepth).toBe(1);
    expect(publicConfigOf(groceryVertical)).toMatchObject({
      id: 'grocery',
      title: 'Продукти',
      units: ['шт', 'г', 'мл'],
      defaultUnit: 'шт',
      weighedUnits: ['г', 'мл'],
      productKinds: ['simple', 'composite'],
      dishFacts: false,
      autoBarcode: true,
    });
  });
});

describe('normalizeAttributes', () => {
  it('keeps schema keys in schema order, trimmed', () => {
    expect(normalizeAttributes(clothingVertical, { size: ' M ', color: 'Синій' })).toEqual({
      color: 'Синій',
      size: 'M',
    });
    // Canonical order makes the object usable as a jsonb equality key — which
    // is what the placeholder duplicate rule and its unique index rely on.
    expect(Object.keys(normalizeAttributes(clothingVertical, { size: 'M', color: 'C' }))).toEqual([
      'color',
      'size',
    ]);
  });

  it('drops empty values rather than storing blanks', () => {
    expect(normalizeAttributes(clothingVertical, { size: '', color: '  ' })).toEqual({});
    expect(normalizeAttributes(clothingVertical, {})).toEqual({});
    expect(normalizeAttributes(clothingVertical, undefined)).toEqual({});
  });

  it('rejects an unknown key instead of silently dropping it', () => {
    expect(() => normalizeAttributes(clothingVertical, { sixe: 'M' })).toThrow(
      VerticalValidationError
    );
    // The clothing keys are not universal: a florist has no 'size'.
    expect(() => normalizeAttributes(flowersVertical, { size: 'M' })).toThrow(
      VerticalValidationError
    );
  });

  it('parses numbers, including the strings a form sends', () => {
    expect(normalizeAttributes(flowersVertical, { length_cm: '60' })).toEqual({ length_cm: 60 });
    expect(normalizeAttributes(flowersVertical, { length_cm: 60 })).toEqual({ length_cm: 60 });
    expect(normalizeAttributes(flowersVertical, { length_cm: '' })).toEqual({});
    expect(() => normalizeAttributes(flowersVertical, { length_cm: 'довга' })).toThrow(
      VerticalValidationError
    );
  });

  it('enforces select options and required attributes', () => {
    const withSelect: VerticalDefinition = {
      ...clothingVertical,
      attributes: [
        { key: 'color', label: 'Колір', type: 'select', options: ['Синій', 'Чорний'], required: true },
      ],
    };
    expect(normalizeAttributes(withSelect, { color: 'Чорний' })).toEqual({ color: 'Чорний' });
    expect(() => normalizeAttributes(withSelect, { color: 'Рожевий' })).toThrow(
      VerticalValidationError
    );
    expect(() => normalizeAttributes(withSelect, {})).toThrow(VerticalValidationError);
  });

  it('refuses a non-object bag', () => {
    expect(() => normalizeAttributes(clothingVertical, 'M')).toThrow(VerticalValidationError);
    expect(() => normalizeAttributes(clothingVertical, ['M'])).toThrow(VerticalValidationError);
  });
});

describe('normalizeUnit', () => {
  it('defaults to the vertical\'s first unit', () => {
    expect(normalizeUnit(clothingVertical, undefined)).toBe('шт');
    expect(normalizeUnit(clothingVertical, '')).toBe('шт');
    expect(normalizeUnit(clothingVertical, ' шт ')).toBe('шт');
  });

  it('refuses a unit the vertical does not sell in', () => {
    expect(() => normalizeUnit(clothingVertical, 'г')).toThrow(VerticalValidationError);
  });
});

describe('normalizeVariant', () => {
  it('derives the label from the normalised attributes', () => {
    expect(normalizeVariant(clothingVertical, { attributes: { color: 'Синій', size: 'M' } })).toEqual({
      attributes: { color: 'Синій', size: 'M' },
      label: 'Синій / M',
      unit: 'шт',
      price_per: 1,
    });
  });

  it('prices a unit the vertical weighs per 1000 of it — never anything else (075)', () => {
    // TechDocs/grocery/G4_WEIGHED.md, decision 3: derived like the label, never sent.
    const grocer: VerticalDefinition = {
      ...cafeVertical,
      weighedUnits: ['г', 'мл'],
    };
    expect(normalizeVariant(grocer, { unit: 'г', attributes: {} }).price_per).toBe(1000);
    expect(normalizeVariant(grocer, { unit: 'мл', attributes: {} }).price_per).toBe(1000);
    expect(normalizeVariant(grocer, { unit: 'шт', attributes: {} }).price_per).toBe(1);
    // The café's grams are ingredients priced per gram, as they always were.
    expect(normalizeVariant(cafeVertical, { unit: 'г', attributes: {} }).price_per).toBe(1);
    // Only г/мл may be weighed (the CHECK in 075), whatever a definition lists.
    expect(pricePerFor({ ...cafeVertical, weighedUnits: ['шт'] }, 'шт')).toBe(1);
  });

  it('never takes a label from the client', () => {
    const out = normalizeVariant(flowersVertical, {
      attributes: { color: 'Червона', length_cm: '60' },
      unit: 'шт',
    });
    expect(out.label).toBe('Червона · 60 см');
  });
});

describe('searchableAttributeKeys', () => {
  it('lists the keys the catalog search looks inside', () => {
    expect(searchableAttributeKeys(clothingVertical)).toEqual(['color', 'size']);
    // A flower's length is not text anyone types into the search box.
    expect(searchableAttributeKeys(flowersVertical)).toEqual(['color', 'country']);
  });
});

describe('label rules the database depends on', () => {
  it('matches migration 035\'s clothing backfill exactly', () => {
    // 035 writes `concat_ws(' / ', NULLIF(color,''), NULLIF(size,''))` into
    // `pos_variants.label` for every existing row. If `labelOf` ever stops
    // agreeing with that SQL, the first edit of an untouched variant silently
    // rewrites its caption — this test is the tripwire.
    const cases: Array<[Record<string, string>, string]> = [
      [{ color: 'Синій', size: 'M' }, 'Синій / M'],
      [{ color: 'Синій' }, 'Синій'],
      [{ size: 'M' }, 'M'],
      [{}, ''],
    ];
    for (const [attrs, expected] of cases) {
      expect(clothingVertical.labelOf(attrs)).toBe(expected);
    }
  });
});
