// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Test data: a settings view as the server answers it, with a short appendix.

import type { AcquirerChoice, AcquiringView, ChildCardList } from './types';

export const LIST: ChildCardList = {
  act: 'додаток 1 до Порядку № 1751',
  edition_of: '2026-11-13',
  read_on: '2026-12-28',
  source_url: 'https://zakon.rada.gov.ua/laws/show/1751-2001-%D0%BF',
  codes: [
    { mcc: '5641', title: 'Дитячий одяг' },
    { mcc: '5651', title: 'Сімейний одяг' },
    { mcc: '5661', title: 'Взуттєві магазини: спеціалізоване дитяче взуття' },
  ],
};

/** The acquirers as a server with plata by mono lists them. */
export const ACQUIRERS: AcquirerChoice[] = [
  { id: 'liqpay', title: 'LiqPay', keys: [], asks_testing: false },
  { id: 'mono', title: 'plata by mono', keys: [], asks_testing: true },
];

export function view(over: Partial<AcquiringView> = {}): AcquiringView {
  return {
    provider: 'liqpay',
    title: 'LiqPay',
    enabled: false,
    secrets_set: false,
    public_key: null,
    testing: false,
    test_token: null,
    checked_at: null,
    receipt_at: 'payment',
    programs: {},
    child_card_list: LIST,
    blocked: null,
    ready: false,
    ...over,
  };
}
