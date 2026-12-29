// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The search box the admin's product list never had (TechDocs/POS_CLOTHING.md,
// phase C1): words, every one of which has to match. The product form itself
// lives on its own page now — `ProductPage.create.test.tsx` and
// `ProductPage.variants.test.tsx` (C1e).

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/utils';
import type { Product } from '../../../types';

const CLOTHING_ATTRS = [
  { key: 'color', label: 'Колір', type: 'text', inLabel: true, inSearch: true },
  { key: 'size', label: 'Розмір', type: 'text', inLabel: true, inSearch: true },
];
const FLOWER_ATTRS = [
  { key: 'color', label: 'Колір', type: 'text', inLabel: true, inSearch: true },
  { key: 'length_cm', label: 'Довжина', type: 'number', inLabel: true },
];

const base = { title: 'Магазин', units: ['шт'], defaultUnit: 'шт', maxCompositionDepth: 1 };
let vertical: Record<string, unknown> = {};
const setVertical = (id: 'clothing' | 'flowers') => {
  vertical =
    id === 'clothing'
      ? { id, ...base, attributes: CLOTHING_ATTRS, productKinds: ['simple'], dishFacts: false, autoBarcode: true }
      : { id, ...base, attributes: FLOWER_ATTRS, productKinds: ['simple', 'composite'], dishFacts: false, autoBarcode: false };
};

const getProducts = vi.fn<[], Promise<Product[]>>();

vi.mock('@pos/platform', async () => {
  const real = await vi.importActual<typeof import('@pos/platform')>('@pos/platform');
  return {
    ...real,
    useVertical: () => vertical,
    useAuthStore: () => null,
    api: {
      getProducts: () => getProducts(),
      getTags: () => Promise.resolve([]),
      listModifierGroups: () => Promise.resolve([]),
      posRequest: (...a: unknown[]) => posRequest(...a),
    },
  };
});

const posRequest = vi.fn();

const { ProductsPage } = await import('./ProductsPage');

function variant(id: number, product_id: number, color: string, size: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    product_id,
    attributes: { color, size },
    label: `${color} / ${size}`,
    unit: 'шт',
    sku: null,
    barcode: `29000000${String(id).padStart(4, '0')}`,
    price_cents: 40000,
    cost_cents: 0,
    is_active: true,
    quantity: 1,
    ...extra,
  };
}

function card(id: number, name: string, variants: ReturnType<typeof variant>[]): Product {
  return {
    id,
    name,
    description: null,
    composition: null,
    allergens: [],
    kind: 'simple',
    stock_mode: 'own',
    image_url: null,
    is_active: true,
    variants,
  } as unknown as Product;
}

const ZAICHYK = card(7, 'Костюмчик Зайчик', [
  variant(70, 7, 'блакитний', '86'),
  variant(71, 7, 'блакитний', '98-104'),
]);
const DRESS = card(8, 'Сукня Свято', [variant(80, 8, 'біла', '92-98')]);

beforeEach(() => {
  vi.clearAllMocks();
  setVertical('clothing');
  posRequest.mockResolvedValue([]);
  getProducts.mockResolvedValue([ZAICHYK, DRESS]);
  try {
    window.localStorage.clear();
  } catch {
    /* no storage in this run */
  }
});

describe('the product list — search', () => {
  it('finds a card by a name and a size that live on different rows of it', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ProductsPage />, { route: '/admin/products' });
    await screen.findByText('Костюмчик Зайчик');

    await user.type(screen.getByLabelText('Пошук товарів'), 'зайчик 86');

    expect(screen.getByText('Костюмчик Зайчик')).toBeInTheDocument();
    expect(screen.queryByText('Сукня Свято')).toBeNull();
  });

  it('reads a pair typed with a slash, and says so when nothing is found', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ProductsPage />, { route: '/admin/products' });
    await screen.findByText('Костюмчик Зайчик');

    await user.type(screen.getByLabelText('Пошук товарів'), '98/104');
    expect(screen.getByText('Костюмчик Зайчик')).toBeInTheDocument();
    expect(screen.queryByText('Сукня Свято')).toBeNull();

    await user.clear(screen.getByLabelText('Пошук товарів'));
    await user.type(screen.getByLabelText('Пошук товарів'), 'халат');
    expect(screen.getByText('Нічого не знайдено за «халат»')).toBeInTheDocument();
  });

  it('shows everything again when the box is cleared', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ProductsPage />, { route: '/admin/products' });
    await screen.findByText('Костюмчик Зайчик');

    await user.type(screen.getByLabelText('Пошук товарів'), 'сукня');
    expect(screen.queryByText('Костюмчик Зайчик')).toBeNull();
    await user.clear(screen.getByLabelText('Пошук товарів'));

    expect(screen.getByText('Костюмчик Зайчик')).toBeInTheDocument();
    expect(screen.getByText('Сукня Свято')).toBeInTheDocument();
  });
});

// A card someone archived used to read as «Нічого не знайдено», by its article even in «Архів».
describe('the product list — the search looks in the archive too', () => {
  const TUNIC = {
    ...card(9, 'Туніка Зайчик', [variant(90, 9, 'молочна', '104', { sku: 'т00051', is_active: false })]),
    is_active: false,
  } as Product;
  // A live card with one size put away: its article is still taken.
  const HOODIE = card(10, 'Худі Хмара', [
    variant(100, 10, 'сіре', '110', { sku: 'т00060' }),
    variant(101, 10, 'сіре', '116', { sku: 'т00061', is_active: false }),
  ]);
  const rows = () => within(screen.getByRole('list', { name: 'Товари' })).getAllByRole('listitem');
  const box = () => screen.getByLabelText('Пошук товарів');

  beforeEach(() => {
    getProducts.mockResolvedValue([TUNIC, ZAICHYK, DRESS, HOODIE]);
  });

  it('finds an archived card by its article, says «В архіві» and offers it back', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ProductsPage />, { route: '/admin/products' });
    await screen.findByText('Костюмчик Зайчик');
    expect(screen.queryByText('Туніка Зайчик')).toBeNull(); // no words — no archive

    await user.type(box(), 'т00051');
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent('Туніка Зайчик');
    expect(within(rows()[0]).getByText('В архіві')).toBeInTheDocument();
    expect(screen.queryByText(/Нічого не знайдено/)).toBeNull();
    // Nothing to tick: a tag, a price tag or a markdown is for goods on sale.
    expect(screen.queryByRole('checkbox', { name: /Обрати/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Обрати всі показані/ })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Повернути «Туніка Зайчик» з архіву' }));
    await waitFor(() => expect(posRequest).toHaveBeenCalledWith('post', '/products/9/restore'));
  });

  it('puts live cards first and keeps the archived ones out of «Обрати всі показані»', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ProductsPage />, { route: '/admin/products' });
    await screen.findByText('Костюмчик Зайчик');

    await user.type(box(), 'зайчик');
    expect(rows().map((r) => within(r).getByText(/Зайчик/).textContent)).toEqual(['Костюмчик Зайчик', 'Туніка Зайчик']);
    await user.click(screen.getByRole('button', { name: 'Обрати всі показані (1)' }));
    expect(screen.getByText('Обрано: 1')).toBeInTheDocument();
  });

  it('leaves the archive out of a view the owner narrowed on the left', async () => {
    renderWithProviders(<ProductsPage />, { route: '/admin/products?tag=no-photo&q=зайчик' });
    expect(await screen.findByText('Костюмчик Зайчик')).toBeInTheDocument();
    expect(screen.queryByText('Туніка Зайчик')).toBeNull();
  });

  it('finds by the article in «Архів» itself', async () => {
    renderWithProviders(<ProductsPage />, { route: '/admin/products?tag=archived&q=т00051' });
    expect(await screen.findByText('Туніка Зайчик')).toBeInTheDocument();
  });

  it('names the article on an archived row without unfolding it', async () => {
    renderWithProviders(<ProductsPage />, { route: '/admin/products?tag=archived' });
    expect(await screen.findByText('Туніка Зайчик')).toBeInTheDocument();
    expect(within(rows()[0]).getByTestId('product-articles')).toHaveTextContent('арт. т00051');
  });

  it('names the article it was found by, however many the card has', async () => {
    const user = userEvent.setup();
    getProducts.mockResolvedValue([
      card(11, 'Боді Мікс', [
        variant(110, 11, 'біле', '56', { sku: '0000300' }),
        variant(111, 11, 'біле', '62', { sku: '0000310' }),
        variant(112, 11, 'біле', '68', { sku: '0000320' }),
        variant(113, 11, 'біле', '74', { sku: '0000109110' }),
        variant(114, 11, 'біле', '80', { sku: '0000330', is_active: false }),
      ]),
    ]);
    renderWithProviders(<ProductsPage />, { route: '/admin/products' });
    await screen.findByText('Боді Мікс');
    expect(within(rows()[0]).getByTestId('product-articles')).toHaveTextContent('арт. 0000300, 0000310, 0000109110, ще 1');

    await user.type(box(), '0000320');
    expect(within(rows()[0]).getByTestId('product-articles')).toHaveTextContent('арт. 0000300, 0000320, 0000109110, ще 1');
  });

  it('leads to a live card by the article of its archived variant, and says which it is', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ProductsPage />, { route: '/admin/products' });
    await screen.findByText('Худі Хмара');

    await user.type(box(), 'т00061');
    expect(rows()).toHaveLength(1);
    expect(within(rows()[0]).getByText('Варіант в архіві')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Худі Хмара' })).toBeInTheDocument();

    await user.clear(box());
    await user.type(box(), 'т00060');
    expect(rows()).toHaveLength(1);
    expect(screen.queryByText('Варіант в архіві')).toBeNull();
  });

  it('counts a card found by its archived variant in «Обрати всі показані» and lets it be unticked', async () => {
    getProducts.mockResolvedValue([
      TUNIC,
      HOODIE,
      card(11, 'Штани Хмара', [variant(110, 11, 'сірі', '116', { sku: 'т000610' })]),
    ]);
    const user = userEvent.setup();
    renderWithProviders(<ProductsPage />, { route: '/admin/products' });
    await screen.findByText('Худі Хмара');

    // «Штани» live, «Худі» only through the size put away.
    await user.type(box(), 'т00061');
    expect(rows()).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Обрати всі показані (2)' }));
    expect(screen.getByText('Обрано: 2')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Обрати «Худі Хмара»' })).toBeChecked();

    // The only hit is a code hit: ticked by hand, it can be let go of too.
    await user.click(screen.getByRole('button', { name: 'Зняти вибір' }));
    await user.type(box(), ' худі');
    expect(rows()).toHaveLength(1);
    await user.click(screen.getByRole('checkbox', { name: 'Обрати «Худі Хмара»' }));
    await user.click(screen.getByRole('button', { name: 'Зняти вибір' }));
    expect(screen.queryByText(/^Обрано:/)).toBeNull();
  });
});
