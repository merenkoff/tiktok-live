// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The waybill's words (ІМ3-Б): the buyer's name split as Nova Poshta wants it,
// the history line, the sizes read whole or not at all, and the per-device
// defaults surviving a blocked storage.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { eventText, splitBuyerName } from './words';
import { FALLBACK, codChoices, initialCod, readWaybillDefaults, sizeOf, writeWaybillDefaults } from './waybillDefaults';

describe('the waybill', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('splits the buyer\'s name: first last, or the documents\' last first middle', () => {
    expect(splitBuyerName('Олена Коваль')).toEqual({ first: 'Олена', last: 'Коваль', middle: '' });
    expect(splitBuyerName('  Коваль   Олена Петрівна ')).toEqual({ last: 'Коваль', first: 'Олена', middle: 'Петрівна' });
    expect(splitBuyerName('Олена')).toEqual({ first: 'Олена', last: '', middle: '' });
    expect(splitBuyerName('')).toEqual({ first: '', last: '', middle: '' });
  });

  it('says the waybill in the history with what is collected and what it costs', () => {
    expect(eventText('waybill', { ttn: '20450000000123', cod_uah: '1501', cost_uah: 85 })).toBe(
      'Створено ТТН Нової Пошти 20450000000123 · накладений платіж 1501 грн · доставка ≈ 85 грн'
    );
    expect(eventText('waybill_deleted', { ttn: '20450000000123' })).toBe('ТТН видалено 20450000000123');
    expect(eventText('waybill_unknown', {})).toMatch(/могла створитися/);
  });

  it('reads the sizes whole or not at all', () => {
    expect(sizeOf({ length: '', width: ' ', height: '' })).toBeNull();
    expect(sizeOf({ length: '30', width: '20', height: '10' })).toEqual({ length: 30, width: 20, height: 10 });
    expect(sizeOf({ length: '30', width: '', height: '10' })).toMatch(/три цілі числа/);
    expect(sizeOf({ length: '30', width: '2.5', height: '10' })).toMatch(/три цілі числа/);
  });

  it('remembers the parcel on this device, and starts from the defaults when storage is blocked', () => {
    expect(readWaybillDefaults()).toEqual(FALLBACK);
    writeWaybillDefaults({ ...FALLBACK, weight_kg: '1.2', payer: 'sender', cod_kind: 'payment_control' });
    expect(readWaybillDefaults()).toMatchObject({ weight_kg: '1.2', payer: 'sender', cod_kind: 'payment_control' });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readWaybillDefaults()).toEqual(FALLBACK);
  });

  it('offers «Контроль оплати» only with a contract, and never opens on it without one', () => {
    expect(codChoices(false).map((c) => c.value)).toEqual(['money_transfer', 'none']);
    expect(codChoices(true).map((c) => c.value)).toEqual(['money_transfer', 'payment_control', 'none']);
    expect(initialCod('cod_np', 'payment_control', false)).toBe('money_transfer');
    expect(initialCod('cod_np', 'payment_control', true)).toBe('payment_control');
    expect(initialCod('iban_bank', 'money_transfer', true)).toBe('none');
  });
});
