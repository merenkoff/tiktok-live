// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Invariants of «Усі магазини», which arrives over the wire and so is invisible
// to the registry tests.

import { afterEach, describe, expect, it } from 'vitest';
import { act } from '@testing-library/react';
import { useAuthStore } from '@pos/platform';
import { CORE_MODULE_IDS, DEFAULT_ENABLED_MODULE_IDS } from '@host/modules/constants';
import { MODULES } from '@host/modules/registry';
import { NAV_ICONS } from '@host/platform/icons';
import { makeAuthResponse } from '@host/test/utils';
import { storeGroupModule } from './manifest';

const store = (id: number, vertical: string) => ({ id, name: `S${id}`, slug: `s${id}`, vertical });

function signIn(stores: Array<{ id: number; name: string; slug: string; vertical: string }> | null) {
  const auth = makeAuthResponse({ store_group: stores ? { id: 3, name: 'Група', stores } : null });
  act(() => useAuthStore.setState({ auth, isAuthenticated: true }));
}

afterEach(() => {
  act(() => useAuthStore.setState({ auth: null, isAuthenticated: false }));
});

describe('store-group manifest', () => {
  it('is its own online-only module, for the owner on the web only', () => {
    expect(storeGroupModule.id).toBe('store-group');
    expect(MODULES.some((m) => m.id === storeGroupModule.id)).toBe(false);
    expect([...CORE_MODULE_IDS, ...DEFAULT_ENABLED_MODULE_IDS]).not.toContain(storeGroupModule.id);
    expect(storeGroupModule.alwaysEnabled).toBe(true);
    expect(storeGroupModule.shells).toEqual(['web']);
    expect(storeGroupModule.ownerOnly).toBe(true);
  });

  it('owns the page in the cabinet and a panel on «Сьогодні», and nothing on a till', () => {
    expect(storeGroupModule.routes.map((r) => [r.path, r.mount ?? 'root', r.roles])).toEqual([
      ['stores', 'admin', ['owner']],
      ['stores/menu', 'admin', ['owner']],
      ['stores/people', 'admin', ['owner']],
      ['stores/transfers', 'admin', ['owner']],
    ]);
    expect(storeGroupModule.analytics?.Panels).toBeDefined();
    expect(storeGroupModule.till).toBeUndefined();
    expect(storeGroupModule.offline).toBeUndefined();
    for (const item of storeGroupModule.nav) {
      expect(item.location).toBe('admin-sidebar');
      expect(['/admin/stores', '/admin/stores/menu', '/admin/stores/people', '/admin/stores/transfers']).toContain(item.to);
      expect(Object.keys(NAV_ICONS)).toContain(item.icon);
    }
  });

  it('draws one menu row in the group’s words (Д6), and none with nothing to sum', () => {
    const shown = () =>
      storeGroupModule.nav
        .filter((item) => item.to === '/admin/stores' && item.visible?.({ shell: 'web', role: 'owner' }))
        .map((i) => i.label);
    signIn([store(1, 'cafe'), store(2, 'cafe')]);
    expect(shown()).toEqual(['Усі заклади']);
    signIn([store(1, 'cafe'), store(2, 'grocery')]);
    expect(shown()).toEqual(['Усі магазини']);
    signIn([store(1, 'cafe')]);
    expect(shown()).toEqual([]);
    signIn(null);
    expect(shown()).toEqual([]);
  });

  it('draws «Працівники всіх …» in the group’s words, and not for a store alone (СК5)', () => {
    const peopleRows = () =>
      storeGroupModule.nav
        .filter((item) => item.to === '/admin/stores/people' && item.visible?.({ shell: 'web', role: 'owner' }))
        .map((i) => [i.label, i.group, i.icon]);
    signIn([store(1, 'cafe'), store(2, 'cafe')]);
    expect(peopleRows()).toEqual([['Працівники всіх закладів', 'system', 'Users']]);
    signIn([store(1, 'cafe'), store(2, 'clothing')]);
    expect(peopleRows()).toEqual([['Працівники всіх магазинів', 'system', 'Users']]);
    signIn([store(1, 'cafe')]);
    expect(peopleRows()).toEqual([]);
    signIn(null);
    expect(peopleRows()).toEqual([]);
  });

  it('offers the menu of another store only where one of the same type of business is in the group (Д20)', () => {
    const copyRows = () =>
      storeGroupModule.nav
        .filter((item) => item.to === '/admin/stores/menu' && item.visible?.({ shell: 'web', role: 'owner' }))
        .map((i) => i.label);
    const signInHere = (vertical: string, stores: Array<{ id: number; name: string; slug: string; vertical: string }>) => {
      const auth = makeAuthResponse({
        store: { id: 1, vertical: { id: vertical } as never },
        store_group: { id: 3, name: 'Група', stores },
      });
      act(() => useAuthStore.setState({ auth, isAuthenticated: true }));
    };
    signInHere('cafe', [store(1, 'cafe'), store(2, 'cafe')]);
    expect(copyRows()).toEqual(['Меню з іншого закладу']);
    signInHere('clothing', [store(1, 'clothing'), store(2, 'clothing'), store(3, 'cafe')]);
    expect(copyRows()).toEqual(['Меню з іншого магазину']);
    signInHere('clothing', [store(1, 'clothing'), store(3, 'cafe')]);
    expect(copyRows()).toEqual([]);
  });

  it('draws «Переміщення» beside «Склад» whenever there is another store, of any type (СК6)', () => {
    const rows = () =>
      storeGroupModule.nav
        .filter((item) => item.to === '/admin/stores/transfers' && item.visible?.({ shell: 'web', role: 'owner' }))
        .map((i) => [i.label, i.group, i.icon, i.order]);
    signIn([store(1, 'cafe'), store(2, 'cafe')]);
    expect(rows()).toEqual([['Переміщення', 'catalog', 'Repeat', 31]]);
    signIn([store(1, 'cafe'), store(2, 'clothing')]);
    expect(rows()).toEqual([['Переміщення', 'catalog', 'Repeat', 31]]);
    signIn([store(1, 'cafe')]);
    expect(rows()).toEqual([]);
    signIn(null);
    expect(rows()).toEqual([]);
  });
});
