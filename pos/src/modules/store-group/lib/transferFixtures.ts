// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Transfers as the server answers them — for the module's tests only. «Парк»
// (7, this store) sends to «Кухня» (9).

import type { TransferGoodsRow, TransferLineResult, TransferSummary, TransferView } from './transferApi';

export const TARGET = { variant_id: 40, product_id: 400, name: 'Сир', label: 'брусок', unit: 'шт', price_per: 1, on_hand: 2 };

export function goodsRow(extra: Partial<TransferGoodsRow> = {}): TransferGoodsRow {
  return {
    variant_id: 11,
    product_id: 110,
    name: 'Сир',
    label: 'брусок',
    unit: 'шт',
    price_per: 1,
    sku: 'S-1',
    barcode: null,
    on_hand: 10,
    reserved: 0,
    cost_milli: 5000000,
    target: TARGET,
    ...extra,
  };
}

export function transferLine(extra: Partial<TransferLineResult> = {}): TransferLineResult {
  return {
    variant_id: 11,
    product_id: 110,
    name: 'Сир',
    label: 'брусок',
    unit: 'шт',
    price_per: 1,
    quantity: 3,
    on_hand: 10,
    reserved: 0,
    cost_milli: 5000000,
    status: 'ok',
    matched_by: 'map',
    target: TARGET,
    suggested: null,
    reason: null,
    notes: [],
    ...extra,
  };
}

export function transferSummary(extra: Partial<TransferSummary> = {}): TransferSummary {
  return {
    id: 3,
    status: 'posted',
    direction: 'out',
    from: { id: 7, name: 'Парк' },
    to: { id: 9, name: 'Кухня' },
    document: { id: 501, doc_number: 'ПМ-000003' },
    other_document: { id: 601, doc_number: 'ПМ-000002' },
    reversal: null,
    note: null,
    person_name: 'Олег',
    created_at: '2026-12-10T10:00:00.000Z',
    reversed_at: null,
    reversed_person_name: null,
    lines: 1,
    cost_cents: 15000,
    unpriced_lines: 0,
    ...extra,
  };
}

export function transferView(extra: Partial<TransferView> = {}): TransferView {
  return {
    ...transferSummary(),
    items: [
      {
        line_no: 1,
        from: { variant_id: 11, name: 'Сир', label: 'брусок', unit: 'шт', price_per: 1 },
        to: { variant_id: 40, name: 'Сир', label: 'брусок', unit: 'шт', price_per: 1 },
        quantity: 3,
        unit_cost_milli: 5000000,
        cost_cents: 15000,
      },
    ],
    ...extra,
  };
}
