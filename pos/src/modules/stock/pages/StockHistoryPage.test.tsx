// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Історія рухів»: a store group's transfer (СК6) reads «Переміщення», as a
// row and as a filter the server takes.

import { fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/utils';
import type { StockMovementRow } from '../../../types';

const stockMovements = vi.fn();

vi.mock('@pos/platform', async () => {
  const real = await vi.importActual<typeof import('@pos/platform')>('@pos/platform');
  return { ...real, api: { stockMovements: (...a: unknown[]) => stockMovements(...a) } };
});

const { StockHistoryPage } = await import('./StockHistoryPage');

function movement(over: Partial<StockMovementRow> = {}): StockMovementRow {
  return {
    id: 1,
    variant_id: 10,
    product_name: 'Сир',
    label: 'брусок',
    unit: 'шт',
    delta: -3,
    reason: 'transfer',
    reference_type: 'stock_document',
    reference_id: 501,
    note: 'Переміщення в «Кухня»',
    staff_name: 'Олег',
    unit_cost_cents: 500,
    occurred_at: '2026-12-10T10:00:00.000Z',
    ...over,
  };
}

describe('StockHistoryPage', () => {
  beforeEach(() => stockMovements.mockReset());

  it('names a transfer’s movement and filters by it', async () => {
    stockMovements.mockResolvedValue([movement()]);
    renderWithProviders(<StockHistoryPage />);
    expect(await screen.findByText('Переміщення · Олег · Переміщення в «Кухня»')).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('group', { name: 'Причина' })).getByRole('button', { name: 'Переміщення' }));
    expect(stockMovements).toHaveBeenLastCalledWith(expect.objectContaining({ reason: 'transfer' }));
  });
});
