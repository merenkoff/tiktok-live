// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// A till says which program it runs (the registry of tills): after a sign-in,
// when the person or the build changes and every six hours — and never when it
// has no session, no network, or has just been refused.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HELLO_EVERY_MS, helloDue, helloFingerprint, osFamily, parseHelloMark } from '../lib/deviceInfo';

vi.mock('./db', () => ({ getDeviceId: vi.fn(async () => 'till-key-0001') }));
let full = true;
vi.mock('./enabled', () => ({ isOfflinePosEnabled: () => full }));
vi.mock('../platform/version', () => ({ PLATFORM_VERSION: 26, POS_API_CLIENT_VERSION: 2, POS_APP_VERSION: '2.11.0' }));
const posRequest = vi.fn(async (..._a: unknown[]) => ({ ok: true }));
let live = true;
let staffId = 5;
vi.mock('../services/api', () => ({
  api: {
    hasLiveJwt: () => live,
    loadAuth: () => ({ store: { id: 3 }, staff: { id: staffId } }),
    posRequest: (...a: unknown[]) => posRequest(...a),
  },
}));

const { sayDeviceHello, resetDeviceHelloForTests } = await import('./deviceHello');

const T0 = Date.parse('2026-12-01T09:00:00Z');

beforeEach(() => {
  localStorage.clear();
  posRequest.mockClear();
  posRequest.mockImplementation(async () => ({ ok: true }));
  resetDeviceHelloForTests();
  live = true;
  full = true;
  staffId = 5;
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  Object.defineProperty(navigator, 'platform', { value: 'Win32', configurable: true });
});

describe('the pure half', () => {
  it('reads the family of the operating system off the short platform word', () => {
    expect(osFamily('Win32')).toBe('windows');
    expect(osFamily('MacIntel')).toBe('macos');
    // An iPad calls itself a Mac; its touch screen tells them apart.
    expect(osFamily('MacIntel', 5)).toBe('ios');
    expect(osFamily('iPhone')).toBe('ios');
    expect(osFamily('Linux x86_64')).toBe('linux');
    expect(osFamily('Linux armv8l', 5)).toBe('android');
    expect(osFamily('Linux aarch64')).toBe('android');
    // A desktop till: there is no desktop build for Android or iOS.
    expect(osFamily('Linux aarch64', 0, true)).toBe('linux');
    expect(osFamily('MacIntel', 5, true)).toBe('macos');
    expect(osFamily('')).toBe('other');
  });

  it('a hello is due when never said, when anything it said changed, and after six hours', () => {
    const fp = helloFingerprint(3, 5, '2.11.0', 26);
    expect(helloDue(null, fp, T0)).toBe(true);
    expect(helloDue({ fp, at: T0 }, fp, T0 + 60_000)).toBe(false);
    expect(helloDue({ fp, at: T0 }, fp, T0 + HELLO_EVERY_MS)).toBe(true);
    expect(helloDue({ fp, at: T0 }, helloFingerprint(3, 6, '2.11.0', 26), T0 + 1)).toBe(true);
    expect(helloDue({ fp, at: T0 }, helloFingerprint(3, 5, '2.11.1', 26), T0 + 1)).toBe(true);
    // A tablet that reloaded onto a newer web build: same program, a new platform — said at once.
    expect(helloDue({ fp, at: T0 }, helloFingerprint(3, 5, '2.11.0', 27), T0 + 1)).toBe(true);
    // A clock set back does not silence the till.
    expect(helloDue({ fp, at: T0 }, fp, T0 - 1)).toBe(true);
  });

  it('reads back only a mark it wrote', () => {
    expect(parseHelloMark(JSON.stringify({ fp: 'a', at: 1 }))).toEqual({ fp: 'a', at: 1 });
    for (const junk of [null, '', 'not json', '{}', '{"fp":1,"at":"x"}', 'null']) expect(parseHelloMark(junk)).toBeNull();
  });
});

describe('the till says hello', () => {
  it('says what it runs, with its key in the body, and then keeps quiet', async () => {
    expect(await sayDeviceHello(T0)).toBe(true);
    expect(posRequest).toHaveBeenCalledWith('post', '/devices/hello', {
      device_key: 'till-key-0001',
      shell: 'cashier',
      app_version: '2.11.0',
      platform_version: 26,
      api_version: 2,
      os: 'windows',
    });
    expect(await sayDeviceHello(T0 + 60_000)).toBe(false);
    expect(await sayDeviceHello(T0 + HELLO_EVERY_MS)).toBe(true);
    expect(posRequest).toHaveBeenCalledTimes(2);
  });

  it('the tablet is a tablet; another person on the same till is said at once', async () => {
    full = false;
    Object.defineProperty(navigator, 'platform', { value: 'Linux armv8l', configurable: true });
    await sayDeviceHello(T0);
    expect(posRequest.mock.calls[0][2]).toMatchObject({ shell: 'tablet', os: 'android' });
    staffId = 6;
    expect(await sayDeviceHello(T0 + 1000)).toBe(true);
  });

  it('a desktop till on an ARM board is Linux, not Android', async () => {
    Object.defineProperty(navigator, 'platform', { value: 'Linux aarch64', configurable: true });
    await sayDeviceHello(T0);
    expect(posRequest.mock.calls[0][2]).toMatchObject({ shell: 'cashier', os: 'linux' });
  });

  it('says nothing without a session or a network', async () => {
    live = false;
    expect(await sayDeviceHello(T0)).toBe(false);
    live = true;
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    expect(await sayDeviceHello(T0)).toBe(false);
    expect(posRequest).not.toHaveBeenCalled();
  });

  it('a server that does not know the registry is asked again later, not every minute', async () => {
    posRequest.mockRejectedValueOnce(Object.assign(new Error('Not Found'), { response: { status: 404 } }));
    expect(await sayDeviceHello(T0)).toBe(false);
    expect(await sayDeviceHello(T0 + 60_000)).toBe(false);
    expect(posRequest).toHaveBeenCalledTimes(1);
    // A quarter of an hour on it tries again — and this time is heard.
    expect(await sayDeviceHello(T0 + 15 * 60_000)).toBe(true);
    expect(posRequest).toHaveBeenCalledTimes(2);
  });
});
