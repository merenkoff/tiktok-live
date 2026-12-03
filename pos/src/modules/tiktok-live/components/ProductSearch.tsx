// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// A product found by its code, a scan or its name (ЕФ4): what «Прив'язати до
// товару» in the review and «Додати товар» in the preparation pick from. Unlike
// the frame's search it never acts on its own — the host chooses from the list,
// and a product with several codes (a colour each) offers each code.

import { useState, type FormEvent } from 'react';
import { Search } from '@pos/platform/ui';
import { deskApi, deskError } from '../lib/deskApi';
import type { LiveFindItem } from '../types';

interface ProductSearchProps {
  onPick: (item: LiveFindItem, code: string | null) => void;
  /** What the box starts with — the code the buyer wrote, say. */
  initial?: string;
  action?: string;
  testId?: string;
  autoFocus?: boolean;
}

export function ProductSearch({ onPick, initial = '', action = 'Знайти', testId, autoFocus }: ProductSearchProps) {
  const [query, setQuery] = useState(initial);
  const [results, setResults] = useState<LiveFindItem[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function find(event: FormEvent) {
    event.preventDefault();
    const q = query.trim();
    if (q === '') return;
    setSearching(true);
    setError(null);
    try {
      setResults(await deskApi.find(q));
    } catch (e) {
      setError(deskError(e, 'Не вдалося знайти товар.'));
    } finally {
      setSearching(false);
    }
  }

  function pick(item: LiveFindItem, code: string | null) {
    onPick(item, code);
    setResults(null);
    setQuery('');
  }

  return (
    <div data-testid={testId}>
      <form onSubmit={find} className="flex gap-2">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Код, штрихкод або назва товару</span>
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sq-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Код, скан або назва — A12"
            autoFocus={autoFocus}
            className="h-11 w-full rounded-sq bg-sq-sidebar pl-9 pr-3 text-[15px] outline-none ring-1 ring-inset ring-transparent focus:bg-white focus:ring-sq-blue"
            data-testid="product-search-input"
          />
        </label>
        <button
          type="submit"
          disabled={searching || query.trim() === ''}
          className="pos-btn-primary min-h-11 rounded-sq px-4 text-[15px] disabled:opacity-50"
        >
          {searching ? 'Шукаю…' : action}
        </button>
      </form>
      {error && <p className="mt-2 text-sm text-sq-danger">{error}</p>}
      {results && (
        <div className="mt-2 rounded-sq ring-1 ring-sq-divider" data-testid="product-search-results">
          {results.length === 0 ? (
            <p className="px-3 py-2.5 text-sm text-sq-secondary">Нічого не знайшлося. Спробуйте код з картки товару.</p>
          ) : (
            results.map((item) => (
              <div
                key={item.product_id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 shadow-[0_1px_0_rgb(var(--sq-divider-rgb))] last:shadow-none"
              >
                <span className="min-w-0 truncate text-[15px] font-medium text-sq-heading">{item.name}</span>
                <span className="flex flex-wrap gap-1.5">
                  {item.codes.length > 1 ? (
                    item.codes.map((code) => (
                      <button
                        key={code}
                        type="button"
                        onClick={() => pick(item, code)}
                        className="min-h-9 rounded-sq bg-sq-blue/10 px-3 text-sm font-semibold text-sq-blue hover:bg-sq-blue/15"
                      >
                        {code}
                      </button>
                    ))
                  ) : (
                    <button
                      type="button"
                      onClick={() => pick(item, item.code ?? item.codes[0] ?? null)}
                      className="min-h-9 rounded-sq bg-sq-blue/10 px-3 text-sm font-semibold text-sq-blue hover:bg-sq-blue/15"
                    >
                      {item.codes[0] ?? 'Обрати'}
                    </button>
                  )}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
