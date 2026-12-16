// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Відбір» on the product list (`lib/listNarrow.ts`): the goods numbered from
// 200 in one series and from т00052 in the other, or entered since a day — and
// price tags for exactly those variants, not for every size of their cards.

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/utils';
import type { Product } from '../../../types';

const CLOTHING = { id: 'clothing', title: 'Одяг', attributes: [], units: ['шт'], defaultUnit: 'шт', maxCompositionDepth: 1, dishFacts: false };

const getProducts = vi.fn<[], Promise<Product[]>>();
const tagsDialog = vi.fn();

vi.mock('@pos/platform', async () => {
  const real = await vi.importActual<typeof import('@pos/platform')>('@pos/platform');
  return {
    ...real,
    useVertical: () => CLOTHING,
    useAuthStore: () => null,
    api: {
      getProducts: () => getProducts(),
      posRequest: vi.fn(),
      getTags: () => Promise.resolve([]),
    },
  };
});

// The dialog is a screen of its own with its own tests; what this file pins is
// WHICH variants the list hands it.
vi.mock('../components/PriceTagsDialog', () => ({
  PriceTagsDialog: (props: { products: Array<{ name: string; variants: Array<{ sku: string | null }> }> }) => {
    tagsDialog(props.products.map((p) => ({ name: p.name, skus: p.variants.map((v) => v.sku) })));
    return <p>Діалог цінників</p>;
  },
}));

const { ProductsPage } = await import('./ProductsPage');

function card(id: number, name: string, skus: Array<string | null>, created_at = '2026-10-01T12:00:00'): Product {
  return {
    id,
    name,
    description: null,
    image_url: null,
    is_active: true,
    created_at,
    tag_ids: [],
    variants: skus.map((sku, i) => ({
      id: id * 10 + i,
      product_id: id,
      attributes: {},
      label: `розмір ${i + 1}`,
      unit: 'шт',
      sku,
      barcode: null,
      price_cents: 10000,
      cost_cents: 0,
      is_active: true,
      quantity: 1,
      created_at,
    })),
  } as Product;
}

function Probe() {
  const location = useLocation();
  return <p data-testid="where">{decodeURIComponent(location.search)}</p>;
}

function open(route: string) {
  renderWithProviders(
    <>
      <Probe />
      <Routes>
        <Route path="/admin/products" element={<ProductsPage />} />
      </Routes>
    </>,
    { route }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  getProducts.mockResolvedValue([
    card(1, 'Боді старе', ['0000164', '0000165']),
    card(2, 'Костюм на межі', ['0000199', '0000200', '0000201']),
    card(3, 'Сукня нова', ['0000236'], '2026-12-03T12:00:00'),
    card(4, 'Футболка стара', ['т00051']),
    card(5, 'Футболка нова', ['т00052', 'т00053'], '2026-12-04T12:00:00'),
  ]);
});

describe('«Відбір» by article', () => {
  it('offers a row per series and narrows the list to «from 200» and «from т00052»', async () => {
    const user = userEvent.setup();
    open('/admin/products');
    await screen.findByText('Боді старе');
    expect(screen.queryByTestId('list-narrow')).toBeNull();

    await user.click(screen.getByTestId('narrow-toggle'));
    const plain = within(screen.getByTestId('narrow-series-'));
    expect(plain.getByText('0000164 … 0000236')).toBeInTheDocument();
    expect(within(screen.getByTestId('narrow-series-т')).getByText('т00051 … т00053')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Артикул від, серія лише цифри'), '200');
    await user.type(screen.getByLabelText('Артикул від, серія «т…»'), '52');

    expect(screen.queryByText('Боді старе')).toBeNull();
    expect(screen.queryByText('Футболка стара')).toBeNull();
    expect(screen.getByText('Костюм на межі')).toBeInTheDocument();
    expect(screen.getByText('Сукня нова')).toBeInTheDocument();
    expect(screen.getByText('Футболка нова')).toBeInTheDocument();
    expect(screen.getByTestId('narrow-summary')).toHaveTextContent('За відбором: 3 товари, 5 варіантів.');
    expect(screen.getByTestId('where')).toHaveTextContent('?art=200-:&art=52-:т');
  });

  it('prints price tags for the fitting variants only — not for the sizes numbered before the bound', async () => {
    const user = userEvent.setup();
    open('/admin/products?art=200-:&art=52-:т');
    await screen.findByText('Костюм на межі');
    // Opened with a «Відбір» in the address, the panel is open with its bounds in.
    expect(screen.getByLabelText('Артикул від, серія лише цифри')).toHaveValue('200');

    await user.click(screen.getByRole('button', { name: /Обрати всі показані \(3\)/ }));
    await user.click(screen.getByRole('button', { name: /Друк цінників/ }));
    expect(await screen.findByText('Діалог цінників')).toBeInTheDocument();
    expect(tagsDialog).toHaveBeenLastCalledWith([
      { name: 'Костюм на межі', skus: ['0000200', '0000201'] },
      { name: 'Сукня нова', skus: ['0000236'] },
      { name: 'Футболка нова', skus: ['т00052', 'т00053'] },
    ]);
  });

  it('hands the whole card over when nothing narrows, as before', async () => {
    const user = userEvent.setup();
    open('/admin/products');
    await screen.findByText('Костюм на межі');
    await user.click(screen.getByLabelText('Обрати «Костюм на межі»'));
    await user.click(screen.getByRole('button', { name: /Друк цінників/ }));
    expect(tagsDialog).toHaveBeenLastCalledWith([{ name: 'Костюм на межі', skus: ['0000199', '0000200', '0000201'] }]);
  });

  it('is cleared by «Скинути відбір»', async () => {
    const user = userEvent.setup();
    open('/admin/products?q=x&art=200-:');
    await screen.findByTestId('narrow-summary');
    await user.click(screen.getByRole('button', { name: 'Скинути відбір' }));
    expect(screen.getByTestId('where')).toHaveTextContent('?q=x');
    expect(screen.queryByTestId('narrow-summary')).toBeNull();
    expect(screen.queryByTestId('list-narrow')).toBeNull();
  });
});

describe('«Відбір» by the exact article', () => {
  it('keeps exactly the variants named, not every article that holds the number', async () => {
    const user = userEvent.setup();
    getProducts.mockResolvedValue([
      card(1, 'Боді старе', ['0000164', '0000165']),
      card(2, 'Боді інше', ['00001640']),
      card(3, 'Футболка нова', ['т00052', 'т00053']),
    ]);
    open('/admin/products');
    await screen.findByText('Боді старе');
    await user.click(screen.getByTestId('narrow-toggle'));
    await user.type(screen.getByLabelText('Точний артикул'), '0000164, т00053');

    expect(screen.getByText('Боді старе')).toBeInTheDocument();
    expect(screen.getByText('Футболка нова')).toBeInTheDocument();
    expect(screen.queryByText('Боді інше')).toBeNull();
    expect(screen.getByTestId('narrow-summary')).toHaveTextContent('За відбором: 2 товари, 2 варіанти.');
    expect(screen.getByTestId('where')).toHaveTextContent('?sku=0000164,+т00053');

    await user.click(screen.getByRole('button', { name: /Обрати всі показані \(2\)/ }));
    await user.click(screen.getByRole('button', { name: /Друк цінників/ }));
    expect(tagsDialog).toHaveBeenLastCalledWith([
      { name: 'Боді старе', skus: ['0000164'] },
      { name: 'Футболка нова', skus: ['т00053'] },
    ]);
  });

  it('is offered to a shop whose articles are no numbered series', async () => {
    const user = userEvent.setup();
    getProducts.mockResolvedValue([card(1, 'Сукня', ['SK-RED']), card(2, 'Шарф', ['SC-BLUE'])]);
    open('/admin/products');
    await screen.findByText('Сукня');
    await user.click(screen.getByTestId('narrow-toggle'));
    expect(screen.queryByText('Артикул')).toBeNull();
    await user.type(screen.getByLabelText('Точний артикул'), 'sk-red');
    expect(screen.getByText('Сукня')).toBeInTheDocument();
    expect(screen.queryByText('Шарф')).toBeNull();
  });
});

describe('«Відбір» by the day the goods were entered', () => {
  it('keeps what was entered from that day on', async () => {
    open('/admin/products?made=2026-12-01..');
    expect(await screen.findByText('Сукня нова')).toBeInTheDocument();
    expect(screen.getByText('Футболка нова')).toBeInTheDocument();
    expect(screen.queryByText('Костюм на межі')).toBeNull();
    expect(screen.getByLabelText('Заведено від')).toHaveValue('2026-12-01');
    expect(screen.getByTestId('narrow-summary')).toHaveTextContent('За відбором: 2 товари, 3 варіанти.');
  });
});

describe('where «Відбір» is offered', () => {
  it('is not offered to a shop whose goods carry no numbered articles', async () => {
    getProducts.mockResolvedValue([card(1, 'Капучино', [null]), card(2, 'Лате', [null])]);
    open('/admin/products');
    await screen.findByText('Капучино');
    expect(screen.queryByTestId('narrow-toggle')).toBeNull();
  });

  it('is not offered in the archive', async () => {
    const user = userEvent.setup();
    open('/admin/products');
    await screen.findByText('Боді старе');
    expect(screen.getByTestId('narrow-toggle')).toBeInTheDocument();
    await user.click(within(screen.getByLabelText('Мітки')).getByRole('button', { name: /^Архів/ }));
    expect(screen.queryByTestId('narrow-toggle')).toBeNull();
  });
});
