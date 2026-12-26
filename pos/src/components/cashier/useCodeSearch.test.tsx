// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The search box that reads a code, as every catalog shares it (track ТП,
// phase ТП4-А): the hook alone, over a catalog object the test owns — a host
// older than the code reading, and a row a vertical holds back.

import { act, renderHook } from '@testing-library/react';
import type { FormEvent } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { makeCatalogItem } from '../../test/utils';
import { useCodeSearch, type CodeSearchCatalog } from './useCodeSearch';

const submit = { preventDefault: () => undefined } as unknown as FormEvent;
const water = makeCatalogItem({ variant_id: 7, product_id: 7, product_name: 'Вода', label: '0,5 л', sku: null, barcode: '4820120001017' });

function catalogOf(over: Partial<CodeSearchCatalog>): CodeSearchCatalog {
  return { query: '', setQuery: () => undefined, grouped: [], ...over };
}

describe('useCodeSearch', () => {
  it('on a host older than the code reading draws no strip and does nothing on Enter', () => {
    const ring = vi.fn(() => 'added' as const);
    // 2.11.1 / 2.11.2: platform 27 as well, but the hook's answer has no `codeHits`.
    const { result } = renderHook(() =>
      useCodeSearch(catalogOf({ query: '4820120001017', grouped: [[7, [water]]] }), { ring, pick: vi.fn() })
    );
    expect(result.current.available).toBe(false);
    expect(result.current.strip).toBe(false);
    // «Нічого не знайдено» is not held back for a reading that will never come.
    expect(result.current.codePending).toBe(false);
    expect(result.current.tileNote([water])).toBeUndefined();
    act(() => result.current.formProps.onSubmit(submit));
    expect(ring).not.toHaveBeenCalled();
    expect(result.current.status).toBe('');
  });

  it('says why a row the vertical holds back is not rung', () => {
    const ring = vi.fn(() => 'added' as const);
    const hits = { query: '4820120001017', rows: [{ ...water, code_match: 'barcode' as const }] };
    const { result } = renderHook(() =>
      useCodeSearch(catalogOf({ query: '4820120001017', codeHits: hits, gridQuery: '4820120001017' }), {
        ring,
        pick: vi.fn(),
        rowState: () => ({ disabled: true, badge: 'стоп' }),
      })
    );
    expect(result.current.strip).toBe(true);
    act(() => result.current.formProps.onSubmit(submit));
    expect(ring).not.toHaveBeenCalled();
    expect(result.current.status).toBe('Вода: стоп');
  });

  it('announces a deferred ring only when the vertical says it is done', () => {
    const setQuery = vi.fn();
    const hits = { query: '4820120001017', rows: [{ ...water, code_match: 'barcode' as const }] };
    const { result } = renderHook(() =>
      useCodeSearch(catalogOf({ query: '4820120001017', setQuery, codeHits: hits, gridQuery: '4820120001017' }), {
        ring: () => 'deferred',
        pick: vi.fn(),
      })
    );
    act(() => result.current.formProps.onSubmit(submit));
    expect(setQuery).not.toHaveBeenCalled();
    // A tile's sheet is not the box's: `done` after `cancelled` says nothing.
    act(() => result.current.cancelled());
    act(() => result.current.done(water));
    expect(result.current.status).toBe('');

    act(() => result.current.formProps.onSubmit(submit));
    act(() => result.current.done(water));
    expect(setQuery).toHaveBeenCalledWith('');
    expect(result.current.status).toBe('Додано: Вода · 0,5 л');
  });
});
