// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/online-store/orders.service.ts — orders from the storefront
// (track ІМ, phase ІМ2; migration 131, TechDocs/POS_ONLINE_STORE.md §11).
//
// Rules that are easy to get backwards:
//
// - **The reserve is a predicate** (`pos_stock_reserved`, redefined by 131): a
//   live, unsold order holds its lines until `reserved_until` (a new one, Д16
//   — 24 hours by default) or until it is shipped or cancelled (a confirmed
//   one). Nothing has to notice that a hold lapsed; the cron that marks such
//   an order `expired` only tidies the list.
// - **The owner sees every reserve and can lift it** (Д16): «Зняти резерв»
//   puts the goods back on sale and keeps the order; «Повернути резерв» takes
//   them again only while they are still free.
// - **Two buyers, one last dress**: an order locks the `pos_stock` rows of its
//   variants before it reads what is free, so the second waits for the first
//   and then sees its reserve — one of them gets a 409 naming the dress.
// - **The phone finds or makes the customer, and changes nobody** (Д10): an
//   existing customer's name and discount stay as the shop wrote them, or a
//   stranger could rename anyone whose number they know.
// - **An order is closed by an ordinary sale** (`completeSaleTx` with
//   `online_order_id`, the pre-order pattern): the lines and prices come from
//   here, never from the till; the sale moves the stock, so the order stops
//   holding in the same transaction.
// - Nothing here tells a buyer how many are left (Д17).

import { pool } from '../../db.js';
import { logger } from '../../logger.js';
import { nextCounterValue } from '../core/counters.js';
import { emitClaims } from '../live-desk.service.js';
import { FREE_QTY_SQL, SHOP_VISIBLE_SQL } from './sql.js';
import {
  cardPaymentView,
  FAILED_WATCH_MINUTES,
  markPaymentAttentionSeenTx,
  orderPayments,
  PAID_UNSOLD_SQL,
  PAYMENT_ATTENTION_EXISTS_SQL,
  PAYMENT_ATTENTION_SQL,
  paymentAttentionOf,
  type CardPaymentView,
  type OrderPaymentRow,
  type PaymentAttention,
} from '../acquiring/order-payment.js';
import {
  DELIVERY_METHODS,
  PAID_BY_TRANSFER,
  type DeliveryMethod,
  type PaymentMethod,
  type ShopStore,
} from './settings.service.js';

export type DbClient = { query: typeof pool.query };

// ── limits ──────────────────────────────────────────────────────────

export const MAX_LINES = 30;
export const MAX_QUANTITY = 10;
const NAME_MAX = 100;
const COMMENT_MAX = 500;
const PLACE_MAX = 200;
const REASON_MAX = 300;
/** Orders a store accepts in `STORE_WINDOW_MS` before it says «зачекайте». */
export const MAX_PER_STORE_WINDOW = 60;
const STORE_WINDOW_MS = 10 * 60 * 1000;
/** Orders one phone may place in `PHONE_WINDOW_MS`. */
export const MAX_PER_PHONE_WINDOW = 5;
const PHONE_WINDOW_MS = 60 * 60 * 1000;

/**
 * How long a request to Nova Poshta counts as under way: past its own 60 s
 * plus the recipient's lookup. An older mark is a request that never came
 * back (a restart mid-call), which is in doubt, not in progress.
 */
export const WAYBILL_PENDING_MS = 3 * 60 * 1000;

/**
 * How long a card order holds its goods, and each «Оплатити» gives the buyer
 * (track ОП, ОП-Д15): the reserve and LiqPay's `expired_date` are one time.
 */
export const CARD_HOLD_MINUTES = 30;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REF_RE = UUID_RE;

const LIVE = ['new', 'confirmed', 'packed'] as const;
const STEPS = ['new', 'confirmed', 'packed', 'shipped', 'done'] as const;
export type OrderStatus = (typeof STEPS)[number] | 'cancelled' | 'expired';

/** The SQL that says an order holds its goods right now — the same as the view's. */
const HELD_SQL = `(o.status IN ('new', 'confirmed', 'packed') AND o.sale_id IS NULL
  AND o.reserve_released_at IS NULL AND (o.reserved_until IS NULL OR o.reserved_until > NOW()))`;

// In process memory: right for the one-replica API (POS_SINGLE_INSTANCE.md).
const recent = new Map<string, number[]>();

/** Test seam: forget who ordered how often. */
export function resetOnlineOrderLimits(): void {
  recent.clear();
}

function takeSlot(key: string, limit: number, windowMs: number, message: string, now = Date.now()): void {
  const fresh = (recent.get(key) ?? []).filter((at) => now - at < windowMs);
  if (fresh.length >= limit) {
    recent.set(key, fresh);
    throw new OnlineOrderTooMany(message);
  }
  fresh.push(now);
  recent.set(key, fresh);
  if (recent.size > 20_000) {
    for (const [k, times] of recent) {
      if (times.every((at) => now - at >= Math.max(STORE_WINDOW_MS, PHONE_WINDOW_MS))) recent.delete(k);
    }
  }
}

// ── errors ──────────────────────────────────────────────────────────

export class OnlineOrderError extends Error {
  constructor(
    message: string,
    readonly status: number = 400,
    readonly code?: string,
    readonly details?: Record<string, unknown>
  ) {
    super(message);
  }
}
export class OnlineOrderTooMany extends OnlineOrderError {
  constructor(message: string) {
    super(message, 429, 'too_many');
  }
}
export class OnlineOrderNotFound extends OnlineOrderError {
  constructor() {
    super('Замовлення не знайдено', 404, 'not_found');
  }
}

export function conflict(message: string, code: string, details?: Record<string, unknown>): OnlineOrderError {
  return new OnlineOrderError(message, 409, code, details);
}

// ── words ───────────────────────────────────────────────────────────

export function orderNumberText(number: number): string {
  return `І-${number}`;
}

export const STATUS_WORDS: Record<OrderStatus, string> = {
  new: 'нове',
  confirmed: 'підтверджене',
  packed: 'зібране',
  shipped: 'відправлене',
  done: 'виконане',
  cancelled: 'скасоване',
  expired: 'протерміноване',
};

/**
 * A buyer's phone as digits, Ukrainian numbers in the international form
 * («067 123 45 67» → «380671234567»), or null when it is not a phone.
 */
export function normalizeBuyerPhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let digits = raw.replace(/\D/g, '');
  if (digits.length === 10 && digits.startsWith('0')) digits = `38${digits}`;
  else if (digits.length === 9) digits = `380${digits}`;
  if (digits.length < 10 || digits.length > 15) return null;
  return digits;
}

/** The spellings a till may have saved the same Ukrainian number under. */
export function phoneCandidates(digits: string): string[] {
  const out = new Set([digits]);
  if (digits.length === 12 && digits.startsWith('380')) {
    out.add(digits.slice(2)); // 0671234567
    out.add(digits.slice(3)); // 671234567
  }
  return [...out];
}

// ── shapes ──────────────────────────────────────────────────────────

export interface OrderDelivery {
  method: DeliveryMethod;
  city_ref?: string;
  city_name?: string;
  warehouse_ref?: string;
  warehouse_name?: string;
}

export interface OnlineOrderItem {
  id: number;
  variant_id: number | null;
  /** The till's name: what the shop packs the parcel and rings the sale by. */
  product_name: string;
  /** The website's name the buyer read when ordering (migration 153); null — the same as `product_name`. */
  online_name: string | null;
  variant_label: string;
  quantity: number;
  unit_price_cents: number;
  compare_at_cents: number | null;
}

export interface OnlineOrderEvent {
  kind: string;
  staff_id: number | null;
  staff_name: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

/** The owner's and the till's view of an order. */
export interface OnlineOrder {
  id: number;
  number: number;
  number_text: string;
  status: OrderStatus;
  source: 'web' | 'live';
  /** ЕФ5: the broadcast buyer whose personal cart this order came from (`source = 'live'`). */
  live_buyer: { id: number; handle: string | null; nickname: string | null } | null;
  buyer_name: string;
  buyer_phone: string;
  customer_id: number | null;
  delivery: OrderDelivery;
  payment: PaymentMethod;
  comment: string | null;
  total_cents: number;
  /** Д16: whether the goods are held now, until when (null = until shipped), and when the hold was lifted by hand. */
  reserve: { held: boolean; until: string | null; released_at: string | null };
  sale_id: number | null;
  paid_at: string | null;
  ttn: string | null;
  /**
   * What only a waybill made through the API has (ІМ3-Б, migration 132):
   * whether `ttn` is such a waybill (its sticker and «Видалити ТТН»), whether a
   * request to Nova Poshta is under way, and when the last one got no answer.
   */
  waybill: {
    api: boolean;
    pending: boolean;
    uncertain_at: string | null;
    /**
     * One order's card only: the store ticked a contract with Nova Poshta on
     * «Доставка», so the waybill sheet may offer «Контроль оплати» (Ф10).
     */
    payment_control?: boolean;
  };
  confirmed_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  /**
   * Д27 (migration 133): the order was sold after it had been cancelled or
   * had lapsed — a till's offline sale arriving late. `seen` once somebody
   * pressed «Зрозуміло»; until then it is on «Потребують уваги».
   */
  sold_after_close: { at: string; seen: boolean } | null;
  /**
   * Card payments of this order that wait for the owner (track ОП, ОП2-В) —
   * each with its sentence; empty once «Зрозуміло» was pressed.
   */
  payment_attention: PaymentAttention[];
  /**
   * An order paid by card on the website (`card_online`, ОП4-В): whether a
   * paid attempt stands and whether it was a test payment (`sandbox_` keys —
   * no money). `reversed` — nothing paid stands and the money of an earlier
   * payment went back: such an order cannot be paid again on the website.
   * Null for every other way of paying; what the list says beside the payment
   * («Сплачено карткою» / «Гроші повернуто» / «Чекає оплати карткою»).
   */
  card: { paid: boolean; testing: boolean; reversed: boolean } | null;
  created_at: string;
  updated_at: string;
  items: OnlineOrderItem[];
  events?: OnlineOrderEvent[];
  /** One order's card only: every attempt to pay it by card on the website (track ОП, §15.4). */
  payments?: OrderPaymentRow[];
}

/** What the buyer's own «Дякуємо» page reads, by the order's uuid. No phone, nothing of the shop's staff. */
export interface BuyerOrderView {
  client_uuid: string;
  number: string;
  status: OrderStatus;
  status_text: string;
  created_at: string;
  /** Until when a new, unpaid order holds its goods; null otherwise. */
  hold_until: string | null;
  total_cents: number;
  payment: PaymentMethod;
  /** Where to transfer — only for an order paid in advance. */
  prepay_details: string | null;
  delivery: { method: DeliveryMethod; city_name: string | null; warehouse_name: string | null };
  ttn: string | null;
  items: Array<{ name: string; label: string; quantity: number; unit_price_cents: number }>;
  /**
   * An order paid by card on the website (track ОП, ОП2-Б): where its payment
   * stands, read from what LiqPay told the server — never from the buyer
   * coming back to the page. Null for every other way of paying.
   */
  card_payment: CardPaymentView | null;
}

function iso(value: unknown): string | null {
  if (value == null) return null;
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}

function readDelivery(raw: unknown): OrderDelivery {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const method = (DELIVERY_METHODS as readonly string[]).includes(String(r.method))
    ? (r.method as DeliveryMethod)
    : 'np_warehouse';
  const out: OrderDelivery = { method };
  for (const key of ['city_ref', 'city_name', 'warehouse_ref', 'warehouse_name'] as const) {
    if (typeof r[key] === 'string' && r[key]) out[key] = r[key] as string;
  }
  return out;
}

function mapItem(row: Record<string, unknown>): OnlineOrderItem {
  return {
    id: Number(row.id),
    variant_id: row.variant_id == null ? null : Number(row.variant_id),
    product_name: String(row.product_name),
    online_name: (row.online_name as string | null) ?? null,
    variant_label: String(row.variant_label ?? ''),
    quantity: Number(row.quantity),
    unit_price_cents: Number(row.unit_price_cents),
    compare_at_cents: row.compare_at_cents == null ? null : Number(row.compare_at_cents),
  };
}

const ORDER_COLUMNS = `o.*, ${HELD_SQL} AS reserve_held,
  (SELECT json_build_object('id', lb.id, 'handle', lb.handle, 'nickname', lb.nickname)
     FROM pos_live_buyers lb WHERE lb.id = o.live_buyer_id) AS live_buyer,
  ${PAYMENT_ATTENTION_SQL} AS payment_attention,
  (SELECT bool_and(p.testing) FROM pos_online_payments p
    WHERE p.order_id = o.id AND p.state = 'paid') AS card_paid_testing,
  EXISTS (SELECT 1 FROM pos_online_payments p
    WHERE p.order_id = o.id AND p.state = 'reversed') AS card_reversed`;

function liveBuyerOf(raw: unknown): OnlineOrder['live_buyer'] {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;
  return {
    id: Number(b.id),
    handle: typeof b.handle === 'string' ? b.handle : null,
    nickname: typeof b.nickname === 'string' ? b.nickname : null,
  };
}

function mapOrder(row: Record<string, unknown>, items: OnlineOrderItem[]): OnlineOrder {
  return {
    id: Number(row.id),
    number: Number(row.number),
    number_text: orderNumberText(Number(row.number)),
    status: row.status as OrderStatus,
    source: row.source === 'live' ? 'live' : 'web',
    live_buyer: liveBuyerOf(row.live_buyer),
    buyer_name: String(row.buyer_name),
    buyer_phone: String(row.buyer_phone),
    customer_id: row.customer_id == null ? null : Number(row.customer_id),
    delivery: readDelivery(row.delivery),
    payment: row.payment as PaymentMethod,
    comment: (row.comment as string | null) ?? null,
    total_cents: Number(row.total_cents),
    reserve: {
      held: row.reserve_held === true,
      until: row.reserve_held === true ? iso(row.reserved_until) : null,
      released_at: iso(row.reserve_released_at),
    },
    sale_id: row.sale_id == null ? null : Number(row.sale_id),
    paid_at: iso(row.paid_at),
    ttn: (row.ttn as string | null) ?? null,
    waybill: {
      api: typeof row.np_document_ref === 'string' && row.np_document_ref !== '',
      pending: row.np_pending_at != null && Date.now() - new Date(String(row.np_pending_at)).getTime() < WAYBILL_PENDING_MS,
      uncertain_at: iso(row.np_uncertain_at),
    },
    confirmed_at: iso(row.confirmed_at),
    cancelled_at: iso(row.cancelled_at),
    cancel_reason: (row.cancel_reason as string | null) ?? null,
    sold_after_close:
      row.sold_after_close_at == null
        ? null
        : { at: iso(row.sold_after_close_at)!, seen: row.attention_seen_at != null },
    payment_attention: paymentAttentionOf(row.payment_attention),
    // `bool_and` over the paid attempts: null — none paid; true — only test ones.
    card:
      row.payment === 'card_online'
        ? {
            paid: row.card_paid_testing != null,
            testing: row.card_paid_testing === true,
            reversed: row.card_paid_testing == null && row.card_reversed === true,
          }
        : null,
    created_at: iso(row.created_at)!,
    updated_at: iso(row.updated_at)!,
    items,
  };
}

async function itemsOf(client: DbClient, orderIds: number[]): Promise<Map<number, OnlineOrderItem[]>> {
  const out = new Map<number, OnlineOrderItem[]>();
  if (orderIds.length === 0) return out;
  const rows = await client.query(
    `SELECT * FROM pos_online_order_items WHERE order_id = ANY($1::bigint[]) ORDER BY order_id, sort_order, id`,
    [orderIds]
  );
  for (const row of rows.rows) {
    const id = Number(row.order_id);
    out.set(id, [...(out.get(id) ?? []), mapItem(row)]);
  }
  return out;
}

export async function addEvent(
  client: DbClient,
  storeId: number,
  orderId: number,
  kind: string,
  staffId: number | null,
  details: Record<string, unknown> = {}
): Promise<void> {
  await client.query(
    `INSERT INTO pos_online_order_events (store_id, order_id, kind, staff_id, details)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [storeId, orderId, kind, staffId, JSON.stringify(details)]
  );
}

// ── intake ──────────────────────────────────────────────────────────

export interface OrderInput {
  client_uuid?: unknown;
  buyer?: unknown;
  delivery?: unknown;
  payment?: unknown;
  comment?: unknown;
  items?: unknown;
}

export interface CleanOrder {
  clientUuid: string;
  name: string;
  phone: string;
  delivery: OrderDelivery;
  payment: PaymentMethod;
  comment: string | null;
  lines: Array<{ variant_id: number; quantity: number }>;
}

function place(raw: unknown, what: string): string {
  if (typeof raw !== 'string' || !raw.trim()) throw new OnlineOrderError(`Вкажіть ${what}.`);
  const text = raw.trim();
  if (text.length > PLACE_MAX) throw new OnlineOrderError(`${what}: задовго.`);
  return text;
}

/**
 * The buyer's form, checked. `items: false` — the lines come from somewhere
 * else (a broadcast cart, ЕФ5) and `lines` stays empty.
 */
export function cleanOrder(store: ShopStore, input: OrderInput, options: { items?: boolean } = {}): CleanOrder {
  const clientUuid = typeof input.client_uuid === 'string' ? input.client_uuid.trim().toLowerCase() : '';
  if (!UUID_RE.test(clientUuid)) throw new OnlineOrderError('client_uuid має бути UUID');

  const buyer = (input.buyer && typeof input.buyer === 'object' ? input.buyer : {}) as Record<string, unknown>;
  const name = typeof buyer.name === 'string' ? buyer.name.replace(/\s+/g, ' ').trim() : '';
  if (name.length < 2) throw new OnlineOrderError('Вкажіть ім\'я та прізвище отримувача.');
  if (name.length > NAME_MAX) throw new OnlineOrderError('Ім\'я задовге.');
  const phone = normalizeBuyerPhone(buyer.phone);
  if (!phone) throw new OnlineOrderError('Вкажіть номер телефону, наприклад 067 123 45 67.');

  const d = (input.delivery && typeof input.delivery === 'object' ? input.delivery : {}) as Record<string, unknown>;
  const method = String(d.method ?? '');
  if (!(store.settings.delivery_methods as readonly string[]).includes(method)) {
    throw new OnlineOrderError('Оберіть спосіб доставки.');
  }
  const delivery: OrderDelivery = { method: method as DeliveryMethod };
  if (method !== 'pickup') {
    const cityRef = typeof d.city_ref === 'string' ? d.city_ref.trim() : '';
    const warehouseRef = typeof d.warehouse_ref === 'string' ? d.warehouse_ref.trim() : '';
    if (!REF_RE.test(cityRef.toLowerCase())) throw new OnlineOrderError('Оберіть місто зі списку.');
    if (!REF_RE.test(warehouseRef.toLowerCase())) {
      throw new OnlineOrderError(method === 'np_postomat' ? 'Оберіть поштомат зі списку.' : 'Оберіть відділення зі списку.');
    }
    delivery.city_ref = cityRef;
    delivery.city_name = place(d.city_name, 'місто');
    delivery.warehouse_ref = warehouseRef;
    delivery.warehouse_name = place(d.warehouse_name, method === 'np_postomat' ? 'поштомат' : 'відділення');
  }

  let payment = String(input.payment ?? '');
  // Paying on receipt means the till when the buyer collects it (Д21): a
  // page that still offers «накладений платіж» for a pickup is taken at its
  // word, as payment in the shop.
  if (method === 'pickup' && payment === 'cod_np') payment = 'pay_on_pickup';
  const offered = store.settings.payment_methods as readonly string[];
  const known = offered.includes(payment) || (payment === 'pay_on_pickup' && offered.includes('cod_np'));
  if (!known) throw new OnlineOrderError('Оберіть спосіб оплати.');
  if (payment === 'pay_on_pickup' && method !== 'pickup') {
    throw new OnlineOrderError('Оплата в магазині — лише при самовивозі. Оберіть інший спосіб оплати.');
  }

  let comment: string | null = null;
  if (input.comment !== undefined && input.comment !== null) {
    if (typeof input.comment !== 'string') throw new OnlineOrderError('Коментар має бути текстом.');
    comment = input.comment.trim().slice(0, COMMENT_MAX) || null;
  }

  if (options.items === false) {
    return { clientUuid, name, phone, delivery, payment: payment as PaymentMethod, comment, lines: [] };
  }
  if (!Array.isArray(input.items) || input.items.length === 0) throw new OnlineOrderError('Кошик порожній.');
  if (input.items.length > MAX_LINES) throw new OnlineOrderError(`Не більше ${MAX_LINES} позицій в одному замовленні.`);
  const merged = new Map<number, number>();
  for (const raw of input.items) {
    const line = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const variantId = Number(line.variant_id);
    const quantity = Number(line.quantity);
    if (!Number.isInteger(variantId) || variantId <= 0) throw new OnlineOrderError('Некоректна позиція.');
    if (!Number.isInteger(quantity) || quantity <= 0) throw new OnlineOrderError('Некоректна кількість.');
    merged.set(variantId, (merged.get(variantId) ?? 0) + quantity);
  }
  for (const quantity of merged.values()) {
    if (quantity > MAX_QUANTITY) {
      throw new OnlineOrderError(`Не більше ${MAX_QUANTITY} шт однієї позиції. Для гуртового замовлення зателефонуйте нам.`);
    }
  }

  return {
    clientUuid,
    name,
    phone,
    delivery,
    payment: payment as PaymentMethod,
    comment,
    lines: [...merged].map(([variant_id, quantity]) => ({ variant_id, quantity })),
  };
}

export async function buyerView(client: DbClient, store: ShopStore, row: Record<string, unknown>): Promise<BuyerOrderView> {
  const items = (await itemsOf(client, [Number(row.id)])).get(Number(row.id)) ?? [];
  const status = row.status as OrderStatus;
  const delivery = readDelivery(row.delivery);
  return {
    client_uuid: String(row.client_uuid),
    number: orderNumberText(Number(row.number)),
    status,
    status_text: STATUS_WORDS[status],
    created_at: iso(row.created_at)!,
    hold_until: status === 'new' && row.reserve_held === true ? iso(row.reserved_until) : null,
    total_cents: Number(row.total_cents),
    payment: row.payment as PaymentMethod,
    prepay_details: PAID_BY_TRANSFER.includes(row.payment as PaymentMethod) ? store.settings.prepay_details : null,
    delivery: {
      method: delivery.method,
      city_name: delivery.city_name ?? null,
      warehouse_name: delivery.warehouse_name ?? null,
    },
    ttn: status === 'shipped' || status === 'done' ? ((row.ttn as string | null) ?? null) : null,
    items: items.map((item) => ({
      name: item.online_name ?? item.product_name,
      label: item.variant_label,
      quantity: item.quantity,
      unit_price_cents: item.unit_price_cents,
    })),
    card_payment:
      row.payment === 'card_online'
        ? await cardPaymentView(
            client,
            {
              id: Number(row.id),
              status: String(row.status),
              sale_id: row.sale_id,
              reserve_released_at: row.reserve_released_at,
              reserved_until: row.reserved_until,
            },
            store.settings.payment_methods.includes('card_online')
          )
        : null,
  };
}

export async function findByUuid(client: DbClient, storeId: number, clientUuid: string) {
  const rows = await client.query(
    `SELECT ${ORDER_COLUMNS} FROM pos_online_orders o WHERE o.store_id = $1 AND o.client_uuid = $2`,
    [storeId, clientUuid]
  );
  return rows.rows[0] as Record<string, unknown> | undefined;
}

/** The buyer's page «Дякуємо», by the uuid their browser made. */
export async function getBuyerOrder(store: ShopStore, rawUuid: unknown): Promise<BuyerOrderView | null> {
  const uuid = typeof rawUuid === 'string' ? rawUuid.trim().toLowerCase() : '';
  if (!UUID_RE.test(uuid)) return null;
  const row = await findByUuid(pool, store.id, uuid);
  return row ? buyerView(pool, store, row) : null;
}

/** Find the store's customer by any spelling of the phone, or make one. Never renames anyone. */
export async function customerFor(client: DbClient, storeId: number, name: string, phone: string): Promise<number> {
  const found = await client.query(
    `SELECT id FROM pos_customers WHERE store_id = $1 AND phone = ANY($2::text[]) ORDER BY id LIMIT 1`,
    [storeId, phoneCandidates(phone)]
  );
  if (found.rows.length > 0) return Number(found.rows[0].id);
  const made = await client.query(
    `INSERT INTO pos_customers (store_id, name, phone) VALUES ($1, $2, $3)
     ON CONFLICT (store_id, phone) DO NOTHING
     RETURNING id`,
    [storeId, name, phone]
  );
  if (made.rows.length > 0) return Number(made.rows[0].id);
  const again = await client.query(`SELECT id FROM pos_customers WHERE store_id = $1 AND phone = $2`, [storeId, phone]);
  return Number(again.rows[0].id);
}

export interface FreeRow {
  variant_id: number;
  /** The till's name. */
  product_name: string;
  /** The website's own name (migration 153), or null: a buyer then reads `product_name`. */
  online_name: string | null;
  label: string;
  price_cents: number;
  compare_at_cents: number | null;
  free: number;
}

/**
 * Lock the variants' shelves, then read what is free on them. The lock is
 * what makes two orders for the last dress queue rather than both succeed:
 * the second reads the first's reserve once the first commits.
 */
async function lockAndReadFree(
  client: DbClient,
  storeId: number,
  variantIds: number[],
  onlyVisible: boolean
): Promise<Map<number, FreeRow>> {
  await client.query(
    `SELECT variant_id FROM pos_stock WHERE store_id = $1 AND variant_id = ANY($2::bigint[])
     ORDER BY variant_id FOR UPDATE`,
    [storeId, variantIds]
  );
  const rows = await client.query(
    `SELECT v.id AS variant_id, p.name AS product_name, p.online_name, v.label, v.price_cents, v.compare_at_cents,
            ${FREE_QTY_SQL}::int AS free
     FROM pos_variants v
     JOIN pos_products p ON p.id = v.product_id
     LEFT JOIN pos_stock s ON s.variant_id = v.id
     LEFT JOIN pos_stock_reserved res ON res.variant_id = v.id AND res.store_id = p.store_id
     WHERE p.store_id = $1 AND v.id = ANY($2::bigint[])${onlyVisible ? ` AND ${SHOP_VISIBLE_SQL}` : ''}`,
    [storeId, variantIds]
  );
  return new Map(
    rows.rows.map((row) => [
      Number(row.variant_id),
      {
        variant_id: Number(row.variant_id),
        product_name: String(row.product_name),
        online_name: row.online_name ?? null,
        label: String(row.label ?? ''),
        price_cents: Number(row.price_cents),
        compare_at_cents: row.compare_at_cents == null ? null : Number(row.compare_at_cents),
        free: Number(row.free),
      },
    ])
  );
}

function caption(name: string, label: string): string {
  return label ? `${name} · ${label}` : name;
}

export function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505';
}

/** The two windows every order counts against: the store's and the phone's. */
export function takeOrderSlots(store: ShopStore, phone: string): void {
  takeSlot(`s:${store.id}`, MAX_PER_STORE_WINDOW, STORE_WINDOW_MS,
    'Зараз забагато замовлень — спробуйте за кілька хвилин або зателефонуйте нам.');
  takeSlot(`p:${store.id}:${phone}`, MAX_PER_PHONE_WINDOW, PHONE_WINDOW_MS,
    'З цього номера вже кілька замовлень за годину — ми зв\'яжемося з вами, або зателефонуйте нам.');
}

/**
 * Write an order whose lines were checked by the caller, inside its
 * transaction: the customer by phone, the number, the head, the lines at
 * `prices`, the «created» event. Its reserve starts when the caller commits.
 */
export async function writeOrderTx(
  client: DbClient,
  store: ShopStore,
  clean: CleanOrder,
  /**
   * A line may carry its own price (ЕФ10, Е22: what the shop agreed with a
   * broadcast's buyer) with the old price to strike through; else the card's
   * from `prices`.
   */
  lines: ReadonlyArray<{ variant_id: number; quantity: number; unit_price_cents?: number; compare_at_cents?: number | null }>,
  prices: ReadonlyMap<number, FreeRow>,
  options: { source: 'web' | 'live'; liveBuyerId?: number | null; event?: Record<string, unknown> }
): Promise<{ id: number; number: number; customerId: number }> {
  const customerId = await customerFor(client, store.id, clean.name, clean.phone);
  const number = await nextCounterValue(client, store.id, 'online_order');
  const unitOf = (l: (typeof lines)[number]) => l.unit_price_cents ?? prices.get(l.variant_id)!.price_cents;
  const total = lines.reduce((sum, l) => sum + unitOf(l) * l.quantity, 0);

  const head = await client.query(
    `INSERT INTO pos_online_orders
       (store_id, number, client_uuid, customer_id, buyer_name, buyer_phone, delivery, payment,
        comment, total_cents, reserved_until, source, live_buyer_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10,
             NOW() + ($11 || ' minutes')::interval, $12, $13)
     RETURNING id`,
    [
      store.id,
      number,
      clean.clientUuid,
      customerId,
      clean.name,
      clean.phone,
      JSON.stringify(clean.delivery),
      clean.payment,
      clean.comment,
      total,
      // A card order holds its goods for the half hour the buyer has to pay
      // (ОП-Д3, ОП-Д15) — each «Оплатити» then gives another 30 minutes.
      String(clean.payment === 'card_online' ? CARD_HOLD_MINUTES : store.settings.hold_minutes),
      options.source,
      options.liveBuyerId ?? null,
    ]
  );
  const orderId = Number(head.rows[0].id);
  for (const [index, line] of lines.entries()) {
    const row = prices.get(line.variant_id)!;
    await client.query(
      `INSERT INTO pos_online_order_items
         (store_id, order_id, variant_id, quantity, unit_price_cents, compare_at_cents,
          product_name, variant_label, sort_order, online_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        store.id,
        orderId,
        line.variant_id,
        line.quantity,
        unitOf(line),
        line.unit_price_cents != null
          ? (line.compare_at_cents ?? null)
          : row.compare_at_cents != null && row.compare_at_cents > row.price_cents
            ? row.compare_at_cents
            : null,
        row.product_name,
        row.label,
        index,
        // What the buyer read, only where it is not the till's word.
        row.online_name !== row.product_name ? row.online_name : null,
      ]
    );
  }
  await addEvent(client, store.id, orderId, 'created', null, { source: options.source, ...(options.event ?? {}) });
  return { id: orderId, number, customerId };
}

/**
 * A buyer places an order. One transaction: lock the shelves, check what is
 * free, find or make the customer, number the order, write it — its reserve
 * starts the moment it commits. A repeated `client_uuid` is the same order.
 */
export async function createOnlineOrder(
  store: ShopStore,
  input: OrderInput
): Promise<{ order: BuyerOrderView; created: boolean }> {
  const clean = cleanOrder(store, input);

  const existing = await findByUuid(pool, store.id, clean.clientUuid);
  if (existing) return { order: await buyerView(pool, store, existing), created: false };

  takeOrderSlots(store, clean.phone);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const free = await lockAndReadFree(client, store.id, clean.lines.map((l) => l.variant_id), true);
    for (const line of clean.lines) {
      const row = free.get(line.variant_id);
      if (!row) {
        throw conflict('Цей товар більше не продається на сайті — оновіть сторінку.', 'unavailable', {
          variant_id: line.variant_id,
        });
      }
      if (row.free < line.quantity) {
        // Said to the buyer, so by the name on the page they ordered from.
        const words = caption(row.online_name ?? row.product_name, row.label);
        throw conflict(
          row.free === 0 ? `Уже немає в наявності: ${words}.` : `Немає стільки в наявності: ${words}. Зменште кількість.`,
          'out_of_stock',
          { variant_id: line.variant_id }
        );
      }
    }

    const { id: orderId, number } = await writeOrderTx(client, store, clean, clean.lines, free, { source: 'web' });
    await client.query('COMMIT');
    logger.info('Online order placed', { storeId: store.id, orderId, number, lines: clean.lines.length });
    const row = await findByUuid(pool, store.id, clean.clientUuid);
    return { order: await buyerView(pool, store, row!), created: true };
  } catch (error) {
    await client.query('ROLLBACK');
    if (isUniqueViolation(error)) {
      const row = await findByUuid(pool, store.id, clean.clientUuid);
      if (row) return { order: await buyerView(pool, store, row), created: false };
    }
    throw error;
  } finally {
    client.release();
  }
}

// ── the shop's side ─────────────────────────────────────────────────

export async function readOrder(client: DbClient, storeId: number, orderId: number, lock = false) {
  if (!Number.isInteger(orderId) || orderId <= 0) throw new OnlineOrderNotFound();
  const rows = await client.query(
    `SELECT ${ORDER_COLUMNS} FROM pos_online_orders o WHERE o.id = $1 AND o.store_id = $2${lock ? ' FOR UPDATE' : ''}`,
    [orderId, storeId]
  );
  if (rows.rows.length === 0) throw new OnlineOrderNotFound();
  return rows.rows[0] as Record<string, unknown>;
}

export async function getOnlineOrder(storeId: number, orderId: number): Promise<OnlineOrder> {
  const row = await readOrder(pool, storeId, orderId);
  const items = (await itemsOf(pool, [orderId])).get(orderId) ?? [];
  const events = await pool.query(
    `SELECT e.kind, e.staff_id, e.details, e.created_at, st.display_name
     FROM pos_online_order_events e
     LEFT JOIN pos_staff st ON st.id = e.staff_id
     WHERE e.order_id = $1 AND e.store_id = $2
     ORDER BY e.id`,
    [orderId, storeId]
  );
  const contract = await pool.query(
    `SELECT sender->>'payment_control' = 'true' AS on
     FROM pos_delivery_settings WHERE store_id = $1 AND carrier = 'novaposhta'`,
    [storeId]
  );
  const order = mapOrder(row, items);
  return {
    ...order,
    waybill: { ...order.waybill, payment_control: contract.rows[0]?.on === true },
    payments: await orderPayments(pool, storeId, orderId),
    events: events.rows.map((e) => ({
      kind: String(e.kind),
      staff_id: e.staff_id == null ? null : Number(e.staff_id),
      staff_name: (e.display_name as string | null) ?? null,
      details: (e.details as Record<string, unknown>) ?? {},
      created_at: iso(e.created_at)!,
    })),
  };
}

const LIST_FILTERS: Record<string, readonly string[]> = {
  active: LIVE,
  new: ['new'],
  confirmed: ['confirmed'],
  packed: ['packed'],
  shipped: ['shipped'],
  done: ['done'],
  cancelled: ['cancelled'],
  expired: ['expired'],
};

/**
 * «Потребують уваги» (Д27): sold after it was closed, or a card payment of it
 * waits for the owner (ОП2-В), and nobody said «Зрозуміло» yet.
 */
const ATTENTION_SQL = `((o.sold_after_close_at IS NOT NULL AND o.attention_seen_at IS NULL) OR ${PAYMENT_ATTENTION_EXISTS_SQL})`;

export async function listOnlineOrders(
  storeId: number,
  query: { status?: unknown; q?: unknown; limit?: unknown; offset?: unknown }
): Promise<{ orders: OnlineOrder[]; total: number }> {
  const params: unknown[] = [storeId];
  const where = ['o.store_id = $1'];
  if (query.status === 'attention') {
    where.push(ATTENTION_SQL);
  } else if (query.status !== undefined && query.status !== '') {
    const statuses = LIST_FILTERS[String(query.status)];
    if (!statuses) throw new OnlineOrderError('Невідомий фільтр статусу');
    params.push([...statuses]);
    where.push(`o.status = ANY($${params.length}::text[])`);
  }
  const q = typeof query.q === 'string' ? query.q.trim() : '';
  if (q) {
    const digits = q.replace(/\D/g, '');
    const parts: string[] = [];
    params.push(`%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`);
    parts.push(`o.buyer_name ILIKE $${params.length}`);
    if (digits) {
      params.push(Number(digits.slice(0, 9)));
      parts.push(`o.number = $${params.length}`);
      if (digits.length >= 4) {
        params.push(`%${digits}%`);
        parts.push(`o.buyer_phone LIKE $${params.length}`);
      }
    }
    where.push(`(${parts.join(' OR ')})`);
  }
  const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 100);
  const offset = Math.max(Number(query.offset) || 0, 0);
  const rows = await pool.query(
    `SELECT ${ORDER_COLUMNS}, COUNT(*) OVER() AS total_rows
     FROM pos_online_orders o
     WHERE ${where.join(' AND ')}
     ORDER BY o.created_at DESC, o.id DESC
     LIMIT ${limit} OFFSET ${offset}`,
    params
  );
  const items = await itemsOf(pool, rows.rows.map((r) => Number(r.id)));
  return {
    orders: rows.rows.map((r) => mapOrder(r, items.get(Number(r.id)) ?? [])),
    total: Number(rows.rows[0]?.total_rows ?? 0),
  };
}

/** Д16: which goods the website's orders hold right now — why the till shows fewer. */
export interface ReservedVariant {
  variant_id: number;
  product_name: string;
  variant_label: string;
  quantity: number;
  orders: Array<{ id: number; number_text: string; quantity: number; until: string | null; status: OrderStatus }>;
}

export async function listReservedByVariant(storeId: number): Promise<ReservedVariant[]> {
  const rows = await pool.query(
    `SELECT i.variant_id, i.product_name, i.variant_label, i.quantity,
            o.id AS order_id, o.number, o.reserved_until, o.status
     FROM pos_online_order_items i
     JOIN pos_online_orders o ON o.id = i.order_id
     WHERE o.store_id = $1 AND i.variant_id IS NOT NULL AND ${HELD_SQL}
     ORDER BY i.product_name, i.variant_label, o.created_at`,
    [storeId]
  );
  const out = new Map<number, ReservedVariant>();
  for (const row of rows.rows) {
    const id = Number(row.variant_id);
    const entry = out.get(id) ?? {
      variant_id: id,
      product_name: String(row.product_name),
      variant_label: String(row.variant_label ?? ''),
      quantity: 0,
      orders: [],
    };
    entry.quantity += Number(row.quantity);
    entry.orders.push({
      id: Number(row.order_id),
      number_text: orderNumberText(Number(row.number)),
      quantity: Number(row.quantity),
      until: iso(row.reserved_until),
      status: row.status as OrderStatus,
    });
    out.set(id, entry);
  }
  return [...out.values()];
}

export async function inTransaction<T>(work: (client: DbClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Take the order's goods again, if they are still free — for a released or
 * lapsed reserve. Inside the caller's transaction, the order already locked.
 */
async function takeReserve(client: DbClient, storeId: number, orderId: number): Promise<void> {
  const items = (await itemsOf(client, [orderId])).get(orderId) ?? [];
  const lines = items.filter((item) => item.variant_id != null);
  if (lines.length !== items.length) {
    throw conflict('Частину товарів замовлення вилучено з каталогу — зарезервувати його вже не можна.', 'item_gone');
  }
  const free = await lockAndReadFree(client, storeId, lines.map((l) => l.variant_id!), false);
  const need = new Map<number, number>();
  for (const line of lines) need.set(line.variant_id!, (need.get(line.variant_id!) ?? 0) + line.quantity);
  for (const line of lines) {
    if ((free.get(line.variant_id!)?.free ?? 0) < need.get(line.variant_id!)!) {
      throw conflict(
        `Уже немає вільного: ${caption(line.product_name, line.variant_label)} — його продали або зарезервували.`,
        'out_of_stock',
        { variant_id: line.variant_id }
      );
    }
  }
}

/** «Зняти резерв» (Д16): the order stays, its goods go back on sale at once. */
export async function releaseReserve(storeId: number, orderId: number, staffId: number): Promise<OnlineOrder> {
  await inTransaction(async (client) => {
    const row = await readOrder(client, storeId, orderId, true);
    if (row.reserve_held !== true) throw conflict('Резерв уже знято — товари й так у продажу.', 'not_held');
    await client.query(
      `UPDATE pos_online_orders SET reserve_released_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [orderId]
    );
    await addEvent(client, storeId, orderId, 'reserve_released', staffId);
  });
  return getOnlineOrder(storeId, orderId);
}

/** «Повернути резерв»: only while every line is still free; a lapsed new order becomes new again. */
export async function restoreReserve(
  storeId: number,
  orderId: number,
  staffId: number,
  holdMinutes: number
): Promise<OnlineOrder> {
  await inTransaction(async (client) => {
    const row = await readOrder(client, storeId, orderId, true);
    const status = row.status as OrderStatus;
    if (row.sale_id != null) throw conflict('Замовлення вже продано — резерв йому не потрібен.', 'sold');
    if (!['new', 'confirmed', 'packed', 'expired'].includes(status)) {
      throw conflict(`Замовлення ${STATUS_WORDS[status]} — резерв не повертається.`, 'closed');
    }
    if (row.reserve_held === true) throw conflict('Резерв і так тримається.', 'already_held');
    await takeReserve(client, storeId, orderId);
    const renewed = status === 'new' || status === 'expired';
    await client.query(
      `UPDATE pos_online_orders
       SET reserve_released_at = NULL,
           status = CASE WHEN status = 'expired' THEN 'new' ELSE status END,
           reserved_until = CASE WHEN $2 THEN NOW() + ($3 || ' minutes')::interval ELSE NULL END,
           updated_at = NOW()
       WHERE id = $1`,
      [orderId, renewed, String(holdMinutes)]
    );
    await addEvent(client, storeId, orderId, 'reserved', staffId, renewed ? { hold_minutes: holdMinutes } : {});
  });
  return getOnlineOrder(storeId, orderId);
}

/** The receipt was refunded in full (every unit given back). */
async function saleRefundedWhole(client: DbClient, storeId: number, saleId: number): Promise<boolean> {
  const rows = await client.query(`SELECT status FROM pos_sales WHERE id = $1 AND store_id = $2`, [saleId, storeId]);
  return rows.rows[0]?.status === 'refunded';
}

export async function cancelOnlineOrder(
  storeId: number,
  orderId: number,
  staffId: number,
  rawReason: unknown
): Promise<OnlineOrder> {
  const reason =
    typeof rawReason === 'string' && rawReason.trim() ? rawReason.trim().slice(0, REASON_MAX) : null;
  await inTransaction(async (client) => {
    const row = await readOrder(client, storeId, orderId, true);
    const status = row.status as OrderStatus;
    // A receipt given back whole before the parcel left sold nothing in the
    // end: the money went back and the goods are on the shelf, so the order
    // may be cancelled. Without this it would sit «sold» in the live list
    // for ever — a void makes it unsold, a refund did not.
    if (row.sale_id != null && !(await saleRefundedWhole(client, storeId, Number(row.sale_id)))) {
      throw conflict('Замовлення вже продано — скасуйте або поверніть його чек.', 'sold');
    }
    if (!['new', 'confirmed', 'packed', 'expired'].includes(status)) {
      throw conflict(`Замовлення ${STATUS_WORDS[status]} — скасувати не можна.`, 'closed');
    }
    await client.query(
      `UPDATE pos_online_orders
       SET status = 'cancelled', cancelled_at = NOW(), cancelled_by = $2, cancel_reason = $3, updated_at = NOW()
       WHERE id = $1`,
      [orderId, staffId, reason]
    );
    await addEvent(client, storeId, orderId, 'cancelled', staffId, reason ? { reason } : {});
  });
  return getOnlineOrder(storeId, orderId);
}

const TTN_RE = /^\d{8,20}$/;

/**
 * Move an order along «нове → підтверджене → зібране → відправлене →
 * виконане», only forward. Shipped or done needs its sale first: goods that
 * leave without one never left the shelf in the books.
 */
export async function updateOnlineOrder(
  storeId: number,
  orderId: number,
  staffId: number,
  patch: { status?: unknown; ttn?: unknown }
): Promise<OnlineOrder> {
  await inTransaction(async (client) => {
    const row = await readOrder(client, storeId, orderId, true);
    const from = row.status as OrderStatus;

    if (patch.ttn !== undefined) {
      const ttn = patch.ttn === null || patch.ttn === '' ? null : String(patch.ttn).replace(/\s+/g, '');
      if (ttn !== null && !TTN_RE.test(ttn)) throw new OnlineOrderError('Номер ТТН — від 8 до 20 цифр.');
      if (from === 'cancelled' || from === 'expired') {
        throw conflict(`Замовлення ${STATUS_WORDS[from]} — ТТН не записується.`, 'closed');
      }
      if (row.np_pending_at != null && Date.now() - new Date(String(row.np_pending_at)).getTime() < WAYBILL_PENDING_MS) {
        throw conflict('Накладну саме створюють у Новій Пошті — зачекайте хвилину.', 'waybill_in_progress');
      }
      if ((row.ttn ?? null) !== ttn) {
        // A number typed by hand is not the document the API made: the
        // reference goes with the old number, and the doubt is settled.
        await client.query(
          `UPDATE pos_online_orders
           SET ttn = $2, np_document_ref = NULL, np_uncertain_at = NULL, np_pending_at = NULL, updated_at = NOW()
           WHERE id = $1`,
          [orderId, ttn]
        );
        await addEvent(client, storeId, orderId, 'ttn', staffId, { ttn });
      }
    }

    if (patch.status === undefined) return;
    const to = String(patch.status) as OrderStatus;
    const fromStep = (STEPS as readonly string[]).indexOf(from);
    const toStep = (STEPS as readonly string[]).indexOf(to);
    if (toStep < 0) throw new OnlineOrderError('Невідомий статус.');
    if (to === from) return;
    if (fromStep < 0) throw conflict(`Замовлення ${STATUS_WORDS[from]} — статус не змінюється.`, 'closed');
    if (toStep < fromStep) {
      throw conflict(`Назад не можна: замовлення вже ${STATUS_WORDS[from]}.`, 'backwards');
    }
    if ((to === 'shipped' || to === 'done') && row.sale_id == null) {
      throw conflict('Спершу проведіть продаж замовлення на касі — тоді товар списується зі складу.', 'not_sold');
    }

    // Confirming a new order holds its goods until it is shipped or
    // cancelled (В2). A hold that lapsed meanwhile is taken again only while
    // the goods are still free; one lifted by hand stays lifted.
    if (from === 'new') {
      const lapsed = row.reserve_held !== true && row.reserve_released_at == null && row.sale_id == null;
      if (lapsed) await takeReserve(client, storeId, orderId);
    }

    await client.query(
      `UPDATE pos_online_orders
       SET status = $2,
           reserved_until = CASE WHEN status = 'new' THEN NULL ELSE reserved_until END,
           confirmed_at = CASE WHEN status = 'new' THEN NOW() ELSE confirmed_at END,
           confirmed_by = CASE WHEN status = 'new' THEN $3 ELSE confirmed_by END,
           updated_at = NOW()
       WHERE id = $1`,
      [orderId, to, staffId]
    );
    await addEvent(client, storeId, orderId, to, staffId);
  });
  return getOnlineOrder(storeId, orderId);
}

/** The cron: new orders whose hold lapsed become `expired` (the reserve is already gone). */
export async function expireOnlineOrders(): Promise<number> {
  // ЕФ10-Г: a broadcast cart's order the buyer chose to pay by card and did
  // not pay gives its goods back to the cart in the same statement — the
  // order's reserve ends where the claims hold again, so nothing reads them
  // free in between, and the cart the shop put aside for days is not lost to
  // half an hour at a payment page. Only a claim that would still be holding:
  // its own end still ahead, or no end while its broadcast is on.
  const { rows } = await pool.query(
    `WITH expired AS (
       UPDATE pos_online_orders
       SET status = 'expired', updated_at = NOW()
       WHERE status = 'new' AND sale_id IS NULL AND reserve_released_at IS NULL
         AND reserved_until IS NOT NULL AND reserved_until <= NOW()
         -- ОП2-В: an order whose card attempt is still open waits for the
         -- reconcile to close it — a payment on the 29th minute whose word
         -- comes on the 31st must find the order still new.
         -- So does one whose attempt was declined a moment ago: LiqPay's page
         -- still takes the card for FAILED_WATCH_MINUTES (§13.7, step 7).
         AND NOT EXISTS (SELECT 1 FROM pos_online_payments p
                          WHERE p.order_id = pos_online_orders.id
                            AND (p.state IN ('created', 'pending')
                                 OR (p.state = 'failed'
                                     AND p.expires_at > NOW() - make_interval(mins => ${FAILED_WATCH_MINUTES}))))
       RETURNING id, store_id, source, payment
     ),
     back AS (
       UPDATE pos_live_claims c
          SET status = 'held', online_order_id = NULL, closed_at = NULL, updated_at = NOW()
         FROM expired e
        WHERE e.source = 'live' AND e.payment = 'card_online'
          AND c.store_id = e.store_id AND c.online_order_id = e.id AND c.status = 'ordered'
          AND (c.expires_at > NOW()
               OR (c.expires_at IS NULL AND EXISTS (
                     SELECT 1 FROM pos_live_broadcasts b WHERE b.id = c.broadcast_id AND b.ended_at IS NULL)))
       RETURNING c.id, c.store_id, e.id AS order_id
     )
     SELECT e.id, e.store_id, NULL::bigint AS claim_id FROM expired e
     UNION ALL
     SELECT b.order_id, b.store_id, b.id FROM back b`
  );
  const orders = rows.filter((row) => row.claim_id == null);
  const back = new Map<number, { storeId: number; claims: number[] }>();
  for (const row of rows) {
    if (row.claim_id == null) continue;
    const at = back.get(Number(row.id)) ?? { storeId: Number(row.store_id), claims: [] };
    at.claims.push(Number(row.claim_id));
    back.set(Number(row.id), at);
  }
  for (const row of orders) {
    const returned = back.get(Number(row.id));
    // The claim ids are kept, so a sale of this order after all (a card paid
    // late, a till's offline replay) can take those goods back off the cart.
    await addEvent(
      pool,
      Number(row.store_id),
      Number(row.id),
      'expired',
      null,
      returned ? { claims_back: returned.claims.length, claim_ids: returned.claims } : {}
    );
  }
  for (const [orderId, { storeId, claims }] of back) {
    logger.info('Live card order lapsed, goods back in the cart', { storeId, orderId, claims: claims.length });
    await emitClaims(storeId, claims);
  }
  return orders.length;
}

// ── the sale ────────────────────────────────────────────────────────

export interface OrderSaleLines {
  customerId: number | null;
  /** Д27: an offline sale of an order cancelled or lapsed meanwhile — accepted, and marked. */
  afterClose: boolean;
  lines: Array<{
    variant_id: number;
    quantity: number;
    unit_price_cents: number;
    modifiers: [];
    note: string;
  }>;
}

/**
 * The order's lines at the price it was placed at, in the shape checkout
 * takes, the order locked for the sale's transaction. Refused in words for an
 * order that is closed or already sold.
 */
export async function lockedOrderLines(
  client: DbClient,
  storeId: number,
  orderId: number,
  options: { offlineReplay?: boolean; paidOnline?: boolean } = {}
): Promise<OrderSaleLines> {
  const row = await readOrder(client, storeId, orderId, true);
  const status = row.status as OrderStatus;
  if (row.sale_id != null) throw conflict('Замовлення вже продано.', 'sold');
  // Д27: a till that rang the order offline replays it after the order was
  // cancelled or ran out. The goods left with the buyer hours ago, so the sale
  // stands — refusing it would lose a receipt, not the goods — and the order
  // is marked for the owner instead.
  // ОП-Д4: so does an order the buyer paid by card on the website — the money
  // is taken, and the sale is what records it (the owner returns it, ОП6).
  const afterClose =
    (options.offlineReplay === true || options.paidOnline === true) && (status === 'cancelled' || status === 'expired');
  if (!afterClose && !(LIVE as readonly string[]).includes(status)) {
    throw conflict(`Замовлення ${STATUS_WORDS[status]} — продати його не можна.`, 'closed');
  }
  const items = (await itemsOf(client, [orderId])).get(orderId) ?? [];
  if (items.length === 0) throw conflict('У замовленні немає товарів.', 'empty');
  if (items.some((item) => item.variant_id == null)) {
    throw conflict('Частину товарів замовлення вилучено з каталогу — продайте їх звичайним чеком.', 'item_gone');
  }
  return {
    customerId: row.customer_id == null ? null : Number(row.customer_id),
    afterClose,
    lines: items.map((item) => ({
      variant_id: item.variant_id!,
      quantity: item.quantity,
      unit_price_cents: item.unit_price_cents,
      modifiers: [],
      note: '',
    })),
  };
}

/** The sale that closed the order, in the sale's own transaction. */
export async function markOrderSoldTx(
  client: DbClient,
  storeId: number,
  orderId: number,
  saleId: number,
  staffId: number,
  afterClose = false
): Promise<void> {
  const updated = await client.query(
    `UPDATE pos_online_orders
     SET sale_id = $3, paid_at = NOW(), updated_at = NOW(),
         sold_after_close_at = CASE WHEN $4 THEN NOW() ELSE sold_after_close_at END,
         attention_seen_at = CASE WHEN $4 THEN NULL ELSE attention_seen_at END
     WHERE id = $1 AND store_id = $2
     RETURNING status`,
    [orderId, storeId, saleId, afterClose]
  );
  const takenBack = afterClose ? await takeBackLiveClaimsTx(client, storeId, orderId) : 0;
  await addEvent(client, storeId, orderId, afterClose ? 'sold_after_close' : 'paid', staffId, {
    sale_id: saleId,
    ...(afterClose ? { status: updated.rows[0]?.status } : {}),
    ...(takenBack > 0 ? { claims_taken_back: takenBack } : {}),
  });
}

/**
 * ЕФ10-Г: an order whose lapse gave its goods back to a broadcast cart is sold
 * after all — a card paid late, a till's offline replay. The sale has taken
 * the goods off the shelf, so the claims it gave back stop holding them, in
 * the sale's own transaction; otherwise the goods would be sold and held at
 * once, and the buyer could order and pay for them again. A claim the buyer
 * is ordering right now (locked) is passed by rather than waited for — that
 * order holds it, and the owner sees the sale after close in «Потребують уваги».
 */
async function takeBackLiveClaimsTx(client: DbClient, storeId: number, orderId: number): Promise<number> {
  const { rows } = await client.query(
    `WITH back AS (
       SELECT (jsonb_array_elements_text(e.details->'claim_ids'))::bigint AS id
         FROM pos_online_order_events e
        WHERE e.store_id = $1 AND e.order_id = $2 AND e.kind = 'expired' AND e.details ? 'claim_ids'
     ),
     mine AS (
       SELECT c.id FROM pos_live_claims c JOIN back ON back.id = c.id
        WHERE c.store_id = $1 AND c.status = 'held'
        FOR UPDATE OF c SKIP LOCKED
     )
     UPDATE pos_live_claims c
        SET status = 'ordered', online_order_id = $2, closed_at = NOW(), updated_at = NOW()
       FROM mine WHERE c.id = mine.id
     RETURNING c.id`,
    [storeId, orderId]
  );
  if (rows.length > 0) logger.info('Live order sold after its lapse, claims taken back', { storeId, orderId, claims: rows.length });
  return rows.length;
}

/**
 * «Зрозуміло» on an order sold after it was closed (Д27), or whose card
 * payment waited for the owner (ОП2-В): it leaves «Потребують уваги».
 */
export async function markAttentionSeen(storeId: number, orderId: number, staffId: number): Promise<OnlineOrder> {
  await inTransaction(async (client) => {
    const row = await readOrder(client, storeId, orderId, true);
    const closedSale = row.sold_after_close_at != null && row.attention_seen_at == null;
    if (closedSale) {
      await client.query(`UPDATE pos_online_orders SET attention_seen_at = NOW(), updated_at = NOW() WHERE id = $1`, [
        orderId,
      ]);
    }
    const payments = await markPaymentAttentionSeenTx(client, orderId);
    if (!closedSale && payments.length === 0) return;
    await addEvent(client, storeId, orderId, 'attention_seen', staffId, payments.length ? { payment_attention: payments } : {});
  });
  return getOnlineOrder(storeId, orderId);
}

/**
 * A voided receipt sold nothing: an order it closed that has not left yet is
 * unsold again, and holds its goods as an order of its status does. One that
 * was shipped keeps its sale link (the parcel is out; a refund is the way).
 */
export async function onSaleVoidedTx(
  client: DbClient,
  storeId: number,
  saleId: number,
  staffId: number
): Promise<void> {
  const rows = await client.query(
    `UPDATE pos_online_orders
     SET sale_id = NULL, paid_at = NULL, updated_at = NOW(),
         reserved_until = CASE
           -- Paid by card on the website (ОП-Д19): held until the till sells it again.
           WHEN ${PAID_UNSOLD_SQL} THEN NULL
           WHEN status = 'new'
           THEN NOW() + make_interval(mins => COALESCE(
             (SELECT hold_minutes FROM pos_online_store WHERE store_id = $1), 1440))
           ELSE reserved_until END
     WHERE store_id = $1 AND sale_id = $2 AND status IN ('new', 'confirmed', 'packed')
     RETURNING id`,
    [storeId, saleId]
  );
  // An order sold after it was closed (Д27) keeps its closed status: the
  // voided receipt only takes the sale (and the mark) off it again.
  const closed = await client.query(
    `UPDATE pos_online_orders
     SET sale_id = NULL, paid_at = NULL, sold_after_close_at = NULL, attention_seen_at = NULL, updated_at = NOW()
     WHERE store_id = $1 AND sale_id = $2 AND status IN ('cancelled', 'expired') AND sold_after_close_at IS NOT NULL
     RETURNING id`,
    [storeId, saleId]
  );
  for (const row of [...rows.rows, ...closed.rows]) {
    await addEvent(client, storeId, Number(row.id), 'sale_voided', staffId, { sale_id: saleId });
  }
}
