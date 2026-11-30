// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// What a till says about itself to its own server (the registry of tills,
// `offline/deviceHello.ts`): the pure half — the family of the operating
// system and when a hello is due. No network, no storage.

export type DeviceOs = 'windows' | 'macos' | 'linux' | 'android' | 'ios' | 'other';

/**
 * The family of the operating system, and nothing finer: the registry wants
 * «a Windows till» and «an iPad», not a fingerprint — so it is read off the
 * browser's short platform word («Win32», «MacIntel», «Linux armv8l»), never
 * the long browser string. An iPad says it is a Mac; its touch screen is what
 * tells them apart. A phone or tablet on Android says «Linux» with an ARM
 * processor.
 */
export function osFamily(platform: string, maxTouchPoints = 0): DeviceOs {
  const p = platform.toLowerCase();
  if (/android/.test(p)) return 'android';
  if (/iphone|ipad|ipod/.test(p)) return 'ios';
  if (/^mac/.test(p)) return maxTouchPoints > 1 ? 'ios' : 'macos';
  if (/^win/.test(p)) return 'windows';
  if (/linux/.test(p)) return /arm|aarch64/.test(p) ? 'android' : 'linux';
  return 'other';
}

export interface HelloMark {
  /** Who was signed in, at which shop, on which build — what the last hello said. */
  fp: string;
  at: number;
}

/** A till says its versions again this often even when nothing changed: «seen today». */
export const HELLO_EVERY_MS = 6 * 60 * 60_000;

export function helloFingerprint(storeId: number, staffId: number, appVersion: string): string {
  return `${storeId}:${staffId}:${appVersion}`;
}

/** Due when never said, when the shop, the person or the build changed, or after six hours. */
export function helloDue(last: HelloMark | null, fp: string, now: number): boolean {
  if (!last || last.fp !== fp) return true;
  // A clock set back must not silence the till for good.
  return now - last.at >= HELLO_EVERY_MS || now < last.at;
}

export function parseHelloMark(raw: string | null): HelloMark | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<HelloMark> | null;
    return value && typeof value.fp === 'string' && typeof value.at === 'number' ? { fp: value.fp, at: value.at } : null;
  } catch {
    return null;
  }
}
