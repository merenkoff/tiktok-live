// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import axios, { type AxiosInstance } from 'axios';
import type {
  AttributeValues,
  FiscalLeaseResponse,
  FiscalOfflineStamp,
  FiscalSettingsPatch,
  FiscalSettingsView,
  AuthResponse,
  CatalogItem,
  PosCustomer,
  PosTag,
  TagStation,
  Product,
  ProductComponentInput,
  ProductKind,
  ProductStockMode,
  ExchangeInput,
  ExchangeResult,
  RefundLineInput,
  RefundOptions,
  RoundPrintJob,
  RemotePrintJob,
  SaleDetail,
  SkuSeries,
  SplitQuote,
  SplitSaleResult,
  ReceiptPrintJob,
  ReceiptPrintStatus,
  SaleItemInput,
  SalePaymentInput,
  StoreConfig,
  StorePatch,
  LiveBridgeToken,
  LiveSettings,
  LiveSettingsPatch,
  SaleListItem,
  ShowcaseResult,
  StaffMember,
  StaffPinAnswer,
  SalesSummary,
  CustomerChild,
  Supplier,
  StockDocument,
  StockDocumentType,
  StockDocumentStatus,
  StockDocumentLine,
  OnHandRow,
  LowStockRow,
  StockMovementRow,
  MovementSummaryRow,
  GtinCacheEntry,
  GtinCachePage,
  GtinLearnResult,
  ParkedCart,
  FlowerAnalytics,
  Preorder,
  PreorderStatus,
  ModifierGroup,
  ModifierGroupInput,
  ModifierInput,
  ListSalesParams,
  OpenBottleStamp,
  RemotePhoneAgreement,
} from '../types';
import { posApiBase } from '../lib/urls';
// Direct import (not via '@pos/platform') — that barrel re-exports this module,
// so going through it would be a cycle. `version.ts` has no deps.
import { POS_API_CLIENT_VERSION } from '../platform/version';
// Deliberate reach into the modules layer for the shared telemetry seam
// (roadmap #6). `telemetry.ts` is a dependency-free leaf, so no cycle.
import { reportModuleEvent } from '../modules/telemetry';
// Where this tab keeps its login: `localStorage`, or — in a support visit —
// the tab's own `sessionStorage` (a dependency-free leaf, so no cycle).
import { sessionKeyStore } from '../lib/sessionKeys';
import { STORE_SWITCHED_EVENT } from '../lib/storeSwitched';

const TOKEN_KEY = 'pos_token';
const AUTH_KEY = 'pos_auth';
/** Mirrored by name in `modules/moduleRemotesSource.ts` (which must not import this file). */
const MODULE_REMOTES_KEY = 'pos_module_remotes';
/** The «Прямий ефір» module's cached LIVE token (`modules/tiktok-live/lib/liveClient.ts`). */
const LIVE_TOKEN_KEY = 'live_token';

function forgetLiveToken(): void {
  try {
    localStorage.removeItem(LIVE_TOKEN_KEY);
  } catch {
    /* private mode — nothing was kept */
  }
}

export function isNetworkError(error: unknown): boolean {
  return axios.isAxiosError(error) && !error.response;
}

export function isUnauthorized(error: unknown): boolean {
  return axios.isAxiosError(error) && error.response?.status === 401;
}

/**
 * A 409 that says the session is another store's than the request named
 * (`X-POS-Store`, СК2). On the web it means another tab moved the device; on
 * the desktop it means the till's queue belongs to another store than its
 * session (СК8) — never the row's fault, so the sync stops rather than drop it.
 */
export function isStoreSwitched(error: unknown): boolean {
  if (!axios.isAxiosError(error) || error.response?.status !== 409) return false;
  return (error.response.data as { code?: unknown } | undefined)?.code === 'store_switched';
}

/**
 * The store a queued request belongs to (СК8): the desktop's outbox replays a
 * row with the store it was rung in, and the server refuses it (409
 * `store_switched`) when the session is another store's.
 */
export interface StoreScoped {
  store?: number | null;
}

function storeHeaders(opts?: StoreScoped): { headers: Record<string, string> } | undefined {
  return opts?.store != null ? { headers: { 'X-POS-Store': String(opts.store) } } : undefined;
}

class PosApi {
  private client: AxiosInstance;
  private warnedApiSkew = false;
  /**
   * The desktop cashier's stable device id (`offline/db.ts getDeviceId`),
   * sent as `X-POS-Device-ID` once the offline runtime has set it. The web
   * shell never sets one — it can never hold the ПРРО register
   * (TechDocs/prro/POS_FISCAL_OFFLINE.md §3а).
   */
  private deviceId: string | null = null;
  /**
   * The store this tab started with — what it says in `X-POS-Store` (СК2). Read
   * from the stored login when the page loads and changed only by THIS tab's
   * own sign-in or switch (`saveAuth`), never by another tab writing the shared
   * `localStorage`: the token every tab sends is the device's, and a tab still
   * showing store A must not read or write store B with it. The desktop till
   * says it too (СК8), and its queue replay names each row's own store instead.
   */
  private tabStoreId: number | null = null;

  /** Identify this install to the backend on every request (cashier shell only). */
  setDeviceId(id: string | null): void {
    this.deviceId = id;
  }

  constructor() {
    this.client = axios.create({
      baseURL: posApiBase(),
      timeout: 15000,
    });
    this.tabStoreId = this.loadAuth()?.store?.id ?? null;

    this.client.interceptors.request.use((config) => {
      config.headers['X-POS-API-Version'] = String(POS_API_CLIENT_VERSION);
      if (this.deviceId) config.headers['X-POS-Device-ID'] = this.deviceId;
      const token = sessionKeyStore().getItem(TOKEN_KEY);
      // A request that carries its own token (closing a session this device
      // refused to keep, СК8) goes as it is.
      if (token && !token.startsWith('offline:') && config.headers.Authorization == null) {
        config.headers.Authorization = `Bearer ${token}`;
        // Every shell says which store it started with; the server refuses the
        // request when the session is in another (СК2). A request that names
        // its own store — the desktop's queue replaying a row — keeps it (СК8).
        if (this.tabStoreId != null && config.headers['X-POS-Store'] == null) {
          config.headers['X-POS-Store'] = String(this.tabStoreId);
        }
      }
      return config;
    });

    // Advisory: log a skew between what this build expects and what the
    // backend reports. Seed for runtime version telemetry (roadmap #6); no UI.
    this.client.interceptors.response.use((response) => {
      const served = response.headers['x-pos-api-version'];
      if (served != null && String(served) !== String(POS_API_CLIENT_VERSION) && !this.warnedApiSkew) {
        this.warnedApiSkew = true;
        console.warn(
          `[pos-api] version skew: this build expects v${POS_API_CLIENT_VERSION}, backend serves v${served}`
        );
        reportModuleEvent({
          type: 'api_version_skew',
          clientVersion: POS_API_CLIENT_VERSION,
          serverVersion: Number(served),
        });
      }
      return response;
    }, (error: unknown) => {
      if (isStoreSwitched(error) && typeof window !== 'undefined') {
        window.dispatchEvent(new Event(STORE_SWITCHED_EVENT));
      }
      return Promise.reject(error);
    });
  }

  /** The store this tab started with (`X-POS-Store`), or null before any sign-in. */
  storeOfTab(): number | null {
    return this.tabStoreId;
  }

  hasLiveJwt(): boolean {
    const token = sessionKeyStore().getItem(TOKEN_KEY);
    const auth = this.loadAuth();
    if (!token || !auth || token.startsWith('offline:')) return false;
    return new Date(auth.expires_at).getTime() > Date.now();
  }

  saveAuth(auth: AuthResponse) {
    // The «Прямий ефір» module caches its LIVE token under `live_token`; a
    // token of another store (a switch, a sign-in to another store on this
    // device) must not survive into this one — module bundles built before
    // they tagged it with the store read it as-is.
    if (this.loadAuth()?.store.id !== auth.store.id) forgetLiveToken();
    this.tabStoreId = auth.store.id;
    sessionKeyStore().setItem(TOKEN_KEY, auth.token);
    sessionKeyStore().setItem(AUTH_KEY, JSON.stringify(auth));
    // The store's module-remote map is kept under its own key, because
    // `applyModuleRemotes()` reads it at boot — before any login — and the
    // desktop cashier boots into whatever this device last knew:
    //   - `clearAuth()` (logout) must not take the module list with it, or the
    //     next boot renders no online-only modules until someone logs in AND
    //     restarts the app;
    //   - an offline session rebuilt from the local PIN cache
    //     (`sessionFromUnlock`) must not overwrite the last server-known map.
    // Only a server-issued auth carries the authoritative map, so only that
    // writes here.
    if (!auth.offlineSession && auth.store.module_remotes !== undefined) {
      sessionKeyStore().setItem(
        MODULE_REMOTES_KEY,
        JSON.stringify({ storeId: auth.store.id, map: auth.store.module_remotes })
      );
    }
  }

  clearAuth() {
    sessionKeyStore().removeItem(TOKEN_KEY);
    sessionKeyStore().removeItem(AUTH_KEY);
    forgetLiveToken();
  }

  loadAuth(): AuthResponse | null {
    const raw = sessionKeyStore().getItem(AUTH_KEY);
    const token = sessionKeyStore().getItem(TOKEN_KEY);
    if (!raw || !token) return null;
    try {
      return JSON.parse(raw) as AuthResponse;
    } catch {
      return null;
    }
  }

  // Явний таймаут для входу: досить часу навіть на повільному мобільному
  // інтернеті, але якщо каса справді офлайн — useAuth впаде в локальний вхід.
  //
  // `accept` looks at the server's answer before anything of it is kept: the
  // desktop till refuses a store other than the one its queue belongs to
  // (СК8). A refused answer is never saved, and its session is closed on the
  // server too — this device will never use it.
  async loginOwner(
    login: string,
    password: string,
    store_slug?: string,
    accept?: (auth: AuthResponse) => Promise<void>
  ): Promise<AuthResponse> {
    const slug = store_slug?.trim();
    const { data } = await this.client.post<AuthResponse>(
      '/auth/owner/login',
      slug ? { login, password, store_slug: slug } : { login, password },
      { timeout: 12000 }
    );
    await this.acceptOrClose(data, accept);
    this.saveAuth(data);
    return data;
  }

  async loginPin(
    store_slug: string,
    pin: string,
    accept?: (auth: AuthResponse) => Promise<void>
  ): Promise<AuthResponse> {
    const { data } = await this.client.post<AuthResponse>(
      '/auth/staff/pin',
      { store_slug, pin },
      { timeout: 12000 }
    );
    await this.acceptOrClose(data, accept);
    this.saveAuth(data);
    return data;
  }

  private async acceptOrClose(
    auth: AuthResponse,
    accept?: (auth: AuthResponse) => Promise<void>
  ): Promise<void> {
    if (!accept) return;
    try {
      await accept(auth);
    } catch (error) {
      await this.client
        .post('/auth/logout', null, { headers: { Authorization: `Bearer ${auth.token}` }, timeout: 5000 })
        .catch(() => undefined);
      throw error;
    }
  }

  async logout(): Promise<void> {
    try {
      if (this.hasLiveJwt()) await this.client.post('/auth/logout');
    } finally {
      this.clearAuth();
    }
  }

  async me(): Promise<AuthResponse> {
    const { data } = await this.client.get<AuthResponse>('/me');
    this.saveAuth(data);
    return data;
  }

  /**
   * Move this session to another store of the owner's group (СК2). The old
   * token dies on the server; the answer is a whole new login, saved here so
   * the reload that follows boots into the new store.
   */
  async switchStore(storeId: number): Promise<AuthResponse> {
    const { data } = await this.client.post<AuthResponse>('/auth/switch', { store_id: storeId });
    this.saveAuth(data);
    return data;
  }

  async getCatalog(params?: {
    q?: string;
    barcode?: string;
    tag_id?: number;
    snapshot?: boolean;
    /** Also products that are not on the menu — the stock count counts milk. */
    include_unsellable?: boolean;
    /** The till's home screen: the ticked cards and the best sellers, whole (migration 112). */
    home?: boolean;
    /** A page of CARDS — `limit` products from the `offset`-th, every variant of each. */
    limit?: number;
    offset?: number;
    /** ONE word read as a code — the «Точний збіг» hits only (track ТП, `lib/searchCode.ts`). */
    code?: string;
    /** With `code`: the scanner's path — a barcode and a whole article only. */
    scan?: boolean;
  }): Promise<CatalogItem[]> {
    const { snapshot, include_unsellable, home, scan, ...rest } = params ?? {};
    const { data } = await this.client.get<CatalogItem[]>('/catalog', {
      params: {
        ...rest,
        ...(snapshot ? { all: '1' } : {}),
        ...(include_unsellable ? { include_unsellable: '1' } : {}),
        ...(home ? { home: '1' } : {}),
        ...(scan ? { scan: '1' } : {}),
      },
    });
    return data;
  }

  async getProducts(): Promise<Product[]> {
    const { data } = await this.client.get<Product[]>('/products');
    return data;
  }

  async createProduct(payload: {
    name: string;
    description?: string;
    /** What the guest reads under the dish on the QR menu (migration 060) — the owner's words, not the recipe. */
    composition?: string;
    /** Codes of the allergens the owner ticked; empty means «not said», not «none». */
    allergens?: string[];
    /** The chips under the dish on the guest menu («spicy», «hit»…, migration 086); empty = none. */
    menu_labels?: string[];
    /**
     * The facts line's numbers (migration 087), as typed: the server parses
     * the text and refuses a bad one in words. The strength is sent as a
     * PERCENT («4,5»); null clears.
     */
    kcal?: string | number | null;
    strength_percent?: string | number | null;
    prep_minutes?: string | number | null;
    image_url?: string | null;
    images?: Product['images'];
    kind?: ProductKind;
    stock_mode?: ProductStockMode;
    sellable?: boolean;
    /** The register it sells through (track ДК): 1, 2, or null = register 1. */
    fiscal_register?: number | null;
    /** Excise goods and a stamp per unit (ДК4); УКТ ЗЕД, null to clear. */
    fiscal_excise?: boolean;
    excise_per_unit?: boolean;
    fiscal_uktzed?: string | null;
    variants: Array<{
      attributes?: AttributeValues;
      unit?: string;
      sku?: string;
      barcode?: string;
      price_cents: number;
      /** What it cost to buy — the margin reports read it (0 when not said). */
      cost_cents?: number;
      /** The same, in thousandths of a kopeck per base unit — wins over `cost_cents`. */
      cost_milli?: number;
      /** The ingredient's usual preparation loss, basis points (migration 104). */
      prep_loss_bps?: number | null;
      quantity?: number;
      /** The purchase pack — both halves or neither (migration 054). */
      pack_qty?: number | null;
      pack_label?: string | null;
      components?: ProductComponentInput[];
    }>;
  }): Promise<Product> {
    const { data } = await this.client.post<Product>('/products', payload);
    return data;
  }

  async updateProduct(
    id: number,
    payload: Partial<{
      name: string;
      description: string;
      composition: string | null;
      allergens: string[];
      /** Replaces the set wholesale, like `allergens`. */
      menu_labels: string[];
      /** As typed; the strength as a percent («4,5»); null clears (migration 087). */
      kcal: string | number | null;
      strength_percent: string | number | null;
      prep_minutes: string | number | null;
      image_url: string | null;
      images: Product['images'];
      images_version: number;
      expected_cover: string | null;
      is_active: boolean;
      kind: ProductKind;
      stock_mode: ProductStockMode;
      sellable: boolean;
      /** The register it sells through (track ДК): 1, 2, or null = register 1. */
      fiscal_register: number | null;
      /** Excise goods and a stamp per unit (ДК4); УКТ ЗЕД, null to clear. */
      fiscal_excise: boolean;
      excise_per_unit: boolean;
      fiscal_uktzed: string | null;
    }>
  ): Promise<Product> {
    const { data } = await this.client.patch<Product>(`/products/${id}`, payload);
    return data;
  }

  async uploadProductImage(file: File): Promise<{ url: string; filename: string }> {
    const body = new FormData();
    body.append('file', file);
    const { data } = await this.client.post<{ url: string; filename: string }>('/uploads', body, {
      timeout: 60000,
    });
    return data;
  }

  async addVariant(
    productId: number,
    payload: {
      attributes?: AttributeValues;
      unit?: string;
      sku?: string;
      barcode?: string;
      price_cents: number;
      /** What it cost to buy — the margin reports read it (0 when not said). */
      cost_cents?: number;
      /** The same, in thousandths of a kopeck per base unit — wins over `cost_cents`. */
      cost_milli?: number;
      /** The ingredient's usual preparation loss, basis points (migration 104). */
      prep_loss_bps?: number | null;
      quantity?: number;
      compare_at_cents?: number | null;
      /** The purchase pack — both halves or neither (migration 054). */
      pack_qty?: number | null;
      pack_label?: string | null;
      components?: ProductComponentInput[];
    }
  ): Promise<Product> {
    const { data } = await this.client.post<Product>(`/products/${productId}/variants`, payload);
    return data;
  }

  /**
   * A whole size × colour matrix in one request (TechDocs/POS_CLOTHING.md, C1):
   * all of it or nothing, and a clash answers 409 naming the article or barcode
   * that was taken. Barcodes are minted by the server for a vertical that does.
   */
  async addVariants(
    productId: number,
    variants: Array<{
      attributes?: AttributeValues;
      unit?: string;
      sku?: string;
      barcode?: string;
      price_cents: number;
      cost_cents?: number;
      cost_milli?: number;
      quantity?: number;
    }>
  ): Promise<Product> {
    const { data } = await this.client.post<Product>(`/products/${productId}/variants/batch`, { variants });
    return data;
  }

  async updateVariant(
    id: number,
    payload: Partial<{
      /** Replaces the variant's bag wholesale; the server rederives the label. */
      attributes: AttributeValues;
      unit: string;
      sku: string;
      barcode: string;
      price_cents: number;
      compare_at_cents: number | null;
      /** The purchase price — «Техкарти» and the margin reports read it. Left out = unchanged. */
      cost_cents: number;
      /** The purchase price in thousandths of a kopeck per base unit — wins over `cost_cents`. */
      cost_milli: number;
      /** The ingredient's usual preparation loss, basis points; null clears it (migration 104). */
      prep_loss_bps: number | null;
      is_active: boolean;
      /**
       * The purchase pack. Leaving both out keeps whatever the row has; an
       * explicit `null` + `''` pair is how it is cleared (migration 054).
       */
      pack_qty: number | null;
      pack_label: string;
      /** Replaces the composition wholesale, like `attributes`. */
      components: ProductComponentInput[];
    }>
  ): Promise<Product> {
    const { data } = await this.client.patch<Product>(`/variants/${id}`, payload);
    return data;
  }

  async archiveProduct(id: number): Promise<Product> {
    const { data } = await this.client.post<Product>(`/products/${id}/archive`);
    return data;
  }

  async archiveVariant(id: number): Promise<Product> {
    const { data } = await this.client.post<Product>(`/variants/${id}/archive`);
    return data;
  }

  async getTags(): Promise<PosTag[]> {
    const { data } = await this.client.get<PosTag[]>('/tags');
    return data;
  }

  async createTag(payload: {
    name: string;
    parent_id?: number | null;
    color?: string | null;
    show_in_catalog_bar?: boolean;
    station?: TagStation | null;
  }): Promise<PosTag> {
    const { data } = await this.client.post<PosTag>('/tags', payload);
    return data;
  }

  async updateTag(
    id: number,
    payload: {
      name?: string;
      color?: string | null;
      show_in_catalog_bar?: boolean;
      sort_order?: number;
      station?: TagStation | null;
    }
  ): Promise<PosTag> {
    const { data } = await this.client.patch<PosTag>(`/tags/${id}`, payload);
    return data;
  }

  async deleteTag(id: number): Promise<void> {
    await this.client.delete(`/tags/${id}`);
  }

  async setProductTags(productId: number, tag_ids: number[]): Promise<number[]> {
    const { data } = await this.client.put<{ tag_ids: number[] }>(`/products/${productId}/tags`, {
      tag_ids,
    });
    return data.tag_ids;
  }

  // ── modifiers (owner, `products` module) ──────────────────────────

  async listModifierGroups(): Promise<ModifierGroup[]> {
    const { data } = await this.client.get<ModifierGroup[]>('/modifier-groups');
    return data;
  }

  async createModifierGroup(input: ModifierGroupInput): Promise<ModifierGroup> {
    const { data } = await this.client.post<ModifierGroup>('/modifier-groups', input);
    return data;
  }

  async updateModifierGroup(id: number, input: ModifierGroupInput): Promise<ModifierGroup> {
    const { data } = await this.client.patch<ModifierGroup>(`/modifier-groups/${id}`, input);
    return data;
  }

  async deleteModifierGroup(id: number): Promise<void> {
    await this.client.delete(`/modifier-groups/${id}`);
  }

  async createModifier(groupId: number, input: ModifierInput): Promise<ModifierGroup> {
    const { data } = await this.client.post<ModifierGroup>(
      `/modifier-groups/${groupId}/modifiers`,
      input
    );
    return data;
  }

  async updateModifier(id: number, input: ModifierInput): Promise<ModifierGroup> {
    const { data } = await this.client.patch<ModifierGroup>(`/modifiers/${id}`, input);
    return data;
  }

  async deleteModifier(id: number): Promise<void> {
    await this.client.delete(`/modifiers/${id}`);
  }

  /**
   * The groups a product asks, replaced wholesale and in this order — like
   * tags, so taking a question away is expressible.
   */
  async setProductModifierGroups(productId: number, group_ids: number[]): Promise<ModifierGroup[]> {
    const { data } = await this.client.put<ModifierGroup[]>(
      `/products/${productId}/modifier-groups`,
      { group_ids }
    );
    return data;
  }

  async assignTag(tagId: number, product_ids: number[]) {
    const { data } = await this.client.post<{ assigned: number }>(`/tags/${tagId}/assign`, {
      product_ids,
    });
    return data;
  }

  async adjustStock(variant_id: number, delta: number, note?: string) {
    const { data } = await this.client.post('/stock/adjust', { variant_id, delta, note });
    return data as { variant_id: number; quantity: number };
  }

  async completeSale(payload: {
    items: SaleItemInput[];
    payments: SalePaymentInput[];
    note?: string;
    cart_discount?: { type: 'percent' | 'fixed'; value: number } | null;
    customer_id?: number | null;
    client_uuid?: string | null;
    /** Set only for a receipt this till stamped itself while offline (фаза 3). */
    fiscal_offline?: FiscalOfflineStamp | null;
    /**
     * Set only by the desktop's outbox replay (`offline/sync.ts`): the sale
     * was made and handed over while the till was offline, so the kitchen
     * state is `served` and the day's stop-list does not apply (К3).
     */
    offline_replay?: boolean;
    /** The parked cart this sale came out of, if any — bookkeeping only. */
    parked_cart_id?: number | null;
    /** The pre-order being handed over. Its lines and prices come from the server. */
    preorder_id?: number | null;
    /**
     * The remote-kitchen order this receipt pays (TechDocs/POS_REMOTE_KITCHEN.md
     * §8). Online only: the kitchen's stock and its clock live on the server.
     */
    remote_order_id?: number | null;
    /** The time the guest agreed to for `remote_order_id` (РК4); the server refuses another. */
    remote_quoted_minutes?: number | null;
    /**
     * Kitchen dishes agreed with the kitchen by phone while offline (РК5, §8):
     * the server files the kitchen's order, already cooking, with the sale.
     */
    remote_phone?: RemotePhoneAgreement | null;
    /** Cash-rounding step (0, 10, 50 kopecks) the till showed; the server computes the sum. */
    cash_rounding?: number;
    /** Stamps of new bottles a pour opens (ДК5), after a `bottle_needed` refusal. */
    open_bottles?: OpenBottleStamp[];
    /** «Покупцю є 18» answered for this receipt (migration 102); recorded, never required. */
    age_confirmed?: boolean;
    /** Rung on a phone: print the receipt on the till's computer if it is on (Т2). */
    print_on_till?: boolean;
  }, opts?: StoreScoped): Promise<SaleDetail> {
    const { data } = await this.client.post<SaleDetail>('/sales/complete', payload, storeHeaders(opts));
    return data;
  }

  /**
   * A cart whose goods go through two registers — two ФОП (track ДК): one
   * receipt per register, register 1's first, under one request. Online only;
   * `client_uuid` is required, and re-sending the same one continues where it
   * stopped rather than ringing anything twice.
   */
  async completeSplitSale(payload: {
    items: SaleItemInput[];
    payments: SalePaymentInput[];
    note?: string;
    cart_discount?: { type: 'percent' | 'fixed'; value: number } | null;
    customer_id?: number | null;
    client_uuid: string;
    parked_cart_id?: number | null;
    cash_rounding?: number;
    /** Stamps of new bottles a pour opens (ДК5), after a `bottle_needed` refusal. */
    open_bottles?: OpenBottleStamp[];
    /** «Покупцю є 18» answered for the order (migration 102). */
    age_confirmed?: boolean;
    /** Rung on a phone: each receipt prints on the till's computer (Т2). */
    print_on_till?: boolean;
  }): Promise<SplitSaleResult> {
    const { data } = await this.client.post<SplitSaleResult>('/sales/complete', {
      ...payload,
      split_registers: true,
    });
    return data;
  }

  /**
   * The receipts waiting for this device's «Чеки столів» printer (track ДК,
   * Д13) — taken on a two-minute lease. Needs `X-POS-Device-ID`, which only
   * the desktop sends.
   */
  async receiptPrintQueue(): Promise<{ jobs: ReceiptPrintJob[] }> {
    const { data } = await this.client.get<{ jobs: ReceiptPrintJob[] }>('/sales/print-queue');
    return data;
  }

  /** This device printed it; idempotent. */
  async markReceiptPrinted(saleId: number): Promise<void> {
    await this.client.post(`/sales/${saleId}/printed`);
  }

  /**
   * «Друкувати на касі» / «Друкувати ще раз» from a phone (TechDocs/POS_PHONE_TILL.md
   * Т2): the receipt goes into the computer's print queue for ten minutes, a
   * copy once one has printed. A 409 says in words why it cannot.
   */
  async requestReceiptPrint(saleId: number): Promise<ReceiptPrintStatus> {
    const { data } = await this.client.post<ReceiptPrintStatus>(`/sales/${saleId}/print-request`);
    return data;
  }

  /** Whether the computer printed a phone's receipt yet. */
  async receiptPrintStatus(saleId: number): Promise<ReceiptPrintStatus> {
    const { data } = await this.client.get<ReceiptPrintStatus>(`/sales/${saleId}/print-status`);
    return data;
  }

  /**
   * The kitchen and bar tickets of a table's rounds waiting for this device's
   * station printers (TechDocs/POS_TABLES.md §11) — taken on a two-minute
   * lease. Needs `X-POS-Device-ID`, which only the desktop sends.
   */
  async roundPrintQueue(stations: TagStation[]): Promise<{ jobs: RoundPrintJob[] }> {
    const { data } = await this.client.get<{ jobs: RoundPrintJob[] }>('/kitchen/print-queue', {
      // This build prints «СКАСОВАНО»; without `kinds` the server hands out
      // only fire tickets, which is what a desktop before 2.9.3 can print.
      params: { stations: stations.join(','), kinds: 'fire,cancel' },
    });
    return data;
  }

  /**
   * This device printed the round's ticket for that station; idempotent. A
   * «СКАСОВАНО» ticket is confirmed with its kind; the fire ticket without one,
   * so an older server still understands it.
   */
  async markRoundPrinted(roundId: number, station: TagStation, kind: 'fire' | 'cancel' = 'fire'): Promise<void> {
    await this.client.post(
      `/kitchen/print-queue/${roundId}/${station}/printed`,
      undefined,
      kind === 'cancel' ? { params: { kind } } : undefined
    );
  }

  /**
   * The remote kitchen's tickets for cafes' paid orders (РК3), on the same
   * two-minute lease. A store that is no kitchen gets an empty list.
   */
  async remotePrintQueue(): Promise<{ jobs: RemotePrintJob[] }> {
    const { data } = await this.client.get<{ jobs: RemotePrintJob[] }>('/remote-kitchen/print-queue', {
      params: { kinds: 'fire,cancel' },
    });
    return data;
  }

  /** This device printed the remote order's ticket; idempotent. */
  async markRemotePrinted(orderId: number, kind: 'fire' | 'cancel'): Promise<void> {
    await this.client.post(`/remote-kitchen/print-queue/${orderId}/printed`, undefined, { params: { kind } });
  }

  /** What each receipt of a two-register cart will come to; writes nothing. */
  async splitQuote(payload: {
    items: SaleItemInput[];
    payments: SalePaymentInput[];
    cart_discount?: { type: 'percent' | 'fixed'; value: number } | null;
    customer_id?: number | null;
    cash_rounding?: number;
    /** Stamps of new bottles a pour opens (ДК5), after a `bottle_needed` refusal. */
    open_bottles?: OpenBottleStamp[];
  }): Promise<SplitQuote> {
    const { data } = await this.client.post<SplitQuote>('/sales/split-quote', payload);
    return data;
  }

  /**
   * Refresh this till's reserve of tax-office codes and report how much of its
   * outbox is still unsent — which is what lets the server replay the chain.
   */
  async fiscalLease(outboxPending: number): Promise<FiscalLeaseResponse> {
    const { data } = await this.client.post<FiscalLeaseResponse>('/fiscal/offline/lease', {
      outbox_pending: outboxPending,
    });
    return data;
  }

  async listCustomers(q?: string, snapshot = false): Promise<PosCustomer[]> {
    const { data } = await this.client.get<PosCustomer[]>('/customers', {
      params: {
        ...(q ? { q } : {}),
        ...(snapshot ? { all: '1' } : {}),
      },
    });
    return data;
  }

  async getCustomer(id: number): Promise<PosCustomer> {
    const { data } = await this.client.get<PosCustomer>(`/customers/${id}`);
    return data;
  }

  async createCustomer(payload: {
    name: string;
    phone: string;
    email?: string | null;
    children_birthdays?: CustomerChild[];
    /** Owner only: the server answers 403 to a cashier who sets one. */
    discount_percent?: number | null;
    client_uuid?: string | null;
  }, opts?: StoreScoped): Promise<PosCustomer> {
    const { data } = await this.client.post<PosCustomer>('/customers', payload, storeHeaders(opts));
    return data;
  }

  async updateCustomer(
    id: number,
    payload: {
      name?: string;
      phone?: string;
      email?: string | null;
      children_birthdays?: CustomerChild[];
      /** Owner only: the server answers 403 to a cashier who changes it. */
      discount_percent?: number | null;
      client_uuid?: string | null;
    },
    opts?: StoreScoped
  ): Promise<PosCustomer> {
    const { data } = await this.client.patch<PosCustomer>(`/customers/${id}`, payload, storeHeaders(opts));
    return data;
  }

  async deleteCustomer(id: number): Promise<void> {
    await this.client.delete(`/customers/${id}`);
  }

  async listSales(params: number | ListSalesParams = 50): Promise<SaleListItem[]> {
    const p = typeof params === 'number' ? { limit: params } : params;
    const { data } = await this.client.get<SaleListItem[]>('/sales', {
      params: {
        limit: p.limit ?? 50,
        ...(p.offset ? { offset: p.offset } : {}),
        ...(p.q?.trim() ? { q: p.q.trim() } : {}),
        ...(p.from ? { from: p.from } : {}),
        ...(p.to ? { to: p.to } : {}),
      },
    });
    return data;
  }

  async getSale(id: number): Promise<SaleDetail> {
    const { data } = await this.client.get<SaleDetail>(`/sales/${id}`);
    return data;
  }

  async voidSale(id: number): Promise<SaleDetail> {
    const { data } = await this.client.post<SaleDetail>(`/sales/${id}/void`);
    return data;
  }

  async refundSale(
    id: number,
    items: RefundLineInput[],
    opts: RefundOptions & { client_uuid?: string | null } = {}
  ): Promise<SaleDetail> {
    const { data } = await this.client.post<SaleDetail>(`/sales/${id}/refunds`, {
      items,
      reason: opts.reason,
      method: opts.method ?? null,
      client_uuid: opts.client_uuid ?? null,
      // Migration 064: why, and who the act is for. Absent keys are fine for
      // an older backend, which simply ignores them.
      reason_code: opts.reason_code ?? null,
      buyer_name: opts.buyer_name ?? null,
      buyer_document: opts.buyer_document ?? null,
      // НБУ № 25: a cash refund hands back the rounded sum; the server
      // computes it from this step and ignores it for card and QR.
      ...(opts.cash_rounding ? { cash_rounding: opts.cash_rounding } : {}),
    });
    return data;
  }

  /**
   * An exchange (clothing R1): the return half and the new receipt in one
   * server transaction, two fiscal documents. Both `client_uuid`s are the
   * caller's and fixed for the attempt, so re-sending the same body after a
   * timeout replays the answer instead of refunding or selling twice.
   */
  async exchangeSale(saleId: number, body: ExchangeInput): Promise<ExchangeResult> {
    const { data } = await this.client.post<ExchangeResult>(`/sales/${saleId}/exchange`, body);
    return data;
  }

  async salesSummary(params: { from?: string; to?: string } = {}): Promise<SalesSummary> {
    const { data } = await this.client.get<SalesSummary>('/analytics/summary', { params });
    return data;
  }

  async listStaff(): Promise<StaffMember[]> {
    const { data } = await this.client.get<StaffMember[]>('/staff');
    return data;
  }

  async createSeller(display_name: string, pin: string) {
    const { data } = await this.client.post('/staff', { display_name, pin });
    return data as { id: number };
  }

  /** A new PIN; for a person of a store group it is theirs in every store, which the answer names (СК5). */
  async setStaffPin(id: number, pin: string): Promise<StaffPinAnswer> {
    const { data } = await this.client.post<Partial<StaffPinAnswer>>(`/staff/${id}/pin`, { pin });
    return { shared_stores: data?.shared_stores ?? null };
  }

  async setStaffActive(id: number, is_active: boolean) {
    await this.client.patch(`/staff/${id}`, { is_active });
  }

  async updateStore(patch: StorePatch) {
    const { data } = await this.client.patch('/store', patch);
    return data as StoreConfig;
  }

  async getStore() {
    const { data } = await this.client.get('/store');
    return data as StoreConfig;
  }

  /**
   * Exchange this POS session for a TikTok LIVE token (see backend
   * `src/pos/routes/live.routes.ts`). Used by the `tiktok-live` feature module,
   * which then talks to `/api/sessions/*` directly. 409 `live_not_configured`
   * when the store owner hasn't connected a TikTok account yet.
   */
  async liveSessionToken(): Promise<LiveBridgeToken> {
    const { data } = await this.client.post<LiveBridgeToken>('/live/session-token');
    return data;
  }

  /**
   * Broadcast settings, owner-only (backend `ensurePosOwner`).
   *
   * Unlike `liveSessionToken`, these do NOT go through the LIVE token: a bridge
   * token is mintable by any staff member and says nothing about role, so the
   * gate has to live on a POS route. The `tiktok-live` module reaches these
   * through the host rather than calling LIVE itself, and probes for their
   * presence — an older shell simply does not have them.
   */
  async fiscalSettings(): Promise<FiscalSettingsView> {
    const { data } = await this.client.get<FiscalSettingsView>('/fiscal/settings');
    return data;
  }

  async updateFiscalSettings(patch: FiscalSettingsPatch): Promise<FiscalSettingsView> {
    const { data } = await this.client.patch<FiscalSettingsView>('/fiscal/settings', patch);
    return data;
  }

  /**
   * Generic escape hatch for `/api/pos/fiscal/*`, for a provider's own remote
   * module (`fiscal-checkbox`, …).
   *
   * A typed method per endpoint (the `liveSessionToken` / `fiscalSettings`
   * style below) does not scale here: three providers × ~10 endpoints each
   * (shift open/close, X/Z-report, cash in/out, test-connection, diagnostics),
   * evolving on the provider bundle's own cadence — and every named method
   * added to this class is a platform symbol a provider module's
   * `hostPlatform.ts` has to probe for, i.e. one more version of the shell it
   * can no longer run on. One primitive, added once, and the module's own
   * `fiscalApi.ts` stays typed on its side without costing the shell anything
   * further. Reuses `this.client` directly, so baseURL / bearer token /
   * `X-POS-API-Version` are inherited from the interceptors above for free.
   */
  async posRequest<T>(
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    body?: unknown,
    // A file upload outlasts the client's 15 s default on a slow line; nothing
    // else needs to say more than the default does.
    options?: { timeout?: number }
  ): Promise<T> {
    const { data } = await this.client.request<T>({
      method,
      url: path,
      data: body,
      ...(options?.timeout ? { timeout: options.timeout } : {}),
    });
    return data;
  }

  async liveSettings(): Promise<LiveSettings> {
    const { data } = await this.client.get<LiveSettings>('/live/settings');
    return data;
  }

  async updateLiveSettings(patch: LiveSettingsPatch): Promise<LiveSettings> {
    const { data } = await this.client.put<LiveSettings>('/live/settings', patch);
    return data;
  }

  async testLiveTelegram(): Promise<{ ok: boolean; username: string | null }> {
    const { data } = await this.client.post('/live/settings/test-telegram');
    return data as { ok: boolean; username: string | null };
  }

  async qrInvoice(amount_cents: number, sale_ref: string) {
    const { data } = await this.client.post('/qr/invoice', { amount_cents, sale_ref });
    return data as { qrcode_data_uri: string; url: string; invoice_id: string };
  }

  async listSuppliers(): Promise<Supplier[]> {
    const { data } = await this.client.get<Supplier[]>('/suppliers');
    return data;
  }

  async createSupplier(payload: { name: string; phone?: string; note?: string }): Promise<Supplier> {
    const { data } = await this.client.post<Supplier>('/suppliers', payload);
    return data;
  }

  async listStockDocuments(params?: {
    type?: StockDocumentType;
    status?: StockDocumentStatus;
    from?: string;
    to?: string;
  }): Promise<StockDocument[]> {
    const { data } = await this.client.get<StockDocument[]>('/stock/documents', { params });
    return data;
  }

  async getStockDocument(id: number): Promise<StockDocument> {
    const { data } = await this.client.get<StockDocument>(`/stock/documents/${id}`);
    return data;
  }

  async createStockDocument(payload: {
    type: StockDocumentType;
    occurred_at?: string;
    supplier_id?: number | null;
    reason_code?: string | null;
    note?: string | null;
  }): Promise<StockDocument> {
    const { data } = await this.client.post<StockDocument>('/stock/documents', payload);
    return data;
  }

  async addStockDocumentLine(
    documentId: number,
    payload: {
      variant_id: number;
      quantity?: number;
      unit_cost_cents?: number | null;
      /** Thousandths of a kopeck per base unit — wins over `unit_cost_cents`. */
      unit_cost_milli?: number | null;
      counted_qty?: number | null;
      target_qty?: number;
      line_note?: string | null;
    }
  ): Promise<StockDocumentLine> {
    const { data } = await this.client.post<StockDocumentLine>(
      `/stock/documents/${documentId}/lines`,
      payload
    );
    return data;
  }

  async addStockDocumentPlaceholderLine(
    documentId: number,
    payload: {
      name: string;
      quantity: number;
      price_cents: number;
      unit_cost_cents?: number | null;
      /** Thousandths of a kopeck per base unit — wins over `unit_cost_cents`. */
      unit_cost_milli?: number | null;
      attributes?: AttributeValues;
      unit?: string;
      sku?: string | null;
      barcode?: string | null;
      line_note?: string | null;
      /** An existing card the stub joins when posted (clothing S1); the card's name wins. */
      product_id?: number | null;
    }
  ): Promise<StockDocumentLine & { similar_products?: { id: number; name: string }[] }> {
    const { data } = await this.client.post<
      StockDocumentLine & { similar_products?: { id: number; name: string }[] }
    >(`/stock/documents/${documentId}/lines/placeholder`, payload);
    return data;
  }

  async updateStockDocumentLine(
    documentId: number,
    lineId: number,
    payload: {
      quantity?: number;
      unit_cost_cents?: number | null;
      /** Thousandths of a kopeck per base unit — wins over `unit_cost_cents`. */
      unit_cost_milli?: number | null;
      counted_qty?: number | null;
      line_note?: string | null;
      placeholder_name?: string;
      placeholder_attributes?: AttributeValues;
      placeholder_unit?: string;
      placeholder_barcode?: string | null;
      placeholder_price_cents?: number;
    }
  ): Promise<StockDocumentLine> {
    const { data } = await this.client.patch<StockDocumentLine>(
      `/stock/documents/${documentId}/lines/${lineId}`,
      payload
    );
    return data;
  }

  async removeStockDocumentLine(documentId: number, lineId: number): Promise<void> {
    await this.client.delete(`/stock/documents/${documentId}/lines/${lineId}`);
  }

  async bulkInventoryLines(
    documentId: number,
    payload: { tag_ids?: number[]; product_ids?: number[]; variant_ids?: number[] }
  ): Promise<StockDocumentLine[]> {
    const { data } = await this.client.post<StockDocumentLine[]>(
      `/stock/documents/${documentId}/lines/bulk`,
      payload
    );
    return data;
  }

  async refreshInventorySystemQty(documentId: number): Promise<StockDocumentLine[]> {
    const { data } = await this.client.post<StockDocumentLine[]>(
      `/stock/documents/${documentId}/refresh-system-qty`
    );
    return data;
  }

  async postStockDocument(documentId: number, idempotencyKey?: string): Promise<StockDocument> {
    const { data } = await this.client.post<StockDocument>(
      `/stock/documents/${documentId}/post`,
      {},
      idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : undefined
    );
    return data;
  }

  async reverseStockDocument(documentId: number, note?: string): Promise<StockDocument> {
    const { data } = await this.client.post<StockDocument>(`/stock/documents/${documentId}/reverse`, {
      note,
    });
    return data;
  }

  async voidStockDocument(documentId: number): Promise<void> {
    await this.client.delete(`/stock/documents/${documentId}`);
  }

  /**
   * Submit a till count sheet as a draft `inventory` document (roadmap #12
   * track 3). Idempotent on `client_uuid`: a retry returns the same document.
   */
  async submitStockCount(payload: {
    client_uuid: string;
    note?: string | null;
    lines: Array<{ variant_id: number; counted_qty: number }>;
  }): Promise<StockDocument> {
    const { data } = await this.client.post<StockDocument>('/stock/counts', payload);
    return data;
  }

  /**
   * A bouquet assembled at the bench for the window
   * (`TechDocs/POS_FLORIST_BENCH.md` §11): one call makes the catalogue card,
   * its composition and the posted production document that moves the stock.
   *
   * Idempotent on `client_uuid`, which the bench mints when the sheet OPENS —
   * a double tap on a slow connection has to come back with the same bouquet,
   * not tie a second one out of stems that are no longer there.
   *
   * `price_cents` is omitted unless the florist rounded the computed price;
   * the server then prices it from the components itself.
   */
  async assembleShowcase(payload: {
    client_uuid: string;
    components: Array<{ component_variant_id: number; quantity: number }>;
    name?: string | null;
    price_cents?: number | null;
    image_url?: string | null;
    note?: string | null;
  }): Promise<ShowcaseResult> {
    const { data } = await this.client.post<ShowcaseResult>('/bench/showcase', payload);
    return data;
  }

  /**
   * A window bouquet that did not sell (`POS_FLORIST_BENCH.md` §11).
   *
   * The loss is the bouquet, not its stems — production took those days ago.
   * Narrower than the owner's write-off screen by design: the server refuses
   * anything that is not a one-off card, so a mis-tap here cannot empty a stem
   * line.
   */
  async writeOffShowcase(payload: {
    client_uuid: string;
    variant_id: number;
    reason_code: 'damaged' | 'gift';
    note?: string | null;
  }): Promise<{ variant_id: number; quantity: number; doc_number: string; created: boolean }> {
    const { data } = await this.client.post<{
      variant_id: number;
      quantity: number;
      doc_number: string;
      created: boolean;
    }>('/bench/writeoff', payload);
    return data;
  }

  /**
   * A photo of a bouquet, shot at the counter. Staff level — `/uploads` is
   * owner-only and takes a picture for any product in the catalogue, which is
   * a different thing (`POS_FLORIST_BENCH.md` §11.3).
   *
   * Stores the file and returns its path only: in the main flow the card does
   * not exist yet, because the photo is taken while the bouquet is still on
   * the bench.
   */
  async uploadBouquetPhoto(file: File): Promise<{ url: string; filename: string }> {
    const body = new FormData();
    body.append('file', file);
    const { data } = await this.client.post<{ url: string; filename: string }>(
      '/bench/photo',
      body,
      { timeout: 60000 }
    );
    return data;
  }

  /** Attach one to a bouquet already standing in the window. `one_off` only. */
  async setShowcasePhoto(payload: {
    variant_id: number;
    image_url: string;
  }): Promise<{ variant_id: number; image_url: string }> {
    const { data } = await this.client.post<{ variant_id: number; image_url: string }>(
      '/bench/showcase/photo',
      payload
    );
    return data;
  }

  /**
   * Keep the bench's composition as a catalogue recipe — the third ending
   * (`POS_FLORIST_BENCH.md` §11.1). Nothing physical happens: no production
   * document, no stock, no stems off the shelf.
   *
   * Staff level but flagged `needs_review`, so the owner finds it under
   * «Потребують перевірки» and finishes the price, photo and tags.
   */
  async saveBouquetRecipe(payload: {
    name: string;
    components: Array<{ component_variant_id: number; quantity: number }>;
    price_cents?: number | null;
    image_url?: string | null;
  }): Promise<{ product_id: number; variant_id: number; name: string; price_cents: number }> {
    const { data } = await this.client.post<{
      product_id: number;
      variant_id: number;
      name: string;
      price_cents: number;
    }>('/bench/recipe', payload);
    return data;
  }

  // ── Pre-orders (TechDocs/POS_FLORIST_BENCH.md §14) ──────────────────────
  //
  // An order holds no stock and is not paid until it is handed over, which is
  // the opposite of a parked cart on both counts. Its price is locked server
  // side; nothing here ever sends one.

  async listPreorders(opts: { status?: PreorderStatus | 'open' } = {}): Promise<Preorder[]> {
    const { data } = await this.client.get<{ preorders: Preorder[] }>('/preorders', {
      params: opts,
    });
    return data.preorders ?? [];
  }

  async createPreorder(payload: {
    client_uuid: string;
    due_at: string;
    due_window_minutes?: number | null;
    fulfilment: 'pickup' | 'delivery';
    address?: string | null;
    customer_id?: number | null;
    recipient_name?: string | null;
    recipient_phone?: string | null;
    card_message?: string | null;
    note?: string | null;
    items: Array<{
      variant_id: number;
      quantity: number;
      components?: Array<{ component_variant_id: number; quantity: number }>;
      /** The café line's answers, ids only, sorted — the checkout shape (К3). */
      modifiers?: number[];
      note?: string;
    }>;
  }): Promise<Preorder> {
    const { data } = await this.client.post<Preorder>('/preorders', payload);
    return data;
  }

  /** Built ahead of the due time. A state change only — no stock, no money. */
  async markPreorderAssembled(id: number): Promise<Preorder> {
    const { data } = await this.client.post<Preorder>(`/preorders/${id}/assembled`);
    return data;
  }

  async cancelPreorder(id: number): Promise<{ cancelled: boolean }> {
    const { data } = await this.client.post<{ cancelled: boolean }>(`/preorders/${id}/cancel`);
    return data;
  }

  /**
   * The florist's own numbers (`TechDocs/POS_FLORIST_BENCH.md` §13).
   *
   * Owner-only, and 409 for a store that does not sell flowers — the module
   * that calls this only exists in one, but the check is the server's.
   */
  async getFlowerAnalytics(range: { from?: string; to?: string } = {}): Promise<FlowerAnalytics> {
    const { data } = await this.client.get<FlowerAnalytics>('/analytics/flowers', {
      params: range,
    });
    return data;
  }

  // ── Parked carts (TechDocs/POS_FLORIST_BENCH.md §9) ─────────────────────
  //
  // A cart put aside at one till and rung up at another. The server holds the
  // stock behind it, so nothing here needs to reserve anything client-side —
  // and picking one up is what releases the hold, not ringing it.

  async listParkedCarts(): Promise<ParkedCart[]> {
    const { data } = await this.client.get<{ carts: ParkedCart[] }>('/parked-carts');
    return data.carts ?? [];
  }

  async parkCart(payload: {
    client_uuid: string;
    label: string;
    note?: string | null;
    customer_id?: number | null;
    cart_discount?: { type: 'percent' | 'fixed'; value: number } | null;
    items: Array<{
      variant_id: number;
      quantity: number;
      components?: Array<{ component_variant_id: number; quantity: number }>;
      /** The café line's answers, ids only, sorted — the checkout shape (К3). */
      modifiers?: number[];
      note?: string;
    }>;
  }): Promise<ParkedCart> {
    const { data } = await this.client.post<ParkedCart>('/parked-carts', payload);
    return data;
  }

  /** Take a cart back to this till. The hold ends here, not at the payment. */
  async pickUpParkedCart(id: number): Promise<ParkedCart> {
    const { data } = await this.client.post<ParkedCart>(`/parked-carts/${id}/pick-up`);
    return data;
  }

  async releaseParkedCart(id: number): Promise<{ released: boolean }> {
    const { data } = await this.client.post<{ released: boolean }>(`/parked-carts/${id}/release`);
    return data;
  }

  async getGtinCache(
    code: string
  ): Promise<
    | {
        found: true;
        gtin: string;
        name: string | null;
        brand: string | null;
        image_url: string | null;
        best_source: string | null;
      }
    // `blocked` means an owner cleared this entry: no data, and none is wanted.
    | { found: false; blocked?: boolean }
  > {
    try {
      const { data } = await this.client.get(`/gtin/${encodeURIComponent(code)}`);
      return data;
    } catch (err) {
      if (err && typeof err === 'object' && 'response' in err) {
        const status = (err as { response?: { status?: number } }).response?.status;
        if (status === 404) return { found: false };
      }
      throw err;
    }
  }

  async ingestGtin(
    gtin: string,
    results: Array<{
      source: string;
      found: boolean;
      name?: string | null;
      brand?: string | null;
      image_url?: string | null;
    }>
  ): Promise<{ found: boolean; hint: {
    gtin: string;
    name: string | null;
    brand: string | null;
    image_url: string | null;
    best_source: string | null;
  } | null }> {
    const { data } = await this.client.post('/gtin/ingest', { gtin, results });
    return data;
  }

  async lookupGtinQuotaProviders(gtin: string): Promise<{
    found: boolean;
    hint: {
      gtin: string;
      name: string | null;
      brand: string | null;
      image_url: string | null;
      best_source: string | null;
    } | null;
    skipped?: Array<{ provider: string; skipped: string }>;
  }> {
    const { data } = await this.client.post('/gtin/lookup/quota-providers', { gtin });
    return data;
  }

  // ── GTIN cache repair (owner) ────────────────────────────────
  //
  // `pos_gtin_cache` is shared by every store, so a wrong name reaches all of
  // them. These three are the only way to correct one or take it out of
  // circulation; see TechDocs/POS_GTIN_ENRICHMENT.md.

  async listGtinCache(params: {
    q?: string;
    limit?: number;
    offset?: number;
    blockedOnly?: boolean;
  }): Promise<GtinCachePage> {
    const { data } = await this.client.get<GtinCachePage>('/gtin/cache', {
      params: {
        ...(params.q ? { q: params.q } : {}),
        ...(params.limit == null ? {} : { limit: params.limit }),
        ...(params.offset == null ? {} : { offset: params.offset }),
        ...(params.blockedOnly ? { blocked: 1 } : {}),
      },
    });
    return data;
  }

  /** Correct an entry. Stored as `manual`, which outranks every automatic source. */
  async updateGtinCache(
    code: string,
    patch: { name?: string; brand?: string | null; image_url?: string | null; blocked?: false }
  ): Promise<{ hint: GtinCacheEntry | null }> {
    const { data } = await this.client.patch(`/gtin/${encodeURIComponent(code)}`, patch);
    return data;
  }

  /** Teach the cache a batch of barcode→name rows (max 500 per call, server-enforced). */
  async learnGtinBatch(
    items: Array<{ gtin: string; name: string; brand?: string | null; source?: string }>
  ): Promise<GtinLearnResult> {
    const { data } = await this.client.post<GtinLearnResult>('/gtin/learn/batch', { items });
    return data;
  }

  /** Clear an entry and keep it cleared — a plain delete would be refilled on the next scan. */
  async evictGtinCache(code: string): Promise<{ hint: GtinCacheEntry | null }> {
    const { data } = await this.client.delete(`/gtin/${encodeURIComponent(code)}`);
    return data;
  }

  /** Mint a store-local EAN-13 for an item whose tag will not scan. */
  async generateInternalBarcode(): Promise<string> {
    const { data } = await this.client.post<{ barcode: string }>('/variants/internal-barcode');
    return data.barcode;
  }

  /**
   * The shop's own article-numbering series, with the next number in each.
   *
   * `tagIds` are the card's own tags: a series used by the goods already filed
   * under them sorts first, which is how the owner is reminded WHICH series
   * this kind of goods belongs to rather than only that one exists.
   */
  async skuSeries(tagIds: number[] = []): Promise<SkuSeries[]> {
    const { data } = await this.client.get<{ series: SkuSeries[] }>('/variants/sku-series', {
      params: tagIds.length > 0 ? { tag: tagIds.join(',') } : undefined,
    });
    return data.series;
  }

  async stockOnHand(): Promise<OnHandRow[]> {
    const { data } = await this.client.get<OnHandRow[]>('/stock/reports/on-hand');
    return data;
  }

  async stockLow(): Promise<LowStockRow[]> {
    const { data } = await this.client.get<LowStockRow[]>('/stock/low');
    return data;
  }

  async stockMovements(params?: {
    from?: string;
    to?: string;
    variant_id?: number;
    reason?: string;
  }): Promise<StockMovementRow[]> {
    const { data } = await this.client.get<StockMovementRow[]>('/stock/reports/movements', {
      params,
    });
    return data;
  }

  async stockMovementSummary(from: string, to: string): Promise<MovementSummaryRow[]> {
    const { data } = await this.client.get<MovementSummaryRow[]>(
      '/stock/reports/movement-summary',
      { params: { from, to } }
    );
    return data;
  }
}

export const api = new PosApi();
