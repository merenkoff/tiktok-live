// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The owner of a store group switches store (СК2): the new login is saved, the
// store code is remembered, and the page reloads into the same section of the
// other store; a refusal leaves everything as it was.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { server } from '../test/msw/server';
import { makeAuthResponse } from '../test/utils';
import { posApiBase } from '../lib/urls';

const url = (path: string) => `${posApiBase()}${path}`;

describe('useAuth — switchStore', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
    localStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  async function setUp() {
    vi.resetModules();
    const { useAuthStore } = await import('./useAuth');
    const { api } = await import('../services/api');
    const auth = makeAuthResponse({ token: 'jwt-cafe', store: { id: 7, slug: 'cafe', module_remotes: {} } });
    api.saveAuth(auth);
    useAuthStore.setState({ auth, isAuthenticated: true });
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, pathname: '/admin/products/42', assign });
    return { useAuthStore, api, assign };
  }

  it('saves the other store’s login and reloads into the same section', async () => {
    server.use(
      http.post(url('/auth/switch'), () =>
        HttpResponse.json(
          makeAuthResponse({ token: 'jwt-kitchen', store: { id: 9, slug: 'kitchen', module_remotes: { tables: 'https://x/t.js' } } })
        )
      )
    );
    const { useAuthStore, api, assign } = await setUp();
    await useAuthStore.getState().switchStore(9);
    expect(localStorage.getItem('pos_token')).toBe('jwt-kitchen');
    expect(localStorage.getItem('pos_last_store_slug')).toBe('kitchen');
    expect(JSON.parse(localStorage.getItem('pos_module_remotes')!)).toEqual({ storeId: 9, map: { tables: 'https://x/t.js' } });
    expect(api.storeOfTab()).toBe(9);
    expect(assign).toHaveBeenCalledWith('/admin/products');
  });

  it('throws the refusal and leaves the session as it was', async () => {
    server.use(http.post(url('/auth/switch'), () => HttpResponse.json({ error: 'Магазин не знайдено' }, { status: 404 })));
    const { useAuthStore, api, assign } = await setUp();
    await expect(useAuthStore.getState().switchStore(9)).rejects.toMatchObject({ response: { status: 404 } });
    expect(localStorage.getItem('pos_token')).toBe('jwt-cafe');
    expect(api.storeOfTab()).toBe(7);
    expect(useAuthStore.getState().auth?.store.id).toBe(7);
    expect(assign).not.toHaveBeenCalled();
  });
});
