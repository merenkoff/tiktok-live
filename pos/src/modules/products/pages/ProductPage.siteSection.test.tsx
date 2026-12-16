// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// A clothing card in a shop that sells online (track ПШ, ПШ4-А): the website's
// ticks live in their own «На сайті» section, and a ticked «Новинка» does not
// turn the card into a café's dish — no «Склад для гостя», no allergens, no
// QR-menu labels. And «Підакцизний» is asked only where the vertical sells
// beer, alcohol or tobacco (a café, a grocery), never on a children's dress —
// unless the card already is excise goods.

import { fireEvent, screen, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/utils';
import type { Product } from '../../../types';

const CLOTHING = {
  id: 'clothing',
  title: 'Одяг',
  units: ['шт'],
  defaultUnit: 'шт',
  maxCompositionDepth: 1,
  attributes: [],
  productKinds: ['simple'],
  dishFacts: false,
  exciseGoods: false,
};
const GROCERY = { ...CLOTHING, id: 'grocery', title: 'Продукти', exciseGoods: true };
let vertical: Record<string, unknown> = CLOTHING;
let remotes: Record<string, unknown> = {};
let product: Product;
const updateProduct = vi.hoisted(() => vi.fn((..._args: unknown[]) => Promise.resolve({})));

vi.mock('@pos/platform', async () => {
  const real = await vi.importActual<typeof import('@pos/platform')>('@pos/platform');
  return {
    ...real,
    useVertical: () => vertical,
    useAuthStore: (select: (s: unknown) => unknown) =>
      select({ auth: { staff: { role: 'owner' }, store: { name: 'Evelin', module_remotes: remotes } } }),
    api: {
      getProducts: () => Promise.resolve([product]),
      getTags: () => Promise.resolve([]),
      listModifierGroups: () => Promise.resolve([]),
      posRequest: () => Promise.resolve([]),
      updateProduct,
      updateVariant: () => Promise.resolve({}),
      setProductTags: () => Promise.resolve([]),
      setProductModifierGroups: () => Promise.resolve([]),
    },
  };
});

const { ProductPage } = await import('./ProductPage');

function dress(over: Partial<Product> = {}): Product {
  return {
    id: 8,
    name: 'Сукня Свято',
    description: null,
    composition: null,
    allergens: [],
    menu_labels: [],
    kind: 'simple',
    stock_mode: 'own',
    image_url: null,
    is_active: true,
    tag_ids: [],
    variants: [
      { id: 80, product_id: 8, attributes: {}, label: '', unit: 'шт', sku: null, barcode: null, price_cents: 40000, cost_cents: 0, is_active: true, quantity: 1 },
    ],
    ...over,
  } as unknown as Product;
}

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
  updateProduct.mockClear();
  vertical = CLOTHING;
  remotes = { 'online-store': { url: 'https://example.test/remote-entry.js' } };
  product = dress();
});

describe('a clothing card in a shop that sells online', () => {
  it('keeps a ticked «Новинка» in «На сайті» and draws no dish’s facts for it', async () => {
    product = dress({ menu_labels: ['new'] } as Partial<Product>);
    await openCard();
    const site = screen.getByTestId('product-site');
    expect(within(site).getByTestId('menu-label-chip-new')).toHaveAttribute('aria-pressed', 'true');
    // Drawn once, in its own section — not again in a café's label block.
    expect(screen.getAllByTestId('menu-label-chip-new')).toHaveLength(1);
    expect(screen.queryByLabelText(/Склад для гостя/)).toBeNull();
    expect(screen.queryByTestId('allergen-chip-milk')).toBeNull();
    expect(screen.queryByTestId('menu-label-chip-spicy')).toBeNull();
  });

  it('still shows a café label a card already carries (a store that changed its vertical)', async () => {
    product = dress({ menu_labels: ['new', 'spicy'] } as Partial<Product>);
    await openCard();
    expect(screen.getByTestId('menu-label-chip-spicy')).toBeInTheDocument();
  });

  it('does not ask «Підакцизний» on a dress', async () => {
    await openCard();
    expect(screen.queryByTestId('product-excise')).toBeNull();
  });

  it('keeps «Підакцизний» on a card that already is excise goods, so it can be taken off', async () => {
    product = dress({ fiscal_excise: true, fiscal_uktzed: '2208601100' } as Partial<Product>);
    await openCard();
    expect(screen.getByTestId('product-excise-flag')).toBeChecked();
  });
});

describe('the website’s own name (migration 153)', () => {
  it('is asked beside the till’s name, and «Опис» says the buyers read it', async () => {
    product = dress({ online_name: 'Сукня «Свято» з мереживом' } as Partial<Product>);
    await openCard();
    expect(screen.getByLabelText('Назва на касі')).toHaveValue('Сукня Свято');
    expect(screen.getByLabelText('Назва на сайті')).toHaveValue('Сукня «Свято» з мереживом');
    expect(screen.getByLabelText('Опис').tagName).toBe('TEXTAREA');
    expect(screen.getByText('Його бачать покупці на сторінці товару на сайті.')).toBeInTheDocument();
  });

  it('is not there in a store that does not sell online — its card is as it was', async () => {
    remotes = {};
    await openCard();
    expect(screen.getByLabelText('Назва')).toHaveValue('Сукня Свято');
    expect(screen.queryByLabelText('Назва на сайті')).toBeNull();
    expect(screen.getByLabelText('Опис').tagName).toBe('INPUT');
  });

  it('is saved when typed, and a save that did not touch it leaves it to the server', async () => {
    await openCard();
    fireEvent.change(screen.getByLabelText('Назва на сайті'), { target: { value: 'Сукня «Свято»' } });
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }));
    await vi.waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(1));
    expect(updateProduct.mock.calls[0]![1]).toMatchObject({ name: 'Сукня Свято', online_name: 'Сукня «Свято»' });
  });

  it('is not sent with another change, so a stale tab cannot wipe it', async () => {
    await openCard();
    fireEvent.change(screen.getByLabelText('Опис'), { target: { value: 'Святкова сукня' } });
    fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }));
    await vi.waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(1));
    expect(updateProduct.mock.calls[0]![1]).toMatchObject({ description: 'Святкова сукня' });
    expect(updateProduct.mock.calls[0]![1]).not.toHaveProperty('online_name');
  });
});

describe('«Підакцизний» by what the store sells', () => {
  it('is asked in a grocery: beer, alcohol and cigarettes are sold there too', async () => {
    vertical = GROCERY;
    remotes = {};
    await openCard();
    expect(screen.getByTestId('product-excise-flag')).toBeInTheDocument();
  });

  it('is asked when the vertical says nothing — an older server', async () => {
    const { exciseGoods: _e, ...older } = CLOTHING;
    vertical = older;
    remotes = {};
    await openCard();
    expect(screen.getByTestId('product-excise-flag')).toBeInTheDocument();
  });
});
