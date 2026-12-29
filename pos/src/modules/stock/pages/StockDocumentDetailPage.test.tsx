// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Price tags from a posted receipt (clothing L4): the one button that prints
// tags for what ARRIVED rather than for the whole rail, and the lines folded
// into what the dialog reads.

import { Route, Routes } from 'react-router-dom';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeAuthResponse, renderWithProviders } from '../../../test/utils';
import { useAuthStore } from '../../../hooks/useAuth';
import type { StockDocument, StockDocumentLine } from '../../../types';

const getStockDocument = vi.fn();

vi.mock('@pos/platform', async () => {
  const real = await vi.importActual<typeof import('@pos/platform')>('@pos/platform');
  return {
    ...real,
    api: {
      getStockDocument: (...a: unknown[]) => getStockDocument(...a),
      postStockDocument: vi.fn(),
      reverseStockDocument: vi.fn(),
    },
  };
});

const { StockDocumentDetailPage } = await import('./StockDocumentDetailPage');
const { receivedTagSources } = await import('../lib/receivedTags');

function line(over: Partial<StockDocumentLine>): StockDocumentLine {
  return {
    id: 1,
    document_id: 12,
    store_id: 1,
    variant_id: 10,
    quantity: 3,
    unit_cost_cents: 20000,
    system_qty: null,
    counted_qty: null,
    line_note: null,
    is_placeholder: false,
    product_name: 'Піжама',
    label: 'Рожевий · 98/104',
    unit: 'шт',
    product_id: 1,
    price_cents: 45000,
    compare_at_cents: null,
    sku: '068-130',
    barcode: '4820270362877',
    is_active: true,
    ...over,
  };
}

function document(over: Partial<StockDocument> = {}): StockDocument {
  return {
    id: 12,
    store_id: 1,
    type: 'receipt',
    status: 'posted',
    doc_number: 'ПР-000012',
    occurred_at: '2026-10-05T09:00:00.000Z',
    supplier_id: null,
    reason_code: null,
    note: null,
    created_by: 1,
    posted_by: 1,
    posted_at: '2026-10-05T09:01:00.000Z',
    reversed_at: null,
    reversal_of_id: null,
    created_at: '2026-10-05T09:00:00.000Z',
    updated_at: '2026-10-05T09:01:00.000Z',
    lines: [line({}), line({ id: 2, variant_id: 11, label: 'Рожевий · 110', quantity: 2, sku: '068-131', barcode: null })],
    ...over,
  };
}

function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/admin/stock/documents/:id" element={<StockDocumentDetailPage />} />
    </Routes>,
    { route: '/admin/stock/documents/12' }
  );
}

beforeEach(() => {
  getStockDocument.mockReset();
  useAuthStore.setState({ auth: makeAuthResponse({ store: { name: 'Evelin' } }), isAuthenticated: true });
});

describe('StockDocumentDetailPage — «Друк цінників»', () => {
  it('offers tags on a posted receipt and opens the dialog with one tag per unit received', async () => {
    const user = userEvent.setup();
    getStockDocument.mockResolvedValue(document());
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Друк цінників' }));

    const dialog = await screen.findByRole('dialog', { name: 'Друк цінників' });
    expect(within(dialog).getByText(/за приходом ПР-000012/)).toBeInTheDocument();
    expect((within(dialog).getByRole('spinbutton', { name: 'Цінників: Піжама · Рожевий · 98/104' }) as HTMLInputElement).value).toBe('3');
    expect((within(dialog).getByRole('spinbutton', { name: 'Цінників: Піжама · Рожевий · 110' }) as HTMLInputElement).value).toBe('2');
    expect(within(dialog).getByText('Усього цінників: 5')).toBeInTheDocument();
    // The sale price the tag will carry is on the line too.
    expect(screen.getAllByText(/Ціна 450,00/).length).toBeGreaterThan(0);
  });

  it.each([
    ['a draft — its stubs have no variant yet', document({ status: 'draft', lines: [line({ variant_id: null, is_placeholder: true, price_cents: null })] })],
    ['a reversal — type receipt, but of the other sign', document({ reversal_of_id: 11 })],
    ['a write-off', document({ type: 'writeoff' })],
    ['a receipt loaded without prices — nothing to put on a tag', document({ lines: [line({ price_cents: undefined })] })],
  ])('shows no button on %s', async (_what, doc) => {
    getStockDocument.mockResolvedValue(doc);
    renderPage();
    await screen.findByText('ПР-000012');
    expect(screen.queryByRole('button', { name: 'Друк цінників' })).toBeNull();
  });
});

describe('StockDocumentDetailPage — what the document did to the shelf', () => {
  it('says what it was, what it became and what it is now, and links to the card', async () => {
    getStockDocument.mockResolvedValue(
      document({ type: 'adjustment', lines: [line({ quantity: 10, movement: { delta: 10, before: 0, after: 10, now: 8 } })] })
    );
    renderPage();
    expect(await screen.findByTestId('stock-line-movement')).toHaveTextContent('Було 0 → стало 10 · зараз 8');
    expect(screen.getByRole('link', { name: 'Піжама Рожевий · 98/104' })).toHaveAttribute('href', '/admin/products/1');
  });

  it.each([
    ['a draft', null],
    ['an answer of an older server', undefined],
  ])('says nothing about the shelf on %s', async (_what, movement) => {
    getStockDocument.mockResolvedValue(document({ lines: [line({ movement })] }));
    renderPage();
    await screen.findByText('ПР-000012');
    expect(screen.queryByTestId('stock-line-movement')).toBeNull();
  });

  it('does not link an archived variant or a stub', async () => {
    getStockDocument.mockResolvedValue(
      document({
        lines: [
          line({ is_active: false }),
          line({ id: 2, variant_id: null, product_id: undefined, is_placeholder: true, product_name: 'Нова', label: '', is_active: null }),
        ],
      })
    );
    renderPage();
    expect(await screen.findByText(/Піжама/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Піжама|Нова/ })).toBeNull();
  });
});

// Groceries (migration 075): a weighed line is grams on the server and
// kilograms on the screen, its cost per gram read back per kilogram.
describe('StockDocumentDetailPage — goods sold by weight', () => {
  const potatoes = line({
    id: 5,
    variant_id: 30,
    product_name: 'Картопля',
    label: '',
    unit: 'г',
    quantity: 20500,
    unit_cost_cents: 1,
    price_cents: 2490,
    price_per: 1000,
    sku: null,
    barcode: '2900000000302',
  });

  it('reads a receipt line in kilograms, its purchase price and price per kilogram', async () => {
    getStockDocument.mockResolvedValue(document({ lines: [potatoes] }));
    renderPage();
    expect(await screen.findByText('+20,500 кг')).toBeInTheDocument();
    expect(screen.getByText(/Закупка 10,00 ₴\/кг · Ціна 24,90 ₴\/кг/)).toBeInTheDocument();
  });

  it('reads a write-off and a count the same way', async () => {
    getStockDocument.mockResolvedValue(document({ type: 'writeoff', lines: [{ ...potatoes, quantity: 350, unit_cost_cents: null }] }));
    const { unmount } = renderPage();
    expect(await screen.findByText('−0,350 кг')).toBeInTheDocument();
    unmount();

    getStockDocument.mockResolvedValue(
      document({ type: 'inventory', lines: [{ ...potatoes, quantity: 0, unit_cost_cents: null, system_qty: 12500, counted_qty: 11750 }] })
    );
    renderPage();
    expect(await screen.findByText(/Облік 12,500 кг → пораховано 11,750 кг/)).toBeInTheDocument();
  });

  it('reads a stub for a new weighed product in kilograms too, before it has a variant', async () => {
    useAuthStore.setState({
      auth: makeAuthResponse({
        store: {
          name: 'Evelin',
          vertical: {
            id: 'grocery',
            title: 'Продукти',
            attributes: [],
            units: ['шт', 'г', 'мл'],
            weighedUnits: ['г', 'мл'],
            defaultUnit: 'шт',
          },
        },
      }),
      isAuthenticated: true,
    });
    getStockDocument.mockResolvedValue(
      document({
        status: 'draft',
        lines: [
          line({
            id: 6,
            variant_id: null,
            is_placeholder: true,
            placeholder_name: 'Цибуля',
            placeholder_unit: 'г',
            product_name: 'Цибуля',
            label: '',
            unit: 'г',
            quantity: 15000,
            unit_cost_cents: 2,
            placeholder_price_cents: 2990,
            price_cents: null,
            price_per: null,
          }),
        ],
      })
    );
    renderPage();
    expect(await screen.findByText('+15,000 кг')).toBeInTheDocument();
    expect(screen.getByText(/Закупка 20,00 ₴\/кг/)).toBeInTheDocument();
    expect(screen.getByText(/Ціна продажу 29,90 ₴\/кг/)).toBeInTheDocument();
  });
});

// A store group's transfer (СК6): a «ПМ» half is never reversed alone, and
// what arrived from another store gets its tags at this store's prices.
describe('StockDocumentDetailPage — a transfer between stores', () => {
  const transfer = (type: 'transfer_out' | 'transfer_in', over: Partial<StockDocument> = {}) =>
    document({ type, doc_number: 'ПМ-000003', note: type === 'transfer_out' ? 'Переміщення в «Кухня»' : 'Переміщення з «Парк»', ...over });

  it('names the half, offers no reversal of it alone, and points to «Переміщення» where the module is', async () => {
    useAuthStore.setState({
      auth: makeAuthResponse({ store: { name: 'Парк', module_remotes: { 'store-group': { url: 'https://x/remote-entry.js' } } as never } }),
      isAuthenticated: true,
    });
    getStockDocument.mockResolvedValue(transfer('transfer_out'));
    renderPage();
    expect(await screen.findByText(/Переміщення: відправлено/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Скасувати проведення' })).toBeNull();
    const note = screen.getByTestId('transfer-reverse-note');
    expect(note).toHaveTextContent('Переміщення скасовується цілком, в обох магазинах.');
    expect(within(note).getByRole('link', { name: 'До переміщень' })).toHaveAttribute('href', '/admin/stores/transfers');
    // Sent goods get no tags here.
    expect(screen.queryByRole('button', { name: 'Друк цінників' })).toBeNull();
  });

  it('says the same without a link where the module is not connected', async () => {
    getStockDocument.mockResolvedValue(transfer('transfer_in'));
    renderPage();
    const note = await screen.findByTestId('transfer-reverse-note');
    expect(within(note).queryByRole('link')).toBeNull();
  });

  it('prints tags for what arrived from another store, but not for a reversal of it', async () => {
    const user = userEvent.setup();
    getStockDocument.mockResolvedValue(transfer('transfer_in'));
    const { unmount } = renderPage();
    await user.click(await screen.findByRole('button', { name: 'Друк цінників' }));
    const dialog = await screen.findByRole('dialog', { name: 'Друк цінників' });
    expect(within(dialog).getByText('Усього цінників: 5')).toBeInTheDocument();
    unmount();

    getStockDocument.mockResolvedValue(transfer('transfer_in', { reversal_of_id: 11 }));
    renderPage();
    await screen.findByText('ПМ-000003');
    expect(screen.queryByRole('button', { name: 'Друк цінників' })).toBeNull();
    // The cancellation document does not invite to cancel what it already cancelled.
    expect(screen.queryByTestId('transfer-reverse-note')).toBeNull();
    expect(screen.getByTestId('transfer-reversal-note')).toHaveTextContent('Це документ скасування переміщення');
    expect(screen.queryByRole('link', { name: 'До переміщень' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Скасувати проведення' })).toBeNull();
  });
});

describe('receivedTagSources', () => {
  it('folds lines into products and counts what arrived per variant, skipping stubs', () => {
    const out = receivedTagSources([
      line({}),
      line({ id: 2, variant_id: 11, label: 'Рожевий · 110', quantity: 2 }),
      line({ id: 3, variant_id: 20, product_id: 2, product_name: 'Боді', label: '86', quantity: 4, price_cents: 30000 }),
      line({ id: 4, variant_id: null, is_placeholder: true, price_cents: null, quantity: 9 }),
    ]);
    expect(out.products.map((p) => [p.name, p.variants.map((v) => v.id)])).toEqual([
      ['Піжама', [10, 11]],
      ['Боді', [20]],
    ]);
    expect([...out.byVariant]).toEqual([
      [10, 3],
      [11, 2],
      [20, 4],
    ]);
    expect(out.products[0].variants[0]).toMatchObject({
      label: 'Рожевий · 98/104',
      price_cents: 45000,
      sku: '068-130',
      barcode: '4820270362877',
      quantity: 0,
    });
  });
});
