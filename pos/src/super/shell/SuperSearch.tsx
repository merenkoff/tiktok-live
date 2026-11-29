// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search } from '../../platform/glyphs';
import { searchSuper, type SuperSearchHit } from '../lib/superSearch';
import { leaveVia } from './leave';
import { SUPER_PAGES } from './nav';
import { useSuperStores } from './useSuperStores';

const PAGES = SUPER_PAGES.map((p) => ({ label: p.label, to: p.to }));

/**
 * The search at the top of the super admin's sidebar (Ctrl/⌘+K): type a
 * store's name, code or number and Enter opens its page; a section is found by
 * its name too. The same control as the owner cabinet's, so the keys are the
 * ones the operator already knows — arrows, Enter, Escape.
 */
export function SuperSearch() {
  const navigate = useNavigate();
  const stores = useSuperStores((s) => s.stores);
  const load = useSuperStores((s) => s.load);
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);

  const hits = useMemo(() => searchSuper(query, PAGES, stores ?? []), [query, stores]);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function go(to: string) {
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
    leaveVia(() => navigate(to));
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCursor((c) => Math.min(hits.length - 1, c + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor((c) => Math.max(0, c - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const hit: SuperSearchHit | undefined = hits[cursor];
      if (hit) go(hit.to);
    } else if (e.key === 'Escape') {
      setQuery('');
      setOpen(false);
      inputRef.current?.blur();
    }
  }

  return (
    <div className="relative px-2 pb-1" data-testid="super-search">
      <Search size={16} className="pointer-events-none absolute left-[18px] top-[11px] text-sq-muted" />
      <input
        ref={inputRef}
        className="w-full min-h-[38px] rounded-lg bg-sq-selected/60 pl-8 pr-2.5 text-[15px] text-sq-text placeholder:text-sq-muted outline-none focus:bg-sq-surface focus:ring-2 focus:ring-sq-blue"
        placeholder="Магазин або розділ · Ctrl K"
        aria-label="Пошук у супер-адміні"
        role="combobox"
        aria-expanded={open && hits.length > 0}
        aria-controls="super-search-hits"
        value={query}
        onFocus={() => {
          setOpen(true);
          void load();
        }}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onChange={(e) => {
          setQuery(e.target.value);
          setCursor(0);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
      />
      {open && query.trim() !== '' && (
        <ul
          id="super-search-hits"
          role="listbox"
          className="absolute left-2 top-full z-30 mt-1 w-[27rem] max-w-[calc(100vw-1rem)] rounded-xl bg-white p-1.5 shadow-[0_12px_32px_rgba(0,20,60,.2)] ring-1 ring-sq-divider"
        >
          {hits.map((hit, index) => (
            <li key={hit.key}>
              <button
                type="button"
                role="option"
                aria-selected={index === cursor}
                onMouseEnter={() => setCursor(index)}
                // The input's blur would close the list before a click lands.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => go(hit.to)}
                data-testid={`super-hit-${hit.key}`}
                className={`flex min-h-10 w-full items-center justify-between gap-3 rounded-lg px-2.5 text-left text-[15px] ${
                  index === cursor ? 'bg-sq-blue/[0.08]' : 'hover:bg-sq-sidebar'
                }`}
              >
                <span className="min-w-0 truncate text-sq-text">{hit.title}</span>
                {hit.hint && <span className="min-w-0 shrink truncate text-[13px] text-sq-muted">{hit.hint}</span>}
              </button>
            </li>
          ))}
          {hits.length === 0 && <li className="px-2.5 py-2.5 text-[15px] text-sq-muted">Нічого не знайдено</li>}
        </ul>
      )}
    </div>
  );
}
