// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Доставка» (ДС2): the page is offered only where a module ships parcels, and
// it says what a waybill still lacks by the same five checks the server makes.

import { describe, expect, it } from 'vitest';
import { phoneDigits, senderGaps, shipsParcels } from './deliveryWords';
import { makeAuthResponse } from '../../test/utils';

const REF = 'db5c88f5-391c-11dd-90d9-001a92567626';

describe('deliveryWords', () => {
  it('offers the page only where tiktok-live or online-store is connected', () => {
    const withRemotes = (module_remotes: Record<string, unknown>) => {
      const auth = makeAuthResponse();
      return { ...auth, store: { ...auth.store, module_remotes } } as typeof auth;
    };
    expect(shipsParcels(withRemotes({ 'online-store': { url: 'x' } }))).toBe(true);
    expect(shipsParcels(withRemotes({ 'tiktok-live': 'https://x' }))).toBe(true);
    expect(shipsParcels(withRemotes({ tables: { url: 'x' } }))).toBe(false);
    expect(shipsParcels(null)).toBe(false);
  });

  it('reads a phone as Nova Poshta\'s digits', () => {
    expect(phoneDigits('067 123 45 67')).toBe('380671234567');
    expect(phoneDigits('+380 (50) 111-22-33')).toBe('380501112233');
    expect(phoneDigits(undefined)).toBe('');
  });

  it('names what a waybill still lacks, and nothing once the sender is whole', () => {
    expect(senderGaps({})).toEqual(['відправник', 'контактна особа', 'телефон', 'місто', 'відділення відправлення']);
    expect(senderGaps({ counterparty_ref: 'ФОП', contact_ref: REF, phone: '12' })).toEqual([
      'відправник',
      'телефон',
      'місто',
      'відділення відправлення',
    ]);
    expect(
      senderGaps({ counterparty_ref: REF, contact_ref: REF, phone: '0501112233', city_ref: REF, warehouse_ref: REF })
    ).toEqual([]);
  });
});
