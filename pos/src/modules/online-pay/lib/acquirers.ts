// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// How the page speaks about each acquirer (track ОП,
// TechDocs/POS_ONLINE_PAYMENT_MONO.md). LiqPay has a pair of keys, plata by
// mono one token, so the sentences differ in more than the name. What the server
// refuses is in the server's words, not here.

export interface AcquirerWords {
  /** The heading of the keys block. */
  heading: string;
  /** «Не збережено: …». */
  keys: string;
  /** «немає …». */
  missing: string;
  /** No keys yet: where to take them. */
  none: string;
  test: string;
  real: string;
  /** Before the date of the last check. */
  accepted: string;
  /** Right after a check. */
  acceptedNow: string;
  /** Under the switch until the keys are checked. */
  switchAfter: string;
  clearTitle: string;
  /** «Покупець платить карткою на …». */
  page: string;
}

const LIQPAY: AcquirerWords = {
  heading: 'Ключі LiqPay',
  keys: 'ключі LiqPay',
  missing: 'ключів LiqPay',
  none: 'Ключів ще немає. Візьміть їх у кабінеті LiqPay, у налаштуваннях магазину → API.',
  test: 'Тестові ключі — без грошей і без чека.',
  real: 'Справжні ключі.',
  accepted: 'LiqPay прийняв їх',
  acceptedNow: 'LiqPay прийняв ключі.',
  switchAfter: 'Увімкнути можна після того, як LiqPay прийме ключі.',
  clearTitle: 'Прибрати ключі LiqPay?',
  page: 'сторінці LiqPay',
};

const MONO: AcquirerWords = {
  heading: 'Токен plata by mono',
  keys: 'токен plata by mono',
  missing: 'токена plata by mono',
  none: 'Токена ще немає. Візьміть його в бізнес-кабінеті web.monobank.ua, у налаштуваннях інтернет-еквайрингу.',
  test: 'Тестовий токен — без грошей і без чека.',
  real: 'Справжній токен.',
  accepted: 'monobank прийняв його',
  acceptedNow: 'monobank прийняв токен.',
  switchAfter: 'Увімкнути можна після того, як monobank прийме токен.',
  clearTitle: 'Прибрати токен plata by mono?',
  page: 'сторінці plata by mono',
};

export function wordsOf(provider: string): AcquirerWords {
  return provider === 'mono' ? MONO : LIQPAY;
}
