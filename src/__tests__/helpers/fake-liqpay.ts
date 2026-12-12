// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/helpers/fake-liqpay.ts — LiqPay's `/api/request` in memory,
// for the adapter's tests (track ОП, phase ОП1). Stub `fetch` with
// `vi.stubGlobal('fetch', fake.fetch)`. It keeps LiqPay's rules that matter to
// us: a request signed with another key is `invalid_signature`, another public
// key is `public_key_not_found`, an unknown order is `payment_not_found`, and
// a refund lowers what can still be refunded. What LiqPay really does with
// two partial refunds is the sandbox run's question (§13.3), not this fake's.

import crypto from 'node:crypto';

export interface FakeLiqPayPayment {
  order_id: string;
  payment_id: number;
  status: string;
  amount: number;
  currency: string;
  err_code?: string;
  refund_amount?: number;
  rrn_debit?: string;
  authcode_debit?: string;
  sender_card_mask2?: string;
  paytype?: string;
}

const sign = (key: string, data: string) => crypto.createHash('sha3-256').update(key + data + key).digest('base64');
const encode = (value: unknown) => Buffer.from(JSON.stringify(value), 'utf-8').toString('base64');
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export class FakeLiqPay {
  publicKey = 'sandbox_i00000000';
  privateKey = 'sandbox_secret_key_for_tests';
  payments = new Map<string, FakeLiqPayPayment>();
  calls: Array<Record<string, unknown>> = [];
  /** The next answer is this HTTP status with a text body, once. */
  failNext: number | null = null;
  /** The next call never answers until it is aborted, once. */
  hangNext = false;
  private nextId = 1000;

  get creds() {
    return { public_key: this.publicKey, private_key: this.privateKey };
  }

  /** A payment as LiqPay would hold it after the buyer finished on its page. */
  pay(order_id: string, amount: number, status = 'success', extra: Partial<FakeLiqPayPayment> = {}): FakeLiqPayPayment {
    const payment: FakeLiqPayPayment = {
      order_id,
      payment_id: this.nextId++,
      status,
      amount,
      currency: 'UAH',
      rrn_debit: '000123456789',
      authcode_debit: '088012',
      sender_card_mask2: '424242*42',
      paytype: 'card',
      ...extra,
    };
    this.payments.set(order_id, payment);
    return payment;
  }

  /** The body of LiqPay's notification about `order_id`, signed with `key` (this shop's by default). */
  notification(order_id: string, overrides: Record<string, unknown> = {}, key = this.privateKey) {
    const payment = this.payments.get(order_id);
    const body = { version: 7, public_key: this.publicKey, action: 'pay', ...payment, ...overrides };
    const data = encode(body);
    return { data, signature: sign(key, data) };
  }

  fetch = async (_url: unknown, init?: { body?: unknown; signal?: AbortSignal | null }): Promise<Response> => {
    if (this.hangNext) {
      this.hangNext = false;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }
    if (this.failNext != null) {
      const status = this.failNext;
      this.failNext = null;
      return new Response('upstream down', { status });
    }
    const form = new URLSearchParams(String(init?.body ?? ''));
    const data = form.get('data') ?? '';
    const signature = form.get('signature') ?? '';
    let params: Record<string, unknown>;
    try {
      params = JSON.parse(Buffer.from(data, 'base64').toString('utf-8')) as Record<string, unknown>;
    } catch {
      return json(200, { result: 'error', status: 'error', err_code: 'err_wrong', err_description: 'Невірно вказано параметр' });
    }
    this.calls.push(params);
    if (signature !== sign(this.privateKey, data)) {
      return json(200, { result: 'error', status: 'error', err_code: 'invalid_signature', err_description: 'Невірний підпис запиту' });
    }
    if (params.public_key !== this.publicKey) {
      return json(200, { result: 'error', status: 'error', err_code: 'public_key_not_found', err_description: 'Не знайдено public_key' });
    }
    const payment = this.payments.get(String(params.order_id));
    if (params.action === 'status') {
      if (!payment) {
        return json(200, { result: 'error', status: 'error', err_code: 'payment_not_found', err_description: 'Платіж не знайдено' });
      }
      return json(200, { result: payment.err_code ? 'error' : 'ok', action: 'pay', ...payment });
    }
    if (params.action === 'refund') {
      const amount = Number(params.amount);
      if (!payment) {
        return json(200, { result: 'error', status: 'error', err_code: 'payment_not_found', err_description: 'Платіж не знайдено' });
      }
      const left = payment.amount - (payment.refund_amount ?? 0);
      if (!(amount > 0) || amount > left + 1e-9) {
        return json(200, { result: 'error', status: 'error', err_code: 'err_amount_hold', err_description: 'Сума не може бути більше суми платежу' });
      }
      payment.refund_amount = Math.round(((payment.refund_amount ?? 0) + amount) * 100) / 100;
      if (Math.abs(payment.refund_amount - payment.amount) < 1e-9) payment.status = 'reversed';
      return json(200, { result: 'ok', action: 'refund', payment_id: payment.payment_id, status: 'reversed', wait_amount: false });
    }
    return json(200, { result: 'error', status: 'error', err_code: 'err_api_action', err_description: 'Не переданий параметр action' });
  };
}
