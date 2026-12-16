// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// LiqPay's signature, pinned to LiqPay's own worked example (track ОП, ОП1).
//
// https://www.liqpay.ua/uk/doc/api/internet_acquiring/checkout?tab=1, read
// 2026-12-12, «Інструмент формування data і signature»: the JSON, its base64,
// the private key and the signature after base64_encode(sha3-256(...)). If
// this fails, either LiqPay changed the example or someone changed `sign` —
// look at the page before touching the expected value.

import { describe, expect, it } from 'vitest';
import { decodeData, encodeData, sign, signatureMatches } from '../pos/acquiring/providers/liqpay/client.js';

const PRIVATE_KEY = 'a4825234f4bae72a0be04eafe9e8e2bada209255';
const JSON_STRING = {
  public_key: 'i00000000',
  version: 7,
  action: 'pay',
  amount: '3',
  currency: 'UAH',
  description: 'test',
  order_id: '000001',
};
const DATA =
  'eyJwdWJsaWNfa2V5IjoiaTAwMDAwMDAwIiwidmVyc2lvbiI6NywiYWN0aW9uIjoicGF5IiwiYW1vdW50IjoiMyIsImN1cnJlbmN5IjoiVUFIIiwiZGVzY3JpcHRpb24iOiJ0ZXN0Iiwib3JkZXJfaWQiOiIwMDAwMDEifQ==';
const SIGNATURE = '0adgJ8F2Ds5HCVkcz4AlmdLMRoIJf7IxsL3QmeFRz/s=';

describe('LiqPay signature (the Checkout page example)', () => {
  it('encodes the example JSON to the example data, byte for byte', () => {
    expect(encodeData(JSON_STRING)).toBe(DATA);
    expect(decodeData(DATA)).toEqual(JSON_STRING);
  });

  it('signs with SHA3-256 by default and gets the documented signature', () => {
    expect(sign(PRIVATE_KEY, DATA)).toBe(SIGNATURE);
    expect(signatureMatches(PRIVATE_KEY, DATA, SIGNATURE)).toBe(true);
  });

  it('SHA-1 (what LiqPay\'s SDK still uses) gives another signature — kept for the sandbox run, never the default', () => {
    // Computed here from the same input, not copied from LiqPay.
    expect(sign(PRIVATE_KEY, DATA, 'sha1')).toBe('CZQ2WPZ4+rJnKdg5BT9lSsJtXZk=');
    expect(signatureMatches(PRIVATE_KEY, DATA, 'CZQ2WPZ4+rJnKdg5BT9lSsJtXZk=')).toBe(false);
  });

  it('refuses a signature of another length, another key or another data', () => {
    expect(signatureMatches(PRIVATE_KEY, DATA, SIGNATURE.slice(0, -1))).toBe(false);
    expect(signatureMatches(`${PRIVATE_KEY}x`, DATA, SIGNATURE)).toBe(false);
    expect(signatureMatches(PRIVATE_KEY, encodeData({ ...JSON_STRING, amount: '30' }), SIGNATURE)).toBe(false);
  });

  it('reads nothing from data that is not base64 of a JSON object', () => {
    expect(decodeData('not base64 ✗')).toBeNull();
    expect(decodeData(Buffer.from('[1,2]').toString('base64'))).toBeNull();
  });
});
