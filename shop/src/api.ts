// The POS storefront API, read from this server — never from the buyer's
// browser directly: the browser talks to us (same origin, no CORS), we talk to
// the API. Nothing here holds a secret; the API is public by design and its
// answers are projections.
//
// The shop's own description (categories, words) is cached for half a minute
// per store, in memory — the storefront is one replica, and a category added
// at the till may take that long to appear. Catalogue pages and products are
// not cached: «є / немає» must be what the shelf says now.

import type { BuyerOrder, Shop, ShopPage, ShopProduct } from './types.js';

export type Fetch = typeof fetch;

const TIMEOUT_MS = 8_000;
const SHOP_TTL_MS = 30_000;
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

  constructor(
    private readonly base: string,
    private readonly fetchImpl: Fetch = fetch,
    private readonly now: () => number = Date.now
  ) {}

  /** Test seam: forget the cached shops. */
  forget(): void {
    this.shops.clear();
  }

  /** The codes of stores this process has found (for robots.txt's `Sitemap:` lines). */
  knownShops(): string[] {
    return [...this.shops.entries()].filter(([, v]) => v.shop).map(([code]) => code).sort();
  }

  private url(code: string, path: string): string {
    return `${this.base}/api/pos/public/shop/${encodeURIComponent(code)}${path}`;
  }

  /** Any request; the answer as it came, or an ApiError for no answer at all. */
  async raw(code: string, path: string, init: RequestInit = {}): Promise<ApiAnswer> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await this.fetchImpl(this.url(code, path), {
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

  order(code: string, uuid: string): Promise<BuyerOrder | null> {
    if (!UUID_RE.test(uuid)) return Promise.resolve(null);
    return this.json<BuyerOrder>(code, `/orders/${uuid.toLowerCase()}`);
  }
}
