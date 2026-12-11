// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The store a tab started with (`X-POS-Store`, TechDocs/POS_STORE_GROUPS.md
// СК2): said by the web, the tablet and — since СК8 — the desktop till, whose
// queue replay names each row's own store instead; changed only by this tab's
// own sign-in or switch; a 409 `store_switched` fires the event the banner
// listens for. A sign-in whose answer the till refuses is never kept, and its
// session is closed on the server (СК8).

import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { enableOfflinePos } from '../offline/enabled';
import { posApiBase } from '../lib/urls';
import { STORE_SWITCHED_EVENT } from '../lib/storeSwitched';
import { server } from '../test/msw/server';
import { makeAuthResponse } from '../test/utils';
import { api } from './api';

function captureStoreHeader() {
  const seen: Array<string | null> = [];
  server.use(
    http.get(`${posApiBase()}/me`, ({ request }) => {
      seen.push(request.headers.get('X-POS-Store'));
      return HttpResponse.json(makeAuthResponse({ store: { id: 7 } }));
    })
  );
  return seen;
}

describe('X-POS-Store', () => {
  it('says the store this tab signed in to', async () => {
    api.saveAuth(makeAuthResponse({ token: 'jwt-a', store: { id: 7 } }));
    const seen = captureStoreHeader();
    await api.me();
    expect(seen).toEqual(['7']);
    expect(api.storeOfTab()).toBe(7);
  });

  it('keeps the store it started with when ANOTHER tab rewrites the shared login', async () => {
    api.saveAuth(makeAuthResponse({ token: 'jwt-a', store: { id: 7 } }));
    // Another tab switched: the shared keys now name store 9, this tab was never told.
    localStorage.setItem('pos_auth', JSON.stringify(makeAuthResponse({ token: 'jwt-b', store: { id: 9 } })));
    localStorage.setItem('pos_token', 'jwt-b');
    const seen: Array<{ store: string | null; auth: string | null }> = [];
    server.use(
      http.get(`${posApiBase()}/me`, ({ request }) => {
        seen.push({ store: request.headers.get('X-POS-Store'), auth: request.headers.get('Authorization') });
        return HttpResponse.json({ error: 'Цю вкладку відкрито для іншого магазину — оновіть сторінку.', code: 'store_switched' }, { status: 409 });
      })
    );
    await expect(api.me()).rejects.toMatchObject({ response: { status: 409 } });
    expect(seen).toEqual([{ store: '7', auth: 'Bearer jwt-b' }]);
    // The refused answer was not saved over the shared login.
    expect(JSON.parse(localStorage.getItem('pos_auth')!).store.id).toBe(9);
    expect(api.storeOfTab()).toBe(7);
  });

  it('follows this tab’s own switch', async () => {
    api.saveAuth(makeAuthResponse({ token: 'jwt-a', store: { id: 7 } }));
    server.use(
      http.post(`${posApiBase()}/auth/switch`, async ({ request }) => {
        expect(await request.json()).toEqual({ store_id: 9 });
        expect(request.headers.get('X-POS-Store')).toBe('7');
        return HttpResponse.json(makeAuthResponse({ token: 'jwt-b', store: { id: 9, slug: 'kitchen' } }));
      })
    );
    const auth = await api.switchStore(9);
    expect(auth.store.id).toBe(9);
    expect(api.storeOfTab()).toBe(9);
    expect(localStorage.getItem('pos_token')).toBe('jwt-b');
  });

  it('is not sent without a server token', async () => {
    api.saveAuth(makeAuthResponse({ token: 'offline:abc', offlineSession: true, store: { id: 7 } }));
    const seen = captureStoreHeader();
    await api.me();
    expect(seen).toEqual([null]);
  });

  it('fires the event on 409 store_switched, and only on that', async () => {
    api.saveAuth(makeAuthResponse({ token: 'jwt-a', store: { id: 7 } }));
    const fired = vi.fn();
    window.addEventListener(STORE_SWITCHED_EVENT, fired);
    try {
      server.use(
        http.get(`${posApiBase()}/me`, () => HttpResponse.json({ error: 'x', code: 'store_switched' }, { status: 409 }))
      );
      await expect(api.me()).rejects.toBeTruthy();
      expect(fired).toHaveBeenCalledTimes(1);

      server.use(
        http.get(`${posApiBase()}/me`, () => HttpResponse.json({ error: 'зайнято', code: 'other' }, { status: 409 }))
      );
      await expect(api.me()).rejects.toBeTruthy();
      expect(fired).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(STORE_SWITCHED_EVENT, fired);
    }
  });

  it('names the store a request was made for, when it says one (the desktop’s queue)', async () => {
    api.saveAuth(makeAuthResponse({ token: 'jwt-a', store: { id: 7 } }));
    const seen: Array<string | null> = [];
    server.use(
      http.post(`${posApiBase()}/customers`, ({ request }) => {
        seen.push(request.headers.get('X-POS-Store'));
        return HttpResponse.json({ id: 1, name: 'Іра', phone: '380' });
      })
    );
    await api.createCustomer({ name: 'Іра', phone: '380' }, { store: 9 });
    await api.createCustomer({ name: 'Іра', phone: '380' });
    expect(seen).toEqual(['9', '7']);
  });

  it('keeps nothing of a sign-in the till refuses, and closes its session on the server', async () => {
    api.saveAuth(makeAuthResponse({ token: 'jwt-a', store: { id: 7 } }));
    const closed: Array<string | null> = [];
    server.use(
      http.post(`${posApiBase()}/auth/staff/pin`, () =>
        HttpResponse.json(makeAuthResponse({ token: 'jwt-kitchen', store: { id: 9, slug: 'kitchen' } }))
      ),
      http.post(`${posApiBase()}/auth/logout`, ({ request }) => {
        closed.push(request.headers.get('Authorization'));
        return HttpResponse.json({ ok: true });
      })
    );
    const refuse = vi.fn(async () => {
      throw new Error('черга іншого магазину');
    });

    await expect(api.loginPin('kitchen', '1234', refuse)).rejects.toThrow('черга іншого магазину');

    expect(refuse).toHaveBeenCalledWith(expect.objectContaining({ token: 'jwt-kitchen' }));
    expect(closed).toEqual(['Bearer jwt-kitchen']);
    expect(localStorage.getItem('pos_token')).toBe('jwt-a');
    expect(api.storeOfTab()).toBe(7);
  });

  // Last: the shell's mode cannot be switched back within the file.
  it('is sent by the desktop till too (СК8)', async () => {
    enableOfflinePos();
    api.saveAuth(makeAuthResponse({ token: 'jwt-a', store: { id: 7 } }));
    const seen = captureStoreHeader();
    await api.me();
    expect(seen).toEqual(['7']);
  });
});
