// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// PrivatBank's terminal answers, read the way the payment screen needs them.
// The shapes are the bank's own examples («ECR PrivatBank protocol (JSON
// based)» 1.0.3.5, clauses 4, 5.1.2 and 5.32.2).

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
  amountCents,
  classifyPurchase,
  normalizePrivatSettings,
  PRIVAT_TERMINAL_META_KEY,
  privatCardTerminal,
  privatTerminalProvider,
  privatHostProblem,
  providerRefOf,
  readLastOperation,
  terminalName,
  type PrivatReply,
} from './privatTerminal';

const APPROVED = {
  method: 'Purchase',
  step: 0,
  params: {
    amount: '220.50',
    approvalCode: '999999',
    invoiceNumber: '131220',
    issuerName: 'VISA PRIVAT',
    pan: '4731XXXXXXXX9838',
    responseCode: '0000',
    rrn: '014721258513',
    terminalId: 'TSTSALE2',
    paymentSystem: 'VISA',
    txnType: '1',
    date: '02.10.2019',
    time: '09:11:07',
  },
  error: false,
  errorDescription: '',
};

const reply = (response: unknown, sent = true, error: string | null = null): PrivatReply => ({
  sent,
  response: response as PrivatReply['response'],
  error,
});

describe('classifyPurchase', () => {
  it('approves the exact sum and keeps what finds it on the terminal again', () => {
    expect(classifyPurchase(reply(APPROVED), 22_050)).toEqual({
      kind: 'approved',
      amountCents: 22_050,
      providerRef: 'privatbank:TSTSALE2:131220:014721258513',
      summary: 'VISA 4731XXXXXXXX9838 · код 999999',
    });
  });

  it('reads the cancel (1001), a bank decline and a terminal code in words', () => {
    expect(classifyPurchase(reply({ method: 'Purchase', params: { responseCode: '1001' }, error: true }), 100)).toEqual({
      kind: 'cancelled',
    });
    expect(
      classifyPurchase(
        reply({
          method: 'Purchase',
          params: { responseCode: '0005', receipt: '…' },
          error: true,
          errorDescription: 'REJECTED! CONTACT THE CARD ISSUING BANK',
        }),
        100
      )
    ).toEqual({ kind: 'declined', message: 'REJECTED! CONTACT THE CARD ISSUING BANK' });
    expect(classifyPurchase(reply({ method: 'Purchase', params: { responseCode: '1004' }, error: true }), 100)).toEqual({
      kind: 'declined',
      message: 'Немає зв’язку термінала з банком',
    });
  });

  it('never calls a sum the terminal did not answer «paid»', () => {
    expect(classifyPurchase(reply(null, false, 'Термінал не відповідає'), 100)).toEqual({
      kind: 'unreachable',
      message: 'Термінал не відповідає',
    });
    expect(classifyPurchase(reply(null, true, 'Термінал закрив з’єднання'), 100)).toEqual({
      kind: 'unknown',
      message: 'Термінал закрив з’єднання',
    });
    expect(classifyPurchase(reply(null, false, 'Термінал ще виконує попередню операцію'), 100)).toEqual({ kind: 'busy' });
    expect(
      classifyPurchase(reply({ method: 'ServiceMessage', params: { msgType: 'deviceBusy' }, error: false }), 100)
    ).toEqual({ kind: 'busy' });
    expect(
      classifyPurchase(reply({ method: 'ServiceMessage', params: { msgType: 'methodNotImplemented' } }), 100).kind
    ).toBe('declined');
  });

  it('never files a partial approval that does not say how much it took', () => {
    const { amount: _amount, ...rest } = APPROVED.params;
    for (const responseCode of ['0010', '10']) {
      const out = classifyPurchase(reply({ ...APPROVED, params: { ...rest, responseCode } }), 22_050);
      expect(out.kind).toBe('unknown');
    }
    // A full approval without the sum is still the sum asked.
    expect(classifyPurchase(reply({ ...APPROVED, params: { ...rest, responseCode: '0000' } }), 22_050).kind).toBe('approved');
  });

  it('refuses a partial approval of another sum', () => {
    const partial = { ...APPROVED, params: { ...APPROVED.params, amount: '100.00', responseCode: '0010' } };
    const out = classifyPurchase(reply(partial), 22_050);
    expect(out.kind).toBe('mismatch');
  });
});

describe('readLastOperation', () => {
  it('describes the last purchase and offers it only when approved', () => {
    const last = readLastOperation(reply({ ...APPROVED, method: 'GetReceiptInfo' }));
    expect(last).toEqual({
      approvedPurchase: true,
      amountCents: 22_050,
      summary: 'Оплата · 220,50 ₴ · 02.10.2019 09:11:07 · VISA 4731XXXXXXXX9838 · код 999999 · схвалено',
      providerRef: 'privatbank:TSTSALE2:131220:014721258513',
    });
    const refund = readLastOperation(
      reply({ ...APPROVED, method: 'GetReceiptInfo', params: { ...APPROVED.params, txnType: '5' } })
    );
    expect(refund).toMatchObject({ approvedPurchase: false, providerRef: null });
    const declined = readLastOperation(
      reply({ ...APPROVED, method: 'GetReceiptInfo', params: { ...APPROVED.params, responseCode: '0005' } })
    );
    expect(declined).toMatchObject({ approvedPurchase: false });
  });

  it('says what went wrong when the terminal cannot tell', () => {
    expect(readLastOperation(reply(null, false, 'нема'))).toEqual({ error: 'нема' });
    expect(
      readLastOperation(
        reply({
          method: 'GetReceiptInfo',
          params: { responseCode: '1000' },
          error: true,
          errorDescription: 'Cannot get receipt: Invalid merchant!',
        })
      )
    ).toEqual({ error: 'Термінал відмовив в операції' });
  });
});

describe('helpers', () => {
  it('reads the protocol amount', () => {
    expect(amountCents('0.60')).toBe(60);
    expect(amountCents('220,5')).toBe(22_050);
    expect(amountCents('12')).toBe(1200);
    expect(amountCents('1.234')).toBeNull();
    expect(amountCents(undefined)).toBeNull();
  });

  it('takes only a local IP, as Rust does', () => {
    expect(privatHostProblem('192.168.1.50')).toBeNull();
    expect(privatHostProblem('10.0.0.7')).toBeNull();
    expect(privatHostProblem('172.31.0.1')).toBeNull();
    expect(privatHostProblem('8.8.8.8')).toMatch(/локальній мережі/);
    expect(privatHostProblem('172.32.0.1')).toMatch(/локальній мережі/);
    expect(privatHostProblem('terminal.local')).toMatch(/цифрами/);
    expect(privatHostProblem('')).toMatch(/Вкажіть/);
  });

  it('normalizes a stored setting', () => {
    expect(normalizePrivatSettings(undefined)).toEqual({ enabled: false, host: '', port: 2000 });
    expect(normalizePrivatSettings({ enabled: true, host: ' 192.168.0.9 ', port: 'x' })).toEqual({
      enabled: true,
      host: '192.168.0.9',
      port: 2000,
    });
  });

  it('names the terminal and builds a reference from what is there', () => {
    expect(terminalName({ params: { vendor: 'PAX', model: 'A920' } })).toBe('PAX A920');
    expect(terminalName(null)).toBeNull();
    expect(providerRefOf({ rrn: '1' })).toBe('privatbank:::1');
  });
});

describe('privatCardTerminal', () => {
  const receipt = (invoiceNumber: string, amount = '220.50') => ({
    method: 'GetReceiptInfo',
    error: false,
    params: { responseCode: '0000', txnType: '1', amount, terminalId: 'T1', invoiceNumber, rrn: `r${invoiceNumber}` },
  });

  it('after a lost answer, says whether the last operation was already there before this attempt', async () => {
    const terminal = privatCardTerminal({ enabled: true, host: '192.168.1.77', port: 2000 });
    // The previous customer paid the same sum: receipt 41 is the last one before this purchase.
    invoke.mockResolvedValueOnce(reply(receipt('41')));
    invoke.mockResolvedValueOnce({ sent: true, response: null, error: 'Термінал не відповів вчасно' });
    expect((await terminal.purchase(22_050)).kind).toBe('unknown');
    // Still receipt 41: that is NOT this payment, whatever its sum.
    invoke.mockResolvedValueOnce(reply(receipt('41')));
    expect(await terminal.lastOperation()).toMatchObject({ approvedPurchase: true, amountCents: 22_050, beforeThisAttempt: true });
    // A new receipt 42: this attempt's own.
    invoke.mockResolvedValueOnce(reply(receipt('42')));
    expect(await terminal.lastOperation()).toMatchObject({ approvedPurchase: true, beforeThisAttempt: false });
  });

  it('claims nothing about «before» when the terminal could not name its last receipt', async () => {
    const terminal = privatCardTerminal({ enabled: true, host: '192.168.1.78', port: 2000 });
    invoke.mockResolvedValueOnce(reply({ method: 'GetReceiptInfo', error: true, params: { responseCode: '1000' } }));
    invoke.mockResolvedValueOnce({ sent: true, response: null, error: 'x' });
    await terminal.purchase(22_050);
    invoke.mockResolvedValueOnce(reply(receipt('42')));
    const last = await terminal.lastOperation();
    expect(last).not.toHaveProperty('beforeThisAttempt');
  });

  it('does not send the purchase when the terminal is not there', async () => {
    invoke.mockResolvedValueOnce({ sent: false, response: null, error: 'Термінал не відповідає' });
    const calls = invoke.mock.calls.length;
    const out = await privatCardTerminal({ enabled: true, host: '192.168.1.79', port: 2000 }).purchase(100);
    expect(out).toEqual({ kind: 'unreachable', message: 'Термінал не відповідає' });
    expect(invoke.mock.calls.length).toBe(calls + 1);
  });

  it('sends the purchase through the one Rust command and reads its answer', async () => {
    invoke.mockResolvedValueOnce(reply(receipt('40')));
    invoke.mockResolvedValueOnce(reply(APPROVED));
    const terminal = privatCardTerminal({ enabled: true, host: '192.168.1.50', port: 2000 });
    const out = await terminal.purchase(22_050);
    expect(invoke).toHaveBeenCalledWith('privat_terminal', {
      host: '192.168.1.50',
      port: 2000,
      op: { op: 'purchase', amount_cents: 22_050 },
    });
    expect(out.kind).toBe('approved');
  });

  it('turns a refused command into «not sent»', async () => {
    invoke.mockRejectedValueOnce('Термінал має бути в локальній мережі');
    const out = await privatCardTerminal({ enabled: true, host: '8.8.8.8', port: 2000 }).purchase(100);
    expect(out).toEqual({ kind: 'unreachable', message: 'Термінал має бути в локальній мережі' });
  });
});

describe('privatTerminalProvider', () => {
  it('answers a terminal only when this computer has one switched on at a local address', async () => {
    meta.clear();
    await expect(privatTerminalProvider()).resolves.toBeNull();
    meta.set(PRIVAT_TERMINAL_META_KEY, { enabled: false, host: '192.168.1.50', port: 2000 });
    await expect(privatTerminalProvider()).resolves.toBeNull();
    meta.set(PRIVAT_TERMINAL_META_KEY, { enabled: true, host: '8.8.8.8', port: 2000 });
    await expect(privatTerminalProvider()).resolves.toBeNull();
    meta.set(PRIVAT_TERMINAL_META_KEY, { enabled: true, host: '192.168.1.50', port: 2000 });
    const terminal = await privatTerminalProvider();
    expect(terminal?.title).toBe('Термінал ПриватБанку');
  });

  it('interrupts through the platform command', async () => {
    invoke.mockResolvedValueOnce(undefined);
    await privatCardTerminal({ enabled: true, host: '192.168.1.50', port: 2000 }).cancel();
    expect(invoke).toHaveBeenCalledWith('privat_terminal_interrupt');
  });
});
