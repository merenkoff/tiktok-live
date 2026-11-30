// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Where THIS TAB keeps its login (TechDocs/POS_SUPER_ADMIN_V2.md, СА9).
//
// A store's own people sign in once per device: the login lives in
// `localStorage`, shared by every tab. A support visit — the super admin in
// the owner's place for thirty minutes — must not: the operator may have a
// login of their own on this device, and a support session written to
// `localStorage` would replace it in every tab and outlive the visit. So a
// support tab keeps its login in `sessionStorage`, which belongs to that tab
// alone and dies with it.
//
// How a tab becomes one: the super admin's page puts the session into ITS
// `sessionStorage` for the length of one `window.open` call — a new tab opened
// by script starts with a copy of its opener's session storage — and takes it
// out again. Nothing travels in the address, and the opener is left as it was.
//
// A leaf on purpose: `services/api.ts`, `modules/moduleRemotesSource.ts` and
// `lib/attribution.ts` all read the login, and none of them may import another.
// It keeps no state of its own — the storage is asked every time — so a second
// copy of this file in another chunk answers the same.

const SUPPORT_TAB_KEY = 'pos_support_tab';
/** Named by value: owned by `services/api.ts` (the login) and `super/superApi.ts` (the operator's token). */
const TOKEN_KEY = 'pos_token';
const AUTH_KEY = 'pos_auth';
const MODULE_REMOTES_KEY = 'pos_module_remotes';
const SUPER_TOKEN_KEY = 'pos_super_token';

/** Whether this tab is a support visit — also after the visit ended, until the tab is closed. */
export function isSupportTab(): boolean {
  try {
    return globalThis.sessionStorage?.getItem(SUPPORT_TAB_KEY) === '1';
  } catch {
    return false;
  }
}

/** The storage this tab's login lives in. */
export function sessionKeyStore(): Storage {
  return isSupportTab() ? sessionStorage : localStorage;
}

export interface SupportHandoff {
  token: string;
  store: { id: number; module_remotes?: unknown };
}

/**
 * Open `url` in a new tab that starts inside the support session `auth`.
 * Must be called from a click: a tab opened outside a gesture is a blocked
 * popup. False — the browser opened nothing.
 */
export function openSupportTab(auth: SupportHandoff, url: string, open: typeof window.open = window.open.bind(window)): boolean {
  const kept = sessionStorage.getItem(SUPER_TOKEN_KEY);
  try {
    sessionStorage.setItem(SUPPORT_TAB_KEY, '1');
    sessionStorage.setItem(TOKEN_KEY, auth.token);
    sessionStorage.setItem(AUTH_KEY, JSON.stringify(auth));
    if (auth.store.module_remotes !== undefined) {
      sessionStorage.setItem(MODULE_REMOTES_KEY, JSON.stringify({ storeId: auth.store.id, map: auth.store.module_remotes }));
    }
    // The new tab is the store's cabinet and nothing else: it does not inherit the operator's own key.
    sessionStorage.removeItem(SUPER_TOKEN_KEY);
    // No `noopener`: that is exactly what would stop the storage from being copied.
    return open(url, '_blank') !== null;
  } finally {
    for (const key of [SUPPORT_TAB_KEY, TOKEN_KEY, AUTH_KEY, MODULE_REMOTES_KEY]) sessionStorage.removeItem(key);
    if (kept !== null) sessionStorage.setItem(SUPER_TOKEN_KEY, kept);
  }
}
