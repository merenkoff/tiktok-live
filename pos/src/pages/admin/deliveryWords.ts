// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Доставка» (track ДС, phase ДС2): the shapes `src/pos/routes/delivery.routes.ts`
// answers and the rules the page reads them by, kept apart from the page so
// they are tested without a screen.

import type { AuthResponse } from '../../types';

/** The modules that ship parcels — the server's `DELIVERY_MODULES`. */
export const DELIVERY_MODULES = ['tiktok-live', 'online-store'] as const;

export interface NovaPoshtaSender {
  counterparty_ref?: string;
  contact_ref?: string;
  city_ref?: string;
  warehouse_ref?: string;
  name?: string;
  phone?: string;
  city_name?: string;
  warehouse_name?: string;
  /** A contract with Nova Poshta: the waybill may carry «Контроль оплати» (Ф10). */
  payment_control?: boolean;
}

export interface DeliverySettings {
  novaposhta: { secrets_set: boolean; sender: NovaPoshtaSender };
}

export interface AccountSender {
  ref: string;
  name: string;
  contacts: Array<{ ref: string; name: string; phone: string }>;
}

export interface CityOption {
  ref: string;
  name: string;
  warehouses: number;
}

export interface WarehouseOption {
  ref: string;
  number: string;
  name: string;
  kind: 'branch' | 'postomat' | 'store';
}

/** Does this store run a module that ships parcels? (`deliveryAvailable` on the server.) */
export function shipsParcels(auth: AuthResponse | null | undefined): boolean {
  const remotes = auth?.store.module_remotes;
  if (!remotes || typeof remotes !== 'object') return false;
  return DELIVERY_MODULES.some((id) => Object.prototype.hasOwnProperty.call(remotes, id));
}

const REF_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Digits of a phone, `0…` read as `380…` — what a waybill sends. */
export function phoneDigits(raw: string | undefined): string {
  const digits = (raw ?? '').replace(/\D/g, '');
  return digits.length === 10 && digits.startsWith('0') ? `38${digits}` : digits;
}

/**
 * What the sender still lacks for a waybill, in words — the same five things
 * `waybill.service.ts` checks before it asks Nova Poshta. Empty = ready.
 */
export function senderGaps(sender: NovaPoshtaSender): string[] {
  const gaps: string[] = [];
  const ref = (value: string | undefined) => typeof value === 'string' && REF_RE.test(value);
  if (!ref(sender.counterparty_ref)) gaps.push('відправник');
  if (!ref(sender.contact_ref)) gaps.push('контактна особа');
  if (!/^\d{10,12}$/.test(phoneDigits(sender.phone))) gaps.push('телефон');
  if (!ref(sender.city_ref)) gaps.push('місто');
  if (!ref(sender.warehouse_ref)) gaps.push('відділення відправлення');
  return gaps;
}

export const WAREHOUSE_KIND_WORDS: Record<WarehouseOption['kind'], string> = {
  branch: 'відділення',
  postomat: 'поштомат',
  store: 'пункт у магазині',
};

