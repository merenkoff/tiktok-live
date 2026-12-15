// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { api } from '../services/api';
import { isOfflinePosEnabled, isOfflineReadsEnabled } from './enabled';
import { FiscalSaleUnknownError, OfflineWriteError, WriteUnansweredError } from './errors';
import * as repo from './repository';
import { useOfflineStatus } from './status';
import {
  customerScope,
  forget,
  markOtherSalesTold,
  refundScope,
  saleAwaitingAnswer,
  saleScope,
  writeOnce,
} from './unansweredWrites';
import type { LocalSaleRow } from './db';
import type {
  CatalogItem,
  ExchangeDraft,
  ExchangeInput,
  ExchangeResult,
  PosCustomer,
  PosTag,
  RefundLineInput,
  RefundOptions,
  SaleDetail,
  SaleListItem,
  SaleItemInput,
  SalePaymentInput,
  SplitQuote,
  SplitSaleResult,
  ListSalesParams,
  OpenBottleStamp,
  RemotePhoneAgreement,
} from '../types';

/**
 * The web shell has no local mirror, so map the server list onto the same row
 * shape the cashier screens consume. `server_id` is always set here, which is
 * exactly what makes every void take the direct-API path.
 */
export function saleRowFromDetail(detail: SaleDetail): LocalSaleRow {
  return {
    client_uuid: detail.client_uuid ?? `srv:${detail.id}`,
    // Offline receipts carry a negative placeholder id until they sync.
    server_id: detail.id > 0 ? detail.id : null,
    receipt_number: detail.receipt_number,
    status: detail.status,
    total_cents: detail.total_cents,
    refunded_cents: detail.refunded_cents,
    staff_name: detail.staff_name,
    customer_name: detail.customer_name ?? null,
    created_at: detail.created_at,
    fiscal_status: detail.fiscal_status,
    exchange_of_receipt_number: detail.exchange_of?.receipt_number ?? null,
    exchange_sale_number:
      detail.refunds?.find((r) => r.exchange_sale)?.exchange_sale?.receipt_number ?? null,
    ...(detail.debt_prepayment != null ? { debt_prepayment: true } : {}),
    detail,
  };
}

function rowFromServer(item: SaleListItem): LocalSaleRow {
  return {
    client_uuid: item.client_uuid ?? `srv:${item.id}`,
    server_id: item.id,
    receipt_number: item.receipt_number,
    status: item.status,
    total_cents: item.total_cents,
    refunded_cents: item.refunded_cents,
    staff_name: item.staff_name,
    customer_name: item.customer_name ?? null,
    created_at: item.created_at,
    fiscal_status: item.fiscal_status,
    exchange_of_receipt_number: item.exchange_of_receipt_number ?? null,
    exchange_sale_number: item.exchange_sale_number ?? null,
    ...(item.debt_prepayment ? { debt_prepayment: true } : {}),
  };
}

/**
 * A write on a shell that never queues (`reads` mode) with no connection is
 * refused before it leaves the page: waiting for axios to time out would keep
 * a waiter staring at a spinner for the length of the request timeout, and
 * the answer is known already. The `full` till never comes here — its writes
 * go to the repository, which queues them.
 */
function assertWritable(): void {
  if (isOfflinePosEnabled()) return;
  if (isOfflineReadsEnabled() && !useOfflineStatus.getState().online) {
    throw new OfflineWriteError();
  }
}

/**
 * Every read goes to the mirror on any shell that keeps one (`full` or
 * `reads`); every write goes to the queue only on the `full` till, and to the
 * server otherwise. The split is the whole point of the tablet's mode: it can
 * show yesterday's menu without a network, and it can never invent a sale.
 */
/** What names a sale for «did it get an answer» — the goods, the discount, the customer, the order it pays. */
type SaleScopePayload = {
  items: SaleItemInput[];
  cart_discount?: { type: 'percent' | 'fixed'; value: number } | null;
  customer_id?: number | null;
  parked_cart_id?: number | null;
  preorder_id?: number | null;
  remote_order_id?: number | null;
};

export const cashierApi = {
  /**
   * `searchKeys` only matters offline: the server reads the store's vertical
   * itself, while the local mirror has to be told which attributes are
   * searchable so it finds exactly what the online query would.
   */
  getCatalog(opts?: {
    q?: string;
    barcode?: string;
    tag_id?: number;
    searchKeys?: readonly string[];
    /**
     * Also products that are not on the menu — an ingredient, a semi-finished
     * product. Online it is a query flag; offline the snapshot holds everything
     * and `filterCatalog` hides the unsellable rows unless asked, so the
     * desktop stock count of a café finds its milk too.
     */
    include_unsellable?: boolean;
    /** The till's home screen (migration 112) — the snapshot carries what it needs. */
    home?: boolean;
    /** A page of cards, read the same way online and from the snapshot. */
    limit?: number;
    offset?: number;
    /** ONE word read as a code — «Точний збіг», the same online and from the snapshot (track ТП). */
    code?: string;
    /** With `code`: the scanner's path — a barcode and a whole article only. */
    scan?: boolean;
  }): Promise<CatalogItem[]> {
    return isOfflineReadsEnabled() ? repo.getCatalog(opts) : api.getCatalog(opts);
  },

  getTags(): Promise<PosTag[]> {
    return isOfflineReadsEnabled() ? repo.getTags() : api.getTags();
  },

  /**
   * Re-read the catalog now. On the desktop and the tablet that is the offline
   * mirror, which is what the sell screen draws from — so a stop-list toggle
   * on the kitchen board (К3) greys the tile at once rather than at the next
   * scheduled refresh. The web shell reads the server on every catalog call
   * and has nothing to refresh.
   */
  refreshCatalog(): Promise<void> {
    return isOfflineReadsEnabled() ? repo.refreshSnapshot() : Promise.resolve();
  },

  async completeSale(payload: {
    items: SaleItemInput[];
    payments: SalePaymentInput[];
    note?: string;
    cart_discount?: { type: 'percent' | 'fixed'; value: number } | null;
    customer_id?: number | null;
    /**
     * The parked cart this sale came out of. Bookkeeping only, and dropped on
     * the offline path: the cart was already picked up (which is what released
     * its hold), and a queued sale has no server to tell.
     */
    parked_cart_id?: number | null;
    /**
     * The pre-order being handed over. Online only by nature: its lines and
     * their locked prices live on the server, so a queued offline sale has
     * nothing to ring — the offline path drops it, as it does `parked_cart_id`.
     */
    preorder_id?: number | null;
    /**
     * The remote-kitchen order this receipt pays (TechDocs/POS_REMOTE_KITCHEN.md
     * §8). Online only: the desktop's repository refuses it
     * without a connection rather than queueing it.
     */
    remote_order_id?: number | null;
    /** The time the guest agreed to for `remote_order_id` (РК4); the server refuses another. */
    remote_quoted_minutes?: number | null;
    /**
     * Kitchen dishes agreed by phone (РК5, §8) — the offline counterpart of
     * `remote_order_id`: queued with the receipt and replayed with it.
     */
    remote_phone?: RemotePhoneAgreement | null;
    /**
     * The step the payment screen rounded the cash part by (0, 10, 50; НБУ
     * № 25). Kept on the offline path too: a queued sale replays with it, so
     * the server files the sum the printed receipt shows.
     */
    cash_rounding?: number;
    /** Stamps of new bottles a pour opens (ДК5), after a `bottle_needed` refusal. */
    open_bottles?: OpenBottleStamp[];
    /** «Покупцю є 18» answered for this receipt (migration 102). */
    age_confirmed?: boolean;
  },
  /** `clientUuid` reuses an existing idempotency key — see FiscalSaleUnknownError. */
  opts: { clientUuid?: string } = {}
  ): Promise<SaleDetail> {
    if (isOfflinePosEnabled()) return repo.completeSale(payload, opts);
    assertWritable();
    // Always under a key, and the same key until the server answers
    // (G5A_PHONE_WRITES.md А1): a sale whose answer was lost on the way back
    // is replayed, not rung twice. Every till but the computer — a phone, a
    // tablet, a browser — has no receipt printer of its own: its receipt
    // prints on the computer if it is on (TechDocs/POS_PHONE_TILL.md Т2, the
    // owner's word of 2026-11-23); a replay is not queued for print again.
    return writeOnce(
      saleScope('sale', payload),
      opts.clientUuid,
      (key) => api.completeSale({ ...payload, client_uuid: key, print_on_till: true }),
      (key) => new FiscalSaleUnknownError(key)
    );
  },

  /**
   * Whether a sale is still waiting for its answer — `'this'` for the cart
   * described by `payload`, `'other'` for a different one the cashier has not
   * been warned about yet: the cart changed after «no answer» (decision Д25),
   * and the payment screen says so before a second sale is rung. Always null
   * on the desktop, whose sales go through the repository.
   */
  saleAwaitingAnswer(payload: SaleScopePayload): 'this' | 'other' | null {
    if (isOfflinePosEnabled()) return null;
    const asSale = saleAwaitingAnswer(saleScope('sale', payload));
    if (asSale === 'this') return 'this';
    return saleAwaitingAnswer(saleScope('split', payload)) ?? asSale;
  },

  /** The payment screen warned about the other waiting sales: once per lost sale, not on every screen after. */
  noteLostSalesTold(payload: SaleScopePayload): void {
    if (isOfflinePosEnabled()) return;
    markOtherSalesTold([saleScope('sale', payload), saleScope('split', payload)]);
  },

  /**
   * The cashier says this cart is a NEW sale — the next customer with the same
   * goods — not the one that got no answer: its key is dropped, and «Оплатити»
   * goes under a fresh one instead of answering with the earlier receipt.
   */
  forgetUnansweredSale(payload: SaleScopePayload): void {
    forget(saleScope('sale', payload));
    forget(saleScope('split', payload));
  },

  /**
   * A cart whose goods go through two registers (track ДК): one receipt per
   * register under one request. Online only on every shell — the desktop's
   * repository refuses it without a connection rather than queueing it.
   */
  async completeSplitSale(
    payload: {
      items: SaleItemInput[];
      payments: SalePaymentInput[];
      note?: string;
      cart_discount?: { type: 'percent' | 'fixed'; value: number } | null;
      customer_id?: number | null;
      parked_cart_id?: number | null;
      cash_rounding?: number;
      /** Stamps of new bottles a pour opens (ДК5), after a `bottle_needed` refusal. */
      open_bottles?: OpenBottleStamp[];
      /** «Покупцю є 18» answered for the order (migration 102). */
      age_confirmed?: boolean;
    },
    opts: { clientUuid?: string } = {}
  ): Promise<SplitSaleResult> {
    if (isOfflinePosEnabled()) return repo.completeSplitSale(payload, opts);
    assertWritable();
    // The same key after no answer: the server goes on from the first receipt
    // it has not written (`registerPartUuidFor`), never rings the first twice.
    return writeOnce(
      saleScope('split', payload),
      opts.clientUuid,
      (key) => api.completeSplitSale({ ...payload, client_uuid: key, print_on_till: true }),
      (key) => new FiscalSaleUnknownError(key)
    );
  },

  /** What each receipt of a two-register cart will come to (the card amount per terminal). */
  splitQuote(payload: {
    items: SaleItemInput[];
    payments: SalePaymentInput[];
    cart_discount?: { type: 'percent' | 'fixed'; value: number } | null;
    customer_id?: number | null;
    cash_rounding?: number;
    /** Stamps of new bottles a pour opens (ДК5), after a `bottle_needed` refusal. */
    open_bottles?: OpenBottleStamp[];
  }): Promise<SplitQuote> {
    assertWritable();
    return api.splitQuote(payload);
  },

  listCustomers(q?: string): Promise<PosCustomer[]> {
    return isOfflineReadsEnabled() ? repo.listCustomers(q) : api.listCustomers(q);
  },

  async createCustomer(payload: {
    name: string;
    phone: string;
    email?: string | null;
    children_birthdays?: PosCustomer['children_birthdays'];
    discount_percent?: number | null;
    client_uuid?: string | null;
  }): Promise<PosCustomer> {
    if (isOfflinePosEnabled()) return repo.createCustomer(payload);
    assertWritable();
    // The server makes one card per key; the same phone after no answer
    // replays the first attempt instead of making a second card.
    return writeOnce(
      customerScope(payload.phone),
      payload.client_uuid,
      (key) => api.createCustomer({ ...payload, client_uuid: key }),
      (key) =>
        new WriteUnansweredError(key, 'Сервер не відповів. Натисніть ще раз — другого клієнта не буде.')
    );
  },

  async updateCustomer(
    id: number,
    payload: {
      name?: string;
      phone?: string;
      email?: string | null;
      children_birthdays?: PosCustomer['children_birthdays'];
      discount_percent?: number | null;
      client_uuid?: string | null;
    }
  ): Promise<PosCustomer> {
    if (isOfflinePosEnabled()) return repo.updateCustomer(id, payload);
    assertWritable();
    return api.updateCustomer(id, payload);
  },

  async listSales(params: number | ListSalesParams = 50): Promise<LocalSaleRow[]> {
    if (isOfflineReadsEnabled()) return repo.listSales(params);
    return (await api.listSales(params)).map(rowFromServer);
  },

  async getSale(row: LocalSaleRow): Promise<SaleDetail | null> {
    if (isOfflineReadsEnabled()) return repo.getSale(row);
    return row.server_id ? api.getSale(row.server_id) : null;
  },

  async refundSale(
    row: LocalSaleRow,
    items: RefundLineInput[],
    opts: RefundOptions = {}
  ): Promise<repo.RefundedSaleRow> {
    if (isOfflinePosEnabled()) return repo.refundSale(row, items, opts);
    if (!row.server_id) throw new Error('Sale has no server id');
    assertWritable();
    const saleId = row.server_id;
    // One key per «what comes back from which receipt» until the server
    // answers: a refund whose answer was lost is replayed, never paid twice.
    const detail = await writeOnce(
      refundScope(saleId, items),
      null,
      (key) => api.refundSale(saleId, items, { ...opts, client_uuid: key }),
      (key) =>
        new WriteUnansweredError(key, 'Сервер не відповів. Натисніть ще раз — двічі гроші не повернуться.')
    );
    // Keep the refund's fiscal result off the stored sale — see RefundedSaleRow.
    const { refund_fiscal: refundFiscal, ...saleShape } = detail;
    return {
      ...row,
      status: saleShape.status,
      refunded_cents: saleShape.refunded_cents,
      detail: saleShape as SaleDetail,
      fiscal_status: saleShape.fiscal_status ?? row.fiscal_status,
      refund_fiscal: refundFiscal ?? null,
    };
  },

  /**
   * An exchange against `draft`'s receipt (clothing R1). Online on every
   * shell: on the till the repository syncs an unsynced receipt first and
   * moves the mirror afterwards; elsewhere it is one request. A tablet with
   * no network is refused before the request leaves, as every write is.
   */
  async exchangeSale(draft: ExchangeDraft, input: ExchangeInput): Promise<ExchangeResult> {
    if (isOfflinePosEnabled()) return repo.exchangeSale(draft.saleId, draft.saleClientUuid, input);
    if (!(draft.saleId > 0)) throw new Error('Sale has no server id');
    assertWritable();
    return api.exchangeSale(draft.saleId, input);
  },

  /** Drop a queued sale the server will never accept. Only the till has a queue. */
  async discardQueuedSale(clientUuid: string): Promise<void> {
    if (!isOfflinePosEnabled()) throw new Error('Черга доступна лише в застосунку каси');
    return repo.discardQueuedSale(clientUuid);
  },
};
