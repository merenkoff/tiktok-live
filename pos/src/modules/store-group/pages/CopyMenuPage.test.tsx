// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Меню з іншого закладу» (СК4): the store, the cards, the preview with what
// each becomes, «створити нову натомість», «Ціни теж», the apply.

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { copyResult, copyRow, sourceProduct } from '../lib/copyFixtures';

const posRequest = vi.fn();

vi.mock('@pos/platform', async () => {
  const real = await vi.importActual<typeof import('@pos/platform')>('@pos/platform');
  return { ...real, api: { posRequest: (...a: unknown[]) => posRequest(...a) } };
});

const { CopyMenuPage } = await import('./CopyMenuPage');
const { renderWithProviders } = await import('@host/test/utils');

const SOURCES = {
  stores: [
    { id: 5, name: 'Кухня', vertical: 'cafe', same_vertical: true, products: 3 },
    { id: 6, name: 'Бутік', vertical: 'clothing', same_vertical: false, products: 10 },
  ],
};
const PRODUCTS = {
  store: { id: 5, name: 'Кухня' },
  products: [
    sourceProduct({ id: 1 }),
    sourceProduct({ id: 2, name: 'Тісто', sellable: false, tags: [] }),
    sourceProduct({ id: 3, name: 'Лате', kind: 'simple', refused: 'Цю страву для магазину готує віддалена кухня — копіюйте її з кухні' }),
  ],
};

function serve(answers: { preview?: unknown; apply?: unknown } = {}) {
  posRequest.mockImplementation((method: string, path: string, body?: unknown) => {
    if (path === '/store-group/menu/sources') return Promise.resolve(SOURCES);
    if (path === '/store-group/menu/sources/5/products') return Promise.resolve(PRODUCTS);
    if (path.endsWith('/preview')) return Promise.resolve(typeof answers.preview === 'function' ? (answers.preview as (b: unknown) => unknown)(body) : answers.preview);
    if (path.endsWith('/apply')) return Promise.resolve(answers.apply);
    return Promise.reject(new Error(`unexpected ${method} ${path}`));
  });
}

beforeEach(() => {
  posRequest.mockReset();
});

describe('CopyMenuPage', () => {
  it('opens on the one store of the same type, lists what sells, and keeps a remote kitchen’s dish unchosen', async () => {
    serve();
    renderWithProviders(<CopyMenuPage />, { route: '/admin/stores/menu' });
    expect(await screen.findByText('Маргарита')).toBeInTheDocument();
    expect(posRequest).toHaveBeenCalledWith('get', '/store-group/menu/sources/5/products');
    // The clothing shop is not offered; a single café needs no chooser at all.
    expect(screen.queryByRole('button', { name: 'Бутік' })).toBeNull();
    // Dishes first; the dough is an ingredient.
    expect(screen.queryByText('Тісто')).toBeNull();
    expect(screen.getByTestId('copy-pick-3')).toBeDisabled();
    expect(screen.getByText(/готує віддалена кухня/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Складники й заготовки' }));
    expect(screen.getByText('Тісто')).toBeInTheDocument();
  });

  it('previews the chosen cards, offers a new card instead of a match, and applies with «Ціни теж»', async () => {
    const previews: unknown[] = [];
    serve({
      preview: (body: { links: Record<number, unknown> }) => {
        previews.push(body);
        const forcedNew = body.links[1] === 'new';
        return copyResult({
          products: [
            forcedNew
              ? copyRow({ status: 'create' })
              : copyRow({
                  status: 'update',
                  target: { id: 90, name: 'Маргарита' },
                  matched_by: 'name',
                  changes: [{ field: 'description', from: 'Стара', to: 'Класика' }],
                }),
          ],
          counts: forcedNew ? { create: 1, update: 0, skip: 0, refuse: 0 } : { create: 0, update: 1, skip: 0, refuse: 0 },
          ingredients: ['Тісто'],
        });
      },
      apply: copyResult({ mode: 'apply', counts: { create: 1, update: 0, skip: 0, refuse: 0 } }),
    });
    renderWithProviders(<CopyMenuPage />, { route: '/admin/stores/menu' });
    fireEvent.click(await screen.findByTestId('copy-pick-1'));
    fireEvent.click(screen.getByTestId('copy-prices'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Переглянути 1 картка/ })));

    expect(previews[0]).toEqual({ product_ids: [1], prices: true, links: {} });
    const row = within(await screen.findByTestId('copy-row-1'));
    expect(row.getByText('Оновиться')).toBeInTheDocument();
    expect(row.getByText('Буде зв’язано з наявною «Маргарита» — та сама назва')).toBeInTheDocument();
    expect(screen.getByTestId('copy-counts')).toHaveTextContent('1 оновиться');
    expect(screen.getByText(/складники: Тісто/)).toBeInTheDocument();

    await act(async () => fireEvent.click(row.getByRole('button', { name: 'Створити нову натомість' })));
    expect(previews[1]).toEqual({ product_ids: [1], prices: true, links: { 1: 'new' } });
    await waitFor(() => expect(within(screen.getByTestId('copy-row-1')).getByText('Нова картка')).toBeInTheDocument());

    await act(async () => fireEvent.click(screen.getByTestId('copy-apply')));
    expect(posRequest).toHaveBeenCalledWith('post', '/store-group/menu/sources/5/apply', {
      product_ids: [1],
      prices: true,
      links: { 1: 'new' },
    });
    expect(await screen.findByText('створено 1')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'До товарів' })).toHaveAttribute('href', '/admin/products');

    // «Взяти ще» and the same choice again: the apply mapped the card, so no
    // «створити нову» rides along — a second apply would make a duplicate.
    fireEvent.click(screen.getByRole('button', { name: 'Взяти ще' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Переглянути 1 картка/ })));
    expect(previews[2]).toEqual({ product_ids: [1], prices: true, links: {} });
  });

  it('re-reads the list after an apply that failed part-way, and drops the stale preview', async () => {
    serve({ preview: copyResult({ products: [copyRow({ status: 'create' })] }) });
    const base = posRequest.getMockImplementation()!;
    posRequest.mockImplementation((method: string, path: string, body?: unknown) =>
      path.endsWith('/apply') ? Promise.reject({ response: { status: 409, data: { error: 'Частину не скопійовано' } } }) : base(method, path, body)
    );
    renderWithProviders(<CopyMenuPage />, { route: '/admin/stores/menu' });
    fireEvent.click(await screen.findByTestId('copy-pick-1'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Переглянути 1 картка/ })));
    const reads = () => posRequest.mock.calls.filter((c) => c[1] === '/store-group/menu/sources/5/products').length;
    const before = reads();
    await act(async () => fireEvent.click(await screen.findByTestId('copy-apply')));
    expect(await screen.findByRole('alert')).toHaveTextContent('Частину не скопійовано');
    expect(screen.queryByTestId('copy-result')).toBeNull();
    expect(reads()).toBe(before + 1);
  });

  it('says why when there is no store to take a menu from, and when the server refuses', async () => {
    posRequest.mockImplementation(() => Promise.resolve({ stores: [SOURCES.stores[1]] }));
    const { unmount } = renderWithProviders(<CopyMenuPage />, { route: '/admin/stores/menu' });
    expect(await screen.findByTestId('copy-no-source')).toBeInTheDocument();
    unmount();

    posRequest.mockImplementation(() => Promise.reject({ response: { status: 404, data: { error: 'Not found' } } }));
    renderWithProviders(<CopyMenuPage />, { route: '/admin/stores/menu' });
    expect(await screen.findByRole('alert')).toHaveTextContent('лише власник кількох магазинів');
  });
});
