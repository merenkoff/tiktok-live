// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { create } from 'zustand';
import { api, isNetworkError, isUnauthorized } from '../services/api';
import type { AuthResponse, PosRole } from '../types';
import { isOfflinePosEnabled, isOfflineReadsEnabled } from '../offline/enabled';
import { OfflineAuthError } from '../offline/errors';
import { getAppliedRemotes, sameRemoteMap } from '../modules/appliedRemotes';
import { isSupportTab } from '../lib/sessionKeys';
import { switchTargetPath } from '../lib/myStores';

/**
 * True when a fresh server auth carries a `store.module_remotes` map that differs
 * from what `applyModuleRemotes()` applied at boot — the app needs a reload to
 * pick up the new module source (roadmap #9). Both shells: the desktop cashier
 * runs `applyModuleRemotes` too (roadmap #13 Part B), and there this is the
 * only way a module added while logged out, or after a cold offline boot,
 * shows up without restarting the kiosk.
 */
function remotesChanged(auth: AuthResponse): boolean {
  return !sameRemoteMap(auth.store.module_remotes, getAppliedRemotes());
}

/**
 * Мережевий вхід не вдався. Пробуємо локальний кеш; якщо його ще немає
 * (перший запуск на цій касі) — показуємо СПРАВЖНЮ причину мережевої
 * помилки, а не загальне "перший вхід потребує інтернету".
 */
async function fallbackToLocal(tryLocal: () => Promise<void>, networkError: unknown): Promise<void> {
  try {
    await tryLocal();
  } catch (localError) {
    if (localError instanceof OfflineAuthError && localError.code === 'no_cache') {
      throw networkError;
    }
    throw localError;
  }
}

const LAST_SLUG_KEY = 'pos_last_store_slug';

/**
 * The store code this device last signed in to. The login form fills it in and
 * keeps it locked until someone asks to change it, so after the first login
 * only the email + password (or the PIN) is typed. It is written on every
 * shell — the web too — and outlives a logout on purpose.
 */
export function loadLastStoreSlug(): string {
  try {
    return localStorage.getItem(LAST_SLUG_KEY) ?? '';
  } catch {
    return '';
  }
}

function persistStoreSlug(slug: string | undefined): void {
  const value = slug?.trim();
  if (!value) return;
  // A support visit is not this device's store: the operator's own remembered code stays.
  if (isSupportTab()) return;
  try {
    localStorage.setItem(LAST_SLUG_KEY, value);
  } catch {
    // A browser that refuses storage just asks for the code every time.
  }
}

/**
 * The marketer works in the web cabinet only (track МР): the desktop till and
 * the waiter's tablet have no cabinet to show it, and must not keep its PIN for
 * an offline login. Matched by `name` in `LoginPage`, like the offline errors.
 */
export class MarketerShellError extends Error {
  constructor() {
    super('Маркетолог працює у веб-кабінеті: pos.the-live.shop. На касі й планшеті офіціанта входу немає.');
    this.name = 'MarketerShellError';
  }
}

/**
 * The desktop till refused a sign-in to another store than the one its queue
 * belongs to (СК8, TechDocs/POS_STORE_GROUPS.md). The sentence says whose the
 * queue is and what to do. Matched by `name` in `LoginPage`.
 */
export class TillStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TillStoreError';
  }
}

/**
 * Looks at the server's answer before the till keeps it: a sign-in to another
 * store waits while anything of the till's own store is unsent or refused, or
 * that store's receipts would be replayed into the other one. Only the
 * desktop queues; the web and the tablet sign in anywhere.
 */
async function acceptTillStore(auth: AuthResponse): Promise<void> {
  if (!isOfflinePosEnabled()) return;
  const { switchRefusal, tillStore } = await import('../offline');
  const refusal = switchRefusal(await tillStore(), auth.store.id);
  if (refusal) throw new TillStoreError(refusal);
}

async function afterOnlineLogin(
  auth: AuthResponse,
  secret: string,
  kind: 'pin' | 'password',
  loginHint?: string | null
): Promise<void> {
  persistStoreSlug(auth.store.slug);
  if (!isOfflineReadsEnabled()) return;
  const offline = await import('../offline');
  // A till that moved to another store starts it on empty tables (СК8).
  await offline.adoptStore(auth.store.id);
  await offline.saveStaffUnlock({ auth, secret, kind, loginHint });
  void offline.cacheQrImage(auth.store.qr_payment?.static_image_url);
  void offline
    .refreshSnapshot()
    .then(() => offline.runSync())
    .catch(() => undefined);
}

interface AuthStore {
  auth: AuthResponse | null;
  isAuthenticated: boolean;
  bootstrapped: boolean;
  /** Server's `store.module_remotes` changed since boot — web app should reload (roadmap #9). */
  moduleRemotesStale: boolean;
  dismissModuleRemotesStale: () => void;
  /** `storeSlug` names which store (one email may own several); optional for older callers. */
  loginOwner: (login: string, password: string, storeSlug?: string) => Promise<void>;
  loginPin: (storeSlug: string, pin: string) => Promise<void>;
  logout: () => Promise<void>;
  /**
   * Move the session to another store of the owner's group (СК2) and reload
   * into it, on the same section of the cabinet. Throws what the server
   * refused; on success the page is already leaving.
   */
  switchStore: (storeId: number) => Promise<void>;
  bootstrap: () => Promise<void>;
  role: () => PosRole | null;
}

export const useAuthStore = create<AuthStore>((set, get) => ({
  auth: null,
  isAuthenticated: false,
  bootstrapped: false,
  moduleRemotesStale: false,

  dismissModuleRemotesStale: () => set({ moduleRemotesStale: false }),

  loginOwner: async (login, password, storeSlug) => {
    const tryLocal = async () => {
      const { localOwnerLogin } = await import('../offline');
      const auth = await localOwnerLogin(login, password, api.loadAuth(), storeSlug);
      api.saveAuth(auth);
      persistStoreSlug(auth.store.slug);
      set({ auth, isAuthenticated: true });
    };

    // Не довіряємо navigator.onLine (у WebView2 на Windows він відображає
    // статус Windows NCSI, а не фактичний зв'язок). Завжди пробуємо мережу,
    // у локальний кеш падаємо лише на реальній мережевій помилці.
    try {
      const auth = await api.loginOwner(login, password, storeSlug, acceptTillStore);
      await afterOnlineLogin(auth, password, 'password', login);
      set({ auth, isAuthenticated: true, moduleRemotesStale: remotesChanged(auth) });
    } catch (error) {
      if (isOfflineReadsEnabled() && isNetworkError(error)) {
        await fallbackToLocal(tryLocal, error);
        return;
      }
      throw error;
    }
  },

  loginPin: async (storeSlug, pin) => {
    const tryLocal = async () => {
      const { localPinLogin } = await import('../offline');
      const auth = await localPinLogin(storeSlug, pin, api.loadAuth());
      api.saveAuth(auth);
      persistStoreSlug(storeSlug);
      set({ auth, isAuthenticated: true });
    };

    // Див. коментар у loginOwner: navigator.onLine у Tauri/WebView2 ненадійний.
    try {
      const auth = await api.loginPin(storeSlug, pin, acceptTillStore);
      // Offline reads are on exactly in the desktop and the tablet shells.
      if (auth.staff.role === 'marketer' && isOfflineReadsEnabled()) {
        await api.logout().catch(() => undefined);
        throw new MarketerShellError();
      }
      await afterOnlineLogin(auth, pin, 'pin');
      set({ auth, isAuthenticated: true, moduleRemotesStale: remotesChanged(auth) });
    } catch (error) {
      if (isOfflineReadsEnabled() && isNetworkError(error)) {
        await fallbackToLocal(tryLocal, error);
        return;
      }
      throw error;
    }
  },

  logout: async () => {
    // `api.logout` drops the token whatever the server answers, so the app is
    // signed out either way — a failed request (no network, a session already
    // ended elsewhere) must not leave a cabinet on screen with no token behind
    // it, nor a support visit's «Завершити» greyed out for the rest of its time.
    try {
      await api.logout();
    } finally {
      set({ auth: null, isAuthenticated: false });
    }
  },

  switchStore: async (storeId) => {
    const auth = await api.switchStore(storeId);
    persistStoreSlug(auth.store.slug);
    // A full reload is the one reset of everything that belongs to a store:
    // its modules load at boot from `pos_module_remotes`, the cached login is
    // read before React, and every store and cache in memory is this store's.
    window.location.assign(switchTargetPath(window.location.pathname));
  },

  bootstrap: async () => {
    const cached = api.loadAuth();
    if (!cached) {
      set({ bootstrapped: true, auth: null, isAuthenticated: false });
      return;
    }

    const offlineToken = cached.offlineSession || cached.token.startsWith('offline:');
    if (isOfflineReadsEnabled() && offlineToken) {
      const { hasUnlockForAuth, offlineRefusal, tillStore } = await import('../offline');
      // A session another build signed in to offline for a store this till
      // does not hold is not restored (СК8): the sign-in form says why.
      const ok =
        (await hasUnlockForAuth(cached)) && offlineRefusal(await tillStore(), cached.store.id) === null;
      set({
        bootstrapped: true,
        auth: ok ? cached : null,
        isAuthenticated: ok,
      });
      if (!ok) api.clearAuth();
      return;
    }

    try {
      const auth = await api.me();
      // A device that signed in before the code was remembered on the web
      // learns it from the session it already has — no new login needed, and
      // the session itself is left exactly as it was.
      persistStoreSlug(auth.store.slug);
      set({
        auth,
        isAuthenticated: true,
        bootstrapped: true,
        moduleRemotesStale: remotesChanged(auth),
      });
      if (isOfflineReadsEnabled()) {
        const offline = await import('../offline');
        // The cached store flags are only written at login, so without this a
        // till that logged in this morning keeps queuing offline sales for a
        // store that switched ПРРО on at noon.
        void offline.updateStaffUnlockStoreFlags(auth).catch(() => undefined);
        void offline
          .refreshSnapshot()
          .then(() => offline.runSync())
          .catch(() => undefined);
      }
    } catch (error) {
      if (isUnauthorized(error)) {
        api.clearAuth();
        set({ auth: null, isAuthenticated: false, bootstrapped: true });
        return;
      }
      if (api.hasLiveJwt()) {
        set({ auth: cached, isAuthenticated: true, bootstrapped: true });
        return;
      }
      api.clearAuth();
      set({ auth: null, isAuthenticated: false, bootstrapped: true });
    }
  },

  role: () => get().auth?.staff.role ?? null,
}));
