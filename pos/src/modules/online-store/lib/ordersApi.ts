// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The server's online-store routes (`src/pos/routes/online-store.routes.ts`),
// through the host's API client. Every call answers what the server answered;
// refusals arrive as the client's errors and are read by `hostPlatform.ts`.

import type { SaleDetail } from '@pos/platform';
import { posRequest } from './hostPlatform';
import type { ListFilter, OnlineOrder, OnlineStoreSettings, OrdersPage, ReservedVariant, WaybillRequest } from './types';

export function listOrders(query: { status?: ListFilter; q?: string; limit?: number; offset?: number }): Promise<OrdersPage> {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
  if (query.q?.trim()) params.set('q', query.q.trim());
  if (query.limit) params.set('limit', String(query.limit));
  if (query.offset) params.set('offset', String(query.offset));
  const qs = params.toString();
  return posRequest<OrdersPage>('get', `/online-orders${qs ? `?${qs}` : ''}`);
}

export function getOrder(id: number): Promise<OnlineOrder> {
  return posRequest<OnlineOrder>('get', `/online-orders/${id}`);
}

export function patchOrder(id: number, patch: { status?: string; ttn?: string | null }): Promise<OnlineOrder> {
  return posRequest<OnlineOrder>('patch', `/online-orders/${id}`, patch);
}

export function cancelOrder(id: number, reason: string): Promise<OnlineOrder> {
  return posRequest<OnlineOrder>('post', `/online-orders/${id}/cancel`, { reason });
}

/** «Зняти резерв» (Д16): the order stays, its goods go back on sale. */
export function releaseReserve(id: number): Promise<OnlineOrder> {
  return posRequest<OnlineOrder>('post', `/online-orders/${id}/release`);
}

/** «Зрозуміло» on an order sold after it was closed (Д27). */
export function markAttentionSeen(id: number): Promise<OnlineOrder> {
  return posRequest<OnlineOrder>('post', `/online-orders/${id}/attention/seen`);
}

/** «Повернути резерв»: only while every line is still free. */
export function restoreReserve(id: number): Promise<OnlineOrder> {
  return posRequest<OnlineOrder>('post', `/online-orders/${id}/reserve`);
}

/** Past the server's 60 s wait for Nova Poshta, so the server's answer arrives rather than ours. */
const WAYBILL_TIMEOUT_MS = 90_000;

/** «Створити ТТН»: a Nova Poshta waybill on the store's sender (ІМ3-Б). */
export function createWaybill(id: number, request: WaybillRequest): Promise<OnlineOrder> {
  return posRequest<OnlineOrder>('post', `/online-orders/${id}/waybill`, request, { timeout: WAYBILL_TIMEOUT_MS });
}

/** «Видалити ТТН» — only a waybill made here, before the parcel left. */
export function deleteWaybill(id: number): Promise<OnlineOrder> {
  return posRequest<OnlineOrder>('delete', `/online-orders/${id}/waybill`);
}

/** The waybill's sticker, 100×100 mm, as base64 PDF. */
export function waybillLabel(id: number): Promise<{ ttn: string; pdf_base64: string }> {
  return posRequest<{ ttn: string; pdf_base64: string }>('get', `/online-orders/${id}/waybill/label`);
}

export function listReserved(): Promise<{ variants: ReservedVariant[] }> {
  return posRequest<{ variants: ReservedVariant[] }>('get', '/online-orders/reserved');
}

export function getSettings(): Promise<OnlineStoreSettings> {
  return posRequest<OnlineStoreSettings>('get', '/online-store/settings');
}

export function saveSettings(patch: Partial<OnlineStoreSettings>): Promise<OnlineStoreSettings> {
  return posRequest<OnlineStoreSettings>('patch', '/online-store/settings', patch);
}

export interface SalePayment {
  method: 'cash' | 'card';
  amount_cents: number;
}

/**
 * The order's sale: an ordinary receipt the server prices from the order
 * (`online_order_id`, ІМ2). `client_uuid` is fixed per attempt, so a request
 * that got no answer is sent again as the same sale, never a second one.
 */
export function sellOrder(
  id: number,
  payments: SalePayment[],
  clientUuid: string,
  cashRounding: 0 | 10 | 50
): Promise<SaleDetail> {
  return posRequest<SaleDetail>('post', '/sales/complete', {
    online_order_id: id,
    client_uuid: clientUuid,
    payments,
    ...(cashRounding ? { cash_rounding: cashRounding } : {}),
  });
}

export function getSale(id: number): Promise<SaleDetail> {
  return posRequest<SaleDetail>('get', `/sales/${id}`);
}
