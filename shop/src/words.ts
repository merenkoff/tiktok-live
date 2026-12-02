// The storefront's words for what the API says in codes.

import type { DeliveryMethod, PaymentMethod } from './types.js';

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
