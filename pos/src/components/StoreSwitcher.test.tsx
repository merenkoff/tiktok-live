// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The store's name at the top of the cabinet — and the switcher for the owner
// of a store group (СК2): «Мої заклади» / «Мої магазини», the current store
// ticked, a tap switching, the server's refusal said under the list.

import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PosShellContext, useAuthStore } from '@pos/platform';
import type { AuthResponse, StoreGroupInfo } from '../types';
import { makeAuthResponse } from '../test/utils';
import { remoteModules } from '../modules/registry';
import { StoreSwitcher } from './StoreSwitcher';

const cafeGroup: StoreGroupInfo = {
  id: 3,
  name: 'Пульчинелла',
  stores: [
    { id: 7, name: 'Кафе в парку', slug: 'cafe', vertical: 'cafe' },
    { id: 9, name: 'Кухня', slug: 'kitchen', vertical: 'cafe' },
  ],
};

function signIn(overrides: Partial<AuthResponse> & { role?: 'owner' | 'seller' } = {}) {
  const { role = 'owner', ...rest } = overrides;
  const auth = makeAuthResponse({
    store_group: cafeGroup,
    ...rest,
    staff: { role },
    store: { id: 7, name: 'Кафе в парку', slug: 'cafe' },
  });
  act(() => useAuthStore.setState({ auth, isAuthenticated: true }));
  return auth;
}

afterEach(() => {
  act(() => useAuthStore.setState({ auth: null, isAuthenticated: false }));
});

describe('StoreSwitcher', () => {
  it('is the plain name for anyone with nowhere to switch', () => {
    for (const state of [
      { store_group: null },
      { store_group: { ...cafeGroup, stores: cafeGroup.stores.slice(0, 1) } },
      { role: 'seller' as const },
      { support: { expires_at: '2099-01-01T00:00:00Z' } },
    ]) {
      signIn(state);
      const { unmount } = render(<StoreSwitcher />);
      expect(screen.getByRole('heading', { name: 'Кафе в парку' })).toBeInTheDocument();
      expect(screen.queryByTestId('store-switcher')).not.toBeInTheDocument();
      unmount();
    }
  });

  it('is never a switcher on the desktop till or the tablet', () => {
    signIn();
    for (const shell of ['cashier', 'tablet'] as const) {
      const { unmount } = render(
        <PosShellContext.Provider value={shell}>
          <StoreSwitcher />
        </PosShellContext.Provider>
      );
      expect(screen.queryByTestId('store-switcher')).not.toBeInTheDocument();
      unmount();
    }
  });

  it('lists «Мої заклади» with the current store ticked, and switches on a tap', async () => {
    signIn();
    const switchStore = vi.fn(() => new Promise<void>(() => undefined));
    act(() => useAuthStore.setState({ switchStore }));
    render(<StoreSwitcher />);
    fireEvent.click(screen.getByTestId('store-switcher'));
    const list = screen.getByRole('listbox', { name: 'Мої заклади' });
    expect(list).toBeInTheDocument();
    expect(screen.getByText('Пульчинелла')).toBeInTheDocument();
    expect(screen.getByTestId('store-switcher-7')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('store-switcher-9')).toHaveAttribute('aria-selected', 'false');

    // The current store only closes the list.
    fireEvent.click(screen.getByTestId('store-switcher-7'));
    expect(switchStore).not.toHaveBeenCalled();
    expect(screen.queryByTestId('store-switcher-menu')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('store-switcher'));
    await act(async () => fireEvent.click(screen.getByTestId('store-switcher-9')));
    expect(switchStore).toHaveBeenCalledWith(9);
    expect(screen.getByRole('status')).toHaveTextContent('Переходимо в «Кухня»…');
    expect(screen.getByTestId('store-switcher-9')).toBeDisabled();
  });

  it('calls a group with a shop in it «Мої магазини»', () => {
    signIn({ store_group: { ...cafeGroup, stores: [cafeGroup.stores[0], { ...cafeGroup.stores[1], vertical: 'grocery' }] } });
    render(<StoreSwitcher />);
    fireEvent.click(screen.getByTestId('store-switcher'));
    expect(screen.getByRole('listbox', { name: 'Мої магазини' })).toBeInTheDocument();
  });

  it('says the server’s refusal under the list and lets the owner try again', async () => {
    signIn();
    const switchStore = vi.fn(() => Promise.reject({ response: { status: 404, data: { error: 'Магазин не знайдено' } } }));
    act(() => useAuthStore.setState({ switchStore }));
    render(<StoreSwitcher />);
    fireEvent.click(screen.getByTestId('store-switcher'));
    await act(async () => fireEvent.click(screen.getByTestId('store-switcher-9')));
    expect(screen.getByRole('alert')).toHaveTextContent('Магазин не знайдено');
    expect(screen.getByTestId('store-switcher-9')).not.toBeDisabled();
  });

  it('ends the list with the group’s day only where its module loaded this boot (СК3)', () => {
    signIn();
    const { unmount } = render(<StoreSwitcher />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByTestId('store-switcher'));
    expect(screen.queryByTestId('store-switcher-all')).not.toBeInTheDocument();
    unmount();

    // A placeholder of a module still downloading is not it either.
    remoteModules.push({ id: 'store-group', title: 'Усі магазини', routes: [], nav: [], pending: true, alwaysEnabled: true });
    const pending = render(<StoreSwitcher />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByTestId('store-switcher'));
    expect(screen.queryByTestId('store-switcher-all')).not.toBeInTheDocument();
    pending.unmount();
    remoteModules.length = 0;

    remoteModules.push({ id: 'store-group', title: 'Усі магазини', routes: [], nav: [], alwaysEnabled: true });
    render(<StoreSwitcher />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByTestId('store-switcher'));
    const link = screen.getByTestId('store-switcher-all');
    expect(link).toHaveTextContent('Усі заклади');
    expect(link).toHaveAttribute('href', '/admin/stores');
    fireEvent.click(link);
    expect(screen.queryByTestId('store-switcher-menu')).not.toBeInTheDocument();
    remoteModules.length = 0;
  });

  it('closes on Escape', () => {
    signIn();
    render(<StoreSwitcher />);
    fireEvent.click(screen.getByTestId('store-switcher'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('store-switcher-menu')).not.toBeInTheDocument();
  });
});
