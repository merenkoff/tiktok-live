// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Saving the card (C1e): only what changed is written, a failed row is named,
// the price can be typed, and the shape's ordering rules still hold.

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/utils';
import type { Product } from '../../../types';

const CLOTHING_ATTRS = [
  { key: 'color', label: 'Колір', type: 'text', inLabel: true, inSearch: true },
  { key: 'size', label: 'Розмір', type: 'text', inLabel: true, inSearch: true },
];
const base = { title: 'Магазин', units: ['шт'], defaultUnit: 'шт', maxCompositionDepth: 1 };
let vertical: Record<string, unknown> = {};
const setVertical = (id: 'clothing' | 'flowers') => {
  vertical =
    id === 'clothing'
      ? { id, ...base, attributes: CLOTHING_ATTRS, productKinds: ['simple'], dishFacts: false, autoBarcode: true }
      : { id, ...base, attributes: [], productKinds: ['simple', 'composite'], dishFacts: false };
};

let role = 'owner';
let store: Record<string, unknown> = {};
const upload = vi.fn();
let catalog: Product[] = [];
const getProducts = vi.fn(() => Promise.resolve(catalog));
const updateProduct = vi.fn();
const updateVariant = vi.fn();
const archiveVariant = vi.fn();
const setProductTags = vi.fn(() => Promise.resolve([]));
const setProductModifierGroups = vi.fn(() => Promise.resolve([]));

vi.mock('@pos/platform', async () => {
  const real = await vi.importActual<typeof import('@pos/platform')>('@pos/platform');
  return {
    ...real,
    useVertical: () => vertical,
    useAuthStore: (select: (s: unknown) => unknown) => select({ auth: { staff: { role }, store } }),
    api: {
      uploadProductImage: upload,
      getProducts: () => getProducts(),
      getTags: () => Promise.resolve([{ id: 1, name: 'Новинки', parent_id: null, color: null, show_in_catalog_bar: false }]),
      listModifierGroups: () => Promise.resolve([]),
      posRequest: () => Promise.resolve([]),
      updateProduct: (...a: unknown[]) => updateProduct(...a),
      updateVariant: (...a: unknown[]) => updateVariant(...a),
      archiveVariant: (...a: unknown[]) => archiveVariant(...a),
      setProductTags: (...a: unknown[]) => setProductTags(...a),
      setProductModifierGroups: (...a: unknown[]) => setProductModifierGroups(...a),
      generateInternalBarcode: () => Promise.resolve('2900000000011'),
    },
  };
});

const { ProductPage } = await import('./ProductPage');

function variant(id: number, product_id: number, label: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    product_id,
    attributes: {},
    label,
    unit: 'шт',
    sku: null,
    barcode: null,
    price_cents: 40000,
    cost_cents: 0,
    is_active: true,
    quantity: 1,
    ...extra,
  };
}

function card(over: Partial<Product> = {}): Product {
  return {
    id: 7,
    name: 'Костюмчик Зайчик',
    description: null,
    composition: null,
    allergens: [],
    kind: 'simple',
    stock_mode: 'own',
    image_url: null,
    is_active: true,
    tag_ids: [],
    modifier_group_ids: [],
    variants: [variant(70, 7, 'блакитний / 86'), variant(71, 7, 'блакитний / 92')],
    ...over,
  } as unknown as Product;
}

/** The server as a mutable fixture: a write lands in the catalogue the next read returns. */
function serveWrites() {
  updateProduct.mockImplementation((id: number, patch: Record<string, unknown>) => {
    catalog = catalog.map((p) => (p.id === id ? ({ ...p, ...patch } as Product) : p));
    return Promise.resolve(catalog.find((p) => p.id === id));
  });
  updateVariant.mockImplementation((id: number, patch: Record<string, unknown>) => {
    catalog = catalog.map((p) => ({
      ...p,
      variants: p.variants.map((v) => (v.id === id ? { ...v, ...patch } : v)),
    }));
    return Promise.resolve(catalog[0]);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  store = {};
  role = 'owner';
  upload.mockReset();
  setVertical('clothing');
  catalog = [card()];
  serveWrites();
});

async function openCard(id = 7) {
  renderWithProviders(
    <Routes>
      <Route path="/admin/products/:id" element={<ProductPage />} />
    </Routes>,
    { route: `/admin/products/${id}` }
  );
  return screen.findByRole('button', { name: 'Зберегти' });
}

const price = (name: string) => screen.getByRole('textbox', { name: `Ціна · ${name}` });
const sku = (name: string) => screen.getByRole('textbox', { name: `Артикул · ${name}` });

describe('what a save writes', () => {
  it('is dark while nothing changed', async () => {
    const save = await openCard();
    expect(save).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Скасувати' })).toBeNull();
  });

  it('writes ONE variant when one price changed — and nothing about the product', async () => {
    const user = userEvent.setup();
    const save = await openCard();

    await user.clear(price('блакитний / 86'));
    await user.type(price('блакитний / 86'), '450');
    expect(price('блакитний / 86')).toHaveValue('450');
    await user.click(save);

    await waitFor(() => expect(updateVariant).toHaveBeenCalledTimes(1));
    expect(updateVariant.mock.calls[0]![0]).toBe(70);
    expect(updateVariant.mock.calls[0]![1]).toMatchObject({ price_cents: 45000 });
    // The codes this card did not touch are not sent — the server keeps them.
    expect(updateVariant.mock.calls[0]![1]).not.toHaveProperty('sku');
    expect(updateVariant.mock.calls[0]![1]).not.toHaveProperty('barcode');
    expect(updateVariant.mock.calls[0]![1]).not.toHaveProperty('components');
    expect(updateProduct).not.toHaveBeenCalled();
    expect(await screen.findByText('Збережено')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Зберегти' })).toBeDisabled());
  });

  it('lets a price be typed digit by digit, the way it never could', async () => {
    const user = userEvent.setup();
    await openCard();
    const field = price('блакитний / 86');
    await user.clear(field);
    await user.type(field, '4');
    expect(field).toHaveValue('4');
    await user.type(field, '5,5');
    expect(field).toHaveValue('45,5');
  });

  it('writes the product when its name changed — and no variant', async () => {
    const user = userEvent.setup();
    const save = await openCard();
    await user.type(screen.getByPlaceholderText('Назва'), ' Люкс');
    await user.click(save);

    await waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(1));
    expect(updateProduct.mock.calls[0]![1]).toMatchObject({ name: 'Костюмчик Зайчик Люкс' });
    // The two sets the card did not touch stay off the wire: a tab opened before
    // someone else ticked «Рекомендуємо» cannot write the old set back.
    expect(updateProduct.mock.calls[0]![1]).not.toHaveProperty('menu_labels');
    expect(updateProduct.mock.calls[0]![1]).not.toHaveProperty('allergens');
    expect(updateVariant).not.toHaveBeenCalled();
  });

  it('sends the tags and the questions only when they changed', async () => {
    const user = userEvent.setup();
    const save = await openCard();
    await user.click(screen.getByRole('checkbox', { name: /Новинки/ }));
    await user.click(save);
    await waitFor(() => expect(setProductTags).toHaveBeenCalledWith(7, [1]));
    expect(setProductModifierGroups).not.toHaveBeenCalled();
  });

  it('refuses a changed row without a price, saying so on the row', async () => {
    const user = userEvent.setup();
    const save = await openCard();
    await user.clear(price('блакитний / 92'));
    await user.click(save);
    expect((await screen.findAllByText('Вкажіть ціну')).length).toBeGreaterThanOrEqual(2);
    expect(updateVariant).not.toHaveBeenCalled();
  });

  it('asks no selling price of what is not sold — an ingredient or a prep keeps 0', async () => {
    catalog = [card({ sellable: false, variants: [variant(70, 7, 'блакитний / 86', { price_cents: 0 })] } as Partial<Product>)];
    const user = userEvent.setup();
    const save = await openCard();
    await user.type(sku('блакитний / 86'), 'KZ');
    await user.click(save);
    await waitFor(() => expect(updateVariant).toHaveBeenCalledTimes(1));
    expect(updateVariant).toHaveBeenCalledWith(70, expect.objectContaining({ price_cents: 0, sku: 'KZ' }));
    expect(screen.queryByText('Вкажіть ціну')).not.toBeInTheDocument();
  });
});

describe('the article', () => {
  it('survives a card that was read before it was given: a new price sends no article', async () => {
    const user = userEvent.setup();
    const save = await openCard();
    // Another tab gives the variant its article after this card was read.
    catalog = [card({ variants: [variant(70, 7, 'блакитний / 86', { sku: '0000164' }), variant(71, 7, 'блакитний / 92')] as never })];

    await user.clear(price('блакитний / 86'));
    await user.type(price('блакитний / 86'), '450');
    await user.click(save);

    await waitFor(() => expect(updateVariant).toHaveBeenCalledTimes(1));
    expect(updateVariant.mock.calls[0]![1]).not.toHaveProperty('sku');
    expect(screen.queryByTestId('confirm-sheet')).toBeNull();
    // The fixture server kept it, and the card now shows it.
    await waitFor(() => expect(sku('блакитний / 86')).toHaveValue('0000164'));
  });

  it('is sent when typed, and only for that row', async () => {
    const user = userEvent.setup();
    const save = await openCard();
    await user.type(sku('блакитний / 86'), '0000165');
    await user.click(save);

    await waitFor(() => expect(updateVariant).toHaveBeenCalledTimes(1));
    expect(updateVariant.mock.calls[0]![1]).toMatchObject({ sku: '0000165' });
    expect(updateVariant.mock.calls[0]![1]).not.toHaveProperty('barcode');
  });

  it('is erased only after the owner agrees, with the article named', async () => {
    const user = userEvent.setup();
    catalog = [card({ variants: [variant(70, 7, 'блакитний / 86', { sku: '0000164' }), variant(71, 7, 'блакитний / 92')] as never })];
    const save = await openCard();

    await user.clear(sku('блакитний / 86'));
    await user.click(save);
    const sheet = within(await screen.findByTestId('confirm-sheet'));
    expect(sheet.getByText(/Артикул 0000164 буде стерто/)).toBeInTheDocument();
    expect(updateVariant).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('confirm-sheet-ok'));
    await waitFor(() => expect(updateVariant).toHaveBeenCalledTimes(1));
    expect(updateVariant.mock.calls[0]![1]).toMatchObject({ sku: '' });
    expect(await screen.findByText('Збережено')).toBeInTheDocument();
  });

  it('stays when the owner backs out of erasing it — nothing is written, the box stays empty and unsaved', async () => {
    const user = userEvent.setup();
    catalog = [card({ variants: [variant(70, 7, 'блакитний / 86', { sku: '0000164' }), variant(71, 7, 'блакитний / 92')] as never })];
    const save = await openCard();

    await user.clear(sku('блакитний / 86'));
    await user.click(save);
    const sheet = within(await screen.findByTestId('confirm-sheet'));
    await user.click(sheet.getByRole('button', { name: 'Скасувати' }));

    await waitFor(() => expect(screen.queryByTestId('confirm-sheet')).toBeNull());
    expect(updateVariant).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Зберегти' })).toBeEnabled();
  });

  it('is replaced without a question — a new article is not an erased one', async () => {
    const user = userEvent.setup();
    catalog = [card({ variants: [variant(70, 7, 'блакитний / 86', { sku: '0000164' }), variant(71, 7, 'блакитний / 92')] as never })];
    const save = await openCard();

    await user.clear(sku('блакитний / 86'));
    await user.type(sku('блакитний / 86'), '0000200');
    await user.click(save);

    await waitFor(() => expect(updateVariant).toHaveBeenCalledTimes(1));
    expect(updateVariant.mock.calls[0]![1]).toMatchObject({ sku: '0000200' });
    expect(screen.queryByTestId('confirm-sheet')).toBeNull();
  });
});

describe('when a row is refused', () => {
  it('names the row with the server\'s words, keeps the others clean, and retries only what failed', async () => {
    const user = userEvent.setup();
    let refuse = true;
    const good = updateVariant.getMockImplementation()!;
    updateVariant.mockImplementation((id: number, patch: Record<string, unknown>) => {
      if (id === 71 && refuse) {
        refuse = false;
        return Promise.reject({ response: { status: 409, data: { error: 'Артикул «KZ-92» вже є в магазині' } } });
      }
      return good(id, patch);
    });
    const save = await openCard();

    await user.type(sku('блакитний / 86'), 'KZ-86');
    await user.type(sku('блакитний / 92'), 'KZ-92');
    await user.click(save);

    // The row says why, and the banner names the row.
    expect(await screen.findAllByText(/Артикул «KZ-92» вже є в магазині/)).toHaveLength(2);
    expect(screen.getByText(/^блакитний \/ 92: /)).toBeInTheDocument();
    expect(updateVariant).toHaveBeenCalledTimes(2);
    // Still unsaved, so the button stays lit…
    expect(save).toBeEnabled();

    // …and the second attempt writes only the row that failed: the first one
    // went through and the snapshot was re-read, so it is clean now.
    await user.click(save);
    await waitFor(() => expect(updateVariant).toHaveBeenCalledTimes(3));
    expect(updateVariant.mock.calls[2]![0]).toBe(71);
    expect(await screen.findByText('Збережено')).toBeInTheDocument();
  });
});

describe('the sheet of one variant', () => {
  it('hands the purchase price to the card, which sends it in thousandths of a kopeck', async () => {
    const user = userEvent.setup();
    const save = await openCard();
    await user.click(screen.getByRole('button', { name: 'Ще · блакитний / 86' }));
    const sheet = within(await screen.findByRole('dialog', { name: 'блакитний / 86' }));
    await user.type(sheet.getByPlaceholderText('Не вказано'), '120');
    await user.click(sheet.getByRole('button', { name: 'Готово' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(save);
    await waitFor(() => expect(updateVariant).toHaveBeenCalledTimes(1));
    // 120 ₴ a piece.
    expect(updateVariant.mock.calls[0]![1]).toMatchObject({ cost_milli: 12_000_000, price_cents: 40000 });
    expect(updateVariant.mock.calls[0]![1]).not.toHaveProperty('cost_cents');
  });

  it('throws its copy away on Скасувати', async () => {
    const user = userEvent.setup();
    const save = await openCard();
    await user.click(screen.getByRole('button', { name: 'Ще · блакитний / 86' }));
    const sheet = within(await screen.findByRole('dialog', { name: 'блакитний / 86' }));
    await user.type(sheet.getByPlaceholderText('Не вказано'), '120');
    await user.click(sheet.getByRole('button', { name: 'Скасувати' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(save).toBeDisabled();
  });

  it('archives a variant after asking, and the neighbour keeps its unsaved article', async () => {
    const user = userEvent.setup();
    archiveVariant.mockImplementation((id: number) => {
      catalog = catalog.map((p) => ({ ...p, variants: p.variants.filter((v) => v.id !== id) }));
      return Promise.resolve(catalog[0]);
    });
    await openCard();
    await user.type(sku('блакитний / 86'), 'MY-SKU');

    await user.click(screen.getByRole('button', { name: 'Ще · блакитний / 92' }));
    const sheet = within(await screen.findByRole('dialog', { name: 'блакитний / 92' }));
    await user.click(sheet.getByRole('button', { name: 'Архівувати варіант' }));
    await screen.findByTestId('confirm-sheet');
    expect(archiveVariant).not.toHaveBeenCalled();
    await user.click(screen.getByTestId('confirm-sheet-ok'));

    await waitFor(() => expect(archiveVariant).toHaveBeenCalledWith(71));
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Артикул · блакитний / 92' })).toBeNull());
    expect(sku('блакитний / 86')).toHaveValue('MY-SKU');
  });
});

describe('a variant in the archive', () => {
  const shelved = () =>
    card({
      variants: [
        variant(70, 7, 'блакитний / 86', { attributes: { color: 'блакитний', size: '86' } }),
        variant(71, 7, 'блакитний / 92', {
          attributes: { color: 'блакитний', size: '92' },
          is_active: false,
          sku: '0000164',
          barcode: '2900000001640',
          quantity: 3,
        }),
      ],
    });

  it('is listed on its card with what it still holds, and comes back by one tap', async () => {
    const user = userEvent.setup();
    catalog = [shelved()];
    await openCard();
    // Not a row of the live table…
    expect(screen.queryByRole('textbox', { name: 'Артикул · блакитний / 92' })).toBeNull();
    // …but named under it, with its article, barcode and stock.
    const row = within(screen.getByTestId('archived-variant-71'));
    expect(screen.getByTestId('archived-variants')).toHaveTextContent('Архівні варіанти (1)');
    expect(screen.getByTestId('archived-variant-71')).toHaveTextContent('арт. 0000164');
    expect(screen.getByTestId('archived-variant-71')).toHaveTextContent('2900000001640');
    expect(screen.getByTestId('archived-variant-71')).toHaveTextContent('залишок 3 шт');

    await user.click(row.getByRole('button', { name: 'Повернути' }));
    await waitFor(() => expect(updateVariant).toHaveBeenCalledWith(71, { is_active: true }));
    // Back in the table with the article it kept; the archive block is gone.
    await waitFor(() => expect(sku('блакитний / 92')).toHaveValue('0000164'));
    expect(screen.queryByTestId('archived-variants')).toBeNull();
  });

  it('draws no archive block on a card that has none', async () => {
    await openCard();
    expect(screen.queryByTestId('archived-variants')).toBeNull();
  });

  it('says before archiving what the variant keeps: its stock and its article', async () => {
    const user = userEvent.setup();
    catalog = [card({ variants: [variant(70, 7, 'блакитний / 86'), variant(71, 7, 'блакитний / 92', { sku: '0000164', quantity: 3 })] })];
    await openCard();
    await user.click(screen.getByRole('button', { name: 'Ще · блакитний / 92' }));
    const sheet = within(await screen.findByRole('dialog', { name: 'блакитний / 92' }));
    await user.click(sheet.getByRole('button', { name: 'Архівувати варіант' }));
    const ask = await screen.findByTestId('confirm-sheet');
    expect(ask).toHaveTextContent('На залишку 3 шт');
    expect(ask).toHaveTextContent('Артикул 0000164 лишиться зайнятим');
    expect(ask).toHaveTextContent('Архівні варіанти');
  });

  it('moves an archived variant into the block right after archiving', async () => {
    const user = userEvent.setup();
    archiveVariant.mockImplementation((id: number) => {
      catalog = catalog.map((p) => ({
        ...p,
        variants: p.variants.map((v) => (v.id === id ? { ...v, is_active: false } : v)),
      }));
      return Promise.resolve(catalog[0]);
    });
    await openCard();
    await user.click(screen.getByRole('button', { name: 'Ще · блакитний / 92' }));
    const sheet = within(await screen.findByRole('dialog', { name: 'блакитний / 92' }));
    await user.click(sheet.getByRole('button', { name: 'Архівувати варіант' }));
    await user.click(await screen.findByTestId('confirm-sheet-ok'));
    await waitFor(() => expect(screen.getByTestId('archived-variant-71')).toHaveTextContent('блакитний / 92'));
    expect(screen.getByTestId('archived-variant-71')).toHaveTextContent('без артикула');
    // The card itself stays: its other variant is still there to edit.
    expect(sku('блакитний / 86')).toBeInTheDocument();
  });
});

describe('the shape\'s ordering rules', () => {
  const STEM = card({
    id: 1,
    name: 'Троянда',
    variants: [variant(10, 1, 'Червона')],
  });

  it('simple → derived goes through «own», writes the recipe, then flips the mode', async () => {
    setVertical('flowers');
    catalog = [card({ id: 2, name: 'Крафт', variants: [variant(20, 2, '')] }), STEM];
    const user = userEvent.setup();
    const save = await openCard(2);

    await user.selectOptions(screen.getByLabelText('Що це за товар'), 'derived');
    // The recipe is on the card itself now — found by typing, not in a sheet behind «Ще».
    const recipe = within(await screen.findByTestId('recipe-section'));
    await user.type(recipe.getByRole('combobox', { name: 'Додати складник' }), 'троянда');
    await user.click(recipe.getByRole('option', { name: /Троянда/ }));
    const quantity = recipe.getByLabelText('Кількість');
    await user.clear(quantity);
    await user.type(quantity, '5');

    await user.click(save);
    await waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(2));
    expect(updateProduct.mock.calls[0]![1]).toMatchObject({ kind: 'composite', stock_mode: 'own' });
    expect(updateVariant.mock.calls[0]![1]).toMatchObject({ components: [{ component_variant_id: 10, quantity: 5 }] });
    expect(updateProduct.mock.calls[1]![1]).toMatchObject({ stock_mode: 'derived' });
    const order = [
      updateProduct.mock.invocationCallOrder[0]!,
      updateVariant.mock.invocationCallOrder[0]!,
      updateProduct.mock.invocationCallOrder[1]!,
    ];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('composite → simple clears every composed variant first, touched or not', async () => {
    setVertical('flowers');
    const recipe = [
      { id: 1, component_variant_id: 10, quantity: 6, sort_order: 0, product_name: 'Троянда', label: 'Червона', unit: 'шт' },
    ];
    catalog = [
      card({
        id: 3,
        name: 'Букет',
        kind: 'composite',
        stock_mode: 'own',
        variants: [variant(30, 3, 'S', { components: recipe }), variant(31, 3, 'M', { components: recipe })],
      }),
      STEM,
    ];
    const user = userEvent.setup();
    const save = await openCard(3);

    await user.selectOptions(screen.getByLabelText('Що це за товар'), '');
    await user.click(save);

    await waitFor(() => expect(updateProduct).toHaveBeenCalledTimes(1));
    expect(updateVariant).toHaveBeenCalledTimes(2);
    expect(updateVariant.mock.calls.map((c) => c[0])).toEqual([30, 31]);
    for (const call of updateVariant.mock.calls) expect(call[1]).toMatchObject({ components: [] });
    expect(updateProduct.mock.calls[0]![1]).toMatchObject({ kind: 'simple' });
    expect(Math.max(...updateVariant.mock.invocationCallOrder)).toBeLessThan(updateProduct.mock.invocationCallOrder[0]!);
  });
});

describe('Скасувати', () => {
  it('asks, then puts the card back to what is saved', async () => {
    const user = userEvent.setup();
    const save = await openCard();
    await user.type(screen.getByPlaceholderText('Назва'), ' Люкс');
    await user.click(screen.getByRole('button', { name: 'Скасувати' }));
    await user.click(screen.getByTestId('confirm-sheet-ok'));
    expect(screen.getByPlaceholderText('Назва')).toHaveValue('Костюмчик Зайчик');
    expect(save).toBeDisabled();
  });
});

describe('gallery on the product card', () => {
  const a = { url: '/a', color: null };
  const b = { url: '/b', color: null };
  const file = new File(['photo'], 'test.jpg', { type: 'image/jpeg' });
  const button = (name: string) => screen.getByRole('button', { name });
  beforeEach(() => {
    store = { product_gallery: true, module_remotes: { 'online-store': 'url' } };
    catalog = [card({ images_version: 0, images: [], image_url: null })];
  });

  it.each([{ product_gallery: true }, { module_remotes: { 'online-store': 'url' } }])(
    'keeps a single photo without both signals (%o)', async config => {
      store = config;
      await openCard();
      expect(screen.queryByLabelText('Файли фото')).toBeNull();
      expect(document.querySelector('input[type=file]')).toBeTruthy();
    }
  );

  it.each([{ images_version: 2 }, { images_version: 1, images_conflict: true, images: [a] }])(
    'locks the cover of an unavailable series (%o)', async data => {
      catalog = [card({ image_url: '/a', ...data })];
      await openCard();
      expect(screen.getByAltText('Обкладинка')).toBeInTheDocument();
      expect(document.querySelector('input[type=file]')).toBeNull();
    }
  );

  it('lets a marketer retry only the failed file, reorder, undo, and save the first version', async () => {
    role = 'marketer';
    const user = userEvent.setup();
    const save = await openCard();
    upload.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(b).mockResolvedValueOnce(a);
    await user.upload(screen.getByLabelText('Файли фото'), [file, file]);
    await screen.findByText('Повторити');
    expect(save).toBeDisabled();
    await user.click(button('Повторити'));
    await waitFor(() => expect(save).toBeEnabled());
    await user.click(button('Праворуч · фото 1'));
    await user.click(button('Прибрати фото 1'));
    await user.click(button('Скасувати видалення'));
    await user.click(save);
    expect(upload).toHaveBeenCalledTimes(3);
    expect(updateProduct).toHaveBeenCalledWith(7, { images: [b, a], images_version: 0, expected_cover: null });
  });

  it('queues camera and picker, ignores a removed upload, caps selection at eight', async () => {
    const user = userEvent.setup();
    const save = await openCard();
    let finish!: (photo: typeof a) => void;
    upload.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
      .mockImplementation(async () => ({ url: '/' + upload.mock.calls.length }));
    const camera = screen.getByLabelText('Фото з камери');
    expect(camera).toHaveAttribute('capture', 'environment');
    await user.upload(camera, file);
    await user.upload(screen.getByLabelText('Файли фото'), Array(9).fill(file));
    expect(button('Камера')).toBeDisabled();
    expect(save).toBeDisabled();
    expect(upload).toHaveBeenCalledTimes(1);
    await user.click(button('Прибрати фото 1'));
    finish(a);
    await waitFor(() => expect(save).toBeEnabled());
    expect(upload).toHaveBeenCalledTimes(8);
    await user.click(save);
    expect(updateProduct.mock.calls[0][1].images).toEqual(Array.from({ length: 7 }, (_, i) => ({ url: '/' + (i + 2), color: null })));
  });

  it('retries only photos and pending tags if the gallery write and reload both fail', async () => {
    const user = userEvent.setup();
    catalog = [card({ image_url: a.url, images: [a], images_version: 1 })];
    const save = await openCard();
    await user.type(screen.getByPlaceholderText('Назва'), ' Люкс');
    await user.clear(price('блакитний / 86'));
    await user.type(price('блакитний / 86'), '450');
    await user.click(screen.getByRole('checkbox', { name: /Новинки/ }));
    await user.click(button('Прибрати фото 1'));
    const write = updateProduct.getMockImplementation()!;
    updateProduct.mockImplementationOnce(write).mockRejectedValueOnce(new Error('timeout'));
    getProducts.mockRejectedValueOnce(new Error('offline'));
    await user.click(save);
    await screen.findByText(/Варіанти збережено/);
    expect(setProductTags).not.toHaveBeenCalled();

    // Another editor changed the price before the connection came back.
    catalog[0].variants[0].price_cents = 47000;
    await user.click(save);
    await screen.findByText('Збережено');
    expect(updateVariant).toHaveBeenCalledTimes(1);
    expect(price('блакитний / 86')).toHaveValue('470');
    expect(updateProduct).toHaveBeenCalledTimes(3);
    expect(updateProduct).toHaveBeenLastCalledWith(7, { images: [], images_version: 1 });
    expect(setProductTags).toHaveBeenCalledWith(7, [1]);
  });

  it('allows retrying a failed variant after the single-photo editor saved the cover', async () => {
    const user = userEvent.setup();
    store = { module_remotes: { 'online-store': 'url' } };
    catalog = [card({ image_url: a.url, images: [a], images_version: 0 })];
    const save = await openCard();
    await user.click(button('Прибрати'));
    await user.type(price('блакитний / 86'), '1');
    updateProduct.mockImplementationOnce(async (_id, patch) => {
      catalog[0] = { ...catalog[0], ...patch, images: [] };
      return catalog[0];
    });
    updateVariant.mockRejectedValueOnce(new Error('timeout'));
    await user.click(save);
    await screen.findByText(/^блакитний \/ 86: /);
    expect(save).toBeEnabled();
    await user.click(save);
    await screen.findByText('Збережено');
    expect(updateProduct).toHaveBeenCalledTimes(1);
    expect(updateProduct).toHaveBeenCalledWith(7, expect.objectContaining({ image_url: null }));
    expect(updateVariant).toHaveBeenCalledTimes(2);
  });

  it('requires explicit reconciliation after a competing edit and never resends the price', async () => {
    const user = userEvent.setup();
    catalog = [card({ image_url: a.url, images: [a], images_version: 0 })];
    const save = await openCard();
    await user.clear(price('блакитний / 86'));
    await user.type(price('блакитний / 86'), '450');
    await user.click(button('Прибрати фото 1'));
    updateProduct.mockImplementationOnce(async () => {
      catalog[0] = { ...catalog[0], image_url: b.url, images_version: 1, images: [b] };
      throw { response: { status: 409, data: { error: 'Фото змінилися' } } };
    });
    await user.click(save);
    await screen.findByText(/Варіанти збережено/);
    expect(save).toBeDisabled();
    expect(updateProduct).toHaveBeenCalledWith(7, { images: [], images_version: 0, expected_cover: a.url });
    await user.click(button('Залишити мої фото'));
    await user.click(save);
    expect(updateVariant).toHaveBeenCalledTimes(1);
    expect(updateProduct).toHaveBeenLastCalledWith(7, { images: [], images_version: 1 });
  });

  it('reconciles a lost acknowledgement without a second PATCH', async () => {
    const user = userEvent.setup();
    const save = await openCard();
    upload.mockResolvedValueOnce(a);
    await user.upload(screen.getByLabelText('Фото з камери'), file);
    updateProduct.mockImplementationOnce(async () => {
      catalog = [card({ image_url: a.url, images_version: 1, images: [a] })];
      throw new Error('timeout');
    });
    await user.click(save);
    await screen.findByText('Фото збережено');
    expect(save).toBeDisabled();
    expect(updateProduct).toHaveBeenCalledTimes(1);
  });

  it('allows price edits with a stale color but requires fixing it to edit photos', async () => {
    const user = userEvent.setup();
    catalog = [card({ image_url: a.url, images_version: 1, images: [{ ...a, color: 'синій' }, b] })];
    const save = await openCard();
    await screen.findByText(/Колір змінився/);
    await user.type(price('блакитний / 86'), '1');
    expect(save).toBeEnabled();
    await user.click(button('Ліворуч · фото 2'));
    expect(save).toBeDisabled();
    await user.selectOptions(screen.getByLabelText('Колір фото 2'), '');
    expect(save).toBeEnabled();
  });
});
