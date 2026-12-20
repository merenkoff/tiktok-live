// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The server's shapes, as `src/pos/online-store/*.service.ts` answers them
// (track ІМ, phase ІМ2). Written out here rather than imported: the module is
// its own bundle and reads the wire, not the server's source.

export type OrderStatus = 'new' | 'confirmed' | 'packed' | 'shipped' | 'done' | 'cancelled' | 'expired';
export type DeliveryMethod = 'np_warehouse' | 'np_postomat' | 'pickup';
export type PaymentMethod = 'cod_np' | 'iban_bank' | 'card_or_payment_account' | 'pay_on_pickup';

export interface OrderDelivery {
  method: DeliveryMethod;
  city_ref?: string;
  city_name?: string;
  warehouse_ref?: string;
  warehouse_name?: string;
}

export interface OrderItem {
  id: number;
  variant_id: number | null;
  /** The till's name: what the parcel is packed and the receipt rung by. */
  product_name: string;
  /**
   * The website's name the buyer read when ordering (migration 153); null or
   * absent (an older server) — the same as `product_name`.
   */
  online_name?: string | null;
  variant_label: string;
  quantity: number;
  unit_price_cents: number;
  compare_at_cents: number | null;
}

export interface OrderEvent {
  kind: string;
  staff_id: number | null;
  staff_name: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

export interface OnlineOrder {
  id: number;
  number: number;
  number_text: string;
  status: OrderStatus;
  source: 'web' | 'live';
  /** ЕФ5: the broadcast buyer whose personal cart became this order; absent from an older server. */
  live_buyer?: { id: number; handle: string | null; nickname: string | null } | null;
  buyer_name: string;
  buyer_phone: string;
  customer_id: number | null;
  delivery: OrderDelivery;
  payment: PaymentMethod;
  comment: string | null;
  total_cents: number;
  /** Д16: held now, until when (null = until shipped), and when it was lifted by hand. */
  reserve: { held: boolean; until: string | null; released_at: string | null };
  sale_id: number | null;
  paid_at: string | null;
  ttn: string | null;
  /**
   * ІМ3-Б: whether `ttn` was made through Nova Poshta's API here (its sticker
   * and «Видалити ТТН»), whether a request is under way, and when the last one
   * got no answer (the waybill may exist). Absent from a server before ІМ3-Б.
   * `payment_control` — one order's card only: the store has a contract with
   * Nova Poshta, so «Контроль оплати» may be offered (Ф10); absent = no.
   */
  waybill?: { api: boolean; pending: boolean; uncertain_at: string | null; payment_control?: boolean };
  confirmed_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  /**
   * Д27: sold at a till without a network after the order was cancelled or
   * had lapsed; `seen` once somebody pressed «Зрозуміло». Absent from a server
   * before ІМ3-Г.
   */
  sold_after_close?: { at: string; seen: boolean } | null;
  created_at: string;
  updated_at: string;
  items: OrderItem[];
  events?: OrderEvent[];
}

export interface OrdersPage {
  orders: OnlineOrder[];
  total: number;
}

export interface ReservedVariant {
  variant_id: number;
  product_name: string;
  variant_label: string;
  quantity: number;
  orders: Array<{ id: number; number_text: string; quantity: number; until: string | null; status: OrderStatus }>;
}

export type TextKey = 'delivery' | 'payment' | 'returns';

export interface OnlineStoreSettings {
  storefront_supported?: boolean;
  enabled: boolean;
  title: string | null;
  texts: Partial<Record<TextKey, string>>;
  delivery_methods: DeliveryMethod[];
  payment_methods: PaymentMethod[];
  prepay_details: string | null;
  hold_minutes: number;
  store_code: string;
}

export type ListFilter =
  | 'active'
  | 'new'
  | 'confirmed'
  | 'packed'
  | 'shipped'
  | 'done'
  | 'cancelled'
  | 'expired'
  | 'attention'
  | '';

/** The card's «Створити ТТН» sheet, as `POST /online-orders/:id/waybill` reads it. */
export interface WaybillRequest {
  first_name: string;
  last_name: string;
  middle_name?: string;
  weight_kg: string;
  size_cm?: { length: number; width: number; height: number } | null;
  seats: number;
  description: string;
  payer: 'recipient' | 'sender';
  cod: 'none' | 'money_transfer' | 'payment_control';
  declared_uah?: number | null;
  confirm_retry?: boolean;
}
