// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import {
  acquirersOf,
  blockWords,
  canSaveKeys,
  canSwitchOn,
  clearPatch,
  dirtyBlocks,
  draftOf,
  keysHint,
  keysState,
  mccOptions,
  patchOf,
  programsHint,
  programsOf,
  summaryText,
  testLink,
} from './draft';
import { ACQUIRERS, LIST, view } from './fixtures';

describe('the page draft', () => {
  it('starts with the keys empty and everything else as stored', () => {
    const d = draftOf(view({ enabled: true, receipt_at: 'handover', programs: { mcc: '5641', child_cards: true } }));
    expect(d).toMatchObject({ publicKey: '', privateKey: '', enabled: true, receiptAt: 'handover' });
    expect(d.programs).toMatchObject({ mcc: '5641', childCards: true, oldPacket: false });
    expect(dirtyBlocks(view({ enabled: true, receipt_at: 'handover', programs: { mcc: '5641', child_cards: true } }), d)).toEqual([]);
  });

  it('says which blocks hold something unsaved, and sends only that block', () => {
    const v = view();
    const d = { ...draftOf(v), publicKey: 'sandbox_i1', enabled: true };
    expect(dirtyBlocks(v, d)).toEqual(['keys', 'enabled']);
    expect(patchOf('keys', { ...d, privateKey: ' sandbox_p1 ' })).toEqual({ public_key: 'sandbox_i1', private_key: 'sandbox_p1' });
    expect(patchOf('enabled', d)).toEqual({ enabled: true });
    expect(patchOf('receipt', d)).toEqual({ receipt_at: 'payment' });
  });

  it('writes the note as the server stores it: blanks out, a switch only when on, the old cards only beside the new', () => {
    expect(
      programsOf({ mcc: '5641', checkedOn: '2026-12-20', note: ' ', childCards: false, oldPacket: true, listedOn: '' })
    ).toEqual({ mcc: '5641', mcc_checked_on: '2026-12-20' });
    expect(
      programsOf({ mcc: '5641', checkedOn: '2026-12-20', note: 'банк', childCards: true, oldPacket: true, listedOn: '2026-12-21' })
    ).toEqual({ mcc: '5641', mcc_checked_on: '2026-12-20', note: 'банк', child_cards: true, old_packet: true, old_packet_listed_on: '2026-12-21' });
  });

  it('hints at a half pair or a mixed pair of keys', () => {
    const d = draftOf(view());
    expect(keysHint(d)).toBeNull();
    expect(keysHint({ ...d, publicKey: 'sandbox_i1' })).toMatch(/пара/);
    expect(keysHint({ ...d, publicKey: 'sandbox_i1', privateKey: 'real' })).toMatch(/тестовий/);
    expect(keysHint({ ...d, publicKey: 'sandbox_i1', privateKey: 'sandbox_p' })).toBeNull();
  });

  it('says in one line what a buyer sees now, and why not', () => {
    expect(summaryText(view())).toMatch(/немає ключів LiqPay/);
    expect(summaryText(view({ secrets_set: true }))).toMatch(/не перевірено/);
    expect(summaryText(view({ secrets_set: true, checked_at: '2026-12-28T10:00:00Z' }))).toMatch(/вимкнено/);
    expect(
      summaryText(view({ secrets_set: true, checked_at: '2026-12-28T10:00:00Z', enabled: true, blocked: { code: 'second_register', text: 'Друга каса.' } }))
    ).toMatch(/Друга каса/);
    expect(summaryText(view({ ready: true, testing: true }))).toMatch(/тестове посилання/);
    expect(summaryText(view({ ready: true }))).toBe('Покупці бачать оплату карткою на сайті.');
    expect(canSwitchOn(view({ secrets_set: true }))).toBe(false);
    expect(canSwitchOn(view({ secrets_set: true, checked_at: '2026-12-28T10:00:00Z' }))).toBe(true);
  });

  it('builds the test link on the shared storefront address', () => {
    expect(testLink('evelin', 'abc_DEF-123')).toBe('https://shop.the-live.shop/evelin/?pay_test=abc_DEF-123');
  });

  it('offers only the appendix\'s codes, plus a stored code it no longer holds, said so', () => {
    expect(mccOptions(LIST, '').map((o) => o.mcc)).toEqual(['5641', '5651', '5661']);
    const withOld = mccOptions(LIST, '5999');
    expect(withOld[0]).toEqual({ mcc: '5999', label: '5999 — немає в додатку 1', listed: false });
  });

  it('hints before the server refuses the child payment cards', () => {
    const base = { mcc: '', checkedOn: '', note: '', childCards: true, oldPacket: false, listedOn: '' };
    expect(programsHint({ ...base, childCards: false }, LIST)).toBeNull();
    expect(programsHint(base, LIST)).toMatch(/Оберіть MCC/);
    expect(programsHint({ ...base, mcc: '5999' }, LIST)).toMatch(/5999 немає/);
    expect(programsHint({ ...base, mcc: '5641' }, LIST)).toMatch(/дату/);
    expect(programsHint({ ...base, mcc: '5641', checkedOn: '2026-12-20', oldPacket: true }, LIST)).toMatch(/31\.12\.2025/);
    expect(programsHint({ ...base, mcc: '5641', checkedOn: '2026-12-20' }, LIST)).toBeNull();
  });
});

describe('plata by mono beside LiqPay', () => {
  const both = (over: Parameters<typeof view>[0] = {}) => view({ acquirers: ACQUIRERS, ...over });

  it('offers what the server knows, and LiqPay alone on a server before mono', () => {
    expect(acquirersOf(both()).map((a) => a.title)).toEqual(['LiqPay', 'plata by mono']);
    expect(acquirersOf(view()).map((a) => a.title)).toEqual(['LiqPay']);
  });

  it('saves the token only with the owner\'s word on what it is, and names the acquirer only when it changes', () => {
    const v = both();
    const d = { ...draftOf(v), provider: 'mono' };
    // The choice alone is unsaved but cannot be saved: a store has no acquirer without its keys.
    expect(dirtyBlocks(v, d)).toEqual(['keys']);
    expect(canSaveKeys(d)).toBe(false);
    const typed = { ...d, token: ' tok-1 ' };
    expect(keysHint(typed)).toMatch(/справжній чи тестовий/);
    expect(canSaveKeys(typed)).toBe(false);
    const said = { ...typed, tokenTesting: true };
    expect(keysHint(said)).toBeNull();
    expect(canSaveKeys(said)).toBe(true);
    expect(patchOf('keys', said, 'liqpay')).toEqual({ provider: 'mono', token: 'tok-1', testing: true });
    expect(patchOf('keys', said, 'mono')).toEqual({ token: 'tok-1', testing: true });
  });

  it('does not send what was typed for the other acquirer', () => {
    const v = both({ provider: 'mono' });
    const d = { ...draftOf(v), publicKey: 'i1', privateKey: 'p1' };
    expect(dirtyBlocks(v, d)).toEqual([]);
    expect(patchOf('keys', { ...d, provider: 'liqpay' }, 'mono')).toEqual({
      provider: 'liqpay',
      public_key: 'i1',
      private_key: 'p1',
    });
  });

  it('speaks of a token, not of a pair of keys', () => {
    const mono = both({ provider: 'mono' });
    expect(summaryText(mono)).toMatch(/немає токена plata by mono/);
    expect(blockWords(['keys', 'enabled'], draftOf(mono))).toBe('токен plata by mono, перемикач оплати');
    expect(keysState(both({ provider: 'mono', secrets_set: true, testing: true, checked_at: '2026-12-29T10:00:00Z' }))).toMatch(
      /^Тестовий токен .* monobank прийняв його 29\.12\.2026/
    );
    expect(clearPatch(mono)).toEqual({ token: null });
    expect(clearPatch(both())).toEqual({ public_key: null, private_key: null });
  });
});
