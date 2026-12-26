// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The browsing half of the sell screen. Reported 2026-11-20: a scan replaced
// the grid with the scanned product until the cashier entered a folder again —
// `lookupBarcode` filled the grid like a search. It is a pure lookup now, and a
// late answer to an older search can no longer overwrite a newer one.

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeAuthResponse, makeCatalogItem, makeTag } from '../test/utils';
import { cashierApi } from '../offline/cashierApi';
import { useAuthStore } from './useAuth';
import { useSalesCatalog } from './useSalesCatalog';
import type { CatalogItem } from '../types';

const jeans = makeCatalogItem({ variant_id: 7, product_id: 3, product_name: 'Джинси', barcode: '4820002000213' });
const shirt = makeCatalogItem({ variant_id: 8, product_id: 4, product_name: 'Сорочка', barcode: '4820002000220' });
const socks = makeCatalogItem({ variant_id: 9, product_id: 5, product_name: 'Шкарпетки', barcode: '4820002000237' });

type Pending = { opts: Parameters<typeof cashierApi.getCatalog>[0]; resolve: (items: CatalogItem[]) => void };

beforeEach(() => {
  useAuthStore.setState({ auth: makeAuthResponse(), isAuthenticated: true });
  vi.spyOn(cashierApi, 'getTags').mockResolvedValue([makeTag({ id: 1, name: 'Одяг', show_in_catalog_bar: false })]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useSalesCatalog', () => {
  it('looks a barcode up without touching the grid, the folder or the search', async () => {
    const getCatalog = vi.spyOn(cashierApi, 'getCatalog').mockImplementation(async (opts) => {
      if (opts?.barcode) return [socks].filter((i) => i.barcode === opts.barcode);
      if (opts?.tag_id === 1) return [jeans, shirt];
      return [jeans, shirt, socks];
    });
    const { result } = renderHook(() => useSalesCatalog());
    await waitFor(() => expect(result.current.folderTiles).toHaveLength(1));
    act(() => result.current.enterTag(result.current.folderTiles[0]));
    await waitFor(() => expect(result.current.grouped.map(([id]) => id)).toEqual([3, 4]));
    const before = result.current.grouped;
    getCatalog.mockClear();

    let found: CatalogItem[] = [];
    await act(async () => {
      found = await result.current.lookupBarcode(' 4820002000237 ');
    });

    expect(found).toEqual([socks]);
    expect(getCatalog).toHaveBeenCalledTimes(1);
    expect(getCatalog).toHaveBeenCalledWith({ barcode: '4820002000237', searchKeys: expect.any(Array) });
    // The folder is still open and shows exactly what it showed.
    expect(result.current.grouped).toBe(before);
    expect(result.current.showBack).toBe(true);
    expect(result.current.query).toBe('');
    expect(result.current.loading).toBe(false);
  });

  it('lets only the newest search fill the grid when answers arrive out of order', async () => {
    const pending: Pending[] = [];
    vi.spyOn(cashierApi, 'getCatalog').mockImplementation(
      (opts) => new Promise<CatalogItem[]>((resolve) => pending.push({ opts, resolve }))
    );
    const { result } = renderHook(() => useSalesCatalog());
    await waitFor(() => expect(pending).toHaveLength(1));
    act(() => pending[0].resolve([jeans, shirt, socks]));
    await waitFor(() => expect(result.current.grouped).toHaveLength(3));

    // «д», then «дж» — the first answer is slow and lands last.
    act(() => result.current.setQuery('д'));
    act(() => result.current.setQuery('дж'));
    await waitFor(() => expect(pending).toHaveLength(3));
    expect(pending[1].opts?.q).toBe('д');
    expect(pending[2].opts?.q).toBe('дж');

    act(() => pending[2].resolve([jeans]));
    await waitFor(() => expect(result.current.grouped.map(([id]) => id)).toEqual([3]));
    expect(result.current.loading).toBe(false);

    act(() => pending[1].resolve([jeans, shirt, socks]));
    await act(async () => {});
    expect(result.current.grouped.map(([id]) => id)).toEqual([3]);
  });
});

// The scanner's fallback to a code (track ТП, ТП2): a barcode no variant
// carries is read as a whole article — only one product's, and only from an
// API that says why each row is there.
describe('useSalesCatalog — a scan with no such barcode', () => {
  beforeEach(() => {
    useAuthStore.setState({ auth: makeAuthResponse(), isAuthenticated: true });
    vi.spyOn(cashierApi, 'getTags').mockResolvedValue([]);
  });

  function answering(code: (opts: { code: string; scan?: boolean }) => CatalogItem[]) {
    return vi.spyOn(cashierApi, 'getCatalog').mockImplementation(async (opts) => {
      if (opts?.barcode) return [];
      if (opts?.code != null) return code({ code: opts.code, scan: opts.scan });
      return [];
    });
  }

  it('asks for the article the scanner’s way and rings one product', async () => {
    const row = makeCatalogItem({ variant_id: 7, product_id: 7, sku: 'TEE-BLK-L', code_match: 'article' });
    const getCatalog = answering(() => [row]);
    const { result } = renderHook(() => useSalesCatalog());
    await expect(result.current.lookupCode('TEE-BLK-L')).resolves.toEqual({ items: [row], several: false });
    expect(getCatalog).toHaveBeenCalledWith(expect.objectContaining({ code: 'TEE-BLK-L', scan: true }));
    await expect(result.current.lookupBarcode('TEE-BLK-L')).resolves.toEqual([row]);
  });

  it('rings nothing an older API sent back without saying why', async () => {
    answering(() => [makeCatalogItem({ variant_id: 1, product_id: 1 }), makeCatalogItem({ variant_id: 2, product_id: 2 })]);
    const { result } = renderHook(() => useSalesCatalog());
    await expect(result.current.lookupCode('TEE-BLK-L')).resolves.toEqual({ items: [], several: false });
  });

  it('rings nothing when the code is several products’, and says so', async () => {
    answering(() => [
      makeCatalogItem({ variant_id: 1, product_id: 1, code_match: 'article' }),
      makeCatalogItem({ variant_id: 2, product_id: 2, code_match: 'article' }),
    ]);
    const { result } = renderHook(() => useSalesCatalog());
    await expect(result.current.lookupCode('t00052')).resolves.toEqual({ items: [], several: true });
    await expect(result.current.lookupBarcode('t00052')).resolves.toEqual([]);
  });

  it('keeps only the newest word’s code reading', async () => {
    let releaseFirst: (rows: CatalogItem[]) => void = () => undefined;
    vi.spyOn(cashierApi, 'getCatalog').mockImplementation(async (opts) => {
      if (opts?.code === '0000') return new Promise<CatalogItem[]>((resolve) => (releaseFirst = resolve));
      if (opts?.code === '0000164') return [makeCatalogItem({ variant_id: 1, sku: '0000164', code_match: 'article' })];
      return [];
    });
    const { result } = renderHook(() => useSalesCatalog({ code: true }));
    act(() => result.current.setQuery('0000'));
    await new Promise((r) => setTimeout(r, 200));
    act(() => result.current.setQuery('0000164'));
    await waitFor(() => expect(result.current.codeHits?.query).toBe('0000164'));
    // The first word's answer lands late and is dropped.
    act(() => releaseFirst([makeCatalogItem({ variant_id: 9, code_match: 'article' })]));
    await new Promise((r) => setTimeout(r, 20));
    expect(result.current.codeHits?.rows.map((r) => r.variant_id)).toEqual([1]);
  });
});
