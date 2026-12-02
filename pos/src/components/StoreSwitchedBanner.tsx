// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useState } from 'react';
import { api, useAuthStore } from '@pos/platform';
import { STORE_SWITCHED_EVENT } from '../lib/storeSwitched';
import { isSupportTab } from '../lib/sessionKeys';
import { switchTargetPath } from '../lib/myStores';

const AUTH_KEY = 'pos_auth';

/** The store the device's login names now (the shared `localStorage`), if any. */
function deviceStore(raw: string | null): { id: number; name: string } | null {
  if (!raw) return null;
  try {
    const store = (JSON.parse(raw) as { store?: { id?: unknown; name?: unknown } }).store;
    if (typeof store?.id !== 'number') return null;
    return { id: store.id, name: typeof store.name === 'string' ? store.name : '' };
  } catch {
    return null;
  }
}

function readDeviceStore(): { id: number; name: string } | null {
  try {
    return deviceStore(localStorage.getItem(AUTH_KEY));
  } catch {
    return null;
  }
}

/** Reload into the other store — on the same section of the cabinet, like the switcher. */
function reloadIntoDeviceStore(): void {
  const { pathname } = window.location;
  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    window.location.assign(switchTargetPath(pathname));
  } else {
    window.location.reload();
  }
}

/**
 * Says so when another tab has moved the device's login to another store (СК2,
 * TechDocs/POS_STORE_GROUPS.md): the owner switched store there, or signed in
 * to another one. This tab still shows the store it started with, and the
 * server now refuses every request it makes (`X-POS-Store` → 409
 * `store_switched`), so nothing can be written into the wrong store — but the
 * page has to be reloaded to go on. It cannot be closed: every tap would be
 * refused. Two signals: the browser's `storage` event on the login key (before
 * the tab tries anything), and the server's refusal itself (`STORE_SWITCHED_EVENT`).
 * A `/me` of another tab rewrites the key with the SAME store, which is not a
 * signal; a sign-out is not either; a support visit's tab keeps its own login.
 */
export function StoreSwitchedBanner() {
  const auth = useAuthStore((s) => s.auth);
  const [other, setOther] = useState<{ name: string } | null>(null);

  useEffect(() => {
    if (isSupportTab()) return;
    const mine = () => api.storeOfTab();
    const onStorage = (event: StorageEvent) => {
      if (event.key !== AUTH_KEY) return;
      try {
        if (event.storageArea !== localStorage) return;
      } catch {
        return;
      }
      const next = deviceStore(event.newValue);
      const tab = mine();
      if (!next || tab == null || next.id === tab) return;
      setOther({ name: next.name });
    };
    const onRefused = () => {
      const next = readDeviceStore();
      setOther({ name: next && next.id !== mine() ? next.name : '' });
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(STORE_SWITCHED_EVENT, onRefused);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(STORE_SWITCHED_EVENT, onRefused);
    };
  }, []);

  if (!other || !auth) return null;
  const elsewhere = other.name ? `в «${other.name}»` : 'в інший магазин';
  return (
    <div
      role="alert"
      data-testid="store-switched-banner"
      className="fixed inset-x-0 bottom-0 z-50 flex flex-wrap items-center justify-center gap-3 border-t border-sq-divider bg-sq-surface px-4 py-3 text-sm text-sq-text shadow-lg"
    >
      <span className="text-sq-secondary">
        Ця вкладка — «{auth.store.name}». В іншій вкладці ви перейшли {elsewhere}. Оновіть сторінку — незбережене на ній
        загубиться.
      </span>
      <button type="button" className="sq-btn-primary px-3 py-1.5" onClick={reloadIntoDeviceStore}>
        Оновити
      </button>
    </div>
  );
}
