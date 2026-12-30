// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// SSI terminal answers, read the way the payment screen needs them. The shapes
// are the description's own examples («Протокол інтеграції SSI JSON» 1.4.9,
// clauses 4.3.2, 4.3.3, 5.2.1.2, 5.5.1, 5.5.2, 5.5.10).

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
  classifyPurchase,
  minorUnits,
  merchantProblem,
  normalizeSsiSettings,
  providerRefOf,
  readLastOperation,
  SSI_TERMINAL_META_KEY,
  ssiCardTerminal,
  ssiHostProblem,
  ssiTerminalProvider,
  terminalName,
  verdictOf,
  type SsiTerminalReply,
} from './ssiTerminal';

const UID = 'LS17654321230001';

const RESULT = {
  method: 'GetLastResult',
  error: false,
  errorCode: '',
  errorDescription: '',
  params: {
    originalTrnName: 'Purchase',
    transAmount: '22050',
    cashAmount: '0',
    discount: '0',
    authCode: 'A1B2C3',
    date: '11.12.2026',
    time: '09:11:07',
    invoiceNum: '17',
    bankName: 'monobank',
    merchantId: '000000060007176',
    pan: '4731 22** **** 9838',
    responseCode: '00',
    rrn: '634512345678',
    transactionResult: 'APPROVED-ONLINE',
    terminalId: 'T0001',
    binName: 'VISA',
    transactionUid: UID,
  },
};

const withParams = (p: Record<string, unknown>) => ({ ...RESULT, params: { ...RESULT.params, ...p } });

const reply = (response: unknown, sent = true, error: string | null = null, uid: string | null = UID): SsiTerminalReply => ({
  sent,
  response: response as SsiTerminalReply['response'],
  error,
  uid,
  asked_cents: uid ? 22050 : null,
});

describe('ssi-terminal settings', () => {
  it('keeps a sane address, port and merchant id', () => {
    expect(normalizeSsiSettings(null)).toEqual({ enabled: false, host: '', port: 3000, merchantId: '' });
    expect(normalizeSsiSettings({ enabled: true, host: ' 10.0.0.5 ', port: 99999, merchantId: 'x"y' })).toEqual({
      enabled: true,
      host: '10.0.0.5',
      port: 3000,
      merchantId: '',
    });
    expect(merchantProblem('')).toBeNull();
    expect(merchantProblem('000000060007176')).toBeNull();
    expect(merchantProblem('M-1')).not.toBeNull();
    expect(ssiHostProblem('192.168.0.10')).toBeNull();
    expect(ssiHostProblem('8.8.8.8')).toMatch('локальній');
  });

  it('reads the protocol’s minor units', () => {
    expect(minorUnits('24500')).toBe(24500);
    expect(minorUnits(2450)).toBe(2450);
    expect(minorUnits('245.00')).toBeNull();
    expect(minorUnits('')).toBeNull();
  });
});

describe('classifyPurchase', () => {
  it('approved: the sum asked, the reference to find it again, the card', () => {
    const out = classifyPurchase(reply(RESULT), 22050);
    expect(out).toEqual({
      kind: 'approved',
      amountCents: 22050,
      providerRef: 'ssi:T0001:17:634512345678',
      summary: 'VISA 4731 22** **** 9838 · код A1B2C3',
    });
    expect(providerRefOf(RESULT.params)).toBe('ssi:T0001:17:634512345678');
  });

  it('reads the verdict however the description spells it', () => {
    expect(verdictOf({ transactionResult: 'APPROVED-ONLINE' })).toBe('APPROVED_ONLINE');
    expect(verdictOf({ transactionResult: 'approved_offline' })).toBe('APPROVED_OFFLINE');
    expect(classifyPurchase(reply(withParams({ transactionResult: 'APPROVED' })), 22050).kind).toBe('approved');
  });

  it('declined, cancelled, a partial sum', () => {
    expect(classifyPurchase(reply(withParams({ transactionResult: 'INSUFFICIENT_BALANCE' })), 22050)).toEqual({
      kind: 'declined',
      message: 'Недостатньо коштів на картці',
    });
    expect(classifyPurchase(reply(withParams({ transactionResult: 'SOMETHING_NEW', responseCode: '51' })), 22050)).toEqual({
      kind: 'declined',
      message: 'Відмова, код 51',
    });
    expect(classifyPurchase(reply(withParams({ transactionResult: 'CANCELLED' })), 22050)).toEqual({ kind: 'cancelled' });
    expect(classifyPurchase(reply(withParams({ transactionResult: 'CANCELLED_BEFORE_START' })), 22050).kind).toBe('cancelled');
    const partial = classifyPurchase(reply(withParams({ transAmount: '20000' })), 22050);
    expect(partial.kind).toBe('mismatch');
    expect(partial).toMatchObject({ amountCents: 20000 });
  });

  it('a result of another purchase is not this one’s', () => {
    const out = classifyPurchase(reply(withParams({ transactionUid: 'OTHER' })), 22050);
    expect(out.kind).toBe('unknown');
  });

  it.each(['', undefined])('never accepts an old same-amount result without a uid (%s)', (transactionUid) => {
    expect(classifyPurchase(reply(withParams({ transactionUid })), 22050).kind).toBe('unknown');
  });

  it.each([undefined, '', '220.50', 'invalid'])('requires a readable amount (%s) even with a matching uid', (transAmount) => {
    const answer = withParams({ transAmount });
    expect(classifyPurchase(reply(answer), 22050).kind).toBe('unknown');
    expect(readLastOperation(reply({ ...answer, method: 'GetResultByUid' }))).toHaveProperty('error');
  });

  it('a refused request charged nothing; E22 and a lost result may have', () => {
    const refused = (code: string) =>
      reply({ method: 'Purchase', error: true, errorCode: code, errorDescription: 'x', params: {} });
    expect(classifyPurchase(refused('E06'), 100)).toEqual({ kind: 'busy' });
    expect(classifyPurchase(refused('E07'), 100)).toEqual({
      kind: 'declined',
      message: 'Термінал не знає цього мерчанта — перевірте Merchant ID на «Обладнанні»',
    });
    expect(classifyPurchase(refused('E19'), 100).kind).toBe('declined');
    expect(classifyPurchase(reply({ method: 'Unknown', error: true, errorCode: 'E03', params: {} }), 100).kind).toBe('declined');
    expect(classifyPurchase(refused('E22'), 100).kind).toBe('unknown');
    expect(classifyPurchase(reply({ method: 'GetLastResult', error: true, errorCode: 'E20', params: {} }), 100).kind).toBe(
      'unknown'
    );
    expect(classifyPurchase(reply(withParams({ transactionResult: 'IN_PROGRESS' })), 22050).kind).toBe('unknown');
  });

  it('nothing sent, busy, or sent and lost', () => {
    expect(classifyPurchase(reply(null, false, 'cancelled', null), 100)).toEqual({ kind: 'cancelled' });
    expect(classifyPurchase(reply(null, false, 'Термінал ще виконує попередню операцію'), 100)).toEqual({ kind: 'busy' });
    expect(classifyPurchase(reply(null, false, 'Термінал не відповідає'), 100)).toEqual({
      kind: 'unreachable',
      message: 'Термінал не відповідає',
    });
    expect(classifyPurchase(reply(null, true, 'Зв’язок обірвався'), 100)).toEqual({
      kind: 'unknown',
      message: 'Зв’язок обірвався',
    });
  });
});

describe('readLastOperation', () => {
  it('keeps the checkout hold on a partial payment after a lost answer', () => {
    const partial = reply({ ...withParams({ transAmount: '20000' }), method: 'GetResultByUid' });
    expect(readLastOperation(partial)).toEqual({ error: expect.stringMatching(/200.*220.*скасуйте/) });
    expect(readLastOperation({ ...partial, asked_cents: null })).toHaveProperty('error');
  });

  it.each(['', 'OLD', undefined])('does not treat an unverified approval as an empty lookup (%s)', (transactionUid) => {
    const answer = { ...withParams({ transactionUid }), method: 'GetResultByUid' };
    expect(readLastOperation(reply(answer))).toHaveProperty('error');
  });

  it('by the till’s own uid: the approved purchase it may file', () => {
    const got = readLastOperation(reply({ ...RESULT, method: 'GeResultByUid' }));
    expect(got).toMatchObject({
      approvedPurchase: true,
      amountCents: 22050,
      providerRef: 'ssi:T0001:17:634512345678',
      beforeThisAttempt: false,
    });
    expect('summary' in got && got.summary).toContain('схвалено');
  });

  it('by uid, empty: that purchase took nothing', () => {
    const got = readLastOperation(reply({ method: 'GetResultByUid', error: false, params: { transactionUid: '', rrn: '' } }));
    expect(got).toMatchObject({ approvedPurchase: false, providerRef: null });
    expect('summary' in got && got.summary).toContain('гроші не списано');
  });

  it('without a uid: the terminal’s last operation, a purchase only by its name', () => {
    const last = readLastOperation(reply(RESULT, true, null, null));
    expect(last).toMatchObject({ approvedPurchase: true });
    // Whose it is the module cannot tell without the uid: it claims nothing.
    expect('beforeThisAttempt' in last).toBe(false);
    expect(readLastOperation(reply(withParams({ originalTrnName: 'Refund' }), true, null, null))).toMatchObject({
      approvedPurchase: false,
      providerRef: null,
    });
    expect(readLastOperation(reply(withParams({ transactionResult: 'DECLINED_ONLINE' }), true, null, null))).toMatchObject({
      approvedPurchase: false,
    });
  });

  it('a busy terminal or an error is said, not guessed', () => {
    expect(readLastOperation(reply(null, true, 'Термінал ще проводить операцію (стан S04)'))).toEqual({
      error: 'Термінал ще проводить операцію (стан S04)',
    });
    expect(readLastOperation(reply({ method: 'GetLastResult', error: true, errorCode: 'E20', params: {} }))).toEqual({
      error: 'На терміналі ще немає операцій',
    });
  });
});

describe('terminalName', () => {
  it('Linux and Android answers alike', () => {
    expect(terminalName({ params: { model: 'SP880' } })).toBe('SP880');
    expect(terminalName({ params: { terminalModel: 'X990' } })).toBe('X990');
    expect(terminalName({ params: { terminalModel: { manufacturer: 'Verifone', model: 'X990' } } })).toBe('Verifone X990');
    expect(terminalName({ params: {} })).toBeNull();
  });
});

describe('the CardTerminal the payment screen gets', () => {
  it('sends the purchase with the saved merchant, or none', async () => {
    invoke.mockReset();
    invoke.mockResolvedValueOnce(reply(RESULT));
    const t = ssiCardTerminal({ enabled: true, host: '192.168.1.60', port: 3000, merchantId: '' });
    expect(await t.purchase(22050)).toMatchObject({ kind: 'approved' });
    expect(invoke).toHaveBeenCalledWith('ssi_terminal', {
      host: '192.168.1.60',
      port: 3000,
      op: { op: 'purchase', amount_cents: 22050, merchant_id: null },
    });
    invoke.mockResolvedValueOnce(reply(RESULT));
    await ssiCardTerminal({ enabled: true, host: '192.168.1.60', port: 3000, merchantId: 'M1' }).purchase(22050);
    expect(invoke).toHaveBeenLastCalledWith('ssi_terminal', expect.objectContaining({ op: expect.objectContaining({ merchant_id: 'M1' }) }));
  });

  it('a refused command is unreachable; cancel and the last operation reach their commands', async () => {
    invoke.mockReset();
    invoke.mockRejectedValueOnce('Вкажіть IP-адресу термінала');
    const t = ssiCardTerminal({ enabled: true, host: '192.168.1.60', port: 3000, merchantId: '' });
    expect(await t.purchase(100)).toEqual({ kind: 'unreachable', message: 'Вкажіть IP-адресу термінала' });
    invoke.mockRejectedValueOnce('Термінал зараз не проводить оплату');
    await expect(t.cancel()).resolves.toBeUndefined();
    expect(invoke).toHaveBeenLastCalledWith('ssi_terminal_interrupt');
    invoke.mockResolvedValueOnce(reply(RESULT));
    expect(await t.lastOperation()).toMatchObject({ approvedPurchase: true });
    expect(invoke).toHaveBeenLastCalledWith('ssi_terminal', { host: '192.168.1.60', port: 3000, op: { op: 'last_result' } });
  });

  it('the provider gives a terminal only when this computer set one up', async () => {
    meta.clear();
    expect(await ssiTerminalProvider()).toBeNull();
    meta.set(SSI_TERMINAL_META_KEY, { enabled: true, host: '8.8.8.8', port: 3000 });
    expect(await ssiTerminalProvider()).toBeNull();
    meta.set(SSI_TERMINAL_META_KEY, { enabled: true, host: '192.168.1.60', port: 3000 });
    expect((await ssiTerminalProvider())?.title).toBe('Термінал банку (SSI)');
  });
});
