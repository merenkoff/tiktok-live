// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import type { ProductVariant } from '@pos/platform';
import { stockText } from './weighedUnit';

/** What the card shows of a variant in the archive. */
export interface ArchivedVariant {
  id: number;
  label: string;
  sku: string;
  barcode: string;
  quantity: number;
  unit: string;
  attributes: Record<string, unknown>;
}

/**
 * A live card's variants that are in the archive. Each still holds its article
 * and barcode (the store's unique indexes do not look at the archive) and its
 * stock, and before this list nothing on any screen said so: the article was
 * «taken» by something the owner could not find.
 */
export function archivedVariantsOf(
  product: { is_active?: boolean; variants: ProductVariant[] } | undefined
): ArchivedVariant[] {
  if (!product || product.is_active === false) return [];
  return product.variants
    .filter((v) => v.is_active === false)
    .map((v) => ({
      id: v.id,
      label: v.label || 'Варіант',
      sku: v.sku ?? '',
      barcode: v.barcode ?? '',
      quantity: v.quantity ?? 0,
      unit: v.unit ?? '',
      attributes: { ...(v.attributes ?? {}) },
    }));
}

/**
 * What archiving this variant leaves behind, said before the tap: it keeps its
 * stock and its codes. `stock` and `codes` are false for the marketer, who is
 * sent no stock and is shown no article anywhere (МР5) — so the question does
 * not tell her about one.
 */
export function archiveQuestion(
  variant: { quantity: number; unit: string; sku: string } | undefined,
  opts: { stock: boolean; codes: boolean; weighed: boolean }
): string {
  const parts = ['Зникне з каси. Історія продажів збережеться.'];
  if (variant && opts.stock && variant.quantity > 0) {
    parts.push(`На залишку ${stockText(variant.quantity, variant.unit, opts.weighed)} — вони лишаться за варіантом в архіві.`);
  }
  if (variant && opts.codes && variant.sku.trim() !== '') {
    parts.push(`Артикул ${variant.sku.trim()} лишиться зайнятим.`);
  }
  parts.push('Повернути можна тут же — «Архівні варіанти».');
  return parts.join(' ');
}
