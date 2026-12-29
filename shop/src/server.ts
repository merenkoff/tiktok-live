// The storefront server (track ІМ, phases ІМ4 and ІМ6): one service for every
// store. On the shared address a store is the first segment of the path —
// `shop.the-live.shop/<code>` (Д14); on a store's own domain (ІМ6) the whole
// host is that store and its pages are at the root.
//
// How one set of routes serves both: `rewriteUrl` (synchronous, before
// routing) moves a request on a host that is not shared under an internal
// prefix — `/_h/<host>/…` — and every store route is registered twice, under
// `/:code` and under `/_h/:host` (`STORE_PREFIXES`). The handler then asks
// `where()` which store and which addresses: the API says whose a host is
// (`GET /public/shop-domain/:host`, a minute in memory). `_h` can never be a
// store code (a code starts with a letter or digit).
//
// Where a store lives (`canonicalBase`): its PRIMARY domain once the super
// admin has made one — then the shared address and the store's other domains
// send a page there (302: the operator may change the primary; the canonical
// link is what search engines keep) — else the shared address, and a domain
// still being tried answers for itself with the shared address as canonical.
// The browser's calls (`…/api/*`) are never redirected.
//
// The buyer's browser talks only to this server. `…/api/*` passes the few
// calls the cart and the checkout make (the order, Nova Poshta's address book,
// the cart's fresh prices) on to the POS API, so the browser needs no CORS and
// never learns where the API lives.

import { MAX_VALUES, readListFilters, withApplied, type CatalogRequest, type ListFilters } from './catalogQuery.js';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { ApiError, CODE_RE, isStoreCode, LIVE_SECRET_RE, LIVE_TOKEN_RE, PAY_TEST_RE, StorefrontApi, UUID_RE } from './api.js';
import { buildManifest } from './assets.js';
import { hostOf, isSharedHost, type ShopConfig } from './config.js';
import type { Html } from './html.js';
import {
  bareNotFound,
  cartPage,
  categoryPage,
  checkoutPage,
  hasReservePage,
  homePage,
  infoPage,
  liveCartPage,
  liveReservePage,
  missingPage,
  offerPage,
  orderPage,
  payGoPage,
  productPage,
  searchPage,
  unavailablePage,
  type PageCtx,
} from './pages.js';
import { ASK_TIMES, paymentGo, type OrderVisit, type PayTest } from './payment.js';
import { robotsTxt, sitemapXml } from './seo.js';
import { REGISTRY, lookOf, templateFor } from './templates/index.js';
import { EXTRA_PATHS, type Blocks, type PageSet, type StoreTemplate, type TemplateRegistry } from './templates/types.js';
import { themeCss, themeFor } from './theme.js';
import type { Shop, ShopProduct } from './types.js';

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
/** The base pages; a store's template replaces some of them (`templates/`). */
const BASE_PAGES: PageSet = {
  homePage,
  categoryPage,
  searchPage,
  productPage,
  cartPage,
  checkoutPage,
  liveCartPage,
  liveReservePage,
  orderPage,
  payGoPage,
  infoPage,
  offerPage,
  missingPage,
};
/** The cookie that keeps a previewed look (`?look=<id>`) for a day; `?look=off` drops it. */
const LOOK_COOKIE = 'shop_look';
const LOOK_COOKIE_RE = new RegExp(`(?:^|;\\s*)${LOOK_COOKIE}=([a-z0-9-]{1,24})(?:;|$)`);
/**
 * The state a previewed look is shown in (`?demo=<word>` — «as if a broadcast
 * were on»), kept for a day beside the look; `?demo=off` drops it. Read only
 * while a look is being previewed: a buyer's page never has one.
 */
const DEMO_COOKIE = 'shop_demo';
const DEMO_RE = /^[a-z]{1,12}$/;
const DEMO_COOKIE_RE = new RegExp(`(?:^|;\\s*)${DEMO_COOKIE}=([a-z]{1,12})(?:;|$)`);
/**
 * The cookie that keeps the owner's test link for card payment (`?pay_test=<token>`,
 * ОП-Д32) for a day, on this store's pages only; `?pay_test=off` drops it.
 */
const PAY_TEST_COOKIE = 'shop_pay_test';
const PAY_TEST_COOKIE_RE = new RegExp(`(?:^|;\\s*)${PAY_TEST_COOKIE}=([A-Za-z0-9_-]{24})(?:;|$)`);
/** How long a store's sitemap is kept: each one walks up to 40 catalogue pages. */
const SITEMAP_TTL_MS = 60 * 60_000;
/** Products the cart may ask about at once — an order takes at most 30 lines. */
const CART_MAX_PRODUCTS = 30;
/** The internal prefix a store's own domain is routed under (see the header). */
const OWN = '/_h';
/** Every store route is registered under both. */
const STORE_PREFIXES = ['/:code', `${OWN}/:host`] as const;
/** Paths that are the same on every host and never rewritten. */
const HOST_WIDE = /^\/(?:healthz|assets\/)/;

/** What one page adds to its policy: the acquirer its form goes to (ОП-Д11). */
export interface PageCsp {
  formAction?: string;
}

/** The page's policy; a store's template may add its own sources (its fonts are `'self'` already). */
export function csp(apiBase: string, template?: StoreTemplate, page?: PageCsp): string {
  const extra = (list: string[] | undefined) => (list?.length ? ` ${list.join(' ')}` : '');
  const add = template?.csp;
  return [
    "default-src 'self'",
    `img-src 'self' data: ${apiBase} https:${extra(add?.img)}`,
    `style-src 'self' https://fonts.googleapis.com${extra(add?.style)}`,
    `font-src 'self' https://fonts.gstatic.com${extra(add?.font)}`,
    `script-src 'self'${extra(add?.script)}`,
    `connect-src 'self'${extra(add?.connect)}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    `form-action 'self'${extra(page?.formAction ? [page.formAction] : undefined)}`,
  ].join('; ');
}

function positiveInt(raw: unknown): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n < 1e9 ? n : null;
}

export interface BuildOptions {
  config: ShopConfig;
  api?: StorefrontApi;
  logger?: boolean;
  /** Test seam: the clock the sitemap cache reads. */
  now?: () => number;
  /** Test seam: which store draws with which template (default: `templates/index.ts`). */
  templates?: TemplateRegistry;
  /** Test seam: the folder the static files are read from. */
  publicDir?: string;
}

/** Which store a request is for, as the route says it: a code on the shared host, or a host of its own. */
type Asked = { code: string; host?: undefined } | { host: string; code?: undefined };

/** A store a request resolved to, with the path under the store's root (query included). */
interface Where {
  shop: Shop;
  /** `/evelin` on the shared host, '' on the store's own domain. */
  root: string;
  canonicalBase: string;
  /** The request's path under the store root, with its query: `/p/7?x=1`. */
  rest: string;
  /** Set on an own domain only. */
  host?: string;
}

/**
 * A list page's order and filters from its address — only for a template that
 * reads them (ПШ4-А); the base template's pages ask what they always asked.
 */
function listingOf(ctx: PageCtx, query: unknown): ListFilters | null {
  const catalog = ctx.template.catalog;
  return catalog ? readListFilters((query ?? {}) as Record<string, unknown>, catalog.defaultSort) : null;
}

/** The part of a catalogue request a list page's filters make (the category and words are the route's). */
function listingRequest(listing: ListFilters | null | undefined): CatalogRequest {
  if (!listing) return {};
  return {
    sort: listing.sort,
    ...(listing.size.length ? { size: listing.size } : {}),
    ...(listing.price_min !== undefined ? { price_min: listing.price_min } : {}),
    ...(listing.price_max !== undefined ? { price_max: listing.price_max } : {}),
    ...(listing.label ? { label: listing.label } : {}),
    ...(listing.sale ? { sale: true } : {}),
    ...(listing.available ? { available: true } : {}),
  };
}

/** The top folder a category sits under (itself at the top); undefined for one the store does not have. */
function topOf(shop: Shop, id: number): number | undefined {
  const byId = new Map(shop.categories.map((c) => [c.id, c]));
  let at = byId.get(id);
  const seen = new Set<number>();
  while (at && at.parent_id !== null && !seen.has(at.id)) {
    seen.add(at.id);
    const up = byId.get(at.parent_id);
    if (!up) break;
    at = up;
  }
  return at?.id;
}

/**
 * The extra categories a list page passes on: only the store's own (another
 * finds nothing), and on a category page only those from ANOTHER top folder —
 * the API takes any category within one folder, so «Сукні» with «Боді» beside
 * it would widen the page past its title, not narrow it — and one fewer than
 * the API takes, the page's own category being the first.
 */
function extraTags(shop: Shop, tags: number[], category?: number): number[] {
  const own = category === undefined ? undefined : topOf(shop, category);
  return tags
    .filter((t) => t !== category && topOf(shop, t) !== undefined && (own === undefined || topOf(shop, t) !== own))
    .slice(0, category === undefined ? MAX_VALUES : MAX_VALUES - 1);
}

export function buildServer(options: BuildOptions): FastifyInstance {
  const { config } = options;
  const api = options.api ?? new StorefrontApi(config.apiBase);
  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 8192,
    trustProxy: true,
    // A store's own domain is routed under `/_h/<host>` (see the header).
    rewriteUrl: (req) => {
      const url = req.url ?? '/';
      const asked = hostOf(req.headers.host);
      // A local name for a real domain (`SHOP_HOST_ALIASES`, development only).
      const host = config.hostAliases?.get(asked) ?? asked;
      if (HOST_WIDE.test(url)) return url;
      if (isSharedHost(config, host)) {
        // The internal prefix is not an address: asked by hand on the shared host, it is no store.
        return url === OWN || url.startsWith(`${OWN}/`) ? '/_' : url;
      }
      return `${OWN}/${host}${url.startsWith('/') ? url : `/${url}`}`;
    },
  });
  // ЕФ9: «Прибрати» on the broadcast cart is a plain form, so it works without
  // the script; since ЕФ10 the nick forms are too, so the fields are read
  // (strings only, the last of a repeated name).
  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string', bodyLimit: 16384 },
    (_request, body, done) => done(null, Object.fromEntries(new URLSearchParams(String(body))))
  );
  const assets = buildManifest(options.publicDir ?? PUBLIC_DIR);
  const registry = options.templates ?? REGISTRY;
  const sitemaps = new Map<string, { at: number; xml: string }>();
  const now = options.now ?? Date.now;
  /** The template a page was drawn with, for its CSP. */
  const drawnWith = new WeakMap<FastifyReply, StoreTemplate>();
  /** What one page adds to the policy itself. */
  const pageCsp = new WeakMap<FastifyReply, PageCsp>();
  /** Pages drawn as a previewed look, or for the owner's payment trial: never cached anywhere. */
  const previewing = new WeakSet<FastifyReply>();

  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (String(reply.getHeader('content-type') ?? '').startsWith('text/html')) {
      reply.header('Content-Security-Policy', csp(config.apiBase, drawnWith.get(reply), pageCsp.get(reply)));
    }
    return payload;
  });

  function send(reply: FastifyReply, page: Html, status = 200, cache = 'public, max-age=15') {
    return reply
      .code(status)
      .header('Cache-Control', previewing.has(reply) ? 'private, no-store' : cache)
      .type('text/html; charset=utf-8')
      .send(page.value);
  }

  /** The pages a store draws: its template's, the base for the rest. */
  function pagesOf(ctx: PageCtx): PageSet {
    return { ...BASE_PAGES, ...ctx.template.pages };
  }

  function askedOf(request: FastifyRequest): Asked {
    const params = request.params as { code?: string; host?: string };
    return params.host !== undefined ? { host: params.host } : { code: params.code ?? '' };
  }

  /** The request's path under `prefix` (the rewritten URL), query included. */
  function restOf(request: FastifyRequest, prefix: string): string {
    const rest = request.url.slice(prefix.length);
    return rest.startsWith('/') ? rest : `/${rest}`;
  }

  /** The shared address of a store's page. */
  const sharedBase = (code: string) => `${config.publicBase}/${code}`;

  /**
   * The store and its addresses, or null after answering itself: 404 for no
   * such store or domain, 503 when the API does not answer, and — when
   * `follow` is set, for a page — 302 to the store's primary domain when the
   * page was asked anywhere else. `payTest` is the owner's test link: the shop
   * is then read as the API shows it to that link, past the cache.
   */
  async function where(
    request: FastifyRequest,
    reply: FastifyReply,
    follow = true,
    asked: Asked = askedOf(request),
    payTest: string | null = null
  ): Promise<Where | null> {
    try {
      if (asked.host !== undefined) {
        const domain = await api.domain(asked.host);
        const shop = domain ? await api.shop(domain.code, payTest) : null;
        if (!domain || !shop) {
          await send(reply, bareNotFound(), 404, 'no-store');
          return null;
        }
        const rest = restOf(request, `${OWN}/${asked.host}`);
        if (follow && domain.primary_host && domain.primary_host !== asked.host) {
          await reply.redirect(`https://${domain.primary_host}${rest}`, 302);
          return null;
        }
        return {
          shop,
          root: '',
          canonicalBase: domain.primary_host ? `https://${domain.primary_host}` : sharedBase(shop.code),
          rest,
          host: asked.host,
        };
      }
      const shop = isStoreCode(asked.code) ? await api.shop(asked.code, payTest) : null;
      if (!shop) {
        await send(reply, bareNotFound(), 404, 'no-store');
        return null;
      }
      const rest = restOf(request, `/${asked.code}`);
      if (follow && shop.domain) {
        await reply.redirect(`https://${shop.domain}${rest}`, 302);
        return null;
      }
      return { shop, root: `/${shop.code}`, canonicalBase: shop.domain ? `https://${shop.domain}` : sharedBase(shop.code), rest };
    } catch (error) {
      app.log.warn({ error: error instanceof Error ? error.message : String(error) }, 'storefront: API unavailable');
      await send(reply, unavailablePage(), 503, 'no-store');
      return null;
    }
  }

  /** The page context of a resolved store, drawn with `template`. */
  function ctxOf(at: Where, template: StoreTemplate, look: string | null): PageCtx {
    return {
      now: now(),
      shop: at.shop,
      root: at.root,
      publicBase: config.publicBase,
      canonicalBase: at.canonicalBase,
      apiBase: config.apiBase,
      headingFont: themeFor(at.shop.code).headingFont,
      template,
      look,
      asset: (path) => assets.url(path),
      blocks: {},
    };
  }

  /**
   * What the template's `data` asked for, each block settled apart (track ПШ3):
   * one that fails is logged and left out, and the page draws without it.
   */
  async function readBlocks(ctx: PageCtx, blocks: Blocks | undefined): Promise<void> {
    if (!blocks) return;
    const names = Object.keys(blocks);
    const settled = await Promise.allSettled(names.map((name) => blocks[name]!));
    settled.forEach((result, i) => {
      if (result.status === 'fulfilled') ctx.blocks[names[i]!] = result.value;
      else app.log.warn({ block: names[i], error: String(result.reason) }, 'storefront: a template block failed');
    });
  }

  /**
   * The look a request previews (track ПШ): `?look=<id>` of this store sets a
   * day's cookie, `?look=off` drops it, else the cookie — honoured only for a
   * look this store has. Buyers who never opened such a link see the store.
   */
  function lookFor(request: FastifyRequest, reply: FastifyReply, code: string): string | null {
    const asked = (request.query as { look?: unknown }).look;
    const secure = config.publicBase.startsWith('https:') ? '; Secure' : '';
    if (asked === 'off') {
      reply.header('Set-Cookie', `${LOOK_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax; HttpOnly${secure}`);
      return null;
    }
    if (typeof asked === 'string' && lookOf(registry, code, asked)) {
      reply.header('Set-Cookie', `${LOOK_COOKIE}=${asked}; Path=/; Max-Age=86400; SameSite=Lax; HttpOnly${secure}`);
      return asked;
    }
    const kept = LOOK_COOKIE_RE.exec(String(request.headers.cookie ?? ''))?.[1];
    return kept && lookOf(registry, code, kept) ? kept : null;
  }

  /**
   * The state a preview is shown in: `?demo=<word>` sets a day's cookie,
   * `?demo=off` (and leaving the preview, `?look=off`) drops it, else the
   * cookie. Null outside a preview, whatever the address or the cookie says.
   */
  function demoFor(request: FastifyRequest, reply: FastifyReply, look: string | null): string | null {
    const query = request.query as { demo?: unknown; look?: unknown };
    const kept = DEMO_COOKIE_RE.exec(String(request.headers.cookie ?? ''))?.[1] ?? null;
    const secure = config.publicBase.startsWith('https:') ? '; Secure' : '';
    if (query.demo === 'off' || query.look === 'off') {
      if (kept) reply.header('Set-Cookie', `${DEMO_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax; HttpOnly${secure}`);
      return null;
    }
    if (!look) return null;
    if (typeof query.demo === 'string' && DEMO_RE.test(query.demo)) {
      reply.header('Set-Cookie', `${DEMO_COOKIE}=${query.demo}; Path=/; Max-Age=86400; SameSite=Lax; HttpOnly${secure}`);
      return query.demo;
    }
    return kept;
  }

  /** The owner's test link a request carries: in its address, else in the cookie. */
  function payTestOf(request: FastifyRequest): string | null {
    const asked = (request.query as { pay_test?: unknown } | undefined)?.pay_test;
    if (asked === 'off') return null;
    if (typeof asked === 'string' && PAY_TEST_RE.test(asked)) return asked;
    return PAY_TEST_COOKIE_RE.exec(String(request.headers.cookie ?? ''))?.[1] ?? null;
  }

  /**
   * What the test link means on this store's page, its cookie kept or dropped.
   * The strip goes by the API's word (`card.testing`), never by the link: once
   * the owner has put the real keys in, an old link must not say «гроші не
   * списуються».
   */
  function payTestFor(request: FastifyRequest, reply: FastifyReply, at: Where, token: string | null): PayTest | null {
    const asked = (request.query as { pay_test?: unknown } | undefined)?.pay_test;
    const attrs = `Path=${at.root || '/'}; SameSite=Lax; HttpOnly${config.publicBase.startsWith('https:') ? '; Secure' : ''}`;
    if (asked === 'off') reply.header('Set-Cookie', `${PAY_TEST_COOKIE}=; Max-Age=0; ${attrs}`);
    if (!token) return null;
    const state: PayTest = !at.shop.card ? 'stale' : at.shop.card.testing ? 'on' : 'real';
    if (state === 'on' && asked === token) reply.header('Set-Cookie', `${PAY_TEST_COOKIE}=${token}; Max-Age=86400; ${attrs}`);
    return state;
  }

  /**
   * A page: resolve the store (following its primary domain) and what it draws
   * with, read what its frame needs on every page (`data.frame`), then draw.
   */
  async function storeOf(request: FastifyRequest, reply: FastifyReply, asked?: Asked): Promise<PageCtx | null> {
    const token = payTestOf(request);
    const at = await where(request, reply, true, asked, token);
    if (!at) return null;
    const look = lookFor(request, reply, at.shop.code);
    const template = templateFor(registry, at.shop.code, look);
    drawnWith.set(reply, template);
    if (look) previewing.add(reply);
    const ctx = ctxOf(at, template, look);
    ctx.demo = demoFor(request, reply, look);
    ctx.payTest = payTestFor(request, reply, at, token);
    if (ctx.payTest || (request.query as { pay_test?: unknown } | undefined)?.pay_test) previewing.add(reply);
    await readBlocks(ctx, template.data?.frame?.(api, at.shop));
    return ctx;
  }

  /**
   * The store code a browser call is for, never redirected: the path's code on
   * the shared host (checked, not looked up — the API answers its own 404),
   * the domain's store on an own domain. Null after answering itself.
   */
  async function codeFor(request: FastifyRequest, reply: FastifyReply): Promise<string | null> {
    const asked = askedOf(request);
    if (asked.code !== undefined) {
      if (isStoreCode(asked.code)) return asked.code;
      await reply.code(404).send({ error: 'Магазин не знайдено' });
      return null;
    }
    try {
      const domain = await api.domain(asked.host);
      if (domain) return domain.code;
      await reply.code(404).send({ error: 'Магазин не знайдено' });
      return null;
    } catch {
      await reply.code(503).header('Cache-Control', 'no-store').send({ error: 'Магазин не відповів. Спробуйте ще раз.' });
      return null;
    }
  }

  /** A read that failed at the API: the store is there, the page is not right now. */
  async function failed(reply: FastifyReply, error: unknown) {
    app.log.warn({ error: error instanceof Error ? error.message : String(error) }, 'storefront: API read failed');
    return send(reply, unavailablePage(), 503, 'no-store');
  }

  // ── host-wide ──────────────────────────────────────────────────

  app.get('/healthz', async () => ({ ok: true }));

  app.get('/robots.txt', async (_request, reply) =>
    reply
      .header('Cache-Control', 'public, max-age=300')
      .type('text/plain; charset=utf-8')
      .send(robotsTxt(api.knownShops().map((code) => `${sharedBase(code)}/sitemap.xml`)))
  );

  // A store's own domain: one store, its pages at the root, its sitemap there.
  app.get(`${OWN}/:host/robots.txt`, async (request, reply) => {
    const at = await where(request, reply, false);
    if (!at) return;
    return reply
      .header('Cache-Control', 'public, max-age=300')
      .type('text/plain; charset=utf-8')
      .send(robotsTxt([`${at.canonicalBase}/sitemap.xml`], { ownDomain: true }));
  });

  app.get('/', async (_request, reply) => reply.redirect('https://the-live.shop/pos', 302));

  // Only what the manifest lists (`assets.ts`): fingerprinted names for a year,
  // the base files' plain names for an hour.
  app.get('/assets/*', async (request, reply) => {
    const found = assets.lookup((request.params as { '*': string })['*']);
    if (!found) return reply.code(404).type('text/plain').send('Not found');
    return reply
      .header('Cache-Control', found.immutable ? 'public, max-age=31536000, immutable' : 'public, max-age=3600')
      .type(found.asset.type)
      .send(found.asset.body);
  });

  app.get('/assets/theme/:file', async (request, reply) => {
    const file = (request.params as { file: string }).file;
    const code = file.endsWith('.css') ? file.slice(0, -4) : '';
    if (!CODE_RE.test(code)) return reply.code(404).send('Not found');
    return reply.header('Cache-Control', 'public, max-age=3600').type('text/css; charset=utf-8').send(themeCss(themeFor(code)));
  });

  // ── a store ────────────────────────────────────────────────────

  // The shared address without its slash (an own domain's root is always `/`).
  app.get('/:code', async (request, reply) => {
    const code = (request.params as { code: string }).code;
    if (!isStoreCode(code)) return send(reply, bareNotFound(), 404, 'no-store');
    return reply.redirect(`/${code}/`, 301);
  });

  for (const prefix of STORE_PREFIXES) {
    app.get(`${prefix}/`, async (request, reply) => {
      const ctx = await storeOf(request, reply);
      if (!ctx) return;
      const page = positiveInt((request.query as { page?: string }).page) ?? 1;
      try {
        const order = ctx.template.catalog ? { sort: ctx.template.catalog.defaultSort } : {};
        const found = await api.catalog(ctx.shop.code, { page, ...order });
        if (!found) return send(reply, pagesOf(ctx).missingPage(ctx, 'Сторінку не знайдено'), 404);
        // A home page's blocks (shelves, the broadcast) are its first page's: page 2 on reads none.
        if (page === 1) await readBlocks(ctx, ctx.template.data?.home?.(api, ctx.shop));
        return send(reply, pagesOf(ctx).homePage(ctx, found));
      } catch (error) {
        if (error instanceof ApiError && error.status === 400) return send(reply, pagesOf(ctx).missingPage(ctx, 'Сторінку не знайдено'), 404);
        return failed(reply, error);
      }
    });

    app.get(`${prefix}/c/:id`, async (request, reply) => {
      const ctx = await storeOf(request, reply);
      if (!ctx) return;
      const id = positiveInt((request.params as { id: string }).id);
      const category = ctx.shop.categories.find((c) => c.id === id);
      if (!category) return send(reply, pagesOf(ctx).missingPage(ctx, 'Категорію не знайдено'), 404);
      const page = positiveInt((request.query as { page?: string }).page) ?? 1;
      try {
        const listing = listingOf(ctx, request.query);
        if (listing) listing.tag = extraTags(ctx.shop, listing.tag, category.id);
        const found = await api.catalog(ctx.shop.code, {
          tag: listing?.tag.length ? [category.id, ...listing.tag] : category.id,
          page,
          ...listingRequest(listing),
        });
        if (!found) return send(reply, pagesOf(ctx).missingPage(ctx, 'Сторінку не знайдено'), 404);
        ctx.listing = listing && withApplied(listing, found.applied);
        return send(reply, pagesOf(ctx).categoryPage(ctx, category, found));
      } catch (error) {
        if (error instanceof ApiError && error.status === 400) return send(reply, pagesOf(ctx).missingPage(ctx, 'Сторінку не знайдено'), 404);
        return failed(reply, error);
      }
    });

    app.get(`${prefix}/search`, async (request, reply) => {
      const ctx = await storeOf(request, reply);
      if (!ctx) return;
      const query = request.query as { q?: string; page?: string };
      const q = typeof query.q === 'string' ? query.q.trim().slice(0, 100) : '';
      try {
        const listing = listingOf(ctx, request.query);
        if (listing) listing.tag = extraTags(ctx.shop, listing.tag);
        // Words, or — for a template that reads filters — a shelf's «Усі» (the owner's tick, the markdowns) or a size.
        const asks = q || listing?.label || listing?.sale || listing?.size.length;
        const found = asks
          ? await api.catalog(ctx.shop.code, {
              ...(q ? { q } : {}),
              page: positiveInt(query.page) ?? 1,
              tag: listing?.tag,
              ...listingRequest(listing),
            })
          : null;
        ctx.listing = listing && withApplied(listing, found?.applied);
        return send(reply, pagesOf(ctx).searchPage(ctx, q, found), 200, 'no-store');
      } catch (error) {
        if (error instanceof ApiError && error.status === 400) return send(reply, pagesOf(ctx).searchPage(ctx, q, null), 200, 'no-store');
        return failed(reply, error);
      }
    });

    app.get(`${prefix}/p/:id`, async (request, reply) => {
      const ctx = await storeOf(request, reply);
      if (!ctx) return;
      const id = positiveInt((request.params as { id: string }).id);
      if (!id) return send(reply, pagesOf(ctx).missingPage(ctx, 'Товар не знайдено'), 404);
      try {
        const product = await api.product(ctx.shop.code, id);
        if (!product) return send(reply, pagesOf(ctx).missingPage(ctx, 'Товар не знайдено'), 404);
        await readBlocks(ctx, ctx.template.data?.product?.(api, ctx.shop, product));
        return send(reply, pagesOf(ctx).productPage(ctx, product));
      } catch (error) {
        return failed(reply, error);
      }
    });

    app.get(`${prefix}/info`, async (request, reply) => {
      const ctx = await storeOf(request, reply);
      if (!ctx) return;
      return send(reply, pagesOf(ctx).infoPage(ctx), 200, 'public, max-age=60');
    });

    app.get(`${prefix}/offer`, async (request, reply) => {
      const ctx = await storeOf(request, reply);
      if (!ctx) return;
      if (!ctx.shop.offer) return send(reply, pagesOf(ctx).missingPage(ctx, 'Сторінку не знайдено'), 404);
      return send(reply, pagesOf(ctx).offerPage(ctx), 200, 'public, max-age=60');
    });

    for (const path of EXTRA_PATHS) {
      app.get(`${prefix}${path}`, async (request, reply) => {
        const ctx = await storeOf(request, reply);
        if (!ctx) return;
        const extra = ctx.template.extra?.[path];
        if (!extra || extra.on?.(ctx.shop) === false) return send(reply, pagesOf(ctx).missingPage(ctx, 'Сторінку не знайдено'), 404);
        await readBlocks(ctx, extra.data?.(api, ctx.shop));
        return send(reply, extra.page(ctx));
      });
    }

    app.get(`${prefix}/cart`, async (request, reply) => {
      const ctx = await storeOf(request, reply);
      if (!ctx) return;
      return send(reply, pagesOf(ctx).cartPage(ctx), 200, 'no-store');
    });

    app.get(`${prefix}/checkout`, async (request, reply) => {
      const ctx = await storeOf(request, reply);
      if (!ctx) return;
      return send(reply, pagesOf(ctx).checkoutPage(ctx), 200, 'no-store');
    });

    // ЕФ5, path (в): a broadcast buyer's personal cart, from the link the
    // seller sent. Personal, so never cached or indexed; a token we do not
    // know is the same «not found» as any other page.
    app.get(`${prefix}/l/:token`, async (request, reply) => {
      const ctx = await storeOf(request, reply);
      if (!ctx) return;
      const token = (request.params as { token: string }).token;
      try {
        const cart = await api.liveCart(ctx.shop.code, token);
        if (!cart) return send(reply, pagesOf(ctx).missingPage(ctx, 'Посилання не знайдено'), 404, 'no-store');
        // ЕФ10: back from «Зберегти нік» (a form, so no script is needed).
        const named = (request.query as { named?: string }).named === '1';
        return send(reply, pagesOf(ctx).liveCartPage(ctx, token, cart, named ? { handle: 'saved' } : undefined), 200, 'no-store');
      } catch (error) {
        return failed(reply, error);
      }
    });

    // ЕФ10, Е20: the buyer names their TikTok nick on the cart the shop made at
    // the till. Only remembered — the shop joins it to a broadcast buyer by
    // hand — so a mistyped nick is said on the same page, never a dead end.
    app.post(`${prefix}/l/:token/handle`, async (request, reply) => {
      const ctx = await storeOf(request, reply);
      if (!ctx) return;
      const token = (request.params as { token: string }).token;
      if (!LIVE_TOKEN_RE.test(token)) return send(reply, pagesOf(ctx).missingPage(ctx, 'Посилання не знайдено'), 404, 'no-store');
      const handle = String((request.body as { handle?: unknown } | undefined)?.handle ?? '').slice(0, 60);
      try {
        const answer = await api.raw(ctx.shop.code, `/live/${token}/handle`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ handle }),
        });
        if (answer.status === 404) return send(reply, pagesOf(ctx).missingPage(ctx, 'Посилання не знайдено'), 404, 'no-store');
        if (answer.status >= 500 || answer.status === 0) throw new Error(`handle answered ${answer.status}`);
        if (answer.status < 300) return reply.header('Cache-Control', 'no-store').redirect(`${ctx.root}/l/${token}?named=1`, 303);
        const cart = await api.liveCart(ctx.shop.code, token);
        if (!cart) return send(reply, pagesOf(ctx).missingPage(ctx, 'Посилання не знайдено'), 404, 'no-store');
        const said = (answer.body as { error?: unknown } | null)?.error;
        return send(
          reply,
          pagesOf(ctx).liveCartPage(ctx, token, cart, { handle: typeof said === 'string' ? said : 'Не вдалося зберегти нік — перевірте, як він написаний.', typed: handle }),
          400,
          'no-store'
        );
      } catch (error) {
        return failed(reply, error);
      }
    });

    // ЕФ9, Е6: «Прибрати» — the buyer takes one hold out of the cart (a form
    // button, so no script is needed); back to the cart, which shows it gone.
    app.post(`${prefix}/l/:token/remove/:claimId`, async (request, reply) => {
      const ctx = await storeOf(request, reply);
      if (!ctx) return;
      const { token, claimId } = request.params as { token: string; claimId: string };
      if (!LIVE_TOKEN_RE.test(token) || !/^[1-9][0-9]{0,17}$/.test(claimId)) {
        return send(reply, pagesOf(ctx).missingPage(ctx, 'Посилання не знайдено'), 404, 'no-store');
      }
      try {
        const answer = await api.raw(ctx.shop.code, `/live/${token}/claims/${claimId}/remove`, { method: 'POST' });
        if (answer.status === 404) return send(reply, pagesOf(ctx).missingPage(ctx, 'Посилання не знайдено'), 404, 'no-store');
        // A 409 (the hold already went) shows the cart as it is now, too.
        if (answer.status >= 500) throw new Error(`remove answered ${answer.status}`);
        return reply.header('Cache-Control', 'no-store').redirect(`${ctx.root}/l/${token}`, 303);
      } catch (error) {
        return failed(reply, error);
      }
    });

    // ЕФ6, path (а): «Мої резерви з ефіру», the link in the shop's TikTok
    // profile. A store without the broadcast module has no such page.
    app.get(`${prefix}/live`, async (request, reply) => {
      const ctx = await storeOf(request, reply);
      if (!ctx) return;
      try {
        const info = await api.liveVerifyInfo(ctx.shop.code);
        if (!info || !hasReservePage(info)) return send(reply, pagesOf(ctx).missingPage(ctx, 'Сторінку не знайдено'), 404, 'no-store');
        return send(reply, pagesOf(ctx).liveReservePage(ctx, info), 200, 'no-store');
      } catch (error) {
        return failed(reply, error);
      }
    });

    // ЕФ10, Е19: «Кошик за ніком» — a plain form. A cart that opens goes to
    // its day's key (`/l/<key>`); anything else is said on the same page with
    // what the buyer typed kept, so they only add the phone.
    app.post(`${prefix}/live/nick`, async (request, reply) => {
      const ctx = await storeOf(request, reply);
      if (!ctx) return;
      const body = (request.body ?? {}) as Record<string, unknown>;
      const nick = String(body.nick ?? '').slice(0, 60);
      const phone = String(body.phone ?? '').slice(0, 20);
      const website = String(body.website ?? '').slice(0, 200);
      try {
        const info = await api.liveVerifyInfo(ctx.shop.code);
        if (!info || !info.nick_cart) return send(reply, pagesOf(ctx).missingPage(ctx, 'Сторінку не знайдено'), 404, 'no-store');
        const answer = await api.raw(ctx.shop.code, '/live-cart-by-nick', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ nick, phone, website }),
        });
        if (answer.status >= 500 || answer.status === 0) throw new Error(`nick cart answered ${answer.status}`);
        const found = answer.status < 300 ? (answer.body as { token?: unknown; phone_needed?: unknown } | null) : null;
        if (found && typeof found.token === 'string' && LIVE_TOKEN_RE.test(found.token)) {
          return reply.header('Cache-Control', 'no-store').redirect(`${ctx.root}/l/${found.token}`, 303);
        }
        const said = (answer.body as { error?: unknown } | null)?.error;
        const message =
          found && found.phone_needed === true
            ? phone
              ? 'Цей кошик закріплено за іншим номером. Вкажіть номер, на який його оформлено, або напишіть продавцю.'
              : 'За цим кошиком уже є номер телефону. Вкажіть його — і кошик відкриється.'
            : typeof said === 'string'
              ? said
              : 'Кошика за цим ніком немає — напишіть нам.';
        // A nick with nothing held is no missing page: the page is there, the cart is not.
        const status = answer.status === 429 ? 429 : answer.status === 400 ? 400 : 200;
        return send(
          reply,
          pagesOf(ctx).liveReservePage(ctx, info, { nick, phone, message, phoneNeeded: found?.phone_needed === true }),
          status,
          'no-store'
        );
      } catch (error) {
        return failed(reply, error);
      }
    });

    app.get(`${prefix}/order/:uuid`, async (request, reply) => {
      const ctx = await storeOf(request, reply);
      if (!ctx) return;
      try {
        const order = await api.order(ctx.shop.code, (request.params as { uuid: string }).uuid, payTestOf(request));
        if (!order) return send(reply, pagesOf(ctx).missingPage(ctx, 'Замовлення не знайдено'), 404, 'no-store');
        const query = request.query as { paid?: unknown; n?: unknown };
        const visit: OrderVisit = {
          press: randomUUID(),
          returned: query.paid === '1',
          asked: Math.min(positiveInt(query.n) ?? 0, ASK_TIMES),
        };
        return send(reply, pagesOf(ctx).orderPage(ctx, order, visit), 200, 'no-store');
      } catch (error) {
        return failed(reply, error);
      }
    });

    // ОП5: «Перейти до оплати» — a plain form, so no script is needed. The API
    // opens (or finds) the payment and says where; this page leads there. A
    // refusal is said on the order's page, in the API's words, with a new key.
    app.post(`${prefix}/order/:uuid/pay`, { bodyLimit: 1024 }, async (request, reply) => {
      const ctx = await storeOf(request, reply);
      if (!ctx) return;
      const uuid = (request.params as { uuid: string }).uuid.toLowerCase();
      if (!UUID_RE.test(uuid)) return send(reply, pagesOf(ctx).missingPage(ctx, 'Замовлення не знайдено'), 404, 'no-store');
      const press = String((request.body as { client_uuid?: unknown } | undefined)?.client_uuid ?? '');
      const payTest = payTestOf(request);
      try {
        let status = 503;
        let refused = 'Оплата карткою зараз недоступна. Спробуйте за хвилину.';
        try {
          const answer = await api.pay(ctx.shop.code, uuid, press, payTest);
          if (answer.status === 404) return send(reply, pagesOf(ctx).missingPage(ctx, 'Замовлення не знайдено'), 404, 'no-store');
          if (answer.status >= 200 && answer.status < 300) {
            const go = paymentGo(answer.body);
            if (go) {
              if (go.kind === 'form') pageCsp.set(reply, { formAction: go.origin });
              return send(reply, pagesOf(ctx).payGoPage(ctx, uuid, go), 200, 'no-store');
            }
            app.log.error({ action: String((answer.body as { action?: unknown } | null)?.action ?? '').slice(0, 80) }, 'storefront: not an acquirer we know');
          } else {
            const said = (answer.body as { error?: unknown } | null)?.error;
            if (answer.status < 500 || typeof said === 'string') status = answer.status;
            if (typeof said === 'string') refused = said;
          }
        } catch (error) {
          app.log.warn({ error: error instanceof Error ? error.message : String(error) }, 'storefront: payment not opened');
        }
        const order = await api.order(ctx.shop.code, uuid, payTest);
        if (!order) return send(reply, pagesOf(ctx).missingPage(ctx, 'Замовлення не знайдено'), 404, 'no-store');
        // Already paid, and the like, is what the page itself says.
        const paid = order.card_payment?.state === 'paid';
        const visit: OrderVisit = { press: randomUUID(), returned: false, asked: 0, ...(paid ? {} : { refused }) };
        return send(reply, pagesOf(ctx).orderPage(ctx, order, visit), paid ? 200 : status, 'no-store');
      } catch (error) {
        return failed(reply, error);
      }
    });

    // The same address read (a reload, a press on the store's other address): back to the order.
    app.get(`${prefix}/order/:uuid/pay`, async (request, reply) => {
      const at = await where(request, reply, false);
      if (!at) return;
      const query = request.url.includes('?') ? request.url.slice(request.url.indexOf('?')) : '';
      const uuid = (request.params as { uuid: string }).uuid;
      return reply.header('Cache-Control', 'no-store').redirect(`${at.root}/order/${encodeURIComponent(uuid)}${query}`, 303);
    });

    app.get(`${prefix}/sitemap.xml`, async (request, reply) => {
      const asked = askedOf(request);
      if (asked.code !== undefined && !isStoreCode(asked.code)) return reply.code(404).type('text/plain').send('Not found');
      // The sitemap is the store's at its canonical address, wherever it is asked.
      const at = await where(request, reply, false);
      if (!at) return;
      try {
        const key = `${at.shop.code} ${at.canonicalBase}`;
        const cached = sitemaps.get(key);
        let xml: string;
        if (cached && now() - cached.at < SITEMAP_TTL_MS) xml = cached.xml;
        else {
          const { extra = {} } = templateFor(registry, at.shop.code);
          const own = EXTRA_PATHS.filter((path) => extra[path] && (extra[path].on?.(at.shop) ?? true));
          xml = await sitemapXml(api, at.shop, at.canonicalBase, own);
          sitemaps.set(key, { at: now(), xml });
        }
        return reply.header('Cache-Control', 'public, max-age=3600').type('application/xml; charset=utf-8').send(xml);
      } catch (error) {
        app.log.warn({ error: error instanceof Error ? error.message : String(error) }, 'storefront: sitemap failed');
        return reply.code(503).type('text/plain').send('Unavailable');
      }
    });

    // ── what the browser asks through us ─────────────────────────

    app.post(`${prefix}/api/orders`, async (request, reply) => {
      const code = await codeFor(request, reply);
      if (!code) return;
      return relay(reply, () => api.send(code, '/orders', request.body, payTestOf(request)));
    });

    app.post(`${prefix}/api/live/:token/orders`, async (request, reply) => {
      const code = await codeFor(request, reply);
      if (!code) return;
      const token = (request.params as { token: string }).token;
      if (!LIVE_TOKEN_RE.test(token)) return reply.code(404).send({ error: 'Посилання не знайдено' });
      return relay(reply, () => api.send(code, `/live/${token}/orders`, request.body, payTestOf(request)));
    });

    /** ЕФ6: a code for the broadcast chat, against the nick and phone the buyer typed. */
    app.post(`${prefix}/api/live-verify`, { bodyLimit: 2048 }, async (request, reply) => {
      const code = await codeFor(request, reply);
      if (!code) return;
      return relay(reply, () =>
        api.raw(code, '/live-verify', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(request.body ?? {}),
        })
      );
    });

    /** ЕФ6: has the code been written in the chat yet — and the cart's token once it has. */
    app.get(`${prefix}/api/live-verify/:secret`, async (request, reply) => {
      const code = await codeFor(request, reply);
      if (!code) return;
      const secret = (request.params as { secret: string }).secret;
      if (!LIVE_SECRET_RE.test(secret)) return reply.code(404).header('Cache-Control', 'no-store').send({ error: 'Код не знайдено' });
      return relay(reply, () => api.raw(code, `/live-verify/${secret}`));
    });

    /** The page was opened by a person (its script ran): the seller's «відкрито». */
    app.post(`${prefix}/api/live/:token/seen`, async (request, reply) => {
      const code = await codeFor(request, reply);
      if (!code) return;
      const token = (request.params as { token: string }).token;
      if (!LIVE_TOKEN_RE.test(token)) return reply.code(404).send({ error: 'Посилання не знайдено' });
      try {
        const answer = await api.raw(code, `/live/${token}/seen`, { method: 'POST' });
        return reply.code(answer.status >= 200 && answer.status < 300 ? 204 : answer.status || 502).header('Cache-Control', 'no-store').send();
      } catch {
        return reply.code(503).header('Cache-Control', 'no-store').send();
      }
    });

    app.get(`${prefix}/api/np/cities`, async (request, reply) => {
      const code = await codeFor(request, reply);
      if (!code) return;
      const q = String((request.query as { q?: string }).q ?? '').slice(0, 60);
      return relay(reply, () => api.raw(code, `/np/cities?${new URLSearchParams({ q })}`));
    });

    app.get(`${prefix}/api/np/warehouses`, async (request, reply) => {
      const code = await codeFor(request, reply);
      if (!code) return;
      const query = request.query as { city?: string; q?: string; kind?: string };
      const params = new URLSearchParams({ city: String(query.city ?? '').slice(0, 40) });
      if (query.q) params.set('q', String(query.q).slice(0, 60));
      if (query.kind) params.set('kind', String(query.kind).slice(0, 20));
      return relay(reply, () => api.raw(code, `/np/warehouses?${params}`));
    });

    /** The cart's products as they are now: price and «є / немає» per size, missing ones named. */
    app.get(`${prefix}/api/cart`, async (request, reply) => {
      const code = await codeFor(request, reply);
      if (!code) return;
      const ids = [
        ...new Set(
          String((request.query as { products?: string }).products ?? '')
            .split(',')
            .map(positiveInt)
            .filter((n): n is number => n != null)
        ),
      ].slice(0, CART_MAX_PRODUCTS);
      try {
        const found = await Promise.all(ids.map((id) => api.product(code, id)));
        const products = found.filter((p): p is ShopProduct => !!p);
        const missing = ids.filter((id) => !products.some((p) => p.id === id));
        return reply.header('Cache-Control', 'no-store').send({ products, missing });
      } catch {
        return reply.code(503).header('Cache-Control', 'no-store').send({ error: 'Магазин не відповів. Спробуйте ще раз.' });
      }
    });
  }

  // An address no route knows (track ПШ, ПШ1-А). Inside a store it is the
  // store's own «not found» page — never Fastify's JSON, which on an own domain
  // used to show the internal `/_h/<host>` prefix; a browser call under
  // `…/api/` and anything not a page read get a JSON 404; anywhere else, the
  // bare page that names nobody.
  app.setNotFoundHandler(async (request, reply) => {
    const segments = request.url.split('?')[0]!.split('/').filter(Boolean);
    let asked: Asked | null = null;
    let under = segments;
    if (segments[0] === OWN.slice(1) && segments[1]) {
      asked = { host: segments[1] };
      under = segments.slice(2);
    } else if (segments[0] && isStoreCode(segments[0])) {
      asked = { code: segments[0] };
      under = segments.slice(1);
    }
    const read = request.method === 'GET' || request.method === 'HEAD';
    if (!read || under[0] === 'api') return reply.code(404).header('Cache-Control', 'no-store').send({ error: 'Not found' });
    if (!asked) return send(reply, bareNotFound(), 404, 'no-store');
    const ctx = await storeOf(request, reply, asked);
    if (!ctx) return;
    return send(reply, pagesOf(ctx).missingPage(ctx, 'Сторінку не знайдено'), 404, 'no-store');
  });

  /** Pass an answer on as it came; a missing API is a 503 in words. */
  async function relay(reply: FastifyReply, work: () => Promise<{ status: number; body: unknown }>) {
    try {
      const answer = await work();
      return reply.code(answer.status || 502).header('Cache-Control', 'no-store').send(answer.body ?? {});
    } catch {
      return reply.code(503).header('Cache-Control', 'no-store').send({ error: 'Магазин не відповів. Спробуйте ще раз.' });
    }
  }

  return app;
}
