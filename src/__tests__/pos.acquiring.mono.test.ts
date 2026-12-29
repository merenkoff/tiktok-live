// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The plata by mono adapter against a fake API (TechDocs/POS_ONLINE_PAYMENT_MONO.md):
// what it asks for, which signature it trusts, how states, amounts and refusals
// become ours. The one thing taken from mono itself is the signature example of
// their documentation, checked byte for byte.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'node:crypto';
import { AcquiringError } from '../pos/acquiring/errors.js';
import { MONO_DECLINES, monoDecline } from '../pos/acquiring/declines.js';
import { getAcquiringProvider } from '../pos/acquiring/providers/index.js';
import { readPublicKey, signatureMatches } from '../pos/acquiring/providers/mono/client.js';
import { eventOf, monoProvider, resetMonoKeys } from '../pos/acquiring/providers/mono/index.js';
import { FakeMono } from './helpers/fake-mono.js';

const signal = () => AbortSignal.timeout(5000);
const kindOf = async (call: Promise<unknown>) => {
  try {
    await call;
    return 'ok';
  } catch (error) {
    return error instanceof AcquiringError ? error.kind : `other: ${String(error)}`;
  }
};

let fake: FakeMono;
beforeEach(() => {
  fake = new FakeMono();
  resetMonoKeys();
  vi.stubGlobal('fetch', fake.fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const ctx = () => ({ creds: fake.creds, signal: signal() });
const INPUT = {
  ref: 'op7-0a1b2c3d',
  amountCents: 45000,
  description: 'Замовлення І-7, Evelin Kids',
  serverUrl: 'https://api.example.test/api/pos/public/acquiring/mono/notify',
  resultUrl: 'https://shop.example.test/evelin/order/u-1',
};

describe('mono: the documented signature', () => {
  // monobank.ua/api-docs/acquiring/dev/webhooks/verify, read 2026-12-29: the example's key, X-Sign and body.
  const KEY =
    'LS0tLS1CRUdJTiBQVUJMSUMgS0VZLS0tLS0KTUZrd0V3WUhLb1pJemowQ0FRWUlLb1pJemowREFRY0RRZ0FFQUc1LzZ3NnZubGJZb0ZmRHlYWE4vS29CbVVjTgo3NWJSUWg4MFBhaEdldnJoanFCQnI3OXNSS0JSbnpHODFUZVQ5OEFOakU1c0R3RmZ5Znhub0ZJcmZBPT0KLS0tLS1FTkQgUFVCTElDIEtFWS0tLS0tCg==';
  const SIGN =
    'MEUCIQC/mVKhi8FKoayul2Mim3E2oaIOCNJk5dEXxTqbkeJSOQIgOM0hsW0qcP2H8iXy1aQYpmY0SJWEaWur7nQXlKDCFxA=';
  const BODY = `{
  "invoiceId": "p2_9ZgpZVsl3",
  "status": "created",
  "failureReason": "string",
  "amount": 4200,
  "ccy": 980,
  "finalAmount": 4200,
  "createdDate": "2019-08-24T14:15:22Z",
  "modifiedDate": "2019-08-24T14:15:22Z",
  "reference": "84d0070ee4e44667b31371d8f8813947",
  "cancelList": [
    {
      "status": "processing",
      "amount": 4200,
      "ccy": 980,
      "createdDate": "2019-08-24T14:15:22Z",
      "modifiedDate": "2019-08-24T14:15:22Z",
      "approvalCode": "662476",
      "rrn": "060189181768",
      "extRef": "635ace02599849e981b2cd7a65f417fe"
    }
  ]
}`;

  it('verifies over the exact bytes and nothing else', () => {
    const key = readPublicKey(KEY)!;
    expect(signatureMatches(key, Buffer.from(BODY), SIGN)).toBe(true);
    expect(signatureMatches(key, Buffer.from(JSON.stringify(JSON.parse(BODY))), SIGN)).toBe(false);
    expect(signatureMatches(key, Buffer.from(BODY), 'not base64 of DER')).toBe(false);
    expect(readPublicKey('bm90IGEga2V5')).toBeNull();
    expect(readPublicKey(undefined)).toBeNull();
  });
});

describe('mono: opening and closing a page', () => {
  it('asks for an invoice in whole kopecks with our ref, addresses and deadline — and no card or buyer data', async () => {
    const page = await monoProvider.openPage(ctx(), { ...INPUT, expiresAt: new Date(Date.now() + 30 * 60_000) });
    expect(page.url).toBe(`https://pay.mbnk.biz/${page.providerPaymentId}`);
    const [body] = fake.created;
    expect(body).toMatchObject({
      amount: 45000,
      ccy: 980,
      paymentType: 'debit',
      redirectUrl: INPUT.resultUrl,
      webHookUrl: INPUT.serverUrl,
      merchantPaymInfo: { reference: INPUT.ref, destination: INPUT.description },
    });
    expect(body.validity).toBeGreaterThan(29 * 60);
    expect(body.validity).toBeLessThanOrEqual(30 * 60);
    expect(Object.keys(body).sort()).toEqual(
      ['amount', 'ccy', 'merchantPaymInfo', 'paymentType', 'redirectUrl', 'validity', 'webHookUrl'].sort()
    );
  });

  it('refuses what it cannot send, before any call', async () => {
    expect(await kindOf(monoProvider.openPage(ctx(), { ...INPUT, amountCents: 0 }))).toBe('rejected');
    expect(await kindOf(monoProvider.openPage(ctx(), { ...INPUT, amountCents: 10.5 }))).toBe('rejected');
    expect(await kindOf(monoProvider.openPage(ctx(), { ...INPUT, ref: ' ' }))).toBe('rejected');
    expect(await kindOf(monoProvider.openPage({ creds: {}, signal: signal() }, INPUT))).toBe('not_configured');
    expect(fake.calls).toHaveLength(0);
  });

  it('tells a wrong token from mono being away', async () => {
    expect(await kindOf(monoProvider.openPage({ creds: { token: 'other' }, signal: signal() }, INPUT))).toBe('auth_rejected');
    fake.failNext = 500;
    expect(await kindOf(monoProvider.openPage(ctx(), INPUT))).toBe('unavailable');
    fake.failNext = 429;
    expect(await kindOf(monoProvider.openPage(ctx(), INPUT))).toBe('unavailable');
    fake.failNext = 400;
    expect(await kindOf(monoProvider.openPage(ctx(), INPUT))).toBe('rejected');
  });

  it('closes an unpaid page and not one with a payment on it', async () => {
    const open = await monoProvider.openPage(ctx(), INPUT);
    expect(await monoProvider.closePage(ctx(), open.providerPaymentId)).toBe(true);
    const paid = await monoProvider.openPage(ctx(), INPUT);
    fake.settle(paid.providerPaymentId, 'processing');
    expect(await monoProvider.closePage(ctx(), paid.providerPaymentId)).toBe(false);
    fake.failNext = 503;
    expect(await kindOf(monoProvider.closePage(ctx(), paid.providerPaymentId))).toBe('unavailable');
  });
});

describe('mono: what it says about a payment', () => {
  const base = { invoiceId: 'p2_1', amount: 45000, ccy: 980, reference: 'op7' };

  it('reads states, money and the card', () => {
    const paid = eventOf({
      ...base,
      status: 'success',
      finalAmount: 40000,
      paymentInfo: { maskedPan: '444403******1902', approvalCode: '662476', rrn: '0601', paymentMethod: 'apple' },
    });
    expect(paid).toMatchObject({
      ref: 'op7', providerPaymentId: 'p2_1', state: 'paid', amountCents: 45000, currency: 'UAH', refundedCents: 5000,
      rrn: '0601', authCode: '662476', cardMask: '444403******1902', payType: 'apple', decline: null,
    });
    expect(eventOf({ ...base, status: 'reversed', finalAmount: 0 })).toMatchObject({ state: 'reversed', refundedCents: 45000 });
    // The page is open and nobody has paid: no payment is under way yet.
    expect(eventOf({ ...base, status: 'created' }).state).toBe('created');
    for (const status of ['processing', 'hold', 'something_new']) {
      expect(eventOf({ ...base, status }).state, status).toBe('pending');
    }
    expect(eventOf({ ...base, status: 'failure', errCode: '59' })).toMatchObject({ state: 'failed', decline: 'insufficient_funds', errorCode: '59' });
    expect(eventOf({ ...base, status: 'expired' })).toMatchObject({ state: 'failed', decline: 'timed_out' });
    expect(eventOf({ ...base, ccy: 840, status: 'success' }).currency).toBe('840');
  });

  it('does not read as money what is not whole kopecks', () => {
    for (const amount of [undefined, '45000', 450.5, -1]) {
      expect(() => eventOf({ ...base, amount, status: 'success' }), String(amount)).toThrow(AcquiringError);
    }
    expect(() => eventOf({ ...base, reference: undefined, status: 'success' })).toThrow(AcquiringError);
  });

  it('asks a state by the invoice, and says there is no payment while nobody paid', async () => {
    const { providerPaymentId: id } = await monoProvider.openPage(ctx(), INPUT);
    expect(await monoProvider.status(ctx(), INPUT.ref, id)).toBeNull();
    expect(await monoProvider.status(ctx(), INPUT.ref, null)).toBeNull();
    expect(await monoProvider.status(ctx(), INPUT.ref, 'p2_nobody')).toBeNull();
    fake.settle(id);
    expect(await monoProvider.status(ctx(), INPUT.ref, id)).toMatchObject({ ref: INPUT.ref, state: 'paid', amountCents: 45000 });
    fake.failNext = 502;
    expect(await kindOf(monoProvider.status(ctx(), INPUT.ref, id))).toBe('unavailable');
  });

  it('returns money by the invoice, in part and whole', async () => {
    const { providerPaymentId: id } = await monoProvider.openPage(ctx(), INPUT);
    fake.settle(id);
    expect(await monoProvider.refund(ctx(), INPUT.ref, 5000, id)).toMatchObject({ providerStatus: 'processing', fromFutureTakings: null });
    expect(fake.callsTo('/api/merchant/invoice/cancel').at(-1)!.body).toEqual({ invoiceId: id, extRef: INPUT.ref, amount: 5000 });
    expect(await kindOf(monoProvider.refund(ctx(), INPUT.ref, 45000, id))).toBe('rejected');
    expect(await kindOf(monoProvider.refund(ctx(), INPUT.ref, 5000, null))).toBe('rejected');
    await monoProvider.refund(ctx(), INPUT.ref, 40000, id);
    expect(await monoProvider.status(ctx(), INPUT.ref, id)).toMatchObject({ state: 'reversed' });
  });
});

describe('mono: whose notification it is', () => {
  const body = { invoiceId: 'p2_1', status: 'success', amount: 45000, ccy: 980, reference: 'op7' };

  it('trusts bytes signed with mono\'s key and asks for that key once', async () => {
    const good = fake.notification(body);
    for (let i = 0; i < 3; i += 1) {
      expect(await monoProvider.readNotification(fake.creds, good, signal())).toMatchObject({ ref: 'op7', state: 'paid' });
    }
    expect(fake.callsTo('/api/merchant/pubkey')).toHaveLength(1);

    const forged = fake.notification(body, crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey);
    const changed = { ...good, raw: Buffer.from(good.raw.toString().replace('45000', '45001')) };
    for (const message of [forged, changed, { ...good, signature: null }, null, { raw: 'text', signature: 'x' }]) {
      expect(await kindOf(monoProvider.readNotification(fake.creds, message, signal()))).toBe('auth_rejected');
    }
    // A stream of forged messages does not make us ask mono on every one.
    expect(fake.callsTo('/api/merchant/pubkey')).toHaveLength(1);
  });

  it('asks for the key again when mono has changed it, after a pause', async () => {
    await monoProvider.readNotification(fake.creds, fake.notification(body), signal());
    fake.rotateKey();
    const after = fake.notification(body);
    expect(await kindOf(monoProvider.readNotification(fake.creds, after, signal()))).toBe('auth_rejected');
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 6 * 60_000 });
    expect(await monoProvider.readNotification(fake.creds, after, signal())).toMatchObject({ state: 'paid' });
  });

  it('says «cannot tell now» when mono does not give its key', async () => {
    fake.failNext = 500;
    expect(await kindOf(monoProvider.readNotification(fake.creds, fake.notification(body), signal()))).toBe('unavailable');
  });

  it('names what an unverified message claims, and nothing for one it cannot read', () => {
    expect(monoProvider.claim(fake.notification(body))).toMatchObject({ ref: 'op7', providerStatus: 'success', keyId: null });
    for (const message of [undefined, null, {}, { raw: Buffer.from('nope'), signature: null }, { raw: Buffer.from('{}'), signature: null }]) {
      expect(monoProvider.claim(message)).toBeNull();
    }
  });
});

describe('mono: the token', () => {
  it('is proved by the merchant\'s own details, creating nothing', async () => {
    await monoProvider.probe(fake.creds, signal());
    expect(fake.invoices.size).toBe(0);
    expect(await kindOf(monoProvider.probe({ token: 'wrong' }, signal()))).toBe('auth_rejected');
    expect(await kindOf(monoProvider.probe({}, signal()))).toBe('not_configured');
    fake.failNext = 400;
    // Not a word about the token: it must not be taken away for it.
    expect(await kindOf(monoProvider.probe(fake.creds, signal()))).toBe('unknown');
  });

  it('is told apart by a fingerprint that is not the token', () => {
    const id = monoProvider.keyId(fake.creds);
    expect(id).toMatch(/^mono-[0-9a-f]{24}$/);
    expect(id).not.toContain(fake.token.slice(0, 8));
    expect(monoProvider.keyId({ token: 'other' })).not.toBe(id);
  });

  it('is in the registry', () => {
    expect(getAcquiringProvider('mono')).toBe(monoProvider);
  });
});

describe('mono declines', () => {
  it('reads the codes a buyer can act on, and `other` for the rest', () => {
    expect(monoDecline('59')).toBe('insufficient_funds');
    expect(monoDecline(57)).toBe('card_restricted');
    expect(monoDecline('51')).toBe('card_expired');
    expect(monoDecline('1034')).toBe('secure_check');
    expect(monoDecline('8001')).toBe('timed_out');
    // The shop's settings, mono's own faults, the buyer closing the page.
    for (const code of ['67', '74', '98', '1000', '8002', '', null, undefined, 'constructor']) {
      expect(monoDecline(code), String(code)).toBe('other');
    }
    expect(Object.keys(MONO_DECLINES)).toHaveLength(new Set(Object.keys(MONO_DECLINES)).size);
  });
});
