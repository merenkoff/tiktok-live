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
//
// The guest's mark (guest.ts): for a store that shares its guests with the
// people base (`guest_mark` in its description), on the shared address only, a
// person browsing a page gets the `ls_guest` cookie and, once in 30 days per
// store, goes quietly out through the transport site (302 to its hop page,
// back to the same page with `_hop` and `_w`, 302 to the clean address) — the
// API signs the trip and keeps the pair, this server only passes things along
// and holds no secret. Every browse page then tells the API it was opened (not
// waited for), and the order relay carries the mark. None of it is allowed to
// stand in front of a page: an API that does not answer in a second and a half
// or does not know the calls leaves the page exactly as it was.

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { ApiError, CODE_RE, isStoreCode, LIVE_SECRET_RE, LIVE_TOKEN_RE, StorefrontApi } from './api.js';
import { hostOf, isSharedHost, type ShopConfig } from './config.js';
import {
  campaignTag,
  guestCookieHeader,
  guestIdOf,
  hopCookieHeader,
  hopDue,
  hopOut,
  hopReturn,
  isPersonNavigation,
  newGuestId,
  userAgentOf,
  WEB_ID_RE,
  withoutHopParams,
  type GuestPage,
} from './guest.js';
import type { Html } from './html.js';
import {
  bareNotFound,
  cartPage,
  categoryPage,
  checkoutPage,
  homePage,
  infoPage,
  liveCartPage,
  liveReservePage,
  missingPage,
  orderPage,
  productPage,
  searchPage,
  unavailablePage,
  type PageCtx,
} from './pages.js';
import { robotsTxt, sitemapXml } from './seo.js';
import { themeCss, themeFor } from './theme.js';
import type { Shop, ShopProduct } from './types.js';

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const ASSETS: Record<string, string> = {
  'shop.css': 'text/css; charset=utf-8',
  'shop.js': 'text/javascript; charset=utf-8',
};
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

function csp(apiBase: string): string {
  return [
    "default-src 'self'",
    `img-src 'self' data: ${apiBase} https:`,
    "style-src 'self' https://fonts.googleapis.com",
    'font-src https://fonts.gstatic.com',
    "script-src 'self'",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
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
      const host = hostOf(req.headers.host);
      if (HOST_WIDE.test(url)) return url;
      if (isSharedHost(config, host)) {
        // The internal prefix is not an address: asked by hand on the shared host, it is no store.
        return url === OWN || url.startsWith(`${OWN}/`) ? '/_' : url;
      }
      return `${OWN}/${host}${url.startsWith('/') ? url : `/${url}`}`;
    },
  });
  const assetCache = new Map<string, Buffer>();
  const sitemaps = new Map<string, { at: number; xml: string }>();
  const now = options.now ?? Date.now;

  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    // A route may set its own (the trip out through the transport site sends no referrer).
    if (!reply.hasHeader('Referrer-Policy')) reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (String(reply.getHeader('content-type') ?? '').startsWith('text/html')) {
      reply.header('Content-Security-Policy', csp(config.apiBase));
    }
    return payload;
  });

  function send(reply: FastifyReply, page: Html, status = 200, cache = 'public, max-age=15') {
    return reply.code(status).header('Cache-Control', cache).type('text/html; charset=utf-8').send(page.value);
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
   * page was asked anywhere else.
   */
  async function where(request: FastifyRequest, reply: FastifyReply, follow = true): Promise<Where | null> {
    const asked = askedOf(request);
    try {
      if (asked.host !== undefined) {
        const domain = await api.domain(asked.host);
        const shop = domain ? await api.shop(domain.code) : null;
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
      const shop = isStoreCode(asked.code) ? await api.shop(asked.code) : null;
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

  /** The page context of a resolved store. */
  function ctxOf(at: Where): PageCtx {
    return {
      shop: at.shop,
      root: at.root,
      publicBase: config.publicBase,
      canonicalBase: at.canonicalBase,
      apiBase: config.apiBase,
      headingFont: themeFor(at.shop.code).headingFont,
    };
  }

  /** A page: resolve the store (following its primary domain), then draw. */
  async function storeOf(request: FastifyRequest, reply: FastifyReply): Promise<PageCtx | null> {
    const at = await where(request, reply);
    return at ? ctxOf(at) : null;
  }

  // ── the guest's mark (guest.ts) ────────────────────────────────

  /** The host buyers see the shared address on: the mark and its trip live there and nowhere else. */
  const publicHost = (() => {
    try {
      return new URL(config.publicBase).hostname.toLowerCase();
    } catch {
      return '';
    }
  })();
  /** `Secure` on the mark's cookies wherever the shared address is https — a developer's http one still works in a browser. */
  const secureCookies = config.publicBase.startsWith('https://');

  /**
   * Whether this request is a person's page of a store that puts the mark on
   * its guests: the store says so, it is the shared address (a store's own
   * domain keeps its guests unmarked), the host is the public one the cookie
   * and the way back belong to, and the request is a person's page, not a
   * crawler's, a preview's or a prefetch's.
   */
  function marked(request: FastifyRequest, at: Where): boolean {
    return (
      at.shop.guest_mark === true &&
      at.host === undefined &&
      hostOf(request.headers.host) === publicHost &&
      isPersonNavigation(request)
    );
  }

  /**
   * Run before a browse page is drawn. Answers with a 302 and returns true when
   * the page must not be sent: the trip out through the transport site, or the
   * clean address after the way back. Anything that goes wrong — the API does
   * not answer, does not know the calls, does not like the token — returns
   * false and the page is drawn as it always was.
   */
  async function guestGate(request: FastifyRequest, reply: FastifyReply, at: Where): Promise<boolean> {
    if (!marked(request, at)) return false;
    const code = at.shop.code;
    const guestId = guestIdOf(request.headers);
    const query = (request.query ?? {}) as Record<string, unknown>;

    if (query._hop !== undefined) {
      // Back from the transport site. The page opens as it is — and the browser
      // is never sent round again from here — unless the API says the token is
      // this browser's, fresh and its own: then the pair is kept and the browser
      // goes on to the clean address.
      const token = typeof query._hop === 'string' ? query._hop : '';
      const webId = typeof query._w === 'string' && WEB_ID_RE.test(query._w) ? query._w : '';
      if (guestId && token && webId && (await api.guestLink(code, guestId, token, webId))) {
        await reply
          .code(302)
          .header('Location', `${at.root}${withoutHopParams(at.rest)}`)
          .header('Cache-Control', 'private, no-store')
          .send();
        return true;
      }
      return false;
    }

    const nowS = Math.floor(now() / 1000);
    if (!hopDue(request.headers, nowS)) return false;
    const id = guestId ?? newGuestId();
    const trip = await api.guestHop(code, id, userAgentOf(request.headers));
    if (!trip) return false;
    // The mark is written only when absent and only here; the trip's own cookie
    // carries the time, so the next one is counted from it.
    const cookies = [hopCookieHeader(code, nowS, secureCookies)];
    if (!guestId) cookies.unshift(guestCookieHeader(id, secureCookies));
    await reply
      .code(302)
      .header('Set-Cookie', cookies)
      .header('Location', hopOut(trip.url, hopReturn(config.publicBase, at.root, at.rest, trip.token)))
      .header('Cache-Control', 'private, no-store')
      .header('Referrer-Policy', 'no-referrer')
      .send();
    return true;
  }

  /**
   * A browse page the guest opened, told to the API — not waited for, and only
   * for a browser that carries the mark. Called for a page that is drawn, so a
   * 404 is no open.
   */
  function noteOpen(request: FastifyRequest, at: Where, page: GuestPage, productId?: number): void {
    if (!marked(request, at)) return;
    const guestId = guestIdOf(request.headers);
    if (!guestId) return;
    const tag = campaignTag(request.query);
    void api.guestOpen(at.shop.code, {
      guest_id: guestId,
      page,
      ...(productId ? { product_id: productId } : {}),
      ...(tag ? { tag } : {}),
      ua: userAgentOf(request.headers),
    });
  }

  /** A browse page: the store, the guest's trip if one is due, then the page's context. Null after answering. */
  async function browseOf(request: FastifyRequest, reply: FastifyReply): Promise<{ at: Where; ctx: PageCtx } | null> {
    const at = await where(request, reply);
    if (!at) return null;
    if (await guestGate(request, reply, at)) return null;
    return { at, ctx: ctxOf(at) };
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

  app.get('/assets/:file', async (request, reply) => {
    const file = (request.params as { file: string }).file;
    const type = ASSETS[file];
    if (!type) return reply.code(404).send('Not found');
    let body = assetCache.get(file);
    if (!body) {
      body = await readFile(join(PUBLIC_DIR, file));
      assetCache.set(file, body);
    }
    return reply.header('Cache-Control', 'public, max-age=3600').type(type).send(body);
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
      const browse = await browseOf(request, reply);
      if (!browse) return;
      const { at, ctx } = browse;
      const page = positiveInt((request.query as { page?: string }).page) ?? 1;
      try {
        const found = await api.catalog(ctx.shop.code, { page });
        if (!found) return send(reply, missingPage(ctx, 'Сторінку не знайдено'), 404);
        noteOpen(request, at, 'home');
        return send(reply, homePage(ctx, found));
      } catch (error) {
        if (error instanceof ApiError && error.status === 400) return send(reply, missingPage(ctx, 'Сторінку не знайдено'), 404);
        return failed(reply, error);
      }
    });

    app.get(`${prefix}/c/:id`, async (request, reply) => {
      const browse = await browseOf(request, reply);
      if (!browse) return;
      const { at, ctx } = browse;
      const id = positiveInt((request.params as { id: string }).id);
      const category = ctx.shop.categories.find((c) => c.id === id);
      if (!category) return send(reply, missingPage(ctx, 'Категорію не знайдено'), 404);
      const page = positiveInt((request.query as { page?: string }).page) ?? 1;
      try {
        const found = await api.catalog(ctx.shop.code, { tag: category.id, page });
        if (!found) return send(reply, missingPage(ctx, 'Сторінку не знайдено'), 404);
        noteOpen(request, at, 'category');
        return send(reply, categoryPage(ctx, category, found));
      } catch (error) {
        if (error instanceof ApiError && error.status === 400) return send(reply, missingPage(ctx, 'Сторінку не знайдено'), 404);
        return failed(reply, error);
      }
    });

    app.get(`${prefix}/search`, async (request, reply) => {
      const browse = await browseOf(request, reply);
      if (!browse) return;
      const { at, ctx } = browse;
      const query = request.query as { q?: string; page?: string };
      const q = typeof query.q === 'string' ? query.q.trim().slice(0, 100) : '';
      try {
        const found = q ? await api.catalog(ctx.shop.code, { q, page: positiveInt(query.page) ?? 1 }) : null;
        noteOpen(request, at, 'search');
        return send(reply, searchPage(ctx, q, found), 200, 'no-store');
      } catch (error) {
        if (error instanceof ApiError && error.status === 400) {
          noteOpen(request, at, 'search');
          return send(reply, searchPage(ctx, q, null), 200, 'no-store');
        }
        return failed(reply, error);
      }
    });

    app.get(`${prefix}/p/:id`, async (request, reply) => {
      const browse = await browseOf(request, reply);
      if (!browse) return;
      const { at, ctx } = browse;
      const id = positiveInt((request.params as { id: string }).id);
      if (!id) return send(reply, missingPage(ctx, 'Товар не знайдено'), 404);
      try {
        const product = await api.product(ctx.shop.code, id);
        if (!product) return send(reply, missingPage(ctx, 'Товар не знайдено'), 404);
        noteOpen(request, at, 'product', product.id);
        return send(reply, productPage(ctx, product));
      } catch (error) {
        return failed(reply, error);
      }
    });

    app.get(`${prefix}/info`, async (request, reply) => {
      const browse = await browseOf(request, reply);
      if (!browse) return;
      noteOpen(request, browse.at, 'info');
      return send(reply, infoPage(browse.ctx), 200, 'public, max-age=60');
    });

    app.get(`${prefix}/cart`, async (request, reply) => {
      const ctx = await storeOf(request, reply);
      if (!ctx) return;
      return send(reply, cartPage(ctx), 200, 'no-store');
    });

    app.get(`${prefix}/checkout`, async (request, reply) => {
      const ctx = await storeOf(request, reply);
      if (!ctx) return;
      return send(reply, checkoutPage(ctx), 200, 'no-store');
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
        if (!cart) return send(reply, missingPage(ctx, 'Посилання не знайдено'), 404, 'no-store');
        return send(reply, liveCartPage(ctx, token, cart), 200, 'no-store');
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
        if (!info) return send(reply, missingPage(ctx, 'Сторінку не знайдено'), 404, 'no-store');
        return send(reply, liveReservePage(ctx, info), 200, 'no-store');
      } catch (error) {
        return failed(reply, error);
      }
    });

    app.get(`${prefix}/order/:uuid`, async (request, reply) => {
      const ctx = await storeOf(request, reply);
      if (!ctx) return;
      try {
        const order = await api.order(ctx.shop.code, (request.params as { uuid: string }).uuid);
        if (!order) return send(reply, missingPage(ctx, 'Замовлення не знайдено'), 404, 'no-store');
        return send(reply, orderPage(ctx, order), 200, 'no-store');
      } catch (error) {
        return failed(reply, error);
      }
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
          xml = await sitemapXml(api, at.shop, at.canonicalBase);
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
      // The guest's mark, when the browser has one: the API keeps it with the
      // order only for a store that shares its guests, and decides that itself.
      const guestId = guestIdOf(request.headers);
      return relay(reply, () =>
        api.raw(code, '/orders', {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(guestId ? { 'x-shop-guest': guestId } : {}) },
          body: JSON.stringify(request.body ?? {}),
        })
      );
    });

    app.post(`${prefix}/api/live/:token/orders`, async (request, reply) => {
      const code = await codeFor(request, reply);
      if (!code) return;
      const token = (request.params as { token: string }).token;
      if (!LIVE_TOKEN_RE.test(token)) return reply.code(404).send({ error: 'Посилання не знайдено' });
      return relay(reply, () =>
        api.raw(code, `/live/${token}/orders`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(request.body ?? {}),
        })
      );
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
