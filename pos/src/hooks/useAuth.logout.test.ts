// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Signing out signs out, whatever the server answers: `api.logout` drops the
// token either way, so a failed request must not leave the app «signed in»
// with nothing behind it — a support visit's «Завершити» (СА9) greyed out for
// the rest of the half hour was how that showed.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { server } from '../test/msw/server';
import { makeAuthResponse } from '../test/utils';
import { posApiBase } from '../lib/urls';

const url = (path: string) => `${posApiBase()}${path}`;

describe('useAuth — logout', () => {
  afterEach(() => {
    vi.resetModules();
    localStorage.clear();
  });

  for (const [what, answer] of [
    ['the session was already ended elsewhere', () => HttpResponse.json({ error: 'Invalid or expired session' }, { status: 401 })],
    ['the network is down', () => HttpResponse.error()],
  ] as const) {
    it(`leaves the app signed out when ${what}`, async () => {
      server.use(http.post(url('/auth/logout'), answer));
      vi.resetModules();
      const { useAuthStore } = await import('./useAuth');
      const { api } = await import('../services/api');
      const auth = makeAuthResponse({ expires_at: new Date(Date.now() + 60 * 60_000).toISOString() });
      api.saveAuth(auth);
      useAuthStore.setState({ auth, isAuthenticated: true });

      await expect(useAuthStore.getState().logout()).rejects.toBeTruthy();
      expect(useAuthStore.getState().isAuthenticated).toBe(false);
      expect(useAuthStore.getState().auth).toBeNull();
      expect(localStorage.getItem('pos_token')).toBeNull();
    });
  }
});
