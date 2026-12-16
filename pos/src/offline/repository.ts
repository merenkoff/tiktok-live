// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { api, isNetworkError } from '../services/api';
import type {
  CatalogItem,
  ExchangeInput,
  ExchangeResult,
  PosCustomer,
  PosTag,
  RefundLineInput,
  RefundOptions,
  SaleDetail,
  SaleItemInput,
  SaleListItem,
  SalePaymentInput,
  SplitSaleResult,
  ListSalesParams,
  OpenBottleStamp,
  RemotePhoneAgreement,
} from '../types';
import {
  FiscalSaleUnknownError,
  OfflineFiscalError,
  OfflineExchangeError,
  OfflineRefundError,
} from './errors';
import { takeStamp } from './lease';
import { buildTaxUrl } from '../lib/taxUrl';

/**
 * A refunded sale plus the REFUND's fiscal result.
 *
 * Carried alongside rather than inside the row: the refund's document is not
 * the sale's, and `putLocalSale` persists `detail` wholesale, so folding it in
 * would leave a refund's fiscal code sitting on the sale in the offline mirror.
 */
export type RefundedSaleRow = LocalSaleRow & {
  refund_fiscal?: import('../types').FiscalActionResult | null;
};
import { filterCatalog, findCode, pageOfCards } from './catalog-filter';
import { orderCatalog } from '../lib/variantOrder';
import { customBouquetLabel, priceOfComponents } from '../lib/bouquet';
import { advanceLocalOrderNo, deviceLocalDay, type LocalOrderCounter } from '../lib/localOrderNo';
import { lineCaption, resolveLineModifiers, shiftCompareAt } from '../lib/modifiers';
import { saleRoundingCents, storeCashRounding } from '../lib/cashRounding';
import { computeCartDiscountCents } from '../hooks/useCart';
import { lineAmountCents } from '../lib/lineMoney';
import { isWeighed } from '../lib/weighed';
import {
  db,
  getMeta,
  setMeta,
  type CachedCustomer,
  type LocalSaleRow,
  type OutboxCustomerPayload,
  type OutboxSalePayload,
} from './db';
import { normalizeSaleParams, saleMatches } from './saleSearch';
import { cacheCatalogImages, cacheQrImage, withCachedImages } from './photos';
import { useOfflineStatus } from './status';

let refreshInFlight: Promise<void> | null = null;

async function nextLocalCustomerId(): Promise<number> {
  const current = (await getMeta<number>('localCustomerSeq')) ?? 0;
  const next = current - 1;
  await setMeta('localCustomerSeq', next);
  return next;
}

/**
 * The till's own daily order number for a sale queued offline (К3d): what the
 * success screen, the receipt and the kitchen ticket show as «К17» while the
 * server cannot yet hand out «17». Counted per device-local day in `meta` —
 * the till stands in the shop, so its clock is the shop's. Issued on the
 * queue path only: an online sale already carries the server's number, and
 * this one is never written to `order_no` — sync replaces the mirror row with
 * the server's sale, number included.
 */
async function nextLocalOrderNo(): Promise<number> {
  const prev = await getMeta<LocalOrderCounter>('localOrderCounter');
  const { counter, issued } = advanceLocalOrderNo(prev, deviceLocalDay());
  await setMeta('localOrderCounter', counter);
  return issued;
}

export async function getCachedTags(): Promise<PosTag[]> {
  return (await getMeta<PosTag[]>('tagsTree')) ?? [];
}

async function fetchSnapshot() {
  const [items, tags, customers] = await Promise.all([
    // Everything, the ingredients included: the till's stock count has to
    // find the milk, and `filterCatalog` is what keeps it off the sell screen.
    api.getCatalog({ snapshot: true, include_unsellable: true }),
    api.getTags(),
    api.listCustomers(undefined, true),
  ]);
  return { items, tags, customers };
}

export async function refreshSnapshot(): Promise<void> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    // The store this snapshot is fetched for. A sign-in to another store that
    // lands while it is in flight must not find this store's goods filed under
    // its own (СК8): such a snapshot is dropped. The new store's own call got
    // THIS promise back (one fetch at a time), so the fetch is made again for
    // it here — or its tables, emptied by `adoptStore`, would stay empty until
    // the next sync pass.
    let storeId = api.loadAuth()?.store.id ?? null;
    let fetched = await fetchSnapshot();
    for (let again = 0; again < 2; again++) {
      const now = api.loadAuth()?.store.id ?? null;
      if (now === storeId) break;
      // Signed out meanwhile: nothing to fetch for.
      if (now === null) return;
      storeId = now;
      fetched = await fetchSnapshot();
    }
    if ((api.loadAuth()?.store.id ?? null) !== storeId) return;
    const { items, tags, customers } = fetched;
    await db.transaction('rw', db.catalog, db.customers, db.meta, async () => {
      await db.catalog.clear();
      if (items.length) await db.catalog.bulkPut(items);
      await setMeta('tagsTree', tags);
      const localOnly = await db.customers.filter((c) => c.id < 0).toArray();
      await db.customers.clear();
      if (customers.length) await db.customers.bulkPut(customers);
      if (localOnly.length) await db.customers.bulkPut(localOnly);
      await setMeta('lastSyncAt', Date.now());
      if (storeId !== null) await setMeta('storeId', storeId);
    });
    void cacheCatalogImages(items);
    void cacheQrImage(api.loadAuth()?.store.qr_payment?.static_image_url);
    await useOfflineStatus.getState().refreshPending();
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

async function ensureSnapshot(): Promise<void> {
  const count = await db.catalog.count();
  const last = await getMeta<number>('lastSyncAt');
  const stale = !last || Date.now() - last > 2 * 60 * 1000;
  if (navigator.onLine && api.hasLiveJwt()) {
    if (count === 0 || stale) {
      try {
        await refreshSnapshot();
        return;
      } catch (error) {
        if (!isNetworkError(error) || count === 0) throw error;
      }
    } else {
      void refreshSnapshot().catch(() => undefined);
    }
  }
}

export async function getTags(): Promise<PosTag[]> {
  await ensureSnapshot();
  const tags = await getCachedTags();
  if (tags.length) return tags;
  if (navigator.onLine && api.hasLiveJwt()) {
    const fresh = await api.getTags();
    await setMeta('tagsTree', fresh);
    return fresh;
  }
  return tags;
}

export async function getCatalog(opts?: {
  q?: string;
  barcode?: string;
  tag_id?: number;
  /** Attribute keys the store's vertical marks searchable — see `filterCatalog`. */
  searchKeys?: readonly string[];
  /** Also the rows that are not on the menu — the stock count asks for them. */
  include_unsellable?: boolean;
  /** The till's home screen (migration 112). */
  home?: boolean;
  /** A page of cards, as the server pages them. */
  limit?: number;
  offset?: number;
  /** ONE word read as a code — «Точний збіг», as the server reads it (track ТП). */
  code?: string;
  scan?: boolean;
}): Promise<CatalogItem[]> {
  await ensureSnapshot();
  const [items, tags] = await Promise.all([db.catalog.toArray(), getCachedTags()]);
  if (opts?.code != null && !opts.barcode?.trim()) {
    // Best reading first — so ordered here, by the code, not left to `orderCatalog` alone.
    return withCachedImages(findCode(items, tags, { ...opts, code: opts.code }, orderCatalog));
  }
  // IndexedDB hands rows back by `variant_id`; the sell screen wants a card's
  // variants together and in size order, as the online catalogue sends them.
  const ordered = orderCatalog(filterCatalog(items, tags, opts, opts?.searchKeys ?? []));
  return withCachedImages(opts?.limit != null && !opts.home ? pageOfCards(ordered, opts.offset ?? 0, opts.limit) : ordered);
}

function normalizePhone(phone: string): string {
  return phone.replace(/\D/g, '');
}

export async function listCustomers(q?: string): Promise<PosCustomer[]> {
  await ensureSnapshot();
  const all = await db.customers.toArray();
  const query = q?.trim();
  if (!query) return all.sort((a, b) => a.name.localeCompare(b.name, 'uk'));
  const digits = normalizePhone(query);
  const lower = query.toLowerCase();
  return all
    .filter((c) => {
      if (c.name.toLowerCase().includes(lower)) return true;
      if (c.phone.includes(query) || (digits && c.phone.includes(digits))) return true;
      return false;
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'uk'));
}

/**
 * The store a queued row is rung in (СК8): the session's, or the one an
 * earlier version of the row already said. No session, no stamp — the row
 * then reads as the snapshot's store, as an older build's rows do.
 */
function storeStamp(kept?: number): { storeId?: number } {
  const storeId = kept ?? api.loadAuth()?.store.id;
  return typeof storeId === 'number' ? { storeId } : {};
}

async function enqueueCustomer(payload: OutboxCustomerPayload): Promise<void> {
  const existing = await db.outbox.filter((row) => row.clientUuid === payload.client_uuid).first();
  const row = {
    id: existing?.id ?? crypto.randomUUID(),
    type: 'customer' as const,
    clientUuid: payload.client_uuid,
    payload,
    status: 'pending' as const,
    attempts: existing?.attempts ?? 0,
    createdAt: existing?.createdAt ?? Date.now(),
    ...storeStamp(existing?.storeId),
  };
  await db.outbox.put(row);
  await useOfflineStatus.getState().refreshPending();
}

async function putCustomer(customer: CachedCustomer): Promise<void> {
  await db.customers.put(customer);
}

export async function createCustomer(payload: {
  name: string;
  phone: string;
  email?: string | null;
  children_birthdays?: PosCustomer['children_birthdays'];
  /**
   * Sent on when the write goes straight to the server. Never queued: a
   * discount is the owner's to give, and the owner sets it on the web, where
   * nothing is offline. A card made while the network is down starts at 0.
   */
  discount_percent?: number | null;
  client_uuid?: string | null;
}): Promise<PosCustomer> {
  const clientUuid = payload.client_uuid?.trim() || crypto.randomUUID();
  if (navigator.onLine && api.hasLiveJwt()) {
    try {
      const created = await api.createCustomer({ ...payload, client_uuid: clientUuid });
      await putCustomer(created);
      return created;
    } catch (error) {
      if (!isNetworkError(error)) throw error;
    }
  }

  const now = new Date().toISOString();
  const auth = api.loadAuth();
  const local: CachedCustomer = {
    id: await nextLocalCustomerId(),
    store_id: auth?.store.id ?? 0,
    name: payload.name.trim(),
    phone: normalizePhone(payload.phone),
    email: payload.email?.trim() || null,
    children_birthdays: payload.children_birthdays ?? [],
    discount_percent: 0,
    created_at: now,
    updated_at: now,
    client_uuid: clientUuid,
  };
  await putCustomer(local);
  await enqueueCustomer({
    client_uuid: clientUuid,
    local_id: local.id,
    server_id: null,
    name: local.name,
    phone: local.phone,
    email: local.email,
    children_birthdays: local.children_birthdays,
  });
  return local;
}

export async function updateCustomer(
  id: number,
  payload: {
    name?: string;
    phone?: string;
    email?: string | null;
    children_birthdays?: PosCustomer['children_birthdays'];
    /** As on create: sent online, never queued, and an offline edit keeps what the card has. */
    discount_percent?: number | null;
    client_uuid?: string | null;
  }
): Promise<PosCustomer> {
  const existing = await db.customers.get(id);
  if (id > 0 && navigator.onLine && api.hasLiveJwt()) {
    try {
      const updated = await api.updateCustomer(id, payload);
      await putCustomer(updated);
      return updated;
    } catch (error) {
      if (!isNetworkError(error)) throw error;
    }
  }

  if (!existing) throw new Error('Customer not found');
  const next: CachedCustomer = {
    ...existing,
    name: payload.name !== undefined ? payload.name.trim() : existing.name,
    phone: payload.phone !== undefined ? normalizePhone(payload.phone) : existing.phone,
    email: payload.email !== undefined ? payload.email?.trim() || null : existing.email,
    children_birthdays:
      payload.children_birthdays !== undefined
        ? payload.children_birthdays
        : existing.children_birthdays,
    client_uuid: payload.client_uuid ?? existing.client_uuid ?? crypto.randomUUID(),
    updated_at: new Date().toISOString(),
  };
  await putCustomer(next);
  await enqueueCustomer({
    client_uuid: next.client_uuid!,
    local_id: next.id,
    server_id: next.id > 0 ? next.id : null,
    name: next.name,
    phone: next.phone,
    email: next.email,
    children_birthdays: next.children_birthdays,
  });
  return next;
}

function localSaleDetail(
  clientUuid: string,
  payload: OutboxSalePayload,
  catalog: CatalogItem[],
  registerFiscalNumber: string | null = null,
  localOrderNo: number | null = null
): SaleDetail {
  const byId = new Map(catalog.map((item) => [item.variant_id, item]));
  const labourBps = api.loadAuth()?.store.florist_labour_bps ?? 0;
  let subtotal = 0;
  const items = payload.items.map((line, i) => {
    const cat = byId.get(line.variant_id);
    // A bouquet assembled at the counter is not priced by its catalogue card —
    // that card is a template, and its price means nothing for this bouquet.
    // Same arithmetic the server runs, on the same numbers, so the `OFF-`
    // receipt the customer walks out with matches what lands at sync.
    // A café line's answers, priced from the ids in the payload against the
    // snapshot's groups — never from `is_default`, which the server ignores.
    const chosen = line.modifiers?.length
      ? resolveLineModifiers(cat?.modifier_groups ?? [], line.modifiers)
      : null;
    const deltaCents = chosen?.deltaCents ?? 0;
    const unit = line.components
      ? priceOfComponents(line.components, byId, labourBps)
      : (cat?.price_cents ?? 0) + deltaCents;
    // A weighed line is grams at a price per kilogram, summed by the server's
    // own function — the `OFF-` receipt and the tax office's `sm` must say
    // what the server files at sync (TechDocs/grocery/G4_WEIGHED.md).
    const per = line.components ? 1 : (cat?.price_per ?? 1);
    const total = lineAmountCents(line.quantity, unit, per);
    subtotal += total;
    return {
      id: -(i + 1),
      variant_id: line.variant_id,
      product_name: cat?.product_name ?? 'Товар',
      // The snapshot carries the caption the server built, so an offline
      // receipt reads exactly like the online one for the same variant. For a
      // custom bouquet the server names the line by what went in, and for a
      // line with modifiers by what was answered, so mirror both rather than
      // printing the template's caption.
      variant_label: line.components
        ? customBouquetLabel(line.components)
        : chosen
          ? lineCaption(cat?.label ?? '', chosen.names)
          : (cat?.label ?? ''),
      unit: cat?.unit ?? '',
      quantity: line.quantity,
      unit_price_cents: unit,
      compare_at_unit_cents: line.components
        ? null
        : shiftCompareAt(cat?.compare_at_cents, deltaCents),
      line_discount_cents: 0,
      line_total_cents: total,
      refunded_quantity: 0,
      ...(isWeighed(per) ? { price_per: per, weight_source: line.weight_source ?? null } : {}),
      ...(chosen
        ? {
            modifiers: chosen.snapshot.map((m) => ({
              modifier_id: m.id,
              group_name: m.group_name,
              name: m.name,
              price_delta_cents: m.price_delta_cents,
            })),
          }
        : {}),
      ...(line.note ? { note: line.note } : {}),
    };
  });
  const auth = api.loadAuth();
  const short = clientUuid.replace(/-/g, '').slice(0, 8).toUpperCase();
  // What the goods came to, by the server's own rule — not the sum of the
  // payments, which for cash is the note handed over: a 250 ₴ sale paid with
  // 500 ₴ used to print «СУМА 500» and no change (TechDocs/POS_CASH_ROUNDING.md, Д11).
  const cartDiscountCents = computeCartDiscountCents(
    items.map((item) => ({
      compare_at_cents: item.compare_at_unit_cents,
      unit_price_cents: item.unit_price_cents,
      quantity: item.quantity,
      price_per: item.price_per,
    })),
    payload.cart_discount ?? null
  );
  const total = subtotal - cartDiscountCents;
  // The cash part rounded by the step the payment screen used — the same
  // function the server runs at sync, so the printed sum is the filed one.
  const cashRounding = storeCashRounding(payload.cash_rounding);
  const roundingCents = saleRoundingCents(total, payload.payments, cashRounding);
  return {
    id: -Date.now(),
    receipt_number: `OFF-${short}`,
    client_uuid: clientUuid,
    ...(localOrderNo != null ? { local_order_no: localOrderNo } : {}),
    status: 'completed',
    // A queued sale in a non-fiscal store has no fiscal document at all. One
    // this till stamped from its reserve has a real tax-office number, printed
    // on the customer's receipt — the same shape the server returns for a
    // receipt it stamps itself, so the receipt layout and the card need no
    // branch of their own. What is missing until the replay is the контрольне
    // число, which only the ПРРО can mint.
    fiscal_status: payload.fiscal_offline ? 'pending' : 'none',
    fiscal: payload.fiscal_offline
      ? {
          status: 'pending',
          mode: 'offline',
          fiscal_code: payload.fiscal_offline.fiscal_code,
          fiscal_date: payload.fiscal_offline.fiscal_date,
          control_number: null,
          tax_url: buildTaxUrl({
            fiscalCode: payload.fiscal_offline.fiscal_code,
            fiscalDate: new Date(payload.fiscal_offline.fiscal_date),
            registerFiscalNumber,
            // The tax office knows a rounded receipt by its sum after rounding.
            totalCents: total + roundingCents,
          }),
          qr_payload: null,
          receipt_text: null,
          error_code: null,
          error_message: null,
        }
      : null,
    subtotal_cents: subtotal,
    total_cents: total,
    cart_discount_cents: cartDiscountCents,
    cash_rounding: roundingCents !== 0 ? cashRounding : 0,
    rounding_cents: roundingCents,
    refunded_cents: 0,
    staff_name: auth?.staff.display_name ?? '',
    customer_id: payload.customer_id && payload.customer_id > 0 ? payload.customer_id : null,
    created_at: new Date().toISOString(),
    items,
    payments: payload.payments.map((p, i) => ({
      id: -(i + 1),
      method: p.method,
      amount_cents: p.amount_cents,
    })),
    refunds: [],
  };
}

/** `sign` is -1 when a sale consumes stock, +1 when a void hands it back. */
/**
 * Move the mirror's stock so the grid stops offering what the till just sold.
 *
 * A bouquet assembled at the counter moves its **stems**, not itself: it has no
 * stock of its own, and what the next customer can still be sold is whatever is
 * left in the buckets. This is the same split the server makes in
 * `consumeStockForSaleItem`; getting it wrong here means the florist is offered
 * a bouquet the fridge can no longer make.
 */
async function applyLocalStockDelta(
  items: SaleItemInput[],
  sign: -1 | 1 = -1
): Promise<void> {
  const deltas = new Map<number, number>();
  const add = (variantId: number, quantity: number) =>
    deltas.set(variantId, (deltas.get(variantId) ?? 0) + quantity);
  for (const line of items) {
    if (line.components) {
      for (const part of line.components) add(part.component_variant_id, part.quantity * line.quantity);
      continue;
    }
    add(line.variant_id, line.quantity);
    // What the line's answers take — the oat milk behind «вівсяне». Only a
    // simple leaf moves here: a component that is itself a recipe (a syrup
    // portion) is not expanded offline, and the server's flat table corrects
    // the mirror on sync. Accepted drift: one portion of syrup, not a latte.
    if (line.modifiers?.length) {
      const row = await db.catalog.get(line.variant_id);
      const chosen = resolveLineModifiers(row?.modifier_groups ?? [], line.modifiers);
      for (const part of chosen.components) add(part.component_variant_id, part.quantity * line.quantity);
    }
  }

  await db.transaction('rw', db.catalog, async () => {
    for (const [variantId, quantity] of deltas) {
      const row = await db.catalog.get(variantId);
      if (!row) continue;
      await db.catalog.put({ ...row, quantity: row.quantity + sign * quantity });
    }
  });
}

/** Why a receipt with a dish from the remote kitchen will not go through offline. */
export const REMOTE_ORDER_OFFLINE = 'Замовлення з кухні оплачується лише онлайн — перевірте звʼязок.';

export async function completeSale(payload: {
  items: SaleItemInput[];
  payments: SalePaymentInput[];
  note?: string;
  cart_discount?: { type: 'percent' | 'fixed'; value: number } | null;
  customer_id?: number | null;
  /** Cash-rounding step the payment screen used (0, 10, 50; НБУ № 25). */
  cash_rounding?: number;
  /** Stamps of new bottles a pour opens (ДК5); queued with the sale, so a replay opens them too. */
  open_bottles?: OpenBottleStamp[];
  /** «Покупцю є 18» answered for this receipt (migration 102); queued with it. */
  age_confirmed?: boolean;
  /**
   * The remote-kitchen order this receipt pays (TechDocs/POS_REMOTE_KITCHEN.md
   * §8). Never queued: the kitchen cooks on the server's word, so offline the
   * sale is refused, and a request that went out unanswered is probed with
   * the same key rather than rung a second time from the outbox.
   */
  remote_order_id?: number | null;
  /** The time the guest agreed to for `remote_order_id` (РК4); the server refuses another. */
  remote_quoted_minutes?: number | null;
  /**
   * Kitchen dishes agreed with the kitchen by phone (РК5, §8): unlike
   * `remote_order_id` this one IS queued — the kitchen already said yes, and
   * the server files its order when the receipt replays.
   */
  remote_phone?: RemotePhoneAgreement | null;
}, opts: { clientUuid?: string } = {}): Promise<SaleDetail> {
  // Reusing a uuid is how the "server did not answer" probe stays idempotent:
  // the server's own pre-check resolves it to the existing sale, a 409, or a
  // fresh sale — without ever creating a second one.
  const clientUuid = opts.clientUuid ?? crypto.randomUUID();
  const remote = payload.remote_order_id != null;
  if (remote && !(navigator.onLine && api.hasLiveJwt())) {
    throw new Error(REMOTE_ORDER_OFFLINE);
  }
  const fiscal = api.loadAuth()?.store.fiscal?.enabled === true;
  /** ФН ПРРО for the offline receipt's QR; only set when this sale is stamped. */
  let registerFiscalNumber: string | null = null;
  let customer = payload.customer_id ? await db.customers.get(payload.customer_id) : undefined;
  if (!customer && payload.customer_id) {
    const listed = await db.customers.toArray();
    customer = listed.find((c) => c.id === payload.customer_id);
  }

  const salePayload: OutboxSalePayload = {
    client_uuid: clientUuid,
    items: payload.items,
    payments: payload.payments,
    note: payload.note,
    cart_discount: payload.cart_discount ?? null,
    customer_id: payload.customer_id && payload.customer_id > 0 ? payload.customer_id : null,
    customer_client_uuid: customer?.client_uuid ?? null,
    ...(payload.cash_rounding ? { cash_rounding: payload.cash_rounding } : {}),
    ...(payload.open_bottles?.length ? { open_bottles: payload.open_bottles } : {}),
    ...(payload.age_confirmed ? { age_confirmed: true } : {}),
    ...(payload.remote_phone && !remote ? { remote_phone: payload.remote_phone } : {}),
  };

  if (navigator.onLine && api.hasLiveJwt()) {
    try {
      const sale = await api.completeSale({
        ...payload,
        customer_id: salePayload.customer_id,
        client_uuid: clientUuid,
      });
      await applyLocalStockDelta(payload.items);
      await putLocalSale(sale, clientUuid, sale.id);
      void refreshSnapshot().catch(() => undefined);
      return { ...sale, client_uuid: clientUuid };
    } catch (error) {
      if (!isNetworkError(error)) throw error;
      // A request that went out and timed out may have created — and even
      // fiscalised — the sale. Queueing it would decrement stock, mint a
      // synthetic OFF- receipt and show a success screen for a sale we cannot
      // vouch for. Hand back the uuid so the till can probe idempotently.
      // A kitchen order is the same: it may already be cooking.
      if (fiscal || remote) throw new FiscalSaleUnknownError(clientUuid);
    }
  } else if (fiscal) {
    // A ПРРО receipt is registered at the moment of sale, so a fiscalising
    // store can only queue one if this till is carrying a reserve of
    // tax-office codes and every local gate passes. `takeStamp` throws
    // `OfflineFiscalError` with the reason otherwise, before anything is
    // written (TechDocs/prro/POS_FISCAL_OFFLINE.md, фаза 3).
    const taken = await takeStamp();
    salePayload.fiscal_offline = taken.stamp;
    registerFiscalNumber = taken.registerFiscalNumber;
  }

  await db.outbox.add({
    id: crypto.randomUUID(),
    type: 'sale',
    clientUuid,
    payload: salePayload,
    status: 'pending',
    attempts: 0,
    createdAt: Date.now(),
    ...storeStamp(),
  });
  await applyLocalStockDelta(payload.items);
  await useOfflineStatus.getState().refreshPending();
  if (navigator.onLine) {
    void import('./sync')
      .then((mod) => mod.runSync())
      .catch(() => undefined);
  }
  const catalog = await db.catalog.toArray();
  // After the outbox row exists, so a sale that could not be queued never
  // spends a number; before the mirror row, which is what shows it.
  const localOrderNo = await nextLocalOrderNo();
  const detail = localSaleDetail(clientUuid, salePayload, catalog, registerFiscalNumber, localOrderNo);
  await putLocalSale(detail, clientUuid, null);
  return detail;
}

/**
 * A cart for two registers (track ДК, ДК2-Б): one receipt per register, under
 * one request. Online only — a register 2 exists only beside a Cashalot
 * register 1 without offline mode, so there is no reserve to stamp from and
 * nothing to queue; refused before anything is written. A timeout is the same
 * unknown as a single ПРРО sale: the till re-sends the same key, and the
 * server answers with the receipts it already has and rings only the rest.
 */
export async function completeSplitSale(
  payload: {
    items: SaleItemInput[];
    payments: SalePaymentInput[];
    note?: string;
    cart_discount?: { type: 'percent' | 'fixed'; value: number } | null;
    customer_id?: number | null;
    parked_cart_id?: number | null;
    cash_rounding?: number;
    open_bottles?: OpenBottleStamp[];
    age_confirmed?: boolean;
  },
  opts: { clientUuid?: string } = {}
): Promise<SplitSaleResult> {
  if (!navigator.onLine || !api.hasLiveJwt()) {
    throw new OfflineFiscalError('split_offline', 'Замовлення на дві каси пробивається лише з мережею — чек не проведено');
  }
  const clientUuid = opts.clientUuid ?? crypto.randomUUID();
  let result: SplitSaleResult;
  try {
    result = await api.completeSplitSale({
      ...payload,
      customer_id: payload.customer_id && payload.customer_id > 0 ? payload.customer_id : null,
      client_uuid: clientUuid,
    });
  } catch (error) {
    if (isNetworkError(error)) throw new FiscalSaleUnknownError(clientUuid);
    throw error;
  }
  // Stock moves once for the whole cart; each receipt is its own mirror row
  // under its own key (register 1's is the request's).
  await applyLocalStockDelta(payload.items);
  for (const part of result.parts) {
    await putLocalSale(part.sale, part.sale.client_uuid ?? null, part.sale.id);
  }
  void refreshSnapshot().catch(() => undefined);
  return result;
}

export async function replaceLocalCustomer(localId: number, server: PosCustomer): Promise<void> {
  await db.transaction('rw', db.customers, async () => {
    if (localId !== server.id) await db.customers.delete(localId);
    await db.customers.put(server);
  });
}

// ── Receipts: local mirror, offline list and void queue ────────────────────

/**
 * Sales rung up before offline support (or from the web admin) have no
 * `client_uuid`, so key those rows by server id instead. Both forms stay stable
 * for the lifetime of the receipt, which is all the void queue needs.
 */
function saleKey(sale: { id?: number | null; client_uuid?: string | null }): string {
  if (sale.client_uuid) return sale.client_uuid;
  return `srv:${sale.id ?? 0}`;
}

/** Writes/merges a receipt into the local mirror, never losing a queued void. */
export async function putLocalSale(
  detail: SaleDetail,
  clientUuid: string | null,
  serverId: number | null
): Promise<LocalSaleRow> {
  const key = clientUuid ?? saleKey(detail);
  const prev = await db.sales.get(key);
  const row: LocalSaleRow = {
    client_uuid: key,
    server_id: serverId ?? prev?.server_id ?? null,
    receipt_number: detail.receipt_number,
    status: detail.status,
    total_cents: detail.total_cents,
    refunded_cents: detail.refunded_cents,
    staff_name: detail.staff_name,
    customer_name: detail.customer_name ?? null,
    created_at: detail.created_at,
    fiscal_status: detail.fiscal_status ?? prev?.fiscal_status,
    sync_state: prev?.sync_state,
    detail,
  };
  await db.sales.put(row);
  return row;
}

function rowFromListItem(item: SaleListItem, prev?: LocalSaleRow): LocalSaleRow {
  return {
    client_uuid: saleKey(item),
    server_id: item.id,
    receipt_number: item.receipt_number,
    status: item.status,
    total_cents: item.total_cents,
    refunded_cents: item.refunded_cents,
    staff_name: item.staff_name,
    customer_name: item.customer_name ?? null,
    created_at: item.created_at,
    fiscal_status: item.fiscal_status ?? prev?.fiscal_status,
    sync_state: prev?.sync_state,
    exchange_of_receipt_number: item.exchange_of_receipt_number ?? prev?.exchange_of_receipt_number ?? null,
    exchange_sale_number: item.exchange_sale_number ?? prev?.exchange_sale_number ?? null,
    debt_prepayment: item.debt_prepayment ?? prev?.debt_prepayment,
    // Keep any detail we already hold — the list endpoint carries no line items.
    detail: prev?.detail,
  };
}

/**
 * Pulls the store's recent receipts into the local mirror so the cashier's
 * sales screen keeps working offline. Deliberately not part of
 * `refreshSnapshot` — the register hot path does not need receipts.
 */
async function mergeSaleListItems(items: SaleListItem[]): Promise<void> {
  await db.transaction('rw', db.sales, async () => {
    for (const item of items) {
      const prev = await db.sales.get(saleKey(item));
      await db.sales.put(rowFromListItem(item, prev));
    }
  });
}

export async function refreshSalesCache(limit = 50): Promise<void> {
  if (!navigator.onLine || !api.hasLiveJwt()) return;
  await mergeSaleListItems(await api.listSales(limit));
}

function sortByNewest(rows: LocalSaleRow[]): LocalSaleRow[] {
  return rows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

/**
 * The till's receipts, searched (clothing R3). Online the SERVER searches —
 * it has the barcodes, the phones and the fiscal numbers — and its page is
 * merged into the mirror as before; receipts still in the outbox exist
 * nowhere else, so the matching ones ride along on the first page. Offline the
 * mirror is all there is: `saleMatches` reads what a row carries (number,
 * customer name, the lines of a receipt that was opened here) on the DEVICE's
 * calendar day.
 */
export async function listSales(params: number | ListSalesParams = 50): Promise<LocalSaleRow[]> {
  const p = normalizeSaleParams(params);
  if (navigator.onLine && api.hasLiveJwt()) {
    try {
      const items = await api.listSales(p);
      await mergeSaleListItems(items);
      const keys = new Set(items.map((item) => saleKey(item)));
      const all = await db.sales.toArray();
      const page = all.filter((row) => keys.has(row.client_uuid));
      const queued =
        p.offset === 0
          ? all.filter((row) => !row.server_id && !keys.has(row.client_uuid) && saleMatches(row, p))
          : [];
      return sortByNewest([...page, ...queued]);
    } catch (error) {
      if (!isNetworkError(error)) throw error;
    }
  }
  const rows = (await db.sales.toArray()).filter((row) => saleMatches(row, p));
  return sortByNewest(rows).slice(p.offset, p.offset + p.limit);
}

/**
 * Full receipt for a row. Offline this is whatever the device cached; a receipt
 * merged from the server list has no line items until opened online.
 */
export async function getSale(row: LocalSaleRow): Promise<SaleDetail | null> {
  if (row.server_id && navigator.onLine && api.hasLiveJwt()) {
    try {
      const detail = await api.getSale(row.server_id);
      const merged = await putLocalSale(detail, row.client_uuid, row.server_id);
      return merged.detail ?? detail;
    } catch (error) {
      if (!isNetworkError(error)) throw error;
    }
  }
  return (await db.sales.get(row.client_uuid))?.detail ?? row.detail ?? null;
}

/**
 * Drops a sale that has not left the device yet, atomically so nothing can ship
 * it after we decide to cancel it. Returns false when the sale already went to
 * the server — the caller then has to refund it properly instead.
 */
async function dropUnsyncedSale(clientUuid: string): Promise<boolean> {
  return db.transaction('rw', db.outbox, async () => {
    const pending = await db.outbox
      .filter((r) => r.type === 'sale' && r.clientUuid === clientUuid)
      .first();
    if (!pending) return false;
    await db.outbox.delete(pending.id);
    return true;
  });
}

/**
 * Returns money for part (or all) of a receipt.
 *
 * Two paths, split by connectivity rather than by what the row knows:
 *  - online  → always through the server, syncing the sale first if it is still
 *    queued, because a refund is a document that must reference a real sale;
 *  - offline → only a sale still sitting in the outbox can be cancelled, by
 *    discarding it. That is not a refund at all — the receipt never existed
 *    server-side. Anything already synced needs a connection.
 *
 * Because the local discard is offline-only and sync never runs offline, the
 * two paths cannot overlap.
 */
export async function refundSale(
  row: LocalSaleRow,
  items: RefundLineInput[],
  opts: RefundOptions = {}
): Promise<RefundedSaleRow> {
  const online = navigator.onLine && api.hasLiveJwt();

  if (!online) {
    if (row.server_id || !(await dropUnsyncedSale(row.client_uuid))) {
      throw new OfflineRefundError();
    }
    const dropped: LocalSaleRow = { ...row, status: 'voided' };
    await db.sales.put(dropped);
    // A bouquet gives back its stems, not itself — its own row is the 0 nobody
    // reads. The sale's snapshot says what it took, in the same per-unit shape
    // the payload uses, so it maps straight across.
    await applyLocalStockDelta(
      (row.detail?.items ?? []).map((item) => ({
        variant_id: item.variant_id,
        quantity: item.quantity,
        ...(item.components
          ? {
              components: item.components.map((c) => ({
                component_variant_id: c.component_variant_id,
                quantity: c.quantity_per_unit,
              })),
            }
          : {}),
        // The milk the answers took comes back with the latte.
        ...(item.modifiers?.length
          ? {
              modifiers: item.modifiers.flatMap((m) =>
                m.modifier_id == null ? [] : [m.modifier_id]
              ),
            }
          : {}),
      })),
      1
    );
    await useOfflineStatus.getState().refreshPending();
    return dropped;
  }

  // Online: the sale has to exist server-side before it can be refunded.
  let serverId = row.server_id;
  if (!serverId) {
    const { runSync } = await import('./sync');
    await runSync();
    serverId = (await db.sales.get(row.client_uuid))?.server_id ?? null;
    if (!serverId) throw new Error('Чек ще не синхронізовано — спробуйте ще раз');
  }

  const detail = await api.refundSale(serverId, items, {
    ...opts,
    method: opts.method ?? null,
    client_uuid: crypto.randomUUID(),
  });
  await applyLocalStockDelta(
    items.map((i) => ({ variant_id: refundedVariantId(row, detail, i), quantity: i.quantity })),
    1
  );
  // `refund_fiscal` describes the REFUND's document, not the sale's. It must not
  // be persisted onto the sale: `putLocalSale` stores `detail` wholesale, so
  // offline the refund's fiscal code would masquerade as the sale's forever.
  const { refund_fiscal: refundFiscal, ...saleShape } = detail;
  const saved = await putLocalSale(saleShape as SaleDetail, row.client_uuid, serverId);
  void refreshSnapshot().catch(() => undefined);
  return { ...saved, refund_fiscal: refundFiscal ?? null };
}

/**
 * An exchange (clothing R1): the return half and the new receipt, one server
 * transaction, two fiscal documents. Online only — there is nothing a till
 * could queue here that would not be a second copy of that transaction, so
 * without a connection it refuses before anything is written and the cart
 * stays as it is.
 *
 * The mirror then moves the way the server did: the returned units come back
 * on the shelf unless the ground was «Брак» (the server wrote those off in
 * the same transaction, and crediting them here would offer a torn coat to
 * the next customer until the next snapshot), and the new receipt's lines go
 * out. Both receipts land in the local mirror under their own keys, with the
 * return receipt's fiscal result kept OFF the original sale's row, as
 * `refundSale` does.
 *
 * A request that went out and got no answer is handed back as
 * `FiscalSaleUnknownError`: both keys are the caller's and fixed, so sending
 * the very same body again replays the server's answer rather than refunding
 * or selling twice — which is the one thing a cashier must not be told to do.
 */
export async function exchangeSale(
  saleId: number,
  saleClientUuid: string,
  input: ExchangeInput
): Promise<ExchangeResult> {
  if (!(navigator.onLine && api.hasLiveJwt())) throw new OfflineExchangeError();

  // The receipt has to exist server-side first: a till sale still in the
  // outbox has no id the server knows.
  let serverId: number | null = saleId > 0 ? saleId : null;
  if (!serverId) {
    serverId = (await db.sales.get(saleClientUuid))?.server_id ?? null;
  }
  if (!serverId) {
    const { runSync } = await import('./sync');
    await runSync();
    serverId = (await db.sales.get(saleClientUuid))?.server_id ?? null;
    if (!serverId) throw new Error('Чек ще не синхронізовано — спробуйте ще раз');
  }

  let result: ExchangeResult;
  try {
    result = await api.exchangeSale(serverId, input);
  } catch (error) {
    if (isNetworkError(error)) throw new FiscalSaleUnknownError(input.sale.client_uuid);
    throw error;
  }

  const { refund_fiscal: refundFiscal, refund_id: refundId, ...originalShape } = result.refund;
  const original = originalShape as SaleDetail;
  if (input.refund.reason_code !== 'defect') {
    await applyLocalStockDelta(
      input.refund.items.map((line) => ({
        variant_id: original.items.find((i) => i.id === line.sale_item_id)?.variant_id ?? 0,
        quantity: line.quantity,
      })),
      1
    );
  }
  await applyLocalStockDelta(input.sale.items, -1);
  await putLocalSale(original, saleClientUuid, serverId);
  await putLocalSale(result.sale, input.sale.client_uuid, result.sale.id);
  void refreshSnapshot().catch(() => undefined);
  return {
    ...result,
    refund: { ...original, refund_id: refundId, refund_fiscal: refundFiscal ?? null },
    sale: { ...result.sale, client_uuid: input.sale.client_uuid },
  };
}

/**
 * Drop a queued sale the server will never accept.
 *
 * Only for rows already marked `'dead'`, so it can never race the sync loop.
 * Stock comes back only when the server definitely created nothing — after a
 * 409 the server's own `voidSale` has already returned it.
 */
export async function discardQueuedSale(clientUuid: string): Promise<void> {
  const row = await db.outbox
    .filter((r) => r.type === 'sale' && r.clientUuid === clientUuid)
    .first();
  if (!row) throw new Error('Цей чек уже не в черзі');
  if (row.status !== 'dead') throw new Error('Цей чек ще намагається синхронізуватись');

  const payload = row.payload as OutboxSalePayload;
  await db.outbox.delete(row.id);
  if (row.nothingWritten) await applyLocalStockDelta(payload.items, 1);

  const local = await db.sales.get(clientUuid);
  if (local) await db.sales.put({ ...local, status: 'voided', sync_state: 'discarded' });
  await useOfflineStatus.getState().refreshPending();
  void refreshSnapshot().catch(() => undefined);
}

/** Sale items carry the variant, refund inputs only carry the sale-item id. */
function refundedVariantId(
  row: LocalSaleRow,
  detail: SaleDetail,
  line: RefundLineInput
): number {
  const from = detail.items.find((i) => i.id === line.sale_item_id)
    ?? row.detail?.items.find((i) => i.id === line.sale_item_id);
  return from?.variant_id ?? 0;
}
