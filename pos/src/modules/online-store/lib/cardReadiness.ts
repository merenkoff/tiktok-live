// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Whether card payment on the website can be offered now (track ОП, ОП4-В):
// the shop's settings ask it of the `online-pay` module's own route, read-only.
// A 404 means the module is not connected — the store's settings then show no
// «Карткою на сайті» unless it was chosen already. Any other failure is «we do
// not know», and the page says nothing it could not stand behind.

import { posRequest, statusOf } from './hostPlatform';

export type CardReadiness =
  | { connected: false }
  | {
      connected: true;
      ready: boolean;
      /** Test keys: only the test link offers it, never a buyer. */
      testing: boolean;
      reason: string | null;
    };

const notReady = (title: string) => `введіть і перевірте ключі ${title} та ввімкніть оплату.`;

const testingWords = (title: string) =>
  `ключі ${title} тестові — оплату бачить лише той, хто відкрив тестове посилання.`;

interface AcquiringAnswer {
  title?: unknown;
  ready?: unknown;
  testing?: unknown;
  blocked?: { text?: unknown } | null;
}

/** Null — the answer could not be read; the page then draws no verdict. */
export async function readCardReadiness(): Promise<CardReadiness | null> {
  try {
    const view = await posRequest<AcquiringAnswer>('get', '/online-pay/settings');
    const testing = view.testing === true;
    const title = typeof view.title === 'string' && view.title ? view.title : 'LiqPay';
    if (view.ready === true) return { connected: true, ready: true, testing, reason: testing ? testingWords(title) : null };
    const text = typeof view.blocked?.text === 'string' && view.blocked.text.trim() ? view.blocked.text : notReady(title);
    return { connected: true, ready: false, testing, reason: text };
  } catch (e) {
    return statusOf(e) === 404 ? { connected: false } : null;
  }
}

/** The page of the module, in the cabinet. */
export const CARD_SETTINGS_HREF = '/admin/online-pay';
