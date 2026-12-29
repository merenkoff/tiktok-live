// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/fiscal/dps/payments.ts
//
// Our payment methods → the ДПС `PAYFORMCD` list: 0 готівка, 1 банківська
// картка (examples «Опис всіх елементів», «Два податки»), and for a bank
// transfer by QR the 306 Cashalot itself uses (support answer 11; the schema
// also lists 100000 «Безготівковий платіжний інструмент»).
//
// A card paid on the store's website is «Інтернет еквайринг» in row 19
// (TechDocs/POS_ONLINE_PAYMENT.md §16), whichever acquirer took it.

import type { FiscalDocPayment } from '../types.js';

export interface DpsPayForm {
  PAYFORMCD: number;
  PAYFORMNM: string;
}

const FORMS: Readonly<Record<FiscalDocPayment['method'], DpsPayForm>> = {
  cash: { PAYFORMCD: 0, PAYFORMNM: 'ГОТІВКА' },
  card: { PAYFORMCD: 1, PAYFORMNM: 'КАРТКА' },
  qr: { PAYFORMCD: 306, PAYFORMNM: 'Переказ за QR-кодом (IBAN)' },
};

/**
 * The buyer's card on the website. The name is Cashalot's own (its blog of
 * 28.02.2025) and Checkbox's. The CODE is not written down anywhere we could
 * read, so Cashalot's support is asked (ОП-Д22): until they answer it is 1, the
 * bank card the buyer did pay with. Their answer changes this one line.
 */
const INTERNET_ACQUIRING: DpsPayForm = { PAYFORMCD: 1, PAYFORMNM: 'Інтернет еквайринг' };

export function payForm(method: FiscalDocPayment['method'], means?: FiscalDocPayment['means']): DpsPayForm {
  if (method === 'card' && means === 'internet_acquiring') return INTERNET_ACQUIRING;
  return FORMS[method];
}
