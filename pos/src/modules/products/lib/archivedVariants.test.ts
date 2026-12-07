import { describe, expect, it } from 'vitest';
import type { ProductVariant } from '@pos/platform';
import { archiveQuestion, archivedVariantsOf } from './archivedVariants';

const v = (over: Partial<ProductVariant>): ProductVariant =>
  ({ id: 1, label: 'S', unit: 'шт', sku: null, barcode: null, is_active: true, quantity: 0, attributes: {}, ...over }) as ProductVariant;

describe('archivedVariantsOf', () => {
  it('lists only the archived variants of a live card, with what each holds', () => {
    const list = archivedVariantsOf({
      is_active: true,
      variants: [v({ id: 1 }), v({ id: 2, label: 'M', is_active: false, sku: '0000164', barcode: '29', quantity: 3 })],
    });
    expect(list).toEqual([
      { id: 2, label: 'M', sku: '0000164', barcode: '29', quantity: 3, unit: 'шт', attributes: {} },
    ]);
  });

  it('lists nothing for a card that is itself in the archive, or missing', () => {
    expect(archivedVariantsOf({ is_active: false, variants: [v({ is_active: false })] })).toEqual([]);
    expect(archivedVariantsOf(undefined)).toEqual([]);
  });
});

describe('archiveQuestion', () => {
  it('names the stock and the article the variant keeps', () => {
    const text = archiveQuestion({ quantity: 3, unit: 'шт', sku: ' 0000164 ' }, { stock: true, weighed: false });
    expect(text).toContain('На залишку 3 шт');
    expect(text).toContain('Артикул 0000164 лишиться зайнятим');
    expect(text).toContain('Архівні варіанти');
  });

  it('says a weight in kilograms', () => {
    expect(archiveQuestion({ quantity: 1500, unit: 'г', sku: '' }, { stock: true, weighed: true })).toContain('1,500 кг');
  });

  it('says nothing of stock that is zero, of no article, or to the marketer', () => {
    const plain = archiveQuestion({ quantity: 0, unit: 'шт', sku: '' }, { stock: true, weighed: false });
    expect(plain).not.toContain('залишку');
    expect(plain).not.toContain('Артикул');
    expect(archiveQuestion({ quantity: 5, unit: 'шт', sku: '' }, { stock: false, weighed: false })).not.toContain('залишку');
  });
});
