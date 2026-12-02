// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { isNetworkError, useAuthStore, usePosShell } from '@pos/platform';
import { Check, ChevronDown } from '../platform/glyphs';
import { ALL_STORES_PATH, STORE_GROUP_MODULE_ID, canSwitchStore, myStoresWords } from '../lib/myStores';
import { allModules } from '../modules/registry';

/** Did the group's day (СК3) load this boot? A pending placeholder is not it. */
function groupDayLoaded(): boolean {
  return allModules().some((m) => m.id === STORE_GROUP_MODULE_ID && !(m as { pending?: boolean }).pending);
}

/** The server's own sentence, else ours. */
function switchError(error: unknown): string {
  if (isNetworkError(error)) return 'Немає зв’язку з сервером — спробуйте ще раз.';
  const text = (error as { response?: { data?: { error?: unknown } } })?.response?.data?.error;
  return typeof text === 'string' && text.trim() !== '' ? text : 'Не вдалося перейти. Спробуйте ще раз.';
}

/**
 * The store's name at the top of the cabinet's sidebar — and, for the owner of
 * a store group with more than one store, the switcher (СК2,
 * TechDocs/POS_STORE_GROUPS.md): «Мої заклади» / «Мої магазини», the current
 * one ticked, a tap moves the session there and reloads on the same section.
 * Where the `store-group` module loaded this boot, the list ends with
 * «Усі заклади» / «Усі магазини» — the group's day (СК3). Loaded, not merely
 * named in `module_remotes`: on the web a module that failed to load leaves no
 * route, and the link would land on the start page.
 * Only the web cabinet switches: the desktop till's offline tables know no
 * store, and the tablet is a till too.
 */
export function StoreSwitcher() {
  const auth = useAuthStore((s) => s.auth);
  const switchStore = useAuthStore((s) => s.switchStore);
  const shell = usePosShell();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  const group = auth?.store_group ?? null;
  const switchable = shell === 'web' && auth?.staff.role === 'owner' && !auth.support && canSwitchStore(group);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const names = (
    <>
      <h1 className="text-[15px] font-bold leading-tight truncate">{auth?.store.name}</h1>
      <p className="text-xs text-sq-muted truncate">{auth?.staff.display_name}</p>
    </>
  );
  if (!switchable || !auth || !group) return <div className="min-w-0">{names}</div>;

  const words = myStoresWords(group.stores);
  const currentId = auth.store.id;

  async function choose(storeId: number) {
    if (busy != null) return;
    if (storeId === currentId) {
      setOpen(false);
      return;
    }
    setBusy(storeId);
    setError(null);
    try {
      await switchStore(storeId);
      // The page is reloading into the other store; keep «Переходимо…» until it goes.
    } catch (err) {
      setBusy(null);
      setError(switchError(err));
    }
  }

  const target = group.stores.find((store) => store.id === busy);

  return (
    <div ref={boxRef} className="relative min-w-0 flex-1">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        data-testid="store-switcher"
        onClick={() => {
          setOpen((v) => !v);
          setError(null);
        }}
        className="w-full min-w-0 flex items-center gap-1.5 rounded-lg px-1 -mx-1 py-0.5 text-left hover:bg-sq-selected/50"
      >
        <span className="min-w-0 flex-1">{names}</span>
        <ChevronDown size={16} className="shrink-0 text-sq-muted" />
      </button>
      {open && (
        <div
          className="absolute left-0 top-full mt-1 z-40 w-[18rem] max-w-[85vw] rounded-xl bg-white shadow-[0_12px_32px_rgba(0,20,60,.2)] ring-1 ring-sq-divider p-1.5"
          data-testid="store-switcher-menu"
        >
          <p className="px-2.5 pt-1.5 text-[13px] font-semibold text-sq-secondary">{words.list}</p>
          <p className="px-2.5 pb-1.5 text-xs text-sq-muted truncate">{group.name}</p>
          <ul role="listbox" aria-label={words.list}>
            {group.stores.map((store) => {
              const current = store.id === currentId;
              return (
                <li key={store.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={current}
                    disabled={busy != null}
                    onClick={() => void choose(store.id)}
                    data-testid={`store-switcher-${store.id}`}
                    className="w-full min-h-10 px-2.5 rounded-lg flex items-center justify-between gap-3 text-left text-[15px] hover:bg-sq-sidebar disabled:opacity-60"
                  >
                    <span className={`min-w-0 truncate ${current ? 'font-semibold text-sq-text' : 'text-sq-text'}`}>
                      {store.name}
                    </span>
                    {current && <Check size={16} className="shrink-0 text-sq-blue" aria-label="поточний" />}
                  </button>
                </li>
              );
            })}
          </ul>
          {groupDayLoaded() && (
            <Link
              to={ALL_STORES_PATH}
              onClick={() => setOpen(false)}
              data-testid="store-switcher-all"
              className="mt-1 min-h-10 px-2.5 rounded-lg flex items-center text-[15px] font-semibold text-sq-blue hover:bg-sq-sidebar shadow-[0_-1px_0_rgb(var(--sq-divider-rgb))]"
            >
              {words.all}
            </Link>
          )}
          {target && (
            <p role="status" className="px-2.5 py-2 text-[13px] text-sq-secondary">
              Переходимо в «{target.name}»…
            </p>
          )}
          {error && (
            <p role="alert" className="px-2.5 py-2 text-[13px] text-sq-danger">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
