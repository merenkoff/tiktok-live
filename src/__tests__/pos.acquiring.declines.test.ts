// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Why a card was refused, in kinds (track ОП, ОП1). Every card-decline code of
// LiqPay's list of errors (https://www.liqpay.ua/uk/doc/api/errors, read
// 2026-12-12) has a kind; anything else is `other`.

import { describe, expect, it } from 'vitest';
import { LIQPAY_DECLINES, liqpayDecline } from '../pos/acquiring/declines.js';

/** The codes of LiqPay's page that are about a card or a buyer's step, as they stand on the page. */
const CARD_DECLINE_CODES = [
  'limit', 'frod', 'decline',
  'err_card', 'err_card_type', 'err_card_country', 'err_card_liqpay_def', 'payment_err_sender_card',
  'err_payment_currency', 'err_mpi', 'err_cache',
  'expired_phone', 'expired_3ds', 'expired_otp', 'expired_cvv', 'expired_p24', 'expired_sender', 'expired_pin',
  'expired_ivr', 'expired_captcha', 'expired_password', 'expired_senderapp', 'expired_prepared', 'expired_mp',
  'expired_qr',
  '5', '105', '107', '110', '111', '112', '2903', '3914',
  '9851', '9852', '9854', '9855', '9857', '9859', '9860', '9861', '9863', '9868', '9872', '9882', '9961', '9989',
];

describe('LiqPay declines', () => {
  it('gives every card-decline code of the page a kind', () => {
    for (const code of CARD_DECLINE_CODES) {
      expect(Object.prototype.hasOwnProperty.call(LIQPAY_DECLINES, code), code).toBe(true);
    }
    expect(Object.keys(LIQPAY_DECLINES).sort()).toEqual([...CARD_DECLINE_CODES].sort());
  });

  it('reads the codes a buyer can act on as the kinds they are', () => {
    expect(liqpayDecline('9859')).toBe('insufficient_funds');
    expect(liqpayDecline(9859)).toBe('insufficient_funds');
    expect(liqpayDecline('9863')).toBe('card_restricted');
    expect(liqpayDecline('9857')).toBe('card_restricted');
    expect(liqpayDecline('9861')).toBe('card_limit');
    expect(liqpayDecline('9851')).toBe('card_expired');
    expect(liqpayDecline('9852')).toBe('card_invalid');
    expect(liqpayDecline('5')).toBe('secure_check');
    expect(liqpayDecline('expired_3ds')).toBe('timed_out');
    expect(liqpayDecline('frod')).toBe('bank_declined');
  });

  it('says `other` for no code, a request error and a code it has never seen', () => {
    expect(liqpayDecline(null)).toBe('other');
    expect(liqpayDecline(undefined)).toBe('other');
    expect(liqpayDecline('invalid_signature')).toBe('other');
    expect(liqpayDecline('9999')).toBe('other');
    expect(liqpayDecline('constructor')).toBe('other');
  });
});
