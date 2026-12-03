// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The module's calls into `/api/pos`, all through the host's one client so
// the token, the base URL and the version header stay the host's business
// (`lib/hostPlatform.ts`).

import { posRequest } from './hostPlatform';
import type { TablePosition } from './layout';
import type { Bill, GuestFeed, GuestOrderAccepted, OpenBillSummary, PosHall, PosTable, TableShape } from './types';

/** The room, as the owner laid it out. */
export function listHalls(): Promise<{ halls: PosHall[] }> {
  return posRequest<{ halls: PosHall[] }>('get', '/halls');
}

/** Who is sitting where, and for how much. */
export function listOpenBills(): Promise<{ bills: OpenBillSummary[] }> {
  return posRequest<{ bills: OpenBillSummary[] }>('get', '/bills');
}

/**
 * Seat a table — or open the bill already on it.
 *
 * Called only when there is something to put on the bill: the guests' count,
 * or the first dish (§4.1). Tapping a free table no longer seats it, so a
 * table someone only looked at stays free. Two waiters seating the same
 * table land on ONE bill — the server answers with the one already there —
 * and `client_uuid` makes a repeated request on a bad connection the same
 * bill rather than an error.
 */
export function seatTable(
  tableId: number,
  opts: { guests?: number; clientUuid?: string; customerId?: number | null } = {}
): Promise<{ bill: Bill; created: boolean }> {
  return posRequest<{ bill: Bill; created: boolean }>('post', '/bills', {
    table_id: tableId,
    ...(opts.guests ? { guests: opts.guests } : {}),
    // The customer the bill opens for: the server checks them BEFORE it
    // makes the bill, so a customer it does not know leaves no empty bill.
    ...(opts.customerId != null ? { customer_id: opts.customerId } : {}),
    ...(opts.clientUuid ? { client_uuid: opts.clientUuid } : {}),
  });
}

// ── the bill (К4f) ─────────────────────────────────────────────────────────

export function getBill(billId: number): Promise<Bill> {
  return posRequest<Bill>('get', `/bills/${billId}`);
}

/** The guests' count (and the note) of an open bill. */
export function updateBill(
  billId: number,
  patch: { guests?: number; note?: string | null; customer_id?: number | null }
): Promise<Bill> {
  return posRequest<Bill>('patch', `/bills/${billId}`, patch);
}

/**
 * Put a dish on the draft.
 *
 * `modifiers` are ids and nothing else: the price, the caption and what each
 * answer writes off are the server's to resolve, at fire time (К4c). The same
 * ids also decide whether this line merges with one already on the draft —
 * the server uses `variant|sorted ids|note` there, verbatim the key
 * `completeSale` merges a cart with.
 */
export function addLine(
  billId: number,
  line: { variant_id: number; quantity: number; modifiers?: number[]; note?: string }
): Promise<Bill> {
  return posRequest<Bill>('post', `/bills/${billId}/items`, line);
}

export function setQuantity(billId: number, itemId: number, quantity: number): Promise<Bill> {
  return posRequest<Bill>('patch', `/bills/${billId}/items/${itemId}`, { quantity });
}

/**
 * Retype a draft line from the sheet: another size of the same dish, other
 * answers, another note. Ids only, as at `addLine`; the server re-keys the
 * line and folds it into a twin when the change makes it one (К4m).
 */
export function updateLine(
  billId: number,
  itemId: number,
  patch: { variant_id?: number; modifiers?: number[]; note?: string }
): Promise<Bill> {
  return posRequest<Bill>('patch', `/bills/${billId}/items/${itemId}`, patch);
}

/**
 * The stamps of a draft line's bottles (ДК4-Г), replaced wholesale. The
 * server refuses a stamp already sold, one too many, or one that is not a
 * stamp — each in a sentence the sheet shows.
 */
export function setExciseLabels(billId: number, itemId: number, labels: string[]): Promise<Bill> {
  return posRequest<Bill>('put', `/bills/${billId}/items/${itemId}/excise`, { excise_labels: labels });
}

export function removeLine(billId: number, itemId: number): Promise<Bill> {
  return posRequest<Bill>('delete', `/bills/${billId}/items/${itemId}`);
}

/**
 * Send the draft to the kitchen.
 *
 * `client_uuid` is what makes a second tap on a bad connection harmless: the
 * server answers with the round the first one made rather than cooking dinner
 * twice (К4c). Generated per attempt-set by the caller, not per request.
 */
export function fireRound(billId: number, clientUuid: string): Promise<Bill> {
  return posRequest<Bill>('post', `/bills/${billId}/fire`, { client_uuid: clientUuid });
}

export function cancelRound(billId: number, roundId: number): Promise<Bill> {
  return posRequest<Bill>('post', `/bills/${billId}/rounds/${roundId}/cancel`);
}

export function moveBill(billId: number, tableId: number): Promise<Bill> {
  return posRequest<Bill>('post', `/bills/${billId}/move`, { table_id: tableId });
}

export function cancelBill(billId: number): Promise<Bill> {
  return posRequest<Bill>('post', `/bills/${billId}/cancel`);
}

// ── paying, and the pre-bill (К4g) ─────────────────────────────────────────

/** How one receipt of a split is paid. */
export interface PayPart {
  /** The lines this receipt covers. Absent = everything still owed. */
  line_ids?: number[];
  payments: Array<{ method: 'cash' | 'card' | 'qr'; amount_cents: number }>;
}

/**
 * Pay the bill, whole or in parts.
 *
 * One call carries both ways of dividing it, and the difference is the
 * server's to honour: a part with its own `line_ids` becomes its own sale
 * with its own fiscal receipt (dividing the dishes), while one part paid in
 * several rows stays one sale (dividing the sum). See §4.4 — a sale carries
 * at most one fiscal receipt, which is what makes these two different things
 * rather than one option.
 *
 * The answer is the bill as it stands afterwards; a part that fails leaves
 * the parts before it paid, so the screen re-reads rather than assumes.
 */
export function payBill(
  billId: number,
  parts: PayPart[],
  cashRounding = 0,
  shown?: { customer_id: number | null; discount_percent: number }
): Promise<PaidBill> {
  // The cash-rounding step (НБУ № 25) only when the store rounds: the server
  // computes the amount itself, and a body without it is the one it always was.
  return posRequest<PaidBill>('post', `/bills/${billId}/pay`, {
    parts,
    ...(cashRounding ? { cash_rounding: cashRounding } : {}),
    // Which customer and percent the pay sheet drew: the server takes the
    // bill customer's discount off on its own, and refuses (409) when the
    // bill has another customer or percent by now — never another sum.
    ...(shown ? { shown } : {}),
  });
}

/** One receipt of a bill payment as the server will ring it (track ДК, ДК3-Г). */
export interface BillReceiptQuote {
  register_no: number;
  /** The owner's name for a register 2..; null for register 1. */
  label: string | null;
  total_cents: number;
  rounding_cents: number;
  /** What the guest hands over for it. */
  due_cents: number;
}

/**
 * What paying these parts would ring, receipt by receipt — nothing written. In
 * a store with a second register a part of food and alcohol is two receipts of
 * two ФОП, and the waiter puts each through its own terminal (Д14); the sums
 * are the server's, the same plan `pay` follows.
 */
export function payQuote(
  billId: number,
  parts: PayPart[],
  cashRounding = 0
): Promise<{ receipts: BillReceiptQuote[]; due_cents: number }> {
  return posRequest('post', `/bills/${billId}/pay-quote`, {
    parts,
    ...(cashRounding ? { cash_rounding: cashRounding } : {}),
  });
}

/**
 * What paying answers with.
 *
 * `warning` is the server saying «the money is taken and the receipt is not
 * registered yet» — the ПРРО timed out and the retry will settle it. It is a
 * success with a sentence to read, never an error: a waiter who thought the
 * payment failed would take it a second time. Absent from a backend older than
 * the fiscal wiring, which is why it is optional.
 */
export interface PaidBill {
  bill: Bill;
  sale_ids: number[];
  warning?: string | null;
}

/**
 * Record that the pre-bill was printed.
 *
 * It binds nothing — the bill stays open and editable (§4.6); this only marks
 * that the sum was read out loud, so the table's tile can show it and the
 * next waiter does not print a second one. The printing itself is К4h.
 */
export function markPrecheck(billId: number): Promise<Bill> {
  return posRequest<Bill>('post', `/bills/${billId}/precheck`);
}

// ── a guest's request from the QR menu (Q7) ────────────────────────────────

/**
 * Everything waiting for a waiter — the whole room's, or one table's.
 *
 * Older than its time-to-live is already dropped by the server, so what comes
 * back is what can still be accepted right now.
 */
export function listGuestOrders(tableId?: number): Promise<GuestFeed> {
  return posRequest<GuestFeed>(
    'get',
    tableId == null ? '/guest-orders' : `/guest-orders?table_id=${tableId}`
  );
}

/**
 * Accept: the lines go into the table's bill (opened if there is none) under
 * THIS waiter's name, and to the kitchen if the draft held nothing else.
 *
 * `exclude_item_ids` are request LINES to leave out — a dish that ran out
 * between the guest's tap and this one. A line the server cannot add refuses
 * the whole accept and names it (`item_id`), so nothing is half-done.
 */
export function acceptGuestOrder(orderId: number, excludeItemIds: number[] = []): Promise<GuestOrderAccepted> {
  return posRequest<GuestOrderAccepted>(
    'post',
    `/guest-orders/${orderId}/accept`,
    excludeItemIds.length > 0 ? { exclude_item_ids: excludeItemIds } : {}
  );
}

/** Turn a request down; the reason, when there is one, is what the guest reads on their phone. */
export function rejectGuestOrder(orderId: number, reason?: string): Promise<{ status: 'rejected' }> {
  return posRequest<{ status: 'rejected' }>('post', `/guest-orders/${orderId}/reject`, reason ? { reason } : {});
}

/**
 * «Бачу» on an order that went straight to the kitchen (Q9). If that order
 * opened the bill, the table becomes this waiter's. Idempotent.
 */
export function markGuestOrderSeen(orderId: number): Promise<{ seen: true; bill_id: number | null }> {
  return posRequest<{ seen: true; bill_id: number | null }>('post', `/guest-orders/${orderId}/seen`);
}

/** «Іду» to a guest's call (Q8). Idempotent; a call the guest took back or that ran out is a 409. */
export function answerWaiterCall(callId: number): Promise<{ status: 'answered'; already: boolean }> {
  return posRequest<{ status: 'answered'; already: boolean }>('post', `/waiter-calls/${callId}/answer`);
}

// ── the owner's hall editor (К4i) ──────────────────────────────────────────

/** A waiter's «Бачу» on a low score from a table (F6): the card leaves the map, the owner sees it handled. */
export function markFeedbackSeen(feedbackId: number): Promise<{ seen: true; handled_at: string | null }> {
  return posRequest<{ seen: true; handled_at: string | null }>('post', `/feedback/${feedbackId}/seen`);
}

/**
 * «Привʼязати» on a phone a guest left (Q11): the server puts the card on the
 * table's bill — opening it when the table is free — and closes the offer in
 * one transaction, answering with that bill. `phone` is the number the card
 * showed: an offer that holds another by now, was taken back or ran out is a
 * 409 in the waiter's words and the bill is untouched. Idempotent.
 */
export function linkGuestPhone(
  phoneId: number,
  customerId: number,
  phone: string
): Promise<{ status: 'linked'; already: boolean; bill: Bill }> {
  return posRequest<{ status: 'linked'; already: boolean; bill: Bill }>('post', `/guest-phones/${phoneId}/linked`, {
    customer_id: customerId,
    phone,
  });
}

/** «Не зараз» on a phone a guest left (Q11) — the number the card showed. Idempotent. */
export function dismissGuestPhone(phoneId: number, phone: string): Promise<{ dismissed: true }> {
  return posRequest<{ dismissed: true }>('post', `/guest-phones/${phoneId}/dismiss`, { phone });
}

export function createHall(name: string): Promise<PosHall> {
  return posRequest<PosHall>('post', '/halls', { name });
}

export function updateHall(
  hallId: number,
  patch: { name?: string; sort_order?: number; is_active?: boolean }
): Promise<PosHall> {
  return posRequest<PosHall>('patch', `/halls/${hallId}`, patch);
}

/** Only a hall nothing points at; the server says so in words when it is not. */
export function deleteHall(hallId: number): Promise<{ ok: boolean }> {
  return posRequest<{ ok: boolean }>('delete', `/halls/${hallId}`);
}

export interface TableDraft {
  hall_id?: number;
  name?: string;
  seats?: number;
  pos_x?: number;
  pos_y?: number;
  width?: number;
  height?: number;
  shape?: TableShape;
  is_active?: boolean;
}

export function createTable(table: TableDraft): Promise<PosTable> {
  return posRequest<PosTable>('post', '/tables', table);
}

export function updateTable(tableId: number, patch: TableDraft): Promise<PosTable> {
  return posRequest<PosTable>('patch', `/tables/${tableId}`, patch);
}

/**
 * Retire a table rather than delete it, wherever a bill ever sat at it — the
 * server refuses the delete in those words, because a deleted table would
 * take the history of what was sold at it with it.
 */
export function deleteTable(tableId: number): Promise<{ ok: boolean }> {
  return posRequest<{ ok: boolean }>('delete', `/tables/${tableId}`);
}

/**
 * Write the layout — the whole batch, in one transaction, after the owner
 * lets go (§6). N requests mid-drag would be both slower and, on a floor with
 * bad Wi-Fi, a half-saved room.
 */
export function moveTables(positions: TablePosition[]): Promise<{ tables: PosTable[] }> {
  return posRequest<{ tables: PosTable[] }>('patch', '/tables/positions', { positions });
}
