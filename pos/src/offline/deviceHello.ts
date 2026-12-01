// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// A till says which program it runs — to its OWN server, never further
// (`POST /api/pos/devices/hello`, the registry of tills). A module release
// names the `@pos/platform` version it needs, and a till below it does not
// load the module at all: the section is just not there. With this the
// operator sees that before the shop calls.
//
// Said after a sign-in, when the build changes and every six hours; the
// desktop and the tablet only — the web cabinet is always the build the
// server hands out. The key goes in the BODY: the `X-POS-Device-ID` header
// means «a till that can hold the ПРРО register», which a tablet is not.
// Host code (it reaches the api singleton). Never throws, never waits for
// anything a sale needs.

import { api } from '../services/api';
import { PLATFORM_VERSION, POS_API_CLIENT_VERSION, POS_APP_VERSION } from '../platform/version';
import { helloDue, helloFingerprint, osFamily, parseHelloMark, type HelloMark } from '../lib/deviceInfo';
import { getDeviceId } from './db';
import { isOfflinePosEnabled } from './enabled';

const MARK_KEY = 'pos_device_hello';
/** After a hello that did not go through (no network, a server older than the registry). */
const RETRY_MS = 15 * 60_000;
const TICK_MS = 60_000;

let busy = false;
let failedAt = 0;

function readMark(): HelloMark | null {
  try {
    return parseHelloMark(localStorage.getItem(MARK_KEY));
  } catch {
    return null;
  }
}

function writeMark(mark: HelloMark): void {
  try {
    localStorage.setItem(MARK_KEY, JSON.stringify(mark));
  } catch {
    // A blocked storage only means the next start says hello again.
  }
}

/** One pass: says hello if it is due and can be said. Resolves to whether it was said. */
export async function sayDeviceHello(now: number = Date.now()): Promise<boolean> {
  if (busy || !navigator.onLine || !api.hasLiveJwt()) return false;
  if (failedAt && now >= failedAt && now - failedAt < RETRY_MS) return false;
  const auth = api.loadAuth();
  if (!auth) return false;
  const fp = helloFingerprint(auth.store.id, auth.staff.id, POS_APP_VERSION, PLATFORM_VERSION);
  const desktop = isOfflinePosEnabled();
  if (!helloDue(readMark(), fp, now)) return false;
  busy = true;
  try {
    await api.posRequest('post', '/devices/hello', {
      device_key: await getDeviceId(),
      shell: desktop ? 'cashier' : 'tablet',
      app_version: POS_APP_VERSION,
      platform_version: PLATFORM_VERSION,
      api_version: POS_API_CLIENT_VERSION,
      os: osFamily(navigator.platform ?? '', navigator.maxTouchPoints, desktop),
    });
    failedAt = 0;
    writeMark({ fp, at: now });
    return true;
  } catch {
    failedAt = now;
    return false;
  } finally {
    busy = false;
  }
}

let started = false;

/** Started with the offline runtime — the desktop's and the tablet's. */
export function startDeviceHello(): void {
  if (started) return;
  started = true;
  const pass = () => void sayDeviceHello();
  window.addEventListener('online', pass);
  window.setInterval(pass, TICK_MS);
  pass();
}

/** For tests: forget a failed attempt and that the loop was started. */
export function resetDeviceHelloForTests(): void {
  busy = false;
  failedAt = 0;
  started = false;
}
