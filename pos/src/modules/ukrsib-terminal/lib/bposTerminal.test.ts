// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// B-POS Light answers, read the way the payment screen needs them. The fields
// are the description's own examples (B-POS Light 1.10, UKRSIBBANK).

import { describe, expect, it, vi } from 'vitest';

// The platform's wrapper is the one road to the Rust command; mocking `invoke`
// under it checks the exact command and arguments that reach the shell.
const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const meta = new Map<string, unknown>();
vi.mock('@pos/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@pos/platform')>()),
  getMeta: async (key: string) => meta.get(key),
  setMeta: async (key: string, value: unknown) => void meta.set(key, value),
}));

import {
  bposCardTerminal,
  bposHostProblem,
  bposTerminalProvider,
  classifyBposPurchase,
  NO_LAST_OPERATION,
  normalizeBposSettings,
  providerRefOf,
  rcOf,
  terminalIds,
} from './bposTerminal';
import { UKRSIB_BANK, ukrsibTerminalProvider } from './ukrsib';
import type { BposTerminalReply } from '@pos/platform';

const APPROVED = {
  RESP: 'PUR',
  RC: '0',
  PAN: '4731XXXXXXXX9838',
  AUTH: '999999',
  RRN: '014721258513',
  MID: 'S1N10JM1',
  TID: 'S1N10JM1',
  INVOICE: '131',
  BATCH: '7',
  CARDTYPE: 'VISA',
  PAYSYS: 'VISA',
};
const CONFIRMED = { RESP: 'CON', RC: '0' };

const reply = (
  response: Record<string, string> | null,
  confirmation: Record<string, string> | null = null,
  sent = true,
  error: string | null = null
): BposTerminalReply => ({ sent, response, confirmation, error });

describe('classifyBposPurchase', () => {
  it('approves only a purchase the till confirmed, and keeps what finds it again', () => {
    expect(classifyBposPurchase(UKRSIB_BANK, reply(APPROVED, CONFIRMED), 22_050)).toEqual({
      kind: 'approved',
      amountCents: 22_050,
      providerRef: 'ukrsibbank:S1N10JM1:131:014721258513',
      summary: 'VISA 4731XXXXXXXX9838 · код 999999',
    });
    // An AMOUNT that matches is fine too.
    expect(
      classifyBposPurchase(UKRSIB_BANK, reply({ ...APPROVED, AMOUNT: '22050' }, CONFIRMED), 22_050).kind
    ).toBe('approved');
  });

  it('reads the cancel (1001), a bank decline and a terminal code', () => {
    expect(classifyBposPurchase(UKRSIB_BANK, reply({ RESP: 'PUR', RC: '1001' }), 100)).toEqual({ kind: 'cancelled' });
    expect(classifyBposPurchase(UKRSIB_BANK, reply({ RESP: 'PUR', RC: '51' }), 100)).toEqual({
      kind: 'declined',
      message: 'Відмова банку, код 51',
    });
    expect(classifyBposPurchase(UKRSIB_BANK, reply({ RESP: 'PUR', RC: '1004' }), 100)).toEqual({
      kind: 'declined',
      message: 'Термінал відмовив, код 1004',
    });
    expect(classifyBposPurchase(UKRSIB_BANK, reply({ RESP: 'PUR' }), 100)).toEqual({
      kind: 'declined',
      message: 'Термінал не повідомив результат',
    });
  });

  it('refuses another sum and does not call it paid', () => {
    const out = classifyBposPurchase(UKRSIB_BANK, reply({ ...APPROVED, AMOUNT: '10000' }), 22_050);
    expect(out).toMatchObject({ kind: 'mismatch', amountCents: 10_000 });
  });

  it('never calls a purchase paid without the terminal taking the confirmation', () => {
    expect(classifyBposPurchase(UKRSIB_BANK, reply(APPROVED, null, true, 'Підтвердження оплати не дійшло: x'), 100)).toEqual(
      {
        kind: 'unknown',
        message: 'Підтвердження оплати не дійшло: x; без нього термінал скасовує оплату сам',
      }
    );
    expect(classifyBposPurchase(UKRSIB_BANK, reply(APPROVED, { RESP: 'CON', RC: '1000' }), 100)).toEqual({
      kind: 'unknown',
      message: 'термінал не прийняв підтвердження оплати (код 1000)',
    });
  });

  it('says what happened when nothing came back', () => {
    expect(classifyBposPurchase(UKRSIB_BANK, reply(null, null, false, 'Термінал не відповідає'), 100)).toEqual({
      kind: 'unreachable',
      message: 'Термінал не відповідає',
    });
    expect(
      classifyBposPurchase(UKRSIB_BANK, reply(null, null, false, 'Термінал ще виконує попередню операцію'), 100)
    ).toEqual({ kind: 'busy' });
    expect(classifyBposPurchase(UKRSIB_BANK, reply(null, null, true, 'Термінал закрив з’єднання'), 100)).toEqual({
      kind: 'unknown',
      message: 'Термінал закрив з’єднання',
    });
  });
});

describe('helpers', () => {
  it('reads RC and the terminal ids', () => {
    expect(rcOf({ RC: '0000' })).toBe(0);
    expect(rcOf({ RC: 'x' })).toBeNull();
    expect(rcOf(null)).toBeNull();
    expect(terminalIds({ RC: '0', TID: '12123123,S1N10JM1' })).toBe('TID 12123123, S1N10JM1');
    expect(terminalIds(null)).toBeNull();
    expect(providerRefOf(UKRSIB_BANK, { AUTH: '1' })).toBe('ukrsibbank:::1');
  });

  it('takes only a local IP, as Rust does', () => {
    expect(bposHostProblem('192.168.1.50')).toBeNull();
    expect(bposHostProblem('10.0.0.7')).toBeNull();
    expect(bposHostProblem('8.8.8.8')).toMatch(/локальній мережі/);
    expect(bposHostProblem('terminal.local')).toMatch(/цифрами/);
    expect(bposHostProblem('')).toMatch(/Вкажіть/);
  });

  it('normalizes a stored setting', () => {
    expect(normalizeBposSettings(undefined)).toEqual({ enabled: false, host: '', port: 2000 });
    expect(normalizeBposSettings({ enabled: true, host: ' 192.168.0.9 ', port: 2100 })).toEqual({
      enabled: true,
      host: '192.168.0.9',
      port: 2100,
    });
    expect(normalizeBposSettings({ enabled: true, host: '192.168.0.9', port: 'x' }).port).toBe(2000);
  });
});

describe('bposCardTerminal', () => {
  const settings = { enabled: true, host: '192.168.1.50', port: 2000 };

  it('sends the purchase through the one Rust command and reads its answer', async () => {
    invoke.mockResolvedValueOnce(reply(APPROVED, CONFIRMED));
    const out = await bposCardTerminal(UKRSIB_BANK, settings).purchase(22_050);
    expect(invoke).toHaveBeenCalledWith('bpos_terminal', {
      host: '192.168.1.50',
      port: 2000,
      op: { op: 'purchase', amount_cents: 22_050 },
    });
    expect(out.kind).toBe('approved');
  });

  it('turns a refused command into «not sent»', async () => {
    invoke.mockRejectedValueOnce('Термінал має бути в локальній мережі');
    const out = await bposCardTerminal(UKRSIB_BANK, { ...settings, host: '8.8.8.8' }).purchase(100);
    expect(out).toEqual({ kind: 'unreachable', message: 'Термінал має бути в локальній мережі' });
  });

  it('interrupts through the platform command', async () => {
    invoke.mockResolvedValueOnce(undefined);
    await bposCardTerminal(UKRSIB_BANK, settings).cancel();
    expect(invoke).toHaveBeenCalledWith('bpos_terminal_interrupt');
  });

  it('cannot read the last operation back, and says so', async () => {
    await expect(bposCardTerminal(UKRSIB_BANK, settings).lastOperation()).resolves.toEqual({ error: NO_LAST_OPERATION });
  });
});

describe('ukrsibTerminalProvider', () => {
  it('answers a terminal only when this computer has one switched on at a local address', async () => {
    meta.clear();
    await expect(ukrsibTerminalProvider()).resolves.toBeNull();
    meta.set(UKRSIB_BANK.metaKey, { enabled: false, host: '192.168.1.50', port: 2000 });
    await expect(ukrsibTerminalProvider()).resolves.toBeNull();
    meta.set(UKRSIB_BANK.metaKey, { enabled: true, host: '8.8.8.8', port: 2000 });
    await expect(ukrsibTerminalProvider()).resolves.toBeNull();
    meta.set(UKRSIB_BANK.metaKey, { enabled: true, host: '192.168.1.50', port: 2000 });
    expect((await ukrsibTerminalProvider())?.title).toBe('Термінал Укрсиббанку');
    // Another bank on the same protocol keeps its own setting.
    const other = bposTerminalProvider({ title: 'Інший', metaKey: 'cardTerminalOther', refPrefix: 'other' });
    await expect(other()).resolves.toBeNull();
  });
});
