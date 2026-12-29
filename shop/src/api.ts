// The POS storefront API, read from this server — never from the buyer's
// browser directly: the browser talks to us (same origin, no CORS), we talk to
// the API. Nothing here holds a secret; the API is public by design and its
// answers are projections.
//
// The shop's own description (categories, words) is cached for half a minute
// per store, in memory — the storefront is one replica, and a category added
// at the till may take that long to appear. Catalogue pages and products are
// not cached: «є / немає» must be what the shelf says now.

import type { BuyerOrder, LiveCart, LiveVerifyInfo, Shop, ShopDomain, ShopPage, ShopProduct } from './types.js';
import { catalogParams, type CatalogRequest } from './catalogQuery.js';
import { CARD_WORDS, PAYMENT_WORDS } from './words.js';

export type Fetch = typeof fetch;

const TIMEOUT_MS = 8_000;
const SHOP_TTL_MS = 30_000;
/**
 * A host's answer is kept a minute, a «no such domain» too: every page on a
 * store's own domain asks, and a domain the super admin adds or makes primary
 * may take that long to change what buyers see.
 */
const DOMAIN_TTL_MS = 60_000;
/** Hosts kept at most — a crawler sending made-up Host headers must not grow the map for ever. */
const DOMAIN_CACHE_MAX = 500;
/**
 * «A broadcast is on» is kept this long for a frame that says so on every page
 * (`liveNow`): as long as a page itself may be kept (`max-age=15`), so a page
 * view costs no request of its own and the news is never older than the page.
 */
const LIVE_TTL_MS = 15_000;
/**
 * A list a template reads beside the page itself (the home page's shelves) is
 * kept as long as «a broadcast is on» and for the same reason: no older than
 * the page may be (`max-age=15`), and a page view costs no read of its own.
 */
const KEPT_LIST_TTL_MS = LIVE_TTL_MS;
/** Lists kept at most: the asks are a template's own, never a buyer's, but the map must not grow for ever. */
const KEPT_LIST_MAX = 500;
/** A store code as the POS writes it — anything else is a 404 before any request. */
export const CODE_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/;
/**
 * First path segments this server uses itself: a store with such a code would
 * be shadowed by the route, so it is no store here (404 before any request).
 */
export const RESERVED_CODES: ReadonlySet<string> = new Set(['assets', 'healthz', 'api', 'robots', 'sitemap']);
/** A path segment that may name a store. */
export function isStoreCode(code: string): boolean {
  return CODE_RE.test(code) && !RESERVED_CODES.has(code);
}
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A broadcast buyer's link token (ЕФ5): 24 base64url characters, as the API makes them. */
export const LIVE_TOKEN_RE = /^[A-Za-z0-9_-]{24}$/;
/** A buyer's own verification (ЕФ6): the page's secret, the same shape as a link token. */
export const LIVE_SECRET_RE = LIVE_TOKEN_RE;

/** The owner's test link (ОП-Д18): 24 base64url characters, as the API makes them. */
export const PAY_TEST_RE = LIVE_TOKEN_RE;
/** The header that shows the API whoever opened that link. */
export const PAY_TEST_HEADER = 'x-shop-pay-test';
/** The API may ask the acquirer to close one page and open another before it answers «Перейти до оплати». */
const PAY_TIMEOUT_MS = 25_000;

/** The test link's header, or none. */
function testHeaders(payTest: string | null): Record<string, string> {
  return payTest ? { [PAY_TEST_HEADER]: payTest } : {};
}

/**
 * Only the ways to pay this storefront can draw: an unknown one would be a radio
 * button with no words, and card payment without `card` (an API older than
 * ОП5-А, or an acquirer this storefront does not know) has no page to go to.
 */
function drawable(shop: Shop | null): Shop | null {
  if (!shop) return shop;
  const card = shop.card && Object.prototype.hasOwnProperty.call(CARD_WORDS, shop.card.provider) ? shop.card : null;
  const known = shop.payment_methods.filter((m) => (m === 'card_online' ? card !== null : m in PAYMENT_WORDS));
  return { ...shop, card, payment_methods: known };
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiAnswer {
  status: number;
  body: unknown;
}

export class StorefrontApi {
  private shops = new Map<string, { at: number; shop: Shop | null }>();
  private domains = new Map<string, { at: number; domain: ShopDomain | null }>();
  private lives = new Map<string, { at: number; info: Promise<LiveVerifyInfo | null> }>();
  private lists = new Map<string, { at: number; page: Promise<ShopPage | null> }>();

  constructor(
    private readonly base: string,
    private readonly fetchImpl: Fetch = fetch,
    private readonly now: () => number = Date.now
  ) {}

  /** Test seam: forget the cached shops. */
  forget(): void {
    this.shops.clear();
    this.domains.clear();
    this.lives.clear();
    this.lists.clear();
  }

  /**
   * The codes of stores this process has found that live on the shared address
   * (for robots.txt's `Sitemap:` lines) — a store with a primary domain of its
   * own names its sitemap there.
   */
  knownShops(): string[] {
    return [...this.shops.entries()]
      .filter(([, v]) => v.shop && !v.shop.domain)
      .map(([code]) => code)
      .sort();
  }

  /**
   * Whose a store's own domain is (ІМ6), or null — no such domain, or its
   * store's storefront is off (the API's one 404). An unanswered request throws.
   */
  async domain(host: string): Promise<ShopDomain | null> {
    if (!/^[a-z0-9.-]{1,253}$/.test(host)) return null;
    const cached = this.domains.get(host);
    if (cached && this.now() - cached.at < DOMAIN_TTL_MS) return cached.domain;
    const answer = await this.request(`${this.base}/api/pos/public/shop-domain/${encodeURIComponent(host)}`);
    let domain: ShopDomain | null = null;
    if (answer.status >= 400 && answer.status !== 404) {
      throw new ApiError(`API answered ${answer.status}`, answer.status, answer.body);
    }
    if (answer.status < 400) {
      const body = answer.body as Partial<ShopDomain> | null;
      if (body && typeof body.code === 'string' && isStoreCode(body.code)) {
        domain = {
          code: body.code,
          host,
          primary_host: typeof body.primary_host === 'string' ? body.primary_host : null,
        };
      }
    }
    if (this.domains.size >= DOMAIN_CACHE_MAX) this.domains.delete(this.domains.keys().next().value as string);
    this.domains.set(host, { at: this.now(), domain });
    return domain;
  }

  private url(code: string, path: string): string {
    return `${this.base}/api/pos/public/shop/${encodeURIComponent(code)}${path}`;
  }

  /** Any request; the answer as it came, or an ApiError for no answer at all. */
  raw(code: string, path: string, init: RequestInit = {}): Promise<ApiAnswer> {
    return this.request(this.url(code, path), init);
  }

  /** A JSON body sent to the store's API, with the owner's test link when there is one. */
  send(code: string, path: string, body: unknown, payTest: string | null = null): Promise<ApiAnswer> {
    return this.raw(code, path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...testHeaders(payTest) },
      body: JSON.stringify(body ?? {}),
    });
  }

  /** «Перейти до оплати»: where the buyer goes, or a refusal in words. `press` is the button's own key. */
  pay(code: string, uuid: string, press: string, payTest: string | null): Promise<ApiAnswer> {
    return this.request(
      this.url(code, `/orders/${uuid.toLowerCase()}/pay`),
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...testHeaders(payTest) },
        body: JSON.stringify({ client_uuid: press }),
      },
      PAY_TIMEOUT_MS
    );
  }

  private async request(url: string, init: RequestInit = {}, timeoutMs = TIMEOUT_MS): Promise<ApiAnswer> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await this.fetchImpl(url, {
        ...init,
        headers: { accept: 'application/json', ...(init.headers ?? {}) },
        signal: controller.signal,
      });
      const text = await response.text();
      let body: unknown = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = null;
      }
      return { status: response.status, body };
    } catch (error) {
      throw new ApiError(error instanceof Error ? error.message : String(error), 0, null);
    } finally {
      clearTimeout(timer);
    }
  }

  private async json<T>(code: string, path: string, headers: Record<string, string> = {}): Promise<T | null> {
    const answer = await this.raw(code, path, { headers });
    if (answer.status === 404) return null;
    if (answer.status >= 400) throw new ApiError(`API answered ${answer.status}`, answer.status, answer.body);
    return answer.body as T;
  }

  /** The shop, or null when there is none (no store, no module, switched off — the API's one 404). */
  async shop(code: string, payTest: string | null = null): Promise<Shop | null> {
    if (!isStoreCode(code)) return null;
    // What the owner's test link shows is never kept: a buyer must not be given it.
    if (payTest) return drawable(await this.json<Shop>(code, '', testHeaders(payTest)));
    const cached = this.shops.get(code);
    if (cached && this.now() - cached.at < SHOP_TTL_MS) return cached.shop;
    const shop = drawable(await this.json<Shop>(code, ''));
    this.shops.set(code, { at: this.now(), shop });
    return shop;
  }

  catalog(code: string, query: CatalogRequest): Promise<ShopPage | null> {
    const qs = catalogParams(query).toString();
    return this.json<ShopPage>(code, `/catalog${qs ? `?${qs}` : ''}`);
  }

  /**
   * The same list for a template's block that every view of a page reads (the
   * home page's shelves, track ПШ): kept a quarter of a minute per store and
   * ask, the request shared by the pages drawn meanwhile. A failed read is
   * forgotten at once. Never for what a buyer asked: a buyer's own filters
   * would fill the map with one-off answers.
   */
  catalogKept(code: string, query: CatalogRequest): Promise<ShopPage | null> {
    const key = `${code}?${catalogParams(query).toString()}`;
    const kept = this.lists.get(key);
    if (kept && this.now() - kept.at < KEPT_LIST_TTL_MS) return kept.page;
    const page = this.catalog(code, query);
    this.lists.delete(key);
    if (this.lists.size >= KEPT_LIST_MAX) this.lists.delete(this.lists.keys().next().value!);
    this.lists.set(key, { at: this.now(), page });
    page.catch(() => {
      if (this.lists.get(key)?.page === page) this.lists.delete(key);
    });
    return page;
  }

  product(code: string, id: number): Promise<ShopProduct | null> {
    return this.json<ShopProduct>(code, `/products/${id}`);
  }

  /** A broadcast buyer's cart by their link's token, or null (an unknown token is the API's 404). */
  liveCart(code: string, token: string): Promise<LiveCart | null> {
    if (!LIVE_TOKEN_RE.test(token)) return Promise.resolve(null);
    return this.json<LiveCart>(code, `/live/${token}`);
  }

  /**
   * Whether a store keeps broadcast reservations by the buyer's own code
   * (ЕФ6, path (а)) and whether a broadcast is on now, or null (no store, no
   * module — the API's one 404).
   */
  liveVerifyInfo(code: string): Promise<LiveVerifyInfo | null> {
    return this.json<LiveVerifyInfo>(code, '/live-verify');
  }

  /**
   * The same answer for a template's frame, which asks on every page (track
   * ПШ): kept a quarter of a minute per store, the request shared by the pages
   * drawn meanwhile. A failed read is forgotten at once, so the next page asks
   * again. The reserve page itself never reads this — it must know now.
   */
  liveNow(code: string): Promise<LiveVerifyInfo | null> {
    const kept = this.lives.get(code);
    if (kept && this.now() - kept.at < LIVE_TTL_MS) return kept.info;
    const info = this.liveVerifyInfo(code);
    this.lives.set(code, { at: this.now(), info });
    info.catch(() => {
      if (this.lives.get(code)?.info === info) this.lives.delete(code);
    });
    return info;
  }

  order(code: string, uuid: string, payTest: string | null = null): Promise<BuyerOrder | null> {
    if (!UUID_RE.test(uuid)) return Promise.resolve(null);
    return this.json<BuyerOrder>(code, `/orders/${uuid.toLowerCase()}`, testHeaders(payTest));
  }
}
