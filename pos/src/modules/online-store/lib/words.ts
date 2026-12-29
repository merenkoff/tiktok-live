// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Every word the module says about an order, in one place, pure — so the
// list, the card and the till's strip say the same thing, and a test can
// read them.

import type { CardAttempt, DeliveryMethod, OnlineOrder, OrderStatus, PaymentMethod } from './types';

export const STATUS_WORDS: Record<OrderStatus, string> = {
  new: 'Нове',
  confirmed: 'Підтверджене',
  packed: 'Зібране',
  shipped: 'Відправлене',
  done: 'Виконане',
  cancelled: 'Скасоване',
  expired: 'Протерміноване',
};

export const PAYMENT_WORDS: Record<PaymentMethod, string> = {
  cod_np: 'Накладений платіж (Нова Пошта)',
  iban_bank: 'Переказ на рахунок',
  card_or_payment_account: 'Переказ на картку',
  pay_on_pickup: 'Оплата в магазині при самовивозі',
  card_online: 'Карткою на сайті',
};

/** Paid when the goods are handed over — no details for the buyer (the server's `PAID_ON_HANDOVER`). */
export const PAID_ON_HANDOVER: readonly PaymentMethod[] = ['cod_np', 'pay_on_pickup'];

/** Paid by a transfer the buyer makes: the store's details are needed (the server's `PAID_BY_TRANSFER`). */
export const PAID_BY_TRANSFER: readonly PaymentMethod[] = ['iban_bank', 'card_or_payment_account'];

/**
 * What the payment means for the receipt (§7.2 of the plan, the ДПС's own
 * answers). `card_online` is read only when no real payment stands on the
 * order (`paidCardAttempt` is null): the money, if any, came another way.
 */
export const PAYMENT_RECEIPT_HINT: Record<PaymentMethod, string> = {
  cod_np: 'Чек пробивається до відправлення посилки — продайте замовлення перед тим, як віддати його Новій Пошті.',
  iban_bank: 'Переказ на банківський рахунок — чек ПРРО не потрібен; продаж усе одно списує товар.',
  card_or_payment_account: 'Переказ на картку — потрібен чек ПРРО: продайте замовлення, щойно гроші надійшли.',
  pay_on_pickup: 'Покупець платить у магазині — продайте замовлення на касі, коли віддаєте товар.',
  card_online: 'Продавайте, лише якщо гроші вже у вас, — і оберіть, як ви їх отримали.',
};

export const DELIVERY_WORDS: Record<DeliveryMethod, string> = {
  np_warehouse: 'Нова Пошта, відділення',
  np_postomat: 'Нова Пошта, поштомат',
  pickup: 'Самовивіз із магазину',
};

/** Where the parcel goes, in one line. */
export function deliveryLine(order: Pick<OnlineOrder, 'delivery'>): string {
  const d = order.delivery;
  if (d.method === 'pickup') return DELIVERY_WORDS.pickup;
  const place = [d.city_name, d.warehouse_name].filter(Boolean).join(', ');
  return place ? `${DELIVERY_WORDS[d.method]}: ${place}` : DELIVERY_WORDS[d.method];
}

/** «+380 67 123 45 67» for a Ukrainian number; anything else as stored. */
export function phoneText(digits: string): string {
  const m = /^380(\d{2})(\d{3})(\d{2})(\d{2})$/.exec(digits);
  return m ? `+380 ${m[1]} ${m[2]} ${m[3]} ${m[4]}` : `+${digits}`;
}

/** «ще 5 год 20 хв» / «ще 40 хв» / «менше хвилини» until `until`. */
export function timeLeft(until: string, now: number = Date.now()): string {
  const ms = new Date(until).getTime() - now;
  if (!(ms > 60_000)) return 'менше хвилини';
  const minutes = Math.floor(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `ще ${minutes} хв`;
  return rest === 0 ? `ще ${hours} год` : `ще ${hours} год ${rest} хв`;
}

/**
 * The reserve in words (Д16): what the shop is told about the goods this
 * order holds — or why it holds none.
 */
export function reserveText(order: Pick<OnlineOrder, 'reserve' | 'status' | 'sale_id'>, now: number = Date.now()): string {
  if (order.sale_id != null) return 'Продано — товар списано зі складу';
  if (order.status === 'cancelled') return 'Скасовано — товар у продажу';
  if (order.status === 'shipped' || order.status === 'done') return 'Товар відправлено';
  if (order.reserve.held) {
    return order.reserve.until ? `Товар зарезервовано: ${timeLeft(order.reserve.until, now)}` : 'Товар зарезервовано до відправлення';
  }
  if (order.reserve.released_at) return 'Резерв знято — товар у продажу';
  return 'Резерв минув — товар у продажу';
}

/** The next step forward the shop can take, with its button's words; null when there is none. */
export function nextStep(order: Pick<OnlineOrder, 'status' | 'sale_id' | 'delivery'>): { status: OrderStatus; label: string } | null {
  switch (order.status) {
    case 'new':
      return { status: 'confirmed', label: 'Підтвердити' };
    case 'confirmed':
      return { status: 'packed', label: 'Зібрано' };
    case 'packed':
      if (order.sale_id == null) return null;
      return order.delivery.method === 'pickup'
        ? { status: 'done', label: 'Видано покупцю' }
        : { status: 'shipped', label: 'Відправлено' };
    case 'shipped':
      return { status: 'done', label: 'Виконано' };
    default:
      return null;
  }
}

/** Whether the shop can still sell the order (the server's own rule). */
export function canSell(order: Pick<OnlineOrder, 'status' | 'sale_id' | 'items'>): boolean {
  return (
    order.sale_id == null &&
    (order.status === 'new' || order.status === 'confirmed' || order.status === 'packed') &&
    order.items.every((item) => item.variant_id != null)
  );
}

/** Whether «Скасувати» is offered (the server refuses a sold or finished order). */
export function canCancel(order: Pick<OnlineOrder, 'status' | 'sale_id'>): boolean {
  return order.sale_id == null && ['new', 'confirmed', 'packed', 'expired'].includes(order.status);
}

/** Whether the reserve can be lifted now. */
export function canRelease(order: Pick<OnlineOrder, 'reserve'>): boolean {
  return order.reserve.held;
}

/** Whether the reserve can be asked back (the server still checks the goods are free). */
export function canRestore(order: Pick<OnlineOrder, 'reserve' | 'status' | 'sale_id'>): boolean {
  return (
    !order.reserve.held &&
    order.sale_id == null &&
    ['new', 'confirmed', 'packed', 'expired'].includes(order.status)
  );
}

const EVENT_WORDS: Record<string, string> = {
  created: 'Замовлення з сайту',
  confirmed: 'Підтверджено',
  packed: 'Зібрано',
  shipped: 'Відправлено',
  done: 'Виконано',
  cancelled: 'Скасовано',
  expired: 'Резерв минув — замовлення протерміноване',
  reserve_released: 'Резерв знято',
  reserved: 'Резерв повернуто',
  paid: 'Продано на касі',
  sale_voided: 'Чек анульовано — замовлення знову не продане',
  ttn: 'Записано ТТН',
  waybill: 'Створено ТТН Нової Пошти',
  waybill_unknown: 'Нова Пошта не відповіла — накладна могла створитися',
  waybill_deleted: 'ТТН видалено',
  sold_after_close: 'Продано на касі без мережі — уже після того, як замовлення закрили',
  attention_seen: 'Позначено «Зрозуміло»',
};

/**
 * Д27: what the card says about an order a till sold offline after it was
 * cancelled or had lapsed. The sale stands — the goods left with the buyer.
 */
export function soldAfterCloseText(order: Pick<OnlineOrder, 'status'>): string {
  const why = order.status === 'expired' ? 'після того, як його резерв минув' : 'після того, як його скасували';
  return `Це замовлення продали на касі без мережі ${why}. Товар уже в покупця, чек стоїть — перевірте, чи все гаразд із замовленням і покупцем.`;
}

/** One line of the order's history. */
export function eventText(kind: string, details: Record<string, unknown>): string {
  const base = EVENT_WORDS[kind] ?? kind;
  if (kind === 'cancelled' && typeof details.reason === 'string') return `${base}: ${details.reason}`;
  if (kind === 'ttn') return typeof details.ttn === 'string' ? `${base} ${details.ttn}` : 'ТТН стерто';
  if (kind === 'waybill' && typeof details.ttn === 'string') {
    const parts = [`${base} ${details.ttn}`];
    if (typeof details.cod_uah === 'string') parts.push(`накладений платіж ${details.cod_uah} грн`);
    if (typeof details.cost_uah === 'number') parts.push(`доставка ≈ ${details.cost_uah} грн`);
    return parts.join(' · ');
  }
  if (kind === 'waybill_deleted' && typeof details.ttn === 'string') return `${base} ${details.ttn}`;
  return base;
}

/** «Олена Коваль · 2 позиції · 1 500,00 ₴»-style item count. */
export function itemsCount(order: Pick<OnlineOrder, 'items'>): string {
  const units = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const tail = units % 10;
  const teen = units % 100 >= 11 && units % 100 <= 14;
  const word = teen ? 'речей' : tail === 1 ? 'річ' : tail >= 2 && tail <= 4 ? 'речі' : 'речей';
  return `${units} ${word}`;
}

/**
 * The buyer's name split for Nova Poshta, which wants a first and a last name
 * apart: «Олена Коваль» → first «Олена», last «Коваль». The clerk sees both
 * and swaps them where the buyer wrote the surname first.
 */
export function splitBuyerName(full: string): { first: string; last: string; middle: string } {
  const words = full.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return { first: '', last: '', middle: '' };
  if (words.length === 1) return { first: words[0], last: '', middle: '' };
  if (words.length === 2) return { first: words[0], last: words[1], middle: '' };
  // «Коваль Олена Петрівна» — three words read as the documents write them.
  return { last: words[0], first: words[1], middle: words.slice(2).join(' ') };
}

/** «З ефіру · @olena_k» — an order from a broadcast buyer's personal cart (ЕФ5); null for a site order. */
export function liveSourceText(order: Pick<OnlineOrder, 'source' | 'live_buyer'>): string | null {
  if (order.source !== 'live') return null;
  const b = order.live_buyer;
  const who = b?.handle ? `@${b.handle.replace(/^@/, '')}` : (b?.nickname ?? null);
  return who ? `З ефіру · ${who}` : 'З ефіру';
}

// ── Card payment on the website (track ОП, ОП4-В) ───────────────────

/** Where one attempt stands, in the shop's words. */
export const CARD_ATTEMPT_WORDS: Record<CardAttempt['state'], string> = {
  created: 'Покупець відкрив сторінку оплати',
  pending: 'Оплата в процесі',
  paid: 'Сплачено',
  failed: 'Банк відхилив оплату',
  expired: 'Час на оплату минув',
  reversed: 'Гроші повернулися на картку',
};

/** Why the buyer's bank said no, by the server's kind (`acquiring/declines.ts`); never the acquirer's code. */
export const DECLINE_WORDS: Record<string, string> = {
  card_restricted: 'цією карткою тут платити не можна',
  insufficient_funds: 'недостатньо коштів',
  card_limit: 'ліміт картки',
  card_expired: 'термін дії картки минув',
  card_invalid: 'неправильні дані картки',
  secure_check: 'картка не пройшла підтвердження 3-D Secure',
  timed_out: 'час на підтвердження минув',
  bank_declined: 'банк не назвав причини',
  other: 'причину не названо',
};

/** Until ОП6 there is no refund from here: money goes back where it came from. */
export function cardRefundText(attempt: Pick<CardAttempt, 'refund_at'>): string {
  // A server before plata by mono names no place: its only acquirer is LiqPay.
  return `Повернути гроші — ${attempt.refund_at ?? 'у кабінеті LiqPay'}, на ту саму картку.`;
}

/** One attempt in one line: «Сплачено · картка 424242…42» / «Банк відхилив оплату: недостатньо коштів». */
export function attemptText(attempt: Pick<CardAttempt, 'state' | 'decline' | 'card_mask'>): string {
  const base = CARD_ATTEMPT_WORDS[attempt.state] ?? attempt.state;
  if (attempt.state === 'failed' && attempt.decline) {
    return `${base}: ${DECLINE_WORDS[attempt.decline] ?? DECLINE_WORDS.other}`;
  }
  const mask = cardMaskText(attempt.card_mask);
  return mask && (attempt.state === 'paid' || attempt.state === 'reversed') ? `${base} · ${mask}` : base;
}

/**
 * The card as its acquirer masks it — LiqPay «424242*42», plata by mono
 * «444403******1902»: «картка 424242…42». Null when there is none
 * or it is not a mask of digits.
 */
export function cardMaskText(mask: string | null): string | null {
  const trimmed = mask?.trim() ?? '';
  if (!/^\d[\d*\s]*\d$/.test(trimmed) || !trimmed.includes('*')) return null;
  return `картка ${trimmed.replace(/\s+/g, '').replace(/\*+/g, '…')}`;
}

/**
 * The real (not test) paid attempt no sale has taken yet: the receipt is the
 * till's at handover (ОП-Д19), and the till sells exactly this card payment.
 */
export function paidCardAttempt(order: Pick<OnlineOrder, 'payments' | 'sale_id'>): CardAttempt | null {
  if (order.sale_id != null) return null;
  return order.payments?.find((a) => a.state === 'paid' && !a.testing && a.sale_id == null) ?? null;
}

/** Why a card order has no website money for the till to take — the first line of its sale. */
export function unpaidCardText(order: Pick<OnlineOrder, 'payments'>): string {
  const attempts = order.payments ?? [];
  if (attempts.some((a) => a.state === 'reversed' && !a.testing)) return 'Гроші за оплату на сайті повернулися покупцю.';
  if (attempts.some((a) => a.state === 'paid' && a.testing)) {
    return 'Оплата на сайті була тестовою — грошей магазин не отримав.';
  }
  return 'Замовлення не оплачено карткою на сайті.';
}

/** What the list says beside a card order's payment; null for any other order. */
export function cardBadge(
  order: Pick<OnlineOrder, 'card' | 'payment' | 'status' | 'sale_id'>
): { text: string; tone: 'paid' | 'returned' | 'waiting' } | null {
  if (order.payment !== 'card_online' || !order.card) return null;
  if (order.card.paid) return { text: order.card.testing ? 'Сплачено карткою · тест' : 'Сплачено карткою', tone: 'paid' };
  // The website takes no second payment after a reversal, so it waits for nothing.
  if (order.card.reversed) return { text: 'Гроші повернуто', tone: 'returned' };
  // A confirmed or packed order can still be paid (the server's LIVE_ORDER),
  // and whoever packs it must see that the money has not come.
  if (order.sale_id == null && ['new', 'confirmed', 'packed'].includes(order.status)) return { text: 'Чекає оплати карткою', tone: 'waiting' };
  return null;
}
