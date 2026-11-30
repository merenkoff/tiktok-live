// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// A support visit's tab keeps its login to itself (TechDocs/POS_SUPER_ADMIN_V2.md,
// СА9): the device may hold the operator's own login, and that must be there,
// untouched, when the visit is over.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AuthResponse } from '../types';
import { api } from './api';
import { storeAttribution } from '../lib/attribution';

const OWN = {
  token: 'own-token',
  expires_at: '2099-01-01T00:00:00Z',
  staff: { id: 9, display_name: 'Оператор', role: 'owner' },
  store: { id: 1, name: 'Свій магазин', slug: 'own', attribution: false, module_remotes: { own: 'https://cdn.example/own.js' } },
} as unknown as AuthResponse;

const VISIT = {
  token: 'visit-token',
  expires_at: '2099-01-01T00:00:00Z',
  support: { expires_at: '2099-01-01T00:00:00Z' },
  staff: { id: 1, display_name: 'Підтримка The Live Shop', role: 'owner' },
  store: { id: 3, name: 'Шабля', slug: 'shablya', attribution: true, module_remotes: { tables: 'https://cdn.example/t.js' } },
} as unknown as AuthResponse;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  api.saveAuth(OWN);
});

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe('the login of a support tab', () => {
  it('is read from the tab and written to the tab; the device’s own login is not touched', () => {
    expect(api.loadAuth()?.token).toBe('own-token');
    const device = { ...localStorage };

    // What `openSupportTab` leaves in the new tab's storage.
    sessionStorage.setItem('pos_support_tab', '1');
    sessionStorage.setItem('pos_token', VISIT.token);
    sessionStorage.setItem('pos_auth', JSON.stringify(VISIT));

    expect(api.loadAuth()?.store.name).toBe('Шабля');
    expect(api.hasLiveJwt()).toBe(true);
    // What prints reads the visited store's flag, not the device's.
    expect(storeAttribution()).toBe(true);

    // /me answers, the app saves: into the tab.
    api.saveAuth({ ...VISIT, token: 'visit-token-2' });
    expect(sessionStorage.getItem('pos_token')).toBe('visit-token-2');
    expect(JSON.parse(sessionStorage.getItem('pos_module_remotes') ?? '{}')).toEqual({ storeId: 3, map: VISIT.store.module_remotes });
    expect({ ...localStorage }).toEqual(device);

    // The visit ends: the tab is empty and still a support tab; the device still holds the operator's own login.
    api.clearAuth();
    expect(api.loadAuth()).toBeNull();
    expect(sessionStorage.getItem('pos_support_tab')).toBe('1');
    expect({ ...localStorage }).toEqual(device);

    sessionStorage.clear();
    expect(api.loadAuth()?.token).toBe('own-token');
    expect(storeAttribution()).toBe(false);
  });
});
