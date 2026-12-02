// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The broadcast's «код продажу» on the product card (track ІМ, ІМ1): a column
// of the variants table only where the store runs `tiktok-live` or
// `online-store`, typed down the rows and saved with the card — the server
// folds what was typed and says a taken code in words.

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/utils';
import type { Product } from '../../../types';

const vertical = {
  id: 'clothing',
  title: 'Одяг',
  units: ['шт'],
  defaultUnit: 'шт',
  maxCompositionDepth: 1,
  attributes: [
    { key: 'color', label: 'Колір', type: 'text', inLabel: true, inSearch: true },
    { key: 'size', label: 'Розмір', type: 'text', inLabel: true, inSearch: true },
  ],
  productKinds: ['simple'],
  dishFacts: false,
  autoBarcode: true,
};

let remotes: Record<string, unknown> = {};
const updateVariant = vi.fn((_id: number, _payload: unknown) => Promise.resolve({}));

vi.mock('@pos/platform', async () => {
  const real = await vi.importActual<typeof import('@pos/platform')>('@pos/platform');
  return {
    ...real,
    useVertical: () => vertical,
    useAuthStore: (select: (s: unknown) => unknown) =>
      select({ auth: { staff: { role: 'owner' }, store: { name: 'Evelin', module_remotes: remotes } } }),
    api: {
      getProducts: () => Promise.resolve([DRESS]),
      getTags: () => Promise.resolve([]),
      listModifierGroups: () => Promise.resolve([]),
      posRequest: () => Promise.resolve([]),
      updateProduct: () => Promise.resolve({}),
      updateVariant: (id: number, payload: unknown) => updateVariant(id, payload),
      setProductTags: () => Promise.resolve([]),
      setProductModifierGroups: () => Promise.resolve([]),
    },
  };
});

const DRESS = {
  id: 8,
  name: 'Сукня Свято',
  description: null,
  composition: null,
  allergens: [],
  kind: 'simple',
  stock_mode: 'own',
  image_url: null,
  is_active: true,
  tag_ids: [],
  variants: [
    {
      id: 80,
      product_id: 8,
      attributes: { color: 'біла', size: '92-98' },
      label: 'біла / 92-98',
      unit: 'шт',
      sku: null,
      barcode: '2900000000804',
      sale_code: null,
      price_cents: 40000,
      cost_cents: 0,
      is_active: true,
      quantity: 1,
    },
  ],
} as unknown as Product;

const { ProductPage } = await import('./ProductPage');

async function openCard() {
  renderWithProviders(
    <Routes>
      <Route path="/admin/products/:id" element={<ProductPage />} />
    </Routes>,
    { route: '/admin/products/8' }
  );
  await screen.findByRole('button', { name: 'Зберегти' });
}

beforeEach(() => {
  vi.clearAllMocks();
  remotes = {};
});

describe('«Код продажу» on the product card', () => {
  it('is not asked where the store neither broadcasts nor sells online', async () => {
    await openCard();
    expect(screen.queryByRole('textbox', { name: /^Код продажу · / })).toBeNull();
  });

  it('is typed in the row where the store broadcasts and saved with the card', async () => {
    remotes = { 'tiktok-live': { url: 'https://example.test/remote-entry.js' } };
    const user = userEvent.setup();
    await openCard();
    await user.type(screen.getByRole('textbox', { name: 'Код продажу · біла / 92-98' }), 'а12');
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(updateVariant).toHaveBeenCalledTimes(1));
    expect(updateVariant.mock.calls[0]![0]).toBe(80);
    expect(updateVariant.mock.calls[0]![1]).toMatchObject({ sale_code: 'а12' });
  });
});
