// The POS storefront API, read from this server — never from the buyer's
// browser directly: the browser talks to us (same origin, no CORS), we talk to
// the API. Nothing here holds a secret; the API is public by design and its
// answers are projections.
//
// The shop's own description (categories, words) is cached for half a minute
// per store, in memory — the storefront is one replica, and a category added
// at the till may take that long to appear. Catalogue pages and products are
// not cached: «є / немає» must be what the shelf says now.
//
// The guest's mark (guest.ts) asks three more things of the API — the trip out
// through the transport site, the way back, a page opened — and none of them is
// worth making a buyer wait for: each has its own short timeout, never throws,
// and a store whose answers fail is left alone for a while (`pause`).

import type { BuyerOrder, LiveCart, LiveVerifyInfo, Shop, ShopDomain, ShopPage, ShopProduct } from './types.js';

export type Fetch = typeof fetch;

const TIMEOUT_MS = 8_000;
/** A guest call the page does not wait for: the page opens as before without it. */
const GUEST_TIMEOUT_MS = 1_500;
/** A store whose guest calls failed is left alone this long… */
const GUEST_FAILED_PAUSE_MS = 30_000;
/** …and one that said «nothing to do» (it no longer shares, the API has no hop page) this long. */
const GUEST_OFF_PAUSE_MS = 60_000;
const SHOP_TTL_MS = 30_000;
/**
 * A host's answer is kept a minute, a «no such domain» too: every page on a
 * store's own domain asks, and a domain the super admin adds or makes primary
 * may take that long to change what buyers see.
 */
const DOMAIN_TTL_MS = 60_000;
/** Hosts kept at most — a crawler sending made-up Host headers must not grow the map for ever. */
const DOMAIN_CACHE_MAX = 500;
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
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A broadcast buyer's link token (ЕФ5): 24 base64url characters, as the API makes them. */
export const LIVE_TOKEN_RE = /^[A-Za-z0-9_-]{24}$/;
/** A buyer's own verification (ЕФ6): the page's secret, the same shape as a link token. */
export const LIVE_SECRET_RE = LIVE_TOKEN_RE;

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

/** The trip the API signed for a guest: the transport site's hop page and the token for the way back. */
export interface GuestHop {
  url: string;
  token: string;
}

/** A page a guest opened, as the API takes it (`POST …/guest/open`). */
export interface GuestOpenBody {
  guest_id: string;
  page: string;
  product_id?: number;
  tag?: string;
  ua: string;
}

export interface ApiOptions {
  /** Test seam: how long a guest call may take. */
  guestTimeoutMs?: number;
}

export class StorefrontApi {
  private shops = new Map<string, { at: number; shop: Shop | null }>();
  private domains = new Map<string, { at: number; domain: ShopDomain | null }>();
  /** Per store: until when its guest calls are not made (see the header). */
  private guestPaused = new Map<string, number>();
  private readonly guestTimeoutMs: number;

  constructor(
    private readonly base: string,
    private readonly fetchImpl: Fetch = fetch,
    private readonly now: () => number = Date.now,
    options: ApiOptions = {}
  ) {
    this.guestTimeoutMs = options.guestTimeoutMs ?? GUEST_TIMEOUT_MS;
  }

  /** Test seam: forget the cached shops. */
  forget(): void {
    this.shops.clear();
    this.domains.clear();
    this.guestPaused.clear();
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
  raw(code: string, path: string, init: RequestInit = {}, timeoutMs = TIMEOUT_MS): Promise<ApiAnswer> {
    return this.request(this.url(code, path), init, timeoutMs);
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

  private async json<T>(code: string, path: string): Promise<T | null> {
    const answer = await this.raw(code, path);
    if (answer.status === 404) return null;
    if (answer.status >= 400) throw new ApiError(`API answered ${answer.status}`, answer.status, answer.body);
    return answer.body as T;
  }

  /** The shop, or null when there is none (no store, no module, switched off — the API's one 404). */
  async shop(code: string): Promise<Shop | null> {
    if (!isStoreCode(code)) return null;
    const cached = this.shops.get(code);
    if (cached && this.now() - cached.at < SHOP_TTL_MS) return cached.shop;
    const shop = await this.json<Shop>(code, '');
    this.shops.set(code, { at: this.now(), shop });
    return shop;
  }

  catalog(code: string, query: { tag?: number; q?: string; page?: number }): Promise<ShopPage | null> {
    const params = new URLSearchParams();
    if (query.tag) params.set('tag', String(query.tag));
    if (query.q) params.set('q', query.q);
    if (query.page && query.page > 1) params.set('page', String(query.page));
    const qs = params.toString();
    return this.json<ShopPage>(code, `/catalog${qs ? `?${qs}` : ''}`);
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

  order(code: string, uuid: string): Promise<BuyerOrder | null> {
    if (!UUID_RE.test(uuid)) return Promise.resolve(null);
    return this.json<BuyerOrder>(code, `/orders/${uuid.toLowerCase()}`);
  }

  // ── the guest's mark (guest.ts) ─────────────────────────────────────────

  private pause(code: string, ms: number): void {
    this.guestPaused.set(code, this.now() + ms);
  }

  private isPaused(code: string): boolean {
    const until = this.guestPaused.get(code);
    if (until === undefined) return false;
    if (this.now() < until) return true;
    this.guestPaused.delete(code);
    return false;
  }

  /** One guest call: a POST of JSON, with the short timeout. A failure pauses the store's guest calls. */
  private async guestCall(code: string, path: string, body: unknown): Promise<ApiAnswer | null> {
    try {
      const answer = await this.raw(
        code,
        path,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
        this.guestTimeoutMs
      );
      if (answer.status >= 500) this.pause(code, GUEST_FAILED_PAUSE_MS);
      return answer;
    } catch {
      this.pause(code, GUEST_FAILED_PAUSE_MS);
      return null;
    }
  }

  /**
   * The trip out for a guest: the transport site's hop page and the token for
   * the way back — or null, and the page opens as before. Null for anything
   * short of a good answer: the store does not share (204) or the API has no
   * such call (404) — the store is then left alone for a minute —, no answer,
   * an answer that is not an https address and a token.
   */
  async guestHop(code: string, guestId: string, ua: string): Promise<GuestHop | null> {
    if (this.isPaused(code)) return null;
    const answer = await this.guestCall(code, '/guest/hop', { guest_id: guestId, ua });
    if (!answer) return null;
    if (answer.status === 204 || answer.status === 404) {
      this.pause(code, GUEST_OFF_PAUSE_MS);
      return null;
    }
    if (answer.status !== 200) return null;
    const body = answer.body as Partial<GuestHop> | null;
    if (!body || typeof body.url !== 'string' || typeof body.token !== 'string') return null;
    try {
      if (new URL(body.url).protocol !== 'https:') return null;
    } catch {
      return null;
    }
    return { url: body.url, token: body.token };
  }

  /**
   * The browser came back from the transport site: let the API check the token
   * and keep the pair. True only when it did. Never paused — it is asked once
   * per trip, and a trip that is back must not lose its pair to an earlier
   * failure of some other call.
   */
  async guestLink(code: string, guestId: string, token: string, webId: string): Promise<boolean> {
    const answer = await this.guestCall(code, '/guest/link', { guest_id: guestId, token, web_id: webId });
    return !!answer && answer.status === 200 && (answer.body as { linked?: unknown } | null)?.linked === true;
  }

  /** A page a guest opened. Not waited for, never throws, says nothing. */
  async guestOpen(code: string, body: GuestOpenBody): Promise<void> {
    if (this.isPaused(code)) return;
    await this.guestCall(code, '/guest/open', body);
  }
}
