// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/helpers/fake-mono.ts — monobank's acquiring API in memory, for
// the adapter's and the payment flow's tests (TechDocs/POS_ONLINE_PAYMENT_MONO.md).
// Stub `fetch` with `vi.stubGlobal('fetch', fake.fetch)`. It keeps the rules of
// their documentation that matter to us: a wrong token is 403, an unknown
// invoice 404, an invoice with a payment on it is not removed, an amount over
// what is left is not returned, and a notification is JSON signed over its bytes.
// Nothing here was seen from the real API: no token was ever used.

import crypto from 'node:crypto';

export interface FakeInvoice {
  invoiceId: string;
  status: string;
  amount: number;
  ccy: number;
  finalAmount?: number;
  reference: string;
  destination?: string;
  errCode?: string;
  failureReason?: string;
  modifiedDate?: string;
  paymentInfo?: Record<string, unknown>;
}

const json = (status: number, body: unknown) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

function keyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return { publicKey, privateKey };
}

export class FakeMono {
  token = 'uFakeMerchantToken00000000000000000000000001';
  keys = keyPair();
  invoices = new Map<string, FakeInvoice>();
  /** What `invoice/create` was asked, newest last. */
  created: Array<Record<string, unknown>> = [];
  calls: Array<{ method: string; path: string; body: Record<string, unknown> | null }> = [];
  /** The next answer is this HTTP status, once. */
  failNext: number | null = null;
  private nextId = 1;

  get creds() {
    return { token: this.token };
  }

  callsTo(path: string) {
    return this.calls.filter((c) => c.path.startsWith(path));
  }

  /** mono starts signing with another key. */
  rotateKey(): void {
    this.keys = keyPair();
  }

  /** The buyer finished on mono's page. */
  settle(invoiceId: string, status = 'success', extra: Partial<FakeInvoice> = {}): FakeInvoice {
    const invoice = this.invoices.get(invoiceId)!;
    Object.assign(invoice, {
      status,
      finalAmount: invoice.amount,
      paymentInfo: {
        maskedPan: '444403******1902',
        approvalCode: '662476',
        rrn: '060189181768',
        paymentSystem: 'visa',
        paymentMethod: 'pan',
        terminal: 'MI001088',
      },
      ...extra,
    });
    return invoice;
  }

  /** The bytes and `X-Sign` of a notification; `key` signs it (mono's own by default). */
  notification(body: unknown, key = this.keys.privateKey): { raw: Buffer; signature: string } {
    // Spaces on purpose: the signature is over the bytes, not over the object.
    const raw = Buffer.from(JSON.stringify(body, null, 2), 'utf-8');
    return { raw, signature: crypto.sign('sha256', raw, key).toString('base64') };
  }

  fetch = async (
    input: unknown,
    init?: { method?: string; headers?: Record<string, string>; body?: unknown }
  ): Promise<Response> => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const path = url.pathname;
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    this.calls.push({ method, path, body });
    if (this.failNext != null) {
      const status = this.failNext;
      this.failNext = null;
      return json(status, { errCode: 'INTERNAL', errText: 'down' });
    }
    if (init?.headers?.['x-token'] !== this.token) return json(403, { errCode: 'FORBIDDEN', errText: 'forbidden' });

    if (path === '/api/merchant/pubkey') {
      const pem = this.keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
      return json(200, { key: Buffer.from(pem).toString('base64') });
    }
    if (path === '/api/merchant/details') {
      return json(200, { merchantId: 'm1', merchantName: 'Fake', edrpou: '4242424242' });
    }
    if (path === '/api/merchant/invoice/create') {
      this.created.push(body!);
      const info = (body!.merchantPaymInfo ?? {}) as { reference?: string; destination?: string };
      const invoiceId = `p2_fake${this.nextId++}_${crypto.randomBytes(4).toString('hex')}`;
      this.invoices.set(invoiceId, {
        invoiceId,
        status: 'created',
        amount: Number(body!.amount),
        ccy: Number(body!.ccy ?? 980),
        reference: info.reference ?? '',
        destination: info.destination,
      });
      return json(200, { invoiceId, pageUrl: `https://pay.mbnk.biz/${invoiceId}` });
    }
    const invoice = this.invoices.get(String(body?.invoiceId ?? url.searchParams.get('invoiceId')));
    if (!invoice) return json(404, { errCode: 'INVOICE_NOT_FOUND', errText: 'invoice not found' });
    if (path === '/api/merchant/invoice/status') return json(200, invoice);
    if (path === '/api/merchant/invoice/remove') {
      if (invoice.status !== 'created') return json(400, { errCode: 'BAD_REQUEST', errText: 'has a payment' });
      invoice.status = 'expired';
      return json(200, '');
    }
    if (path === '/api/merchant/invoice/cancel') {
      const amount = Number(body?.amount);
      const left = invoice.finalAmount ?? invoice.amount;
      if (amount > left) return json(400, { errCode: 'BAD_REQUEST', errText: 'amount' });
      invoice.finalAmount = left - amount;
      if (invoice.finalAmount === 0) invoice.status = 'reversed';
      return json(200, { status: 'processing', createdDate: 'x', modifiedDate: 'x' });
    }
    return json(404, {});
  };
}
