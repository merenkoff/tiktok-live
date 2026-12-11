// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import Dexie, { type Table } from 'dexie';
import type {
  CatalogItem,
  FiscalOfflineStamp,
  FiscalPublicConfig,
  ModuleRemoteEntry,
  NavOverrides,
  PosCustomer,
  PosRole,
  QrPaymentMode,
  SaleDetail,
  SaleFiscalStatus,
  SaleItemInput,
  SalePaymentInput,
  VerticalPublicConfig,
  OpenBottleStamp,
  RemotePhoneAgreement,
} from '../types';

export interface MetaRow {
  key: string;
  value: unknown;
}

export interface StaffUnlockRow {
  id: string;
  storeSlug: string;
  storeId: number;
  storeName: string;
  storeCurrency: string;
  staffId: number;
  displayName: string;
  role: PosRole;
  kind: 'pin' | 'password';
  loginHint: string | null;
  /**
   * The till's sections the owner closed for this person (optional on old
   * rows → none), so a cold-offline till hides them too.
   */
  blockedSections?: string[];
  saltB64: string;
  hashB64: string;
  iterations: number;
  updatedAt: number;
  /** QR payment config cached from AuthResponse for offline checkout (added later — optional on old rows). */
  qrPaymentEnabled?: boolean;
  qrPaymentMode?: QrPaymentMode;
  qrStaticImageUrl?: string | null;
  /** Auto-print receipt flag cached from AuthResponse (optional on old rows). */
  autoPrintReceipt?: boolean;
  /** The refund act on the receipt printer (migration 114). */
  refundActOnReceiptPrinter?: boolean;
  /**
   * The store's sales vertical, cached from AuthResponse (optional on old rows).
   *
   * A till that starts cold offline rebuilds its whole session from this row,
   * and the vertical is what decides which catalog the sell screen renders and
   * which attribute fields its forms show. Without it a florist's till would
   * come up as a clothes shop. Not indexed, so adding it needs no Dexie
   * version bump.
   */
  vertical?: VerticalPublicConfig | null;
  /** Enabled module ids cached from AuthResponse so the till honours toggles offline (optional on old rows). */
  enabledModules?: string[];
  /**
   * The store's menu appearance, cached from AuthResponse (optional on old
   * rows). A till that starts cold offline rebuilds its whole session from this
   * row, and a menu that reverts to factory labels and factory order there is
   * exactly the moment the cashier needs it not to.
   */
  navOverrides?: NavOverrides;
  /**
   * ПРРО state cached from AuthResponse (optional on old rows).
   *
   * Cold-offline PIN login rebuilds the whole `AuthResponse` from this row, so
   * without it `store.fiscal` reads `undefined` → `false` → the offline sale
   * block silently disappears exactly when it is needed.
   */
  fiscalEnabled?: boolean;
  fiscalProvider?: string | null;
  /**
   * The whole public ПРРО block, cached from the last online `AuthResponse`.
   *
   * `fiscalEnabled`/`fiscalProvider` above predate it and stay for rows written
   * by older builds. They are not enough: a receipt printed offline needs the
   * store's requisites, ФН ПРРО and rate code to be lawful (фаза 8в), and the
   * till has to decide whether it may stamp at all (`offline_mode`) — all of
   * which a cold PIN login rebuilds from this row and nothing else.
   */
  fiscal?: FiscalPublicConfig | null;
  /**
   * `store.module_remotes` cached from AuthResponse (optional on old rows), so
   * an offline session rebuilt from this row still carries the store's module
   * list — the `pos_module_remotes` localStorage key is what boot actually
   * reads, this keeps the offline `AuthResponse` itself complete.
   */
  moduleRemotes?: Record<string, string | ModuleRemoteEntry>;
  /**
   * The store's cash-rounding step — 0, 10 or 50 kopecks (НБУ № 25), cached
   * from AuthResponse (optional on old rows → not rounded, as before).
   *
   * A logout wipes `pos_auth`, so a login without a network has only this row
   * to rebuild the store from. Without the step the payment screen showed and
   * printed the unrounded sum in a shop whose server rounds — the receipt and
   * the sale then differ by up to 25 kopecks. Like every field below it is not
   * indexed, so it needs no Dexie version bump.
   */
  cashRounding?: number;
  /** «Покупцю є 18 років?» once per receipt (optional on old rows → not asked). */
  ageCheck?: boolean;
  /** The Live Shop's attribution on the paper (optional on old rows → off). */
  attribution?: boolean;
  /** The QR «Оцініть нас» on a receipt printed offline; `null` = the owner takes no feedback. */
  feedbackUrl?: string | null;
  /**
   * The florist's assembly charge, basis points (optional on old rows → 0).
   * The till prices a counter-assembled bouquet with it and the server prices
   * the synced sale again — without it the two disagree by the whole charge.
   */
  floristLabourBps?: number;
  /** Something is poured from a stamped bottle: «Пляшки» stays on the rail (optional on old rows → no entry). */
  bottles?: boolean;
}

export type OutboxType = 'sale' | 'customer';
/**
 * `'dead'` is terminal: the server will never accept this row.
 *
 * It is a new *value* on the already-indexed `status` key path, not a schema
 * change — IndexedDB indexes values, not enumerations — so it needs no Dexie
 * version bump. `refreshPending` counts only `pending|error`, which is what
 * stops a permanently-rejected row pinning the offline banner forever.
 */
export type OutboxStatus = 'pending' | 'error' | 'dead';

export interface OutboxCustomerPayload {
  client_uuid: string;
  local_id: number;
  server_id: number | null;
  name: string;
  phone: string;
  email: string | null;
  children_birthdays: PosCustomer['children_birthdays'];
}

export interface OutboxSalePayload {
  client_uuid: string;
  /** Present when this till stamped the receipt from its own reserve (фаза 3). */
  fiscal_offline?: FiscalOfflineStamp | null;
  items: SaleItemInput[];
  payments: SalePaymentInput[];
  note?: string;
  cart_discount?: { type: 'percent' | 'fixed'; value: number } | null;
  customer_id: number | null;
  customer_client_uuid: string | null;
  /**
   * The cash-rounding step the receipt was printed with (НБУ № 25). Absent on
   * a row an older build queued — it replays unrounded, exactly as printed.
   */
  cash_rounding?: number;
  /**
   * Stamps of new bottles this sale's pours open (track ДК, ДК5): the replay
   * opens them; without them its pours wait for the bar's scan.
   */
  open_bottles?: OpenBottleStamp[];
  /** «Покупцю є 18» answered for this receipt (migration 102). */
  age_confirmed?: boolean;
  /**
   * Kitchen dishes agreed with the remote kitchen by phone (РК5,
   * TechDocs/POS_REMOTE_KITCHEN.md §8): the replay files the kitchen's order.
   */
  remote_phone?: RemotePhoneAgreement;
}

export interface OutboxRow {
  id: string;
  type: OutboxType;
  clientUuid: string;
  payload: OutboxCustomerPayload | OutboxSalePayload;
  status: OutboxStatus;
  attempts: number;
  lastError?: string;
  createdAt: number;
  // The three below are non-indexed additions — no version bump. Optional
  // because rows written by older builds must still read correctly.
  /** End of the last attempt. The backoff is measured from here, not `createdAt`. */
  lastAttemptAt?: number;
  deadReason?: 'rejected' | 'sale_voided' | 'attempts_exhausted' | 'blocked_by_customer';
  /** True only when the server definitely created nothing — governs stock on discard. */
  nothingWritten?: boolean;
  /**
   * The store the row was rung in (СК8, TechDocs/POS_STORE_GROUPS.md). The
   * replay names it in `X-POS-Store`, so a session of another store is refused
   * rather than given the row. Absent on rows an older build queued: those are
   * the store of the till's snapshot.
   */
  storeId?: number;
}

export interface CachedCustomer extends PosCustomer {
  client_uuid?: string | null;
}

/**
 * Local mirror of a receipt, keyed by `client_uuid` so a sale keeps its identity
 * across the offline → synced transition. `detail` is present only for receipts
 * this device rang up or opened while online; rows merged from the server list
 * carry summary fields only until opened.
 */
export interface LocalSaleRow {
  client_uuid: string;
  server_id: number | null;
  receipt_number: string;
  status: string;
  total_cents: number;
  refunded_cents: number;
  staff_name: string;
  customer_name: string | null;
  created_at: string;
  detail?: SaleDetail;
  /** ПРРО projection mirrored from the server row (optional on old rows). */
  fiscal_status?: SaleFiscalStatus;
  /** `'dead'` when this row's outbox entry was given up on. */
  sync_state?: 'dead' | 'discarded';
  /** Exchange badges mirrored from the server row (migration 064); absent on old rows. */
  exchange_of_receipt_number?: string | null;
  exchange_sale_number?: string | null;
  /** A «внесок» toward a «під запис» debt (migration 078), mirrored from the server row. */
  debt_prepayment?: boolean;
}

class PosOfflineDB extends Dexie {
  meta!: Table<MetaRow, string>;
  staffUnlock!: Table<StaffUnlockRow, string>;
  catalog!: Table<CatalogItem, number>;
  customers!: Table<CachedCustomer, number>;
  outbox!: Table<OutboxRow, string>;
  sales!: Table<LocalSaleRow, string>;

  constructor() {
    super('cloth-pos-offline');
    this.version(1).stores({
      meta: 'key',
      staffUnlock: 'id, storeSlug, staffId',
      catalog: 'variant_id, product_id, barcode',
      customers: 'id, phone, client_uuid, store_id',
      outbox: 'id, type, status, createdAt',
    });
    // v2 adds the local receipt mirror that powers the cashier's sales screen
    // and the offline void queue. Existing installs upgrade in place.
    this.version(2).stores({
      sales: 'client_uuid, server_id, created_at, status',
    });
  }
}

export const db = new PosOfflineDB();

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const row = await db.meta.get(key);
  return row?.value as T | undefined;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}

export async function getDeviceId(): Promise<string> {
  const existing = await getMeta<string>('deviceId');
  if (existing) return existing;
  const id = crypto.randomUUID();
  await setMeta('deviceId', id);
  return id;
}
