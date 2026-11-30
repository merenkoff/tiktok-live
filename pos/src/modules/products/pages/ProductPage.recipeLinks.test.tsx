// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// From a dish to what it is made of («Шабля», 2026-11-30): «Горілка 50» is
// poured from a bottle that has a card of its own — where its purchase price,
// its excise marks and its size live — and the recipe named it as plain text.
// A recipe line's name is the way to that card, on the card's own terms: an
// unsaved card asks first.

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/utils';
import type { Product } from '../../../types';

const CAFE = {
  id: 'cafe',
  title: 'Кафе',
  attributes: [],
  units: ['шт', 'г', 'мл'],
  defaultUnit: 'шт',
  maxCompositionDepth: 3,
  productKinds: ['simple', 'composite'],
  dishFacts: true,
};

const variant = (id: number, productId: number, unit: string, extra: Record<string, unknown> = {}) => ({
  id,
  product_id: productId,
  attributes: {},
  label: '',
  unit,
  sku: null,
  barcode: null,
  price_cents: 0,
  cost_cents: 0,
  cost_milli: 0,
  is_active: true,
  quantity: 5000,
  ...extra,
});

const BOTTLE = {
  id: 9,
  name: 'Горілка Гетьман (пляшка)',
  description: null,
  image_url: null,
  is_active: true,
  kind: 'simple',
  stock_mode: 'own',
  sellable: false,
  tag_ids: [],
  variants: [variant(90, 9, 'мл', { cost_milli: 40_000, cost_cents: 40 })],
} as unknown as Product;

const SHOT = {
  id: 5,
  name: 'Горілка 50',
  description: null,
  image_url: null,
  is_active: true,
  kind: 'composite',
  stock_mode: 'derived',
  sellable: true,
  tag_ids: [],
  variants: [
    variant(50, 5, 'шт', {
      price_cents: 9000,
      components: [
        { id: 1, component_variant_id: 90, quantity: 50, sort_order: 0, product_name: BOTTLE.name, label: '', unit: 'мл' },
      ],
    }),
  ],
} as unknown as Product;

vi.mock('@pos/platform', async () => {
  const real = await vi.importActual<typeof import('@pos/platform')>('@pos/platform');
  return {
    ...real,
    useVertical: () => CAFE,
    useAuthStore: () => null,
    api: {
      getProducts: () => Promise.resolve([BOTTLE, SHOT]),
      getTags: () => Promise.resolve([]),
      listModifierGroups: () => Promise.resolve([]),
      posRequest: () => Promise.resolve([]),
    },
  };
});

const { ProductPage } = await import('./ProductPage');

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

async function openDish() {
  renderWithProviders(
    <>
      <Where />
      <Routes>
        <Route path="/admin/products/:id" element={<ProductPage />} />
      </Routes>
    </>,
    { route: '/admin/products/5' }
  );
  await screen.findByRole('button', { name: 'Зберегти' });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('a dish’s recipe leads to its ingredients’ cards', () => {
  it('links the line to the bottle’s card and opens it', async () => {
    const user = userEvent.setup();
    await openDish();
    const link = within(screen.getByTestId('recipe-editor')).getByTestId('recipe-line-card');
    expect(link).toHaveAttribute('href', '/admin/products/9');
    expect(link).toHaveTextContent('Горілка Гетьман (пляшка)');

    await user.click(link);
    expect(screen.getByTestId('where')).toHaveTextContent('/admin/products/9');
    expect(await screen.findByDisplayValue('Горілка Гетьман (пляшка)')).toBeInTheDocument();
    expect(screen.queryByTestId('confirm-sheet')).toBeNull();
  });

  it('asks first when the dish has unsaved changes', async () => {
    const user = userEvent.setup();
    await openDish();
    await user.type(screen.getByPlaceholderText('Назва'), '!');

    await user.click(screen.getByTestId('recipe-line-card'));
    expect(await screen.findByTestId('confirm-sheet')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('/admin/products/5');

    await user.click(screen.getByTestId('confirm-sheet-ok'));
    expect(screen.getByTestId('where')).toHaveTextContent('/admin/products/9');
  });
});
