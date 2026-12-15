// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Точний збіг» on the clothing till (track ТП, phase ТП2,
// TechDocs/POS_TILL_SEARCH.md §4): one word in the box is read as a code too,
// shown above the grid, and Enter rings it only when it is one exact hit.
// The real hook over a faked `cashierApi`, which answers `code` the way the
// server does — rows that say why they are there.

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeAuthResponse, makeCatalogItem } from '../../test/utils';
import { cashierApi } from '../../offline/cashierApi';
import { useAuthStore } from '../../hooks/useAuth';
import { useCartStore } from '../../hooks/useCart';
import { forgetTillHomeForTests } from '../../hooks/useSalesCatalog';
import { ClothingCatalog } from './ClothingCatalog';
import type { CatalogItem } from '../../types';

const bodi = makeCatalogItem({ variant_id: 1, product_id: 1, product_name: 'Боді Зайчик', label: '86', sku: '0000164', barcode: '2900000005006', quantity: 3 });
const romashka = makeCatalogItem({ variant_id: 2, product_id: 2, product_name: 'Сукня Ромашка', label: '104', sku: '00001640', barcode: '2900000005013', quantity: 2 });
const svyato = makeCatalogItem({ variant_id: 3, product_id: 3, product_name: 'Сукня Свято', label: '104', sku: 'т00052', barcode: '2900000005037', quantity: 1 });
const shorts = makeCatalogItem({ variant_id: 4, product_id: 4, product_name: 'Шорти', label: '110', sku: '0000052', barcode: '2900000005020', quantity: 4 });
const jacket = makeCatalogItem({ variant_id: 5, product_id: 5, product_name: 'Куртка', label: '164', sku: 'KR-1', barcode: null, quantity: 1 });
const ALL = [bodi, romashka, svyato, shorts, jacket];

/** What the server's code reading finds for a word, each row saying why. */
let codeAnswer: (word: string, scan: boolean) => CatalogItem[] = () => [];
/** What the words find. */
let wordsAnswer: (q: string) => CatalogItem[] = () => [];

beforeEach(() => {
  forgetTillHomeForTests();
  useAuthStore.setState({ auth: makeAuthResponse(), isAuthenticated: true });
  useCartStore.getState().clear();
  vi.spyOn(cashierApi, 'getTags').mockResolvedValue([]);
  codeAnswer = (word, scan) => {
    if (word === '0000164') return [{ ...bodi, code_match: 'article' }];
    if (word === 'n00052' || word === 't00052') return [{ ...svyato, code_match: 'article', code_note: 'шукаю т00052' }];
    if (word === '164' && !scan) return [{ ...bodi, code_match: 'series' }];
    if (word === '52' && !scan) return [{ ...shorts, code_match: 'series' }, { ...svyato, code_match: 'series' }];
    return [];
  };
  wordsAnswer = (q) => {
    if (q === '0000164') return [bodi, romashka];
    if (q === '164') return [jacket];
    return [];
  };
  vi.spyOn(cashierApi, 'getCatalog').mockImplementation(async (opts) => {
    if (opts?.code != null) return codeAnswer(opts.code, opts.scan === true);
    if (opts?.barcode) return ALL.filter((r) => r.barcode === opts.barcode);
    if (opts?.q) return wordsAnswer(opts.q);
    if (opts?.home) return [];
    return ALL;
  });
});

afterEach(() => vi.restoreAllMocks());

async function typeIntoSearch(text: string) {
  const user = userEvent.setup();
  render(<ClothingCatalog active stockEpoch={0} />);
  const box = screen.getByRole('textbox', { name: 'Пошук' });
  await user.click(box);
  await user.type(box, text);
  return { user, box };
}

describe('«Точний збіг»', () => {
  it('shows the exact article apart from the fragments, and Enter rings it', async () => {
    const { user, box } = await typeIntoSearch('0000164');
    const strip = await screen.findByTestId('code-strip');
    expect(within(strip).getByTestId('code-strip-row')).toHaveTextContent('Артикул 0000164');
    expect(await screen.findByTestId('search-grid-title')).toHaveTextContent('Ще схоже · 2');
    // The grid's own fragment says why it is there.
    expect(screen.getByText('арт. 00001640')).toBeInTheDocument();

    await user.keyboard('{Enter}');
    expect(useCartStore.getState().lines).toMatchObject([{ variant_id: 1, quantity: 1 }]);
    expect(box).toHaveValue('');
    expect(box).toHaveFocus();
    expect(screen.getByTestId('search-status')).toHaveTextContent('Додано: Боді Зайчик · 86 (арт. 0000164)');
  });

  it('waits for the reading when Enter comes first', async () => {
    const user = userEvent.setup();
    render(<ClothingCatalog active stockEpoch={0} />);
    const box = screen.getByRole('textbox', { name: 'Пошук' });
    await user.click(box);
    await user.type(box, '0000164{Enter}');
    await waitFor(() => expect(useCartStore.getState().lines).toHaveLength(1));
  });

  it('understands a series letter typed on the other layout, and says what it looked for', async () => {
    const { user } = await typeIntoSearch('n00052');
    const strip = await screen.findByTestId('code-strip');
    expect(within(strip).getByText('шукаю т00052')).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(useCartStore.getState().lines).toMatchObject([{ variant_id: 3 }]);
  });

  it('asks between a size and an article, and rings the article once chosen', async () => {
    const { user } = await typeIntoSearch('164');
    expect(await screen.findByText('Розмір чи артикул? Торкніться потрібного.')).toBeInTheDocument();
    expect(await screen.findByTestId('search-grid-title')).toHaveTextContent('Розмір 164 · 1 товар');
    await user.keyboard('{Enter}');
    expect(useCartStore.getState().lines).toHaveLength(0);
    await user.keyboard('{ArrowDown}{Enter}');
    expect(useCartStore.getState().lines).toMatchObject([{ variant_id: 1 }]);
  });

  it('does not ring a short number before its own grid says whether it is a size', async () => {
    // The grid for «164» is slow; the one on screen is «16»'s, which found nothing.
    let releaseGrid: (rows: CatalogItem[]) => void = () => undefined;
    const answer = vi.mocked(cashierApi.getCatalog).getMockImplementation()!;
    vi.mocked(cashierApi.getCatalog).mockImplementation(async (opts) => {
      if (opts?.q === '164') return new Promise<CatalogItem[]>((resolve) => (releaseGrid = resolve));
      return answer(opts);
    });
    const { user } = await typeIntoSearch('164');
    await screen.findByTestId('code-strip');
    await user.keyboard('{Enter}');
    expect(useCartStore.getState().lines).toHaveLength(0);
    expect(screen.getByTestId('search-status')).toHaveTextContent('Ще шукаю…');
    // The grid lands with goods of size 164: the waiting Enter asks, it does not ring.
    releaseGrid([jacket]);
    expect(await screen.findByText('Розмір чи артикул? Торкніться потрібного.')).toBeInTheDocument();
    expect(useCartStore.getState().lines).toHaveLength(0);
  });

  it('says nothing about «nothing found» while the word is still being read as a code', async () => {
    await typeIntoSearch('n00052');
    expect(screen.queryByText(/Нічого не знайдено/)).toBeNull();
    await screen.findByTestId('code-strip');
    expect(screen.queryByText(/Нічого не знайдено/)).toBeNull();
  });

  it('lets two hits be chosen by tap, never by a bare Enter', async () => {
    const { user } = await typeIntoSearch('52');
    const rows = await screen.findAllByTestId('code-strip-row');
    expect(rows).toHaveLength(2);
    await user.keyboard('{Enter}');
    expect(useCartStore.getState().lines).toHaveLength(0);
    await user.click(rows[1]!);
    expect(useCartStore.getState().lines).toMatchObject([{ variant_id: 3 }]);
  });

  it('shows nothing exact from an API that ignores the code reading', async () => {
    codeAnswer = () => ALL; // an older server answers `code` with the catalogue
    const { user } = await typeIntoSearch('0000164');
    await screen.findByTestId('search-grid-title').catch(() => undefined);
    await new Promise((r) => setTimeout(r, 250));
    expect(screen.queryByTestId('code-strip')).toBeNull();
    await user.keyboard('{Enter}');
    expect(useCartStore.getState().lines).toHaveLength(0);
  });

  it('Esc empties the box, × too', async () => {
    const { user, box } = await typeIntoSearch('0000164');
    await user.keyboard('{Escape}');
    expect(box).toHaveValue('');
    await user.type(box, 'сукня');
    await user.click(screen.getByRole('button', { name: 'Очистити пошук' }));
    expect(box).toHaveValue('');
    expect(box).toHaveFocus();
  });
});

describe('a scan with no such barcode', () => {
  it('rings the article the tag carries', async () => {
    const user = userEvent.setup();
    render(<ClothingCatalog active stockEpoch={0} />);
    await screen.findByText('Боді Зайчик');
    // Typed with no box in focus, as a scanner's burst: the wedge takes it.
    await user.keyboard('0000164{Enter}');
    await waitFor(() => expect(useCartStore.getState().lines).toMatchObject([{ variant_id: 1 }]));
  });

  it('says it found neither a barcode nor an article', async () => {
    const user = userEvent.setup();
    render(<ClothingCatalog active stockEpoch={0} />);
    await screen.findByText('Боді Зайчик');
    await user.keyboard('0000999{Enter}');
    await waitFor(() =>
      expect(useCartStore.getState().banner).toBe('Не знайдено ні штрихкоду, ні артикулу «0000999»')
    );
  });
});
