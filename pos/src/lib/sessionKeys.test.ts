// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Where a tab keeps its login (TechDocs/POS_SUPER_ADMIN_V2.md, СА9).

import { afterEach, describe, expect, it, vi } from 'vitest';
import { isSupportTab, openSupportTab, sessionKeyStore } from './sessionKeys';

const AUTH = { token: 'support-token', store: { id: 7, module_remotes: { tables: 'https://cdn.example/t.js' } } };

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

describe('sessionKeyStore', () => {
  it('is the device’s storage for a store’s own people and the tab’s own for a support visit', () => {
    expect(isSupportTab()).toBe(false);
    expect(sessionKeyStore()).toBe(localStorage);
    sessionStorage.setItem('pos_support_tab', '1');
    expect(isSupportTab()).toBe(true);
    expect(sessionKeyStore()).toBe(sessionStorage);
  });
});

describe('openSupportTab', () => {
  it('hands the session to the new tab through its own storage for the length of one call, and takes it back', () => {
    sessionStorage.setItem('pos_super_token', 'operator');
    localStorage.setItem('pos_token', 'the-operators-own-login');
    let seen: Record<string, string | null> = {};
    const open = vi.fn(() => {
      // What the new tab's copy of the storage holds at the moment it is made.
      seen = Object.fromEntries(
        ['pos_support_tab', 'pos_token', 'pos_auth', 'pos_module_remotes', 'pos_super_token'].map((k) => [k, sessionStorage.getItem(k)])
      );
      return opened;
    });
    const opened = { opener: 'the super admin tab' } as unknown as Window;

    expect(openSupportTab(AUTH, '/admin', open as unknown as typeof window.open)).toBe(true);
    // The cabinet cannot reach back into this tab — and its super token.
    expect(opened.opener).toBeNull();
    // No `noopener`: it would stop the storage from being copied.
    expect(open).toHaveBeenCalledWith('/admin', '_blank');
    expect(seen).toEqual({
      pos_support_tab: '1',
      pos_token: 'support-token',
      pos_auth: JSON.stringify(AUTH),
      pos_module_remotes: JSON.stringify({ storeId: 7, map: AUTH.store.module_remotes }),
      // The new tab is a store's cabinet, not a second super admin.
      pos_super_token: null,
    });

    // The opener is exactly what it was: still the super admin, not a support tab, its own login untouched.
    expect(isSupportTab()).toBe(false);
    expect(sessionStorage.getItem('pos_token')).toBeNull();
    expect(sessionStorage.getItem('pos_auth')).toBeNull();
    expect(sessionStorage.getItem('pos_module_remotes')).toBeNull();
    expect(sessionStorage.getItem('pos_super_token')).toBe('operator');
    expect(localStorage.getItem('pos_token')).toBe('the-operators-own-login');
    // Nothing of the session is in the address.
    expect(JSON.stringify(open.mock.calls)).not.toContain('support-token');
  });

  it('leaves a tab that is itself a support visit exactly as it was', () => {
    // The operator opened the super admin inside a visit's tab and starts another visit.
    sessionStorage.setItem('pos_support_tab', '1');
    sessionStorage.setItem('pos_token', 'visit-a');
    sessionStorage.setItem('pos_auth', '{"token":"visit-a"}');
    sessionStorage.setItem('pos_module_remotes', '{"storeId":3}');
    sessionStorage.setItem('pos_super_token', 'operator');
    const other = { token: 'visit-b', store: { id: 9 } };
    let seen: string | null = null;
    openSupportTab(other, '/admin', (() => {
      seen = sessionStorage.getItem('pos_module_remotes');
      return {} as Window;
    }) as unknown as typeof window.open);
    // A visit with no module map hands over none — not the opener's.
    expect(seen).toBeNull();
    expect(isSupportTab()).toBe(true);
    expect(sessionStorage.getItem('pos_token')).toBe('visit-a');
    expect(sessionStorage.getItem('pos_auth')).toBe('{"token":"visit-a"}');
    expect(sessionStorage.getItem('pos_module_remotes')).toBe('{"storeId":3}');
    expect(sessionStorage.getItem('pos_super_token')).toBe('operator');
  });

  it('says so when the browser opened nothing, and still cleans up — also when opening throws', () => {
    expect(openSupportTab(AUTH, '/admin', (() => null) as unknown as typeof window.open)).toBe(false);
    expect(sessionStorage.length).toBe(0);
    expect(() =>
      openSupportTab(AUTH, '/admin', (() => {
        throw new Error('blocked');
      }) as unknown as typeof window.open)
    ).toThrow('blocked');
    expect(sessionStorage.length).toBe(0);
  });
});
