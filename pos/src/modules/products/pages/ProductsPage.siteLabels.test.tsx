// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The list of a shop that sells online (track ПШ, ПШ4-А): «Новинки», «Хіти»,
// «Рекомендуємо» count what the WEBSITE shows — a tick on goods taken off the
// site or no longer sold is not counted — and a boutique gets none of the
// café's guest-menu to-do rows («Без опису», «Без складу для гостя»).

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/utils';
import type { Product } from '../../../types';

const CLOTHING = { id: 'clothing', title: 'Одяг', attributes: [], units: ['шт'], defaultUnit: 'шт', maxCompositionDepth: 1, dishFacts: false };
const CAFE = { id: 'cafe', title: 'Кав’ярня', attributes: [], units: ['шт', 'г', 'мл'], defaultUnit: 'шт', maxCompositionDepth: 3, dishFacts: true };
let vertical: typeof CLOTHING | typeof CAFE = CLOTHING;
let remotes: Record<string, unknown> = {};

const getProducts = vi.fn<[], Promise<Product[]>>();

vi.mock('@pos/platform', async () => {
  const real = await vi.importActual<typeof import('@pos/platform')>('@pos/platform');
  return {
    ...real,
    useVertical: () => vertical,
    useAuthStore: (select?: (s: unknown) => unknown) => {
      const state = { auth: { staff: { role: 'owner' }, store: { name: 'Evelin', module_remotes: remotes } } };
      return select ? select(state) : state;
    },
    api: {
      getProducts: () => getProducts(),
      posRequest: vi.fn(),
      getTags: () => Promise.resolve([]),
    },
  };
});

const { ProductsPage } = await import('./ProductsPage');

function card(id: number, name: string, extra: Partial<Product> = {}): Product {
  return {
    id,
    name,
    description: null,
    image_url: null,
    is_active: true,
    tag_ids: [],
    variants: [
      { id: id * 10, product_id: id, attributes: {}, label: '', unit: 'шт', sku: null, barcode: null, price_cents: 10000, cost_cents: 0, is_active: true, quantity: 1 },
    ],
    ...extra,
  } as Product;
}

function open(route = '/admin/products') {
  renderWithProviders(
    <Routes>
      <Route path="/admin/products" element={<ProductsPage />} />
    </Routes>,
    { route }
  );
}

beforeEach(() => {
  vertical = CLOTHING;
  remotes = { 'online-store': { url: 'https://example.test/remote-entry.js' } };
  vi.clearAllMocks();
  getProducts.mockResolvedValue([
    card(1, 'Сукня Свято', { menu_labels: ['new', 'recommended'] }),
    card(2, 'Боді Зайчик', { menu_labels: ['hit', 'recommended'] }),
    card(3, 'Комбінезон знятий з сайту', { menu_labels: ['recommended', 'new'], online_hidden: true }),
    card(4, 'Шапка не на касі', { menu_labels: ['recommended'], sellable: false }),
    card(5, 'Шкарпетки'),
  ]);
});

describe('a shop that sells online', () => {
  it('offers «Новинки», «Хіти» and «Рекомендуємо», counting only what the site shows', async () => {
    open();
    await screen.findByText('Сукня Свято');
    expect(screen.getByTestId('filter-label-new')).toHaveTextContent('1');
    expect(screen.getByTestId('filter-label-hit')).toHaveTextContent('1');
    expect(screen.getByTestId('filter-label-recommended')).toHaveTextContent('2');
  });

  it('lists under «Рекомендуємо» only what the site shows', async () => {
    const user = userEvent.setup();
    open();
    await screen.findByText('Сукня Свято');
    await user.click(screen.getByTestId('filter-label-recommended'));
    expect(screen.getByText('Сукня Свято')).toBeInTheDocument();
    expect(screen.getByText('Боді Зайчик')).toBeInTheDocument();
    expect(screen.queryByText('Комбінезон знятий з сайту')).toBeNull();
    expect(screen.queryByText('Шапка не на касі')).toBeNull();
    expect(screen.queryByText('Шкарпетки')).toBeNull();
  });

  it('gives a boutique none of the guest menu’s to-do rows', async () => {
    open();
    await screen.findByText('Сукня Свято');
    expect(screen.queryByTestId('filter-no-description')).toBeNull();
    expect(screen.queryByTestId('filter-no-composition')).toBeNull();
  });

  it('a boutique without the online store gets no label rows at all', async () => {
    remotes = {};
    open();
    await screen.findByText('Сукня Свято');
    expect(screen.queryByTestId('filter-label-new')).toBeNull();
    expect(screen.queryByTestId('filter-label-recommended')).toBeNull();
    expect(screen.queryByTestId('filter-no-description')).toBeNull();
  });
});

describe('a café', () => {
  beforeEach(() => {
    vertical = CAFE;
  });

  it('keeps its guest-menu rows and counts its labels as before, online store or not', async () => {
    open();
    await screen.findByText('Сукня Свято');
    expect(screen.getByTestId('filter-no-description')).toBeInTheDocument();
    expect(screen.getByTestId('filter-no-composition')).toBeInTheDocument();
    // A kitchen's labels are its guest menu's: hidden from the site or not, a «Новинка» is counted.
    expect(screen.getByTestId('filter-label-new')).toHaveTextContent('2');
    expect(screen.queryByTestId('filter-label-recommended')).toBeNull();
  });
});
