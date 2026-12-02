// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Another tab moved the device's login to another store (СК2): this tab says
// so and offers only «Оновити» — a rewrite of the SAME store (another tab's
// /me), a sign-out and a support visit's tab are not that.

import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, useAuthStore } from '@pos/platform';
import { makeAuthResponse } from '../test/utils';
import { STORE_SWITCHED_EVENT } from '../lib/storeSwitched';
import { StoreSwitchedBanner } from './StoreSwitchedBanner';

function signIn() {
  const auth = makeAuthResponse({ token: 'jwt-cafe', store: { id: 7, name: 'Кафе в парку' } });
  api.saveAuth(auth);
  act(() => useAuthStore.setState({ auth, isAuthenticated: true }));
}

/** What the browser tells this tab when ANOTHER tab writes the login key. */
function otherTabWrites(value: unknown) {
  const newValue = value === null ? null : JSON.stringify(value);
  act(() => {
    window.dispatchEvent(new StorageEvent('storage', { key: 'pos_auth', newValue, storageArea: localStorage }));
  });
}

afterEach(() => {
  act(() => useAuthStore.setState({ auth: null, isAuthenticated: false }));
  sessionStorage.clear();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('StoreSwitchedBanner', () => {
  it('says so when another tab switched to another store, and only offers to reload', () => {
    signIn();
    render(<StoreSwitchedBanner />);
    expect(screen.queryByTestId('store-switched-banner')).not.toBeInTheDocument();

    otherTabWrites(makeAuthResponse({ store: { id: 9, name: 'Кухня' } }));
    const banner = screen.getByRole('alert');
    expect(banner).toHaveTextContent('Ця вкладка — «Кафе в парку». В іншій вкладці ви перейшли в «Кухня».');
    expect(banner.querySelectorAll('button')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Оновити' })).toBeInTheDocument();
  });

  it('ignores another tab rewriting the same store, a sign-out and another key', () => {
    signIn();
    render(<StoreSwitchedBanner />);
    otherTabWrites(makeAuthResponse({ store: { id: 7, name: 'Кафе в парку' } }));
    otherTabWrites(null);
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'pos_token', newValue: 'x', storageArea: localStorage }));
    });
    expect(screen.queryByTestId('store-switched-banner')).not.toBeInTheDocument();
  });

  it('shows on the server’s refusal too, naming the store the device is in now', () => {
    signIn();
    render(<StoreSwitchedBanner />);
    localStorage.setItem('pos_auth', JSON.stringify(makeAuthResponse({ store: { id: 9, name: 'Кухня' } })));
    act(() => {
      window.dispatchEvent(new Event(STORE_SWITCHED_EVENT));
    });
    expect(screen.getByRole('alert')).toHaveTextContent('перейшли в «Кухня»');
  });

  it('reloads a cabinet page into the same section', () => {
    signIn();
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, pathname: '/admin/products/42', assign, reload: vi.fn() });
    render(<StoreSwitchedBanner />);
    otherTabWrites(makeAuthResponse({ store: { id: 9, name: 'Кухня' } }));
    fireEvent.click(screen.getByRole('button', { name: 'Оновити' }));
    expect(assign).toHaveBeenCalledWith('/admin/products');
  });

  it('leaves a support visit’s tab alone: it keeps its own login', () => {
    sessionStorage.setItem('pos_support_tab', '1');
    signIn();
    render(<StoreSwitchedBanner />);
    otherTabWrites(makeAuthResponse({ store: { id: 9, name: 'Кухня' } }));
    expect(screen.queryByTestId('store-switched-banner')).not.toBeInTheDocument();
  });
});
