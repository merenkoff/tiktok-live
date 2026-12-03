// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The menu copy's answers as the server sends them — for the module's tests only.

import type { CopyResult, CopyRow, SourceProduct } from './copyApi';

export function sourceProduct(over: Partial<SourceProduct> = {}): SourceProduct {
  return {
    id: 1,
    name: 'Маргарита',
    kind: 'composite',
    stock_mode: 'derived',
    sellable: true,
    image_url: null,
    tags: ['Піца'],
    variants: 2,
    price_min_cents: 20_000,
    price_max_cents: 30_000,
    has_recipe: true,
    copied_to: null,
    refused: null,
    ...over,
  };
}

export function copyRow(over: Partial<CopyRow> = {}): CopyRow {
  return {
    source_id: 1,
    name: 'Маргарита',
    status: 'create',
    target: null,
    matched_by: null,
    reason: null,
    notes: [],
    changes: [],
    ...over,
  };
}

export function copyResult(over: Partial<CopyResult> = {}): CopyResult {
  return {
    mode: 'preview',
    source: { id: 5, name: 'Кухня' },
    prices: false,
    products: [copyRow()],
    counts: { create: 1, update: 0, skip: 0, refuse: 0 },
    ingredients: [],
    tags: [],
    groups: [],
    ...over,
  };
}
