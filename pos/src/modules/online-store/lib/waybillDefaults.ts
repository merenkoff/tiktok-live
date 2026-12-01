// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// What the «Створити ТТН» sheet remembers on THIS device between parcels:
// the usual weight, sizes, what is inside, who pays and the kind of payment on
// delivery. A per-device convenience (browser storage may be empty or blocked),
// never the store's setting — the next parcel just starts from the defaults.

import type { WaybillRequest } from './types';

const KEY = 'online-store:waybill';

export interface WaybillDefaults {
  weight_kg: string;
  length: string;
  width: string;
  height: string;
  description: string;
  payer: WaybillRequest['payer'];
  /** The kind of payment on delivery a `cod_np` order gets. */
  cod_kind: 'money_transfer' | 'payment_control';
}

export const FALLBACK: WaybillDefaults = {
  weight_kg: '0.5',
  length: '',
  width: '',
  height: '',
  description: 'Одяг',
  payer: 'recipient',
  cod_kind: 'money_transfer',
};

export function readWaybillDefaults(): WaybillDefaults {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return FALLBACK;
    const saved = JSON.parse(raw) as Partial<WaybillDefaults>;
    return {
      weight_kg: typeof saved.weight_kg === 'string' && saved.weight_kg ? saved.weight_kg : FALLBACK.weight_kg,
      length: typeof saved.length === 'string' ? saved.length : '',
      width: typeof saved.width === 'string' ? saved.width : '',
      height: typeof saved.height === 'string' ? saved.height : '',
      description: typeof saved.description === 'string' && saved.description ? saved.description : FALLBACK.description,
      payer: saved.payer === 'sender' ? 'sender' : 'recipient',
      cod_kind: saved.cod_kind === 'payment_control' ? 'payment_control' : 'money_transfer',
    };
  } catch {
    return FALLBACK;
  }
}

export function writeWaybillDefaults(next: WaybillDefaults): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage blocked: the next sheet starts from the defaults.
  }
}

/**
 * The three sides as the server takes them, or null when none is typed, or a
 * sentence when only some are.
 */
export function sizeOf(d: Pick<WaybillDefaults, 'length' | 'width' | 'height'>): WaybillRequest['size_cm'] | string {
  const sides = [d.length, d.width, d.height].map((v) => v.trim());
  if (sides.every((v) => v === '')) return null;
  const nums = sides.map((v) => Number(v));
  if (nums.some((n) => !Number.isInteger(n) || n < 1)) return 'Розміри — три цілі числа в сантиметрах, або залиште всі три порожніми.';
  return { length: nums[0], width: nums[1], height: nums[2] };
}
