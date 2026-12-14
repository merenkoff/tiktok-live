// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The LiqPay adapter (track ОП, phase ОП1; TechDocs/POS_ONLINE_PAYMENT.md
// §13). No network: `fetch` is the in-memory LiqPay of helpers/fake-liqpay.ts.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AcquiringError } from '../pos/acquiring/errors.js';
import { getAcquiringProvider, registerAcquiringProvider, resetAcquiringProviders } from '../pos/acquiring/providers/index.js';
import { decodeData, sign } from '../pos/acquiring/providers/liqpay/client.js';
import {
  LIQPAY_PAYTYPES,
  LIQPAY_STATES,
  amountToCents,
  centsToAmount,
  eventOf,
  expiredDate,
  liqpayProvider,
} from '../pos/acquiring/providers/liqpay/index.js';
import { FakeLiqPay } from './helpers/fake-liqpay.js';

let fake: FakeLiqPay;
const signal = () => AbortSignal.timeout(2000);

beforeEach(() => {
  fake = new FakeLiqPay();
  vi.stubGlobal('fetch', fake.fetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetAcquiringProviders();
});

async function kindOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AcquiringError) return error.kind;
    throw error;
  }
  return 'resolved';
}

function kindOfSync(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof AcquiringError) return error.kind;
    throw error;
  }
  return 'returned';
}

describe('money crosses as two-place strings', () => {
  it('writes kopecks as LiqPay\'s amount', () => {
    expect(centsToAmount(1)).toBe('0.01');
    expect(centsToAmount(100)).toBe('1.00');
    expect(centsToAmount(123456)).toBe('1234.56');
    expect(centsToAmount(9999999)).toBe('99999.99');
  });

  it('refuses a sum that is not whole kopecks above zero', () => {
    for (const bad of [0, -100, 12.5, Number.NaN]) expect(kindOfSync(() => centsToAmount(bad))).toBe('rejected');
  });

  it('reads LiqPay\'s amount — a number or a string — as kopecks', () => {
    expect(amountToCents(3)).toBe(300);
    expect(amountToCents('3')).toBe(300);
    expect(amountToCents(7.34)).toBe(734);
    expect(amountToCents('1234.5')).toBe(123450);
    expect(amountToCents('0.01')).toBe(1);
  });

  it('does not read as money what has more than two places, a sign, or no digits', () => {
    for (const bad of ['1.005', '-1', '1e3', '', ' ', 'abc', null, undefined, {}, 1.005]) {
      expect(amountToCents(bad), String(bad)).toBeNull();
    }
  });

  it('writes the expiry as LiqPay\'s UTC date', () => {
    expect(expiredDate(new Date('2026-12-12T14:30:05.123Z'))).toBe('2026-12-12 14:30:05');
  });
});

describe('checkout', () => {
  const input = {
    ref: 'op-7-41',
    amountCents: 123456,
    description: 'Замовлення І-123 · Магазин',
    serverUrl: 'https://api.example/acq/notify',
    resultUrl: 'https://shop.example/order/abc',
    expiresAt: new Date('2026-12-12T14:30:00Z'),
  };

  it('is a POST form to LiqPay\'s page, signed, with the origin the payment page allows', () => {
    const checkout = liqpayProvider.checkout(fake.creds, input);
    expect(checkout.method).toBe('POST');
    expect(checkout.action).toBe('https://www.liqpay.ua/api/3/checkout');
    expect(checkout.formOrigin).toBe('https://www.liqpay.ua');
    expect(Object.keys(checkout.fields).sort()).toEqual(['data', 'signature']);
    expect(checkout.fields.signature).toBe(sign(fake.privateKey, checkout.fields.data));
  });

  it('asks for exactly what §13.1 says — and never a card, the buyer\'s data or LiqPay\'s own receipt', () => {
    const data = decodeData(liqpayProvider.checkout(fake.creds, input).fields.data)!;
    expect(data).toEqual({
      version: 7,
      public_key: fake.publicKey,
      action: 'pay',
      amount: '1234.56',
      currency: 'UAH',
      description: 'Замовлення І-123 · Магазин',
      order_id: 'op-7-41',
      language: 'uk',
      paytypes: LIQPAY_PAYTYPES,
      server_url: 'https://api.example/acq/notify',
      result_url: 'https://shop.example/order/abc',
      expired_date: '2026-12-12 14:30:00',
    });
    expect(data).not.toHaveProperty('rro_info');
    expect(data).not.toHaveProperty('private_key');
    expect(Object.keys(data).some((k) => k.startsWith('card') || k.startsWith('sender_'))).toBe(false);
  });

  it('leaves the expiry out when there is none', () => {
    const data = decodeData(liqpayProvider.checkout(fake.creds, { ...input, expiresAt: null }).fields.data)!;
    expect(data).not.toHaveProperty('expired_date');
  });

  it('refuses without both keys, and on a ref or description it cannot send', () => {
    expect(kindOfSync(() => liqpayProvider.checkout({ public_key: 'x' }, input))).toBe('not_configured');
    expect(kindOfSync(() => liqpayProvider.checkout({ private_key: 'x' }, input))).toBe('not_configured');
    expect(kindOfSync(() => liqpayProvider.checkout(fake.creds, { ...input, ref: ' ' }))).toBe('rejected');
    expect(kindOfSync(() => liqpayProvider.checkout(fake.creds, { ...input, ref: 'x'.repeat(256) }))).toBe('rejected');
    expect(kindOfSync(() => liqpayProvider.checkout(fake.creds, { ...input, description: '' }))).toBe('rejected');
    expect(kindOfSync(() => liqpayProvider.checkout(fake.creds, { ...input, amountCents: 0 }))).toBe('rejected');
  });
});

describe('notification', () => {
  it('reads a signed notification of this store as an event', () => {
    fake.pay('op-7-41', 1234.56);
    const event = liqpayProvider.readNotification(fake.creds, fake.notification('op-7-41'));
    expect(event).toMatchObject({
      ref: 'op-7-41',
      state: 'paid',
      providerStatus: 'success',
      amountCents: 123456,
      currency: 'UAH',
      rrn: '000123456789',
      authCode: '088012',
      cardMask: '424242*42',
      payType: 'card',
      decline: null,
    });
    expect(event.providerPaymentId).toMatch(/^\d+$/);
  });

  it('refuses one signed with another key, with its data changed, or without a signature', () => {
    fake.pay('op-7-41', 10);
    const real = fake.notification('op-7-41');
    expect(kindOfSync(() => liqpayProvider.readNotification(fake.creds, fake.notification('op-7-41', {}, 'other key')))).toBe('auth_rejected');
    const forged = fake.notification('op-7-41', { amount: 10000 });
    expect(kindOfSync(() => liqpayProvider.readNotification(fake.creds, { data: forged.data, signature: real.signature }))).toBe('auth_rejected');
    expect(kindOfSync(() => liqpayProvider.readNotification(fake.creds, { data: real.data }))).toBe('auth_rejected');
    expect(kindOfSync(() => liqpayProvider.readNotification(fake.creds, null))).toBe('auth_rejected');
  });

  it('refuses one about another store even when the signature is right', () => {
    fake.pay('op-7-41', 10);
    const other = fake.notification('op-7-41', { public_key: 'sandbox_someone_else' });
    expect(kindOfSync(() => liqpayProvider.readNotification(fake.creds, other))).toBe('auth_rejected');
  });

  it('does not read as money a notification whose amount has three places', () => {
    fake.pay('op-7-41', 10);
    const odd = fake.notification('op-7-41', { amount: '10.005' });
    expect(kindOfSync(() => liqpayProvider.readNotification(fake.creds, odd))).toBe('unknown');
  });

  it('says why a failed payment failed, as a kind', () => {
    fake.pay('op-7-42', 50, 'failure', { err_code: '9859' });
    const event = liqpayProvider.readNotification(fake.creds, fake.notification('op-7-42'));
    expect(event.state).toBe('failed');
    expect(event.decline).toBe('insufficient_funds');
    expect(event.errorCode).toBe('9859');
  });
});

describe('states', () => {
  const base = { order_id: 'op-1-1', amount: '10.00' };

  it('maps every state of LiqPay\'s pages', () => {
    const expected: Record<string, string> = {
      success: 'paid', wait_compensation: 'paid', wait_reserve: 'paid',
      failure: 'failed', error: 'failed', reversed: 'reversed',
    };
    for (const status of Object.keys(LIQPAY_STATES)) {
      expect(eventOf({ ...base, status }).state, status).toBe(expected[status] ?? 'pending');
    }
  });

  it('keeps waiting on a state it does not know — and on money not yet the shop\'s', () => {
    expect(eventOf({ ...base, status: 'subscribed' }).state).toBe('pending');
    expect(eventOf({ ...base, status: 'brand_new_state' }).state).toBe('pending');
    expect(eventOf({ ...base, status: 'wait_accept' }).state).toBe('pending');
    expect(eventOf({ ...base }).state).toBe('pending');
  });

  it('gives a decline only to a failed payment — and to a refused card the buyer may retry', () => {
    expect(eventOf({ ...base, status: 'success', err_code: '9859' }).decline).toBeNull();
    expect(eventOf({ ...base, status: 'failure' }).decline).toBe('other');
    // As the sandbox answered `status` after 4000 0000 0000 0002 (run 2026-12-14): no notification comes.
    const refused = eventOf({ ...base, status: 'try_again', err_code: 'limit', err_description: 'Limit is exceeded' });
    expect(refused.state).toBe('pending');
    expect(refused.decline).toBe('card_limit');
    expect(eventOf({ ...base, status: 'try_again' }).decline).toBeNull();
  });

  it('reads how much has gone back to the card', () => {
    expect(eventOf({ ...base, status: 'success', refund_amount: 2.5 }).refundedCents).toBe(250);
    expect(eventOf({ ...base, status: 'success' }).refundedCents).toBeNull();
  });
});

describe('status, refund and probe over the wire', () => {
  it('reads a payment, and null for one LiqPay does not have', async () => {
    fake.pay('op-7-41', 99.9);
    const event = await liqpayProvider.status({ creds: fake.creds, signal: signal() }, 'op-7-41');
    expect(event).toMatchObject({ ref: 'op-7-41', state: 'paid', amountCents: 9990 });
    expect(fake.calls.at(-1)).toEqual({ version: 7, public_key: fake.publicKey, action: 'status', order_id: 'op-7-41' });
    expect(await liqpayProvider.status({ creds: fake.creds, signal: signal() }, 'op-7-nobody')).toBeNull();
  });

  it('reads a failed payment as a payment, not as a request error', async () => {
    fake.pay('op-7-43', 20, 'failure', { err_code: '9863' });
    const event = await liqpayProvider.status({ creds: fake.creds, signal: signal() }, 'op-7-43');
    expect(event).toMatchObject({ state: 'failed', decline: 'card_restricted' });
  });

  it('refunds part, then the rest, and refuses more than is left', async () => {
    fake.pay('op-7-44', 10);
    const ctx = { creds: fake.creds, signal: signal() };
    const first = await liqpayProvider.refund(ctx, 'op-7-44', 400);
    expect(first).toMatchObject({ providerStatus: 'reversed', fromFutureTakings: false });
    expect(fake.calls.at(-1)).toMatchObject({ action: 'refund', order_id: 'op-7-44', amount: '4.00' });
    await liqpayProvider.refund(ctx, 'op-7-44', 600);
    expect(fake.payments.get('op-7-44')!.status).toBe('reversed');
    expect(await kindOf(liqpayProvider.refund(ctx, 'op-7-44', 1))).toBe('rejected');
  });

  it('tells wrong keys from a dead network', async () => {
    const wrongPrivate = { ...fake.creds, private_key: 'sandbox_wrong' };
    expect(await kindOf(liqpayProvider.status({ creds: wrongPrivate, signal: signal() }, 'op-1'))).toBe('auth_rejected');
    const wrongPublic = { ...fake.creds, public_key: 'sandbox_wrong' };
    expect(await kindOf(liqpayProvider.status({ creds: wrongPublic, signal: signal() }, 'op-1'))).toBe('auth_rejected');
    fake.failNext = 502;
    expect(await kindOf(liqpayProvider.status({ creds: fake.creds, signal: signal() }, 'op-1'))).toBe('unavailable');
    fake.failNext = 404;
    expect(await kindOf(liqpayProvider.status({ creds: fake.creds, signal: signal() }, 'op-1'))).toBe('unknown');
    fake.hangNext = true;
    expect(await kindOf(liqpayProvider.status({ creds: fake.creds, signal: AbortSignal.timeout(50) }, 'op-1'))).toBe('unavailable');
  });

  it('probes the keys with a payment nobody made, and creates nothing', async () => {
    await expect(liqpayProvider.probe(fake.creds, signal())).resolves.toBeUndefined();
    expect(fake.calls.at(-1)).toMatchObject({ action: 'status' });
    expect(fake.payments.size).toBe(0);
    expect(await kindOf(liqpayProvider.probe({ ...fake.creds, private_key: 'sandbox_wrong' }, signal()))).toBe('auth_rejected');
    expect(await kindOf(liqpayProvider.probe({}, signal()))).toBe('not_configured');
  });
});

describe('registry', () => {
  it('has LiqPay built in and lets a test replace it', () => {
    expect(getAcquiringProvider('liqpay')).toBe(liqpayProvider);
    const stand = { ...liqpayProvider, title: 'stand-in' };
    registerAcquiringProvider(stand);
    expect(getAcquiringProvider('liqpay').title).toBe('stand-in');
    resetAcquiringProviders();
    expect(getAcquiringProvider('liqpay')).toBe(liqpayProvider);
  });
});
