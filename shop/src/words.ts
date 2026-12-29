// The storefront's words for what the API says in codes.

import type { DeclineKind, DeliveryMethod, PaymentMethod, Shop, ShopCard } from './types.js';

export const DELIVERY_WORDS: Record<DeliveryMethod, string> = {
  np_warehouse: 'Нова Пошта — відділення',
  np_postomat: 'Нова Пошта — поштомат',
  pickup: 'Самовивіз',
};

export const PAYMENT_WORDS: Record<PaymentMethod, string> = {
  cod_np: 'Накладений платіж — оплата при отриманні на Новій Пошті',
  iban_bank: 'Передоплата на рахунок',
  card_or_payment_account: 'Передоплата на картку',
  pay_on_pickup: 'Оплата при отриманні в магазині',
  card_online: 'Оплата карткою на сайті',
};

/**
 * Card payment by whose page it is paid on. mono's are its brand book's words for
 * a name without a logo: never the name alone, and never «monobank» — a card of
 * any bank pays (monobank.ua/knowledge-base/acquiring/online/brandbook, read
 * 2026-12-29). LiqPay's name no payment system: we have not checked which ones
 * its page offers a store (ОП-Д36).
 */
export const CARD_WORDS: Record<ShopCard['provider'], { option: string; page: string }> = {
  mono: { option: 'plata by mono (оплата карткою, Apple Pay, Google Pay)', page: 'plata by mono' },
  liqpay: { option: 'Оплата карткою на сайті — через LiqPay', page: 'LiqPay' },
};

/** How a way to pay is called on this store's pages. */
export function paymentWords(shop: Pick<Shop, 'card'>, method: PaymentMethod): string {
  if (method === 'card_online' && shop.card) return CARD_WORDS[shop.card.provider].option;
  return PAYMENT_WORDS[method] ?? '';
}

/** Why a card was refused and what to do about it — never the acquirer's code. */
export const DECLINE_WORDS: Record<DeclineKind, string> = {
  card_restricted:
    'Цією карткою тут оплатити не вийшло. Якщо це картка дитячих виплат, банк може не пропускати оплату в цьому магазині. Спробуйте іншу картку.',
  insufficient_funds: 'На картці недостатньо коштів. Поповніть її або спробуйте іншу.',
  card_limit: 'Перевищено ліміт картки на оплати в інтернеті. Змініть його в застосунку банку або спробуйте іншу картку.',
  card_expired: 'Строк дії картки минув. Спробуйте іншу картку.',
  card_invalid: 'Дані картки введено неправильно. Перевірте номер, строк дії і CVV.',
  secure_check: 'Банк не отримав вашого підтвердження оплати. Спробуйте ще раз і підтвердьте її в застосунку банку.',
  timed_out: 'Час на оплату минув.',
  bank_declined: 'Банк відхилив оплату. Спробуйте іншу картку або зателефонуйте у свій банк.',
  other: 'Банк не назвав причини. Спробуйте ще раз або іншою карткою.',
};

/**
 * `cod_np` at a pickup, for a store that offers no `pay_on_pickup`: the
 * buyer pays on collection, at the till, and the server files the order as
 * `pay_on_pickup` (Д21). Also how an older order of that kind reads.
 */
export const COD_AT_PICKUP = 'Оплата при отриманні в магазині';

/** The Ukrainian plural: 1 товар, 2 товари, 5 товарів. */
export function plural(n: number, one: string, few: string, many: string): string {
  const tail = n % 10;
  const teen = n % 100 >= 11 && n % 100 <= 14;
  return teen ? many : tail === 1 ? one : tail >= 2 && tail <= 4 ? few : many;
}

/** «3 товари», «1 товар», «12 товарів». */
export function goodsCount(n: number): string {
  return `${n} ${plural(n, 'товар', 'товари', 'товарів')}`;
}
