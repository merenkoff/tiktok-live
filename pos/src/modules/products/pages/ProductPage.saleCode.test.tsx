// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The broadcast's «коди продажу» on the product card (track ІМ, ІМ1; since
// track ЕФ, ЕФ1, a code names a set of the card's variants): a section only
// where the store runs `tiktok-live` or `online-store`, a row per colour by
// default (the owner's П1), saved by its own button as the card's whole list
// — never with a variant's save — and the server's refusal said as it came.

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
let putAnswer: () => Promise<unknown> = () => Promise.resolve({ codes: [] });
const updateVariant = vi.fn((_id: number, _payload: unknown) => Promise.resolve({}));
const posRequest = vi.fn((method: string, path: string, body?: unknown) => {
  if (method === 'get' && path === '/products/8/sale-codes') {
    return Promise.resolve({ codes: [{ id: 1, code: 'A12', filter: { color: 'біла' }, variant_ids: [80] }] });
  }
  if (method === 'put' && path === '/products/8/sale-codes') return putAnswer();
  void body;
  return Promise.resolve([]);
});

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
      posRequest: (method: string, path: string, body?: unknown) => posRequest(method, path, body),
      updateProduct: () => Promise.resolve({}),
      updateVariant: (id: number, payload: unknown) => updateVariant(id, payload),
      setProductTags: () => Promise.resolve([]),
      setProductModifierGroups: () => Promise.resolve([]),
    },
  };
});

const variant = (id: number, color: string, size: string) => ({
  id,
  product_id: 8,
  attributes: { color, size },
  label: `${color} / ${size}`,
  unit: 'шт',
  sku: null,
  barcode: null,
  price_cents: 40000,
  cost_cents: 0,
  is_active: true,
  quantity: 1,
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
  variants: [variant(80, 'біла', '92-98'), variant(81, 'біла', '98-104'), variant(82, 'рожева', '92-98')],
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
  putAnswer = () => Promise.resolve({ codes: [] });
});

describe('«Коди продажу» on the product card', () => {
  it('is not asked where the store neither broadcasts nor sells online', async () => {
    await openCard();
    expect(screen.queryByRole('region', { name: 'Коди продажу' })).toBeNull();
  });

  it('shows a row per colour, and saves the card\'s codes whole by its own button', async () => {
    remotes = { 'tiktok-live': { url: 'https://example.test/remote-entry.js' } };
    putAnswer = () =>
      Promise.resolve({
        codes: [
          { id: 1, code: 'A12', filter: { color: 'біла' }, variant_ids: [80, 81] },
          { id: 2, code: 'A13', filter: { color: 'рожева' }, variant_ids: [82] },
        ],
      });
    const user = userEvent.setup();
    await openCard();
    expect(await screen.findByLabelText('біла')).toHaveValue('A12');
    const pink = screen.getByLabelText('рожева');
    expect(pink).toHaveValue('');

    await user.type(pink, 'а13');
    await user.click(screen.getByRole('button', { name: 'Зберегти коди' }));
    await waitFor(() =>
      expect(posRequest).toHaveBeenCalledWith('put', '/products/8/sale-codes', {
        codes: [
          { code: 'A12', filter: { color: 'біла' } },
          { code: 'а13', filter: { color: 'рожева' } },
        ],
      })
    );
    expect(await screen.findByText('Коди збережено.')).toBeInTheDocument();
    expect(updateVariant).not.toHaveBeenCalled();
  });

  it('adds a code for the whole model or one variant, and says the server\'s refusal as it came', async () => {
    remotes = { 'online-store': { url: 'https://example.test/remote-entry.js' } };
    putAnswer = () =>
      Promise.reject({ response: { status: 409, data: { error: 'Код продажу «B1» вже має товар «Боді».' } } });
    const user = userEvent.setup();
    await openCard();
    await screen.findByLabelText('біла');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Додати код для' }), 'variant:82');
    const one = screen.getByLabelText('рожева / 92-98');
    await user.type(one, 'B1');
    await user.click(screen.getByRole('button', { name: 'Зберегти коди' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Код продажу «B1» вже має товар «Боді».');
    expect(posRequest).toHaveBeenCalledWith('put', '/products/8/sale-codes', {
      codes: [
        { code: 'A12', filter: { color: 'біла' } },
        { code: 'B1', filter: { color: 'рожева', size: '92-98' } },
      ],
    });
  });
});
