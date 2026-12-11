// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Stock that leaves this store for another of the group
// (TechDocs/POS_STORE_GROUPS.md, СК6): what `/api/pos/store-group/transfers*`
// answers, and the calls. Always FROM the store the owner is in; the server
// checks the group, the goods and the shelf.

import { api } from '@pos/platform';

/** Where this store may send — every other store the owner runs in the group. */
export interface TransferStore {
  id: number;
  name: string;
  vertical: string;
  /** «Створити копію» only between stores of one type of business (Д20). */
  same_vertical: boolean;
}

/** A variant of the receiver, as a line goes to it. */
export interface TransferTarget {
  variant_id: number;
  product_id: number;
  name: string;
  label: string;
  unit: string;
  price_per: number;
  on_hand: number;
}

/** The sender's goods to put on a transfer. */
export interface TransferGoodsRow {
  variant_id: number;
  product_id: number;
  name: string;
  label: string;
  unit: string;
  /** 1000 for a weighed variant: grams are shown as kilograms. */
  price_per: number;
  sku: string | null;
  barcode: string | null;
  on_hand: number;
  /** Held for parked carts, orders from the site, a broadcast's holds. */
  reserved: number;
  cost_milli: number | null;
  /** What it already is in the receiver, when one was named. */
  target: TransferTarget | null;
}

/** The receiver's goods to link a line with. */
export interface ReceiverGoodsRow extends TransferTarget {
  sku: string | null;
  barcode: string | null;
  /** The sender's variant this one already stands for — another line cannot take it. */
  linked_variant_id: number | null;
}

export type TransferLineStatus = 'ok' | 'choose' | 'refuse';
export type TransferMatch = 'map' | 'reverse' | 'chosen' | 'new';

export interface TransferLineResult {
  variant_id: number;
  product_id: number;
  name: string;
  label: string;
  unit: string;
  price_per: number;
  quantity: number;
  on_hand: number;
  reserved: number;
  cost_milli: number | null;
  status: TransferLineStatus;
  matched_by: TransferMatch | null;
  target: TransferTarget | null;
  /** For a `choose` line: the receiver's goods that look like it — never used without the owner's word. */
  suggested: (TransferTarget & { by: 'barcode' | 'sku' | 'name' }) | null;
  reason: string | null;
  notes: string[];
}

export interface TransferPreview {
  mode: 'preview';
  from: { id: number; name: string };
  to: { id: number; name: string };
  same_vertical: boolean;
  lines: TransferLineResult[];
  counts: Record<TransferLineStatus, number>;
  cost_cents: number;
  unpriced_lines: number;
}

export interface DocumentRef {
  id: number | null;
  doc_number: string | null;
}

export interface TransferSummary {
  id: number;
  status: 'posted' | 'reversed';
  /** Seen from this store. */
  direction: 'out' | 'in';
  from: { id: number; name: string };
  to: { id: number; name: string };
  /** This store's half — the number it finds among its documents. */
  document: DocumentRef;
  /** The other store's half. */
  other_document: DocumentRef;
  /** This store's reversal document, once reversed. */
  reversal: DocumentRef | null;
  note: string | null;
  person_name: string;
  created_at: string;
  reversed_at: string | null;
  reversed_person_name: string | null;
  lines: number;
  cost_cents: number;
  unpriced_lines: number;
}

export interface TransferLineView {
  line_no: number;
  from: { variant_id: number; name: string; label: string; unit: string; price_per: number };
  to: { variant_id: number; name: string; label: string; unit: string; price_per: number };
  quantity: number;
  unit_cost_milli: number | null;
  cost_cents: number | null;
}

export interface TransferView extends TransferSummary {
  items: TransferLineView[];
}

/** Per sender's variant: a receiver's variant to link to, or `'new'` for a copy. */
export type TransferLinks = Record<number, number | 'new'>;

export interface TransferBody {
  to_store_id: number;
  lines: Array<{ variant_id: number; quantity: number }>;
  links: TransferLinks;
  note: string | null;
}

/** How many transfers one page of «Останні переміщення» shows. */
export const TRANSFERS_PAGE = 20;

/**
 * `api.posRequest`, called as a METHOD: it reaches its axios client through
 * `this`, and a detached call fails inside the host before any request leaves.
 */
export async function fetchTransfers(offset = 0): Promise<{ stores: TransferStore[]; items: TransferSummary[]; total: number }> {
  return api.posRequest('get', `/store-group/transfers?limit=${TRANSFERS_PAGE}&offset=${offset}`);
}

export async function fetchTransfer(id: number): Promise<TransferView> {
  return api.posRequest('get', `/store-group/transfers/${id}`);
}

export async function fetchTransferGoods(to: number, q: string): Promise<{ items: TransferGoodsRow[]; more: boolean }> {
  const query = new URLSearchParams({ to: String(to), limit: '30' });
  if (q.trim()) query.set('q', q.trim());
  return api.posRequest('get', `/store-group/transfers/goods?${query.toString()}`);
}

export async function fetchReceiverGoods(
  storeId: number,
  q: string,
  unit: string
): Promise<{ store: { id: number; name: string }; items: ReceiverGoodsRow[] }> {
  const query = new URLSearchParams({ unit, limit: '30' });
  if (q.trim()) query.set('q', q.trim());
  return api.posRequest('get', `/store-group/transfers/stores/${storeId}/goods?${query.toString()}`);
}

export async function previewTransfer(body: TransferBody): Promise<TransferPreview> {
  return api.posRequest('post', '/store-group/transfers/preview', body);
}

export async function applyTransfer(body: TransferBody, clientUuid: string): Promise<TransferView & { replay: boolean }> {
  return api.posRequest('post', '/store-group/transfers', { ...body, client_uuid: clientUuid });
}

export async function reverseTransfer(id: number): Promise<TransferView & { already: boolean }> {
  return api.posRequest('post', `/store-group/transfers/${id}/reverse`, {});
}
