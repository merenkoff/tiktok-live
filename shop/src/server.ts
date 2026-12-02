// The storefront server (track ІМ, phase ІМ4): one service for every store,
// a store found by the first segment of the path — `shop.the-live.shop/<code>`
// (Д14). A store's own domain is ІМ6; `PageCtx.root` is what will change then.
//
// The buyer's browser talks only to this server. `/<code>/api/*` passes the
// few calls the cart and the checkout make (the order, Nova Poshta's address
// book, the cart's fresh prices) on to the POS API, so the browser needs no
// CORS and never learns where the API lives.

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { ApiError, CODE_RE, isStoreCode, StorefrontApi } from './api.js';
import type { ShopConfig } from './config.js';
import type { Html } from './html.js';
import {
  bareNotFound,
  cartPage,
  categoryPage,
  checkoutPage,
  homePage,
  infoPage,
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

export function buildServer(options: BuildOptions): FastifyInstance {
  const { config } = options;
  const api = options.api ?? new StorefrontApi(config.apiBase);
  const app = Fastify({ logger: options.logger ?? false, bodyLimit: 8192, trustProxy: true });
  const assetCache = new Map<string, Buffer>();
  const sitemaps = new Map<string, { at: number; xml: string }>();
  const now = options.now ?? Date.now;

  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (String(reply.getHeader('content-type') ?? '').startsWith('text/html')) {
      reply.header('Content-Security-Policy', csp(config.apiBase));
    }
    return payload;
  });

  function send(reply: FastifyReply, page: Html, status = 200, cache = 'public, max-age=15') {
    return reply.code(status).header('Cache-Control', cache).type('text/html; charset=utf-8').send(page.value);
  }

  /** The store and the page context, or null after answering 404/503 itself. */
  async function storeOf(code: string, reply: FastifyReply): Promise<PageCtx | null> {
    let shop: Shop | null;
    try {
      shop = isStoreCode(code) ? await api.shop(code) : null;
    } catch (error) {
      app.log.warn({ code, error: error instanceof Error ? error.message : String(error) }, 'storefront: API unavailable');
      await send(reply, unavailablePage(), 503, 'no-store');
      return null;
    }
    if (!shop) {
      await send(reply, bareNotFound(), 404, 'no-store');
      return null;
    }
    return {
      shop,
      root: `/${shop.code}`,
      publicBase: config.publicBase,
      apiBase: config.apiBase,
      headingFont: themeFor(shop.code).headingFont,
    };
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
      .send(robotsTxt(api.knownShops().map((code) => `${config.publicBase}/${code}/sitemap.xml`)))
  );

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

  app.get('/:code', async (request, reply) => {
    const code = (request.params as { code: string }).code;
    if (!isStoreCode(code)) return send(reply, bareNotFound(), 404, 'no-store');
    return reply.redirect(`/${code}/`, 301);
  });

  app.get('/:code/', async (request, reply) => {
    const ctx = await storeOf((request.params as { code: string }).code, reply);
    if (!ctx) return;
    const page = positiveInt((request.query as { page?: string }).page) ?? 1;
    try {
      const found = await api.catalog(ctx.shop.code, { page });
      if (!found) return send(reply, missingPage(ctx, 'Сторінку не знайдено'), 404);
      return send(reply, homePage(ctx, found));
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) return send(reply, missingPage(ctx, 'Сторінку не знайдено'), 404);
      return failed(reply, error);
    }
  });

  app.get('/:code/c/:id', async (request, reply) => {
    const params = request.params as { code: string; id: string };
    const ctx = await storeOf(params.code, reply);
    if (!ctx) return;
    const id = positiveInt(params.id);
    const category = ctx.shop.categories.find((c) => c.id === id);
    if (!category) return send(reply, missingPage(ctx, 'Категорію не знайдено'), 404);
    const page = positiveInt((request.query as { page?: string }).page) ?? 1;
    try {
      const found = await api.catalog(ctx.shop.code, { tag: category.id, page });
      if (!found) return send(reply, missingPage(ctx, 'Сторінку не знайдено'), 404);
      return send(reply, categoryPage(ctx, category, found));
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) return send(reply, missingPage(ctx, 'Сторінку не знайдено'), 404);
      return failed(reply, error);
    }
  });

  app.get('/:code/search', async (request, reply) => {
    const ctx = await storeOf((request.params as { code: string }).code, reply);
    if (!ctx) return;
    const query = request.query as { q?: string; page?: string };
    const q = typeof query.q === 'string' ? query.q.trim().slice(0, 100) : '';
    try {
      const found = q ? await api.catalog(ctx.shop.code, { q, page: positiveInt(query.page) ?? 1 }) : null;
      return send(reply, searchPage(ctx, q, found), 200, 'no-store');
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) return send(reply, searchPage(ctx, q, null), 200, 'no-store');
      return failed(reply, error);
    }
  });

  app.get('/:code/p/:id', async (request, reply) => {
    const params = request.params as { code: string; id: string };
    const ctx = await storeOf(params.code, reply);
    if (!ctx) return;
    const id = positiveInt(params.id);
    if (!id) return send(reply, missingPage(ctx, 'Товар не знайдено'), 404);
    try {
      const product = await api.product(ctx.shop.code, id);
      if (!product) return send(reply, missingPage(ctx, 'Товар не знайдено'), 404);
      return send(reply, productPage(ctx, product));
    } catch (error) {
      return failed(reply, error);
    }
  });

  app.get('/:code/info', async (request, reply) => {
    const ctx = await storeOf((request.params as { code: string }).code, reply);
    if (!ctx) return;
    return send(reply, infoPage(ctx), 200, 'public, max-age=60');
  });

  app.get('/:code/cart', async (request, reply) => {
    const ctx = await storeOf((request.params as { code: string }).code, reply);
    if (!ctx) return;
    return send(reply, cartPage(ctx), 200, 'no-store');
  });

  app.get('/:code/checkout', async (request, reply) => {
    const ctx = await storeOf((request.params as { code: string }).code, reply);
    if (!ctx) return;
    return send(reply, checkoutPage(ctx), 200, 'no-store');
  });

  app.get('/:code/order/:uuid', async (request, reply) => {
    const params = request.params as { code: string; uuid: string };
    const ctx = await storeOf(params.code, reply);
    if (!ctx) return;
    try {
      const order = await api.order(ctx.shop.code, params.uuid);
      if (!order) return send(reply, missingPage(ctx, 'Замовлення не знайдено'), 404, 'no-store');
      return send(reply, orderPage(ctx, order), 200, 'no-store');
    } catch (error) {
      return failed(reply, error);
    }
  });

  app.get('/:code/sitemap.xml', async (request, reply) => {
    const code = (request.params as { code: string }).code;
    let shop: Shop | null;
    try {
      shop = isStoreCode(code) ? await api.shop(code) : null;
      if (!shop) return reply.code(404).type('text/plain').send('Not found');
      const cached = sitemaps.get(shop.code);
      let xml: string;
      if (cached && now() - cached.at < SITEMAP_TTL_MS) xml = cached.xml;
      else {
        xml = await sitemapXml(api, shop, `${config.publicBase}/${shop.code}`);
        sitemaps.set(shop.code, { at: now(), xml });
      }
      return reply.header('Cache-Control', 'public, max-age=3600').type('application/xml; charset=utf-8').send(xml);
    } catch (error) {
      app.log.warn({ error: error instanceof Error ? error.message : String(error) }, 'storefront: sitemap failed');
      return reply.code(503).type('text/plain').send('Unavailable');
    }
  });

  // ── what the browser asks through us ───────────────────────────

  /** Pass an answer on as it came; a missing API is a 503 in words. */
  async function relay(reply: FastifyReply, work: () => Promise<{ status: number; body: unknown }>) {
    try {
      const answer = await work();
      return reply.code(answer.status || 502).header('Cache-Control', 'no-store').send(answer.body ?? {});
    } catch {
      return reply.code(503).header('Cache-Control', 'no-store').send({ error: 'Магазин не відповів. Спробуйте ще раз.' });
    }
  }

  app.post('/:code/api/orders', async (request, reply) => {
    const code = (request.params as { code: string }).code;
    if (!isStoreCode(code)) return reply.code(404).send({ error: 'Магазин не знайдено' });
    return relay(reply, () =>
      api.raw(code, '/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request.body ?? {}),
      })
    );
  });

  app.get('/:code/api/np/cities', async (request, reply) => {
    const code = (request.params as { code: string }).code;
    if (!isStoreCode(code)) return reply.code(404).send({ error: 'Магазин не знайдено' });
    const q = String((request.query as { q?: string }).q ?? '').slice(0, 60);
    return relay(reply, () => api.raw(code, `/np/cities?${new URLSearchParams({ q })}`));
  });

  app.get('/:code/api/np/warehouses', async (request, reply) => {
    const code = (request.params as { code: string }).code;
    if (!isStoreCode(code)) return reply.code(404).send({ error: 'Магазин не знайдено' });
    const query = request.query as { city?: string; q?: string; kind?: string };
    const params = new URLSearchParams({ city: String(query.city ?? '').slice(0, 40) });
    if (query.q) params.set('q', String(query.q).slice(0, 60));
    if (query.kind) params.set('kind', String(query.kind).slice(0, 20));
    return relay(reply, () => api.raw(code, `/np/warehouses?${params}`));
  });

  /** The cart's products as they are now: price and «є / немає» per size, missing ones named. */
  app.get('/:code/api/cart', async (request, reply) => {
    const code = (request.params as { code: string }).code;
    if (!isStoreCode(code)) return reply.code(404).send({ error: 'Магазин не знайдено' });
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

  return app;
}
