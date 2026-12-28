// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/routes/online-store.routes.ts — the online store (track ІМ, phase ІМ2).
//
// A core group, like `registerDeliveryRoutes`: the `online-store` module comes
// through `module_remotes`, so the gate is the store's key there, checked per
// request.
//
//   /public/shop/:key/…   — the buyer's browser, no login. Every way of being
//                           wrong (no store, no module, switched off) is the
//                           same 404.
//   /online-store/settings — the owner's switch and words.
//   /online-orders…        — the orders, for the owner and the till (Д9),
//                           with the reserve shown and lifted by hand (Д16),
//                           and the Nova Poshta waybill made from the card
//                           (ІМ3-Б: `…/:id/waybill`, its sticker and delete).

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ensurePosAuth, ensurePosOwner } from '../core/auth.js';
import { logger } from '../../logger.js';
import {
  findShopStore,
  getOnlineStoreSettings,
  onlineStoreConnected,
  OnlineStoreInputError,
  updateOnlineStoreSettings,
  type ShopStore,
} from '../online-store/settings.service.js';
import { getShopProduct, listShopCatalog, shopInfo, ShopQueryError } from '../online-store/storefront.service.js';
import {
  ContentConflict,
  ContentInputError,
  getStorefrontContent,
  updateStorefrontContent,
} from '../online-store/storefront-content.js';
import { takeDirectorySlot } from '../online-store/np-limit.js';
import { findShopByHost } from '../store-domains.service.js';
import {
  cancelOnlineOrder,
  createOnlineOrder,
  getBuyerOrder,
  getOnlineOrder,
  listOnlineOrders,
  listReservedByVariant,
  OnlineOrderError,
  markAttentionSeen,
  releaseReserve,
  restoreReserve,
  updateOnlineOrder,
} from '../online-store/orders.service.js';
import { createLiveOrder, markLiveCartSeen, readLiveCart, removeLiveCartClaim } from '../live-link.service.js';
import { liveVerifyInfo, readLiveVerification, startLiveVerification } from '../live-verify.service.js';
import { cartByNick, claimCartHandle } from '../live-till-cart.service.js';
import { createOrderWaybill, deleteOrderWaybill, orderWaybillLabel } from '../online-store/waybill.service.js';
import { novaPoshtaForStore } from '../delivery/settings.service.js';
import { directoryQuery, findWarehouses, searchCities } from '../delivery/directory.js';
import type { NovaPoshtaWarehouse } from '../../novaposhta.js';
import { onlinePayConnected } from '../acquiring/settings.service.js';
import { PaymentInputError, PaymentNotFound, startPayment } from '../acquiring/payments.service.js';
import { AcquiringError } from '../acquiring/errors.js';

const NOT_FOUND = { error: 'Магазин не знайдено' };
const REF_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS = new Set<NovaPoshtaWarehouse['kind']>(['branch', 'postomat', 'store']);

function sendOrderError(reply: FastifyReply, error: unknown) {
  if (error instanceof OnlineOrderError) {
    return reply.code(error.status).send({
      error: error.message,
      ...(error.code ? { code: error.code } : {}),
      ...(error.details ?? {}),
    });
  }
  throw error;
}

/** The header the storefront relays the owner's test link in (ОП-Д18). */
export const PAY_TEST_HEADER = 'x-shop-pay-test';

async function shopOf(request: FastifyRequest, reply: FastifyReply): Promise<ShopStore | null> {
  reply.header('Cache-Control', 'no-store');
  // The storefront relays the owner's test link (`?pay_test=` on the site) as
  // this header: card payment on LiqPay's test keys is offered to it alone.
  const store = await findShopStore((request.params as { key?: string }).key, {
    payTest: request.headers[PAY_TEST_HEADER],
  });
  if (!store) {
    await reply.code(404).send(NOT_FOUND);
    return null;
  }
  return store;
}

function idOf(request: FastifyRequest): number {
  return Number((request.params as { id?: string }).id);
}

export function registerOnlineStoreRoutes(fastify: FastifyInstance): void {
  // ── the buyer ────────────────────────────────────────────────────

  fastify.get('/public/shop/:key', async (request, reply) => {
    const store = await shopOf(request, reply);
    if (!store) return;
    return shopInfo(store);
  });

  // The storefront service asks whose a host is (ІМ6): a store's own domain,
  // answered only while that store's storefront is on — else the same 404.
  fastify.get('/public/shop-domain/:host', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const found = await findShopByHost((request.params as { host?: string }).host);
    if (!found) return reply.code(404).send(NOT_FOUND);
    return found;
  });

  fastify.get('/public/shop/:key/catalog', async (request, reply) => {
    const store = await shopOf(request, reply);
    if (!store) return;
    try {
      return await listShopCatalog(store, (request.query ?? {}) as Record<string, unknown>);
    } catch (error) {
      if (error instanceof ShopQueryError) return reply.code(400).send({ error: error.message });
      throw error;
    }
  });

  fastify.get('/public/shop/:key/products/:id', async (request, reply) => {
    const store = await shopOf(request, reply);
    if (!store) return;
    const product = await getShopProduct(store, idOf(request));
    if (!product) return reply.code(404).send({ error: 'Товар не знайдено' });
    return product;
  });

  fastify.post('/public/shop/:key/orders', { bodyLimit: 8192 }, async (request, reply) => {
    const store = await shopOf(request, reply);
    if (!store) return;
    const body = (request.body ?? {}) as Record<string, unknown>;
    // A field a person never sees: a bot that fills it is told «thank you»
    // and nothing is written or reserved.
    if (typeof body.website === 'string' && body.website.trim() !== '') {
      logger.warn('Online order honeypot filled', { storeId: store.id });
      return reply.code(201).send({ received: true });
    }
    try {
      const { order, created } = await createOnlineOrder(store, body);
      return reply.code(created ? 201 : 200).send(order);
    } catch (error) {
      return sendOrderError(reply, error);
    }
  });

  // ЕФ5, path (в): a broadcast buyer's personal cart. An unknown token is the
  // store's own 404, so a guess learns nothing about which tokens exist.
  const NO_CART = { error: 'Посилання не знайдено' };
  const tokenOf = (request: FastifyRequest) => (request.params as { token?: string }).token;

  fastify.get('/public/shop/:key/live/:token', async (request, reply) => {
    const store = await shopOf(request, reply);
    if (!store) return;
    const cart = await readLiveCart(store, tokenOf(request));
    if (!cart) return reply.code(404).send(NO_CART);
    return cart;
  });

  fastify.post('/public/shop/:key/live/:token/seen', { bodyLimit: 1024 }, async (request, reply) => {
    const store = await shopOf(request, reply);
    if (!store) return;
    if (!(await markLiveCartSeen(store, tokenOf(request)))) return reply.code(404).send(NO_CART);
    return reply.code(204).send();
  });

  // ЕФ9, Е6: «Прибрати» — the buyer takes one hold out of the cart; the goods
  // go to the queue. Answers the cart as it is now.
  fastify.post('/public/shop/:key/live/:token/claims/:claimId/remove', { bodyLimit: 1024 }, async (request, reply) => {
    const store = await shopOf(request, reply);
    if (!store) return;
    try {
      const cart = await removeLiveCartClaim(store, tokenOf(request), (request.params as { claimId?: string }).claimId);
      if (!cart) return reply.code(404).send(NO_CART);
      return cart;
    } catch (error) {
      return sendOrderError(reply, error);
    }
  });

  fastify.post('/public/shop/:key/live/:token/orders', { bodyLimit: 8192 }, async (request, reply) => {
    const store = await shopOf(request, reply);
    if (!store) return;
    const body = (request.body ?? {}) as Record<string, unknown>;
    if (typeof body.website === 'string' && body.website.trim() !== '') {
      logger.warn('Live cart order honeypot filled', { storeId: store.id });
      return reply.code(201).send({ received: true });
    }
    try {
      const placed = await createLiveOrder(store, tokenOf(request), body);
      if (!placed) return reply.code(404).send(NO_CART);
      return reply.code(placed.created ? 201 : 200).send(placed.order);
    } catch (error) {
      return sendOrderError(reply, error);
    }
  });

  // ЕФ10, Е20: the buyer names their TikTok nick on the cart — remembered for
  // the shop to join, never trusted by itself.
  fastify.post('/public/shop/:key/live/:token/handle', { bodyLimit: 1024 }, async (request, reply) => {
    const store = await shopOf(request, reply);
    if (!store) return;
    try {
      const done = await claimCartHandle(store, tokenOf(request), (request.body as { handle?: unknown } | undefined)?.handle);
      if (!done) return reply.code(404).send(NO_CART);
      return done;
    } catch (error) {
      return sendOrderError(reply, error);
    }
  });

  const NO_CART_BY_NICK = { error: 'Кошика за цим ніком немає — напишіть нам.', code: 'no_cart' };
  // ЕФ10, Е19: «Кошик за ніком» — a store that has not switched it on has no
  // such way in: the same 404 as a nick with nothing held.
  fastify.post('/public/shop/:key/live-cart-by-nick', { bodyLimit: 2048 }, async (request, reply) => {
    const store = await shopOf(request, reply);
    if (!store) return;
    const body = (request.body ?? {}) as Record<string, unknown>;
    if (typeof body.website === 'string' && body.website.trim() !== '') {
      logger.warn('Nick cart honeypot filled', { storeId: store.id });
      return reply.code(404).send(NO_CART_BY_NICK);
    }
    try {
      const found = await cartByNick(store, body);
      if (!found) return reply.code(404).send(NO_CART_BY_NICK);
      return found;
    } catch (error) {
      return sendOrderError(reply, error);
    }
  });
  // ЕФ6, path (а): «Мої резерви з ефіру». A store that does not broadcast has
  // no such page — the same 404; the attempt is read by its secret only.
  const NO_PAGE = { error: 'Сторінку не знайдено' };

  fastify.get('/public/shop/:key/live-verify', async (request, reply) => {
    const store = await shopOf(request, reply);
    if (!store) return;
    const info = await liveVerifyInfo(store);
    if (!info) return reply.code(404).send(NO_PAGE);
    return info;
  });

  fastify.post('/public/shop/:key/live-verify', { bodyLimit: 2048 }, async (request, reply) => {
    const store = await shopOf(request, reply);
    if (!store) return;
    const body = (request.body ?? {}) as Record<string, unknown>;
    if (typeof body.website === 'string' && body.website.trim() !== '') {
      logger.warn('Live verification honeypot filled', { storeId: store.id });
      return reply.code(404).send(NO_PAGE);
    }
    try {
      const started = await startLiveVerification(store, body);
      if (!started) return reply.code(404).send(NO_PAGE);
      return reply.code(201).send(started);
    } catch (error) {
      return sendOrderError(reply, error);
    }
  });

  fastify.get('/public/shop/:key/live-verify/:secret', async (request, reply) => {
    const store = await shopOf(request, reply);
    if (!store) return;
    const state = await readLiveVerification(store, (request.params as { secret?: string }).secret);
    if (!state) return reply.code(404).send(NO_PAGE);
    return state;
  });

  // Track ОП (ОП2-Б): «Оплатити» on the order's page — the form the payment
  // page POSTs to LiqPay. 404 unless the store runs card payment at all.
  fastify.post('/public/shop/:key/orders/:uuid/pay', { bodyLimit: 1024 }, async (request, reply) => {
    const store = await shopOf(request, reply);
    if (!store) return;
    if (!(await onlinePayConnected(store.id))) return reply.code(404).send(NOT_FOUND);
    try {
      return await startPayment(store, (request.params as { uuid?: string }).uuid, (request.body ?? {}) as Record<string, unknown>);
    } catch (error) {
      if (error instanceof PaymentNotFound) return reply.code(404).send({ error: 'Замовлення не знайдено' });
      if (error instanceof PaymentInputError) return reply.code(400).send({ error: error.message });
      if (error instanceof AcquiringError) {
        logger.warn('Online pay: the checkout form could not be made', { storeId: store.id, kind: error.kind });
        return reply.code(503).send({ error: 'Оплата карткою зараз недоступна. Спробуйте за хвилину.', code: 'card_unavailable' });
      }
      return sendOrderError(reply, error);
    }
  });

  fastify.get('/public/shop/:key/orders/:uuid', async (request, reply) => {
    const store = await shopOf(request, reply);
    if (!store) return;
    const order = await getBuyerOrder(store, (request.params as { uuid?: string }).uuid);
    if (!order) return reply.code(404).send({ error: 'Замовлення не знайдено' });
    return order;
  });

  // Nova Poshta's address book, through the store's own key (ДС1) and the
  // shared cache — the key never reaches a browser. Limited per store (Д25).
  function directorySlot(storeId: number, reply: FastifyReply): boolean {
    const wait = takeDirectorySlot(storeId);
    if (wait === null) return true;
    void reply
      .code(429)
      .header('Retry-After', String(wait))
      .send({ error: 'Забагато запитів до довідника Нової Пошти. Спробуйте за хвилину.', code: 'np_limit' });
    return false;
  }

  fastify.get('/public/shop/:key/np/cities', async (request, reply) => {
    const store = await shopOf(request, reply);
    if (!store) return;
    if (!directorySlot(store.id, reply)) return;
    const query = directoryQuery((request.query as { q?: unknown }).q);
    if (query.length < 2) return { cities: [] };
    const np = await novaPoshtaForStore(store.id);
    if (!np) return reply.code(503).send({ error: 'Доставка Новою Поштою тимчасово недоступна' });
    try {
      return { cities: await searchCities(np, query) };
    } catch (error) {
      logger.warn('Online store: Nova Poshta cities failed', { storeId: store.id, error });
      return reply.code(502).send({ error: 'Нова Пошта не відповіла. Спробуйте ще раз.' });
    }
  });

  fastify.get('/public/shop/:key/np/warehouses', async (request, reply) => {
    const store = await shopOf(request, reply);
    if (!store) return;
    if (!directorySlot(store.id, reply)) return;
    const q = request.query as { city?: unknown; q?: unknown; kind?: unknown };
    const city = typeof q.city === 'string' ? q.city.trim() : '';
    if (!REF_RE.test(city)) return reply.code(400).send({ error: 'Спершу оберіть місто зі списку.' });
    const kind =
      typeof q.kind === 'string' && KINDS.has(q.kind as NovaPoshtaWarehouse['kind'])
        ? (q.kind as NovaPoshtaWarehouse['kind'])
        : undefined;
    const np = await novaPoshtaForStore(store.id);
    if (!np) return reply.code(503).send({ error: 'Доставка Новою Поштою тимчасово недоступна' });
    try {
      return { warehouses: await findWarehouses(np, city, directoryQuery(q.q), kind) };
    } catch (error) {
      logger.warn('Online store: Nova Poshta warehouses failed', { storeId: store.id, error });
      return reply.code(502).send({ error: 'Нова Пошта не відповіла. Спробуйте ще раз.' });
    }
  });

  // ── the shop ─────────────────────────────────────────────────────

  async function gate(storeId: number, reply: FastifyReply): Promise<boolean> {
    if (await onlineStoreConnected(storeId)) return true;
    await reply.code(404).send({ error: 'Not found' });
    return false;
  }

  fastify.get('/online-store/settings', async (request, reply) => {
    const auth = await ensurePosOwner(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    return { ...await getOnlineStoreSettings(auth.storeId), storefront_supported: true };
  });

  // The offer alone may be 20 000 Cyrillic letters — two bytes each.
  fastify.patch('/online-store/settings', { bodyLimit: 64 * 1024 }, async (request, reply) => {
    const auth = await ensurePosOwner(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    try {
      const settings = await updateOnlineStoreSettings(auth.storeId, (request.body ?? {}) as Record<string, unknown>);
      return { ...settings, storefront_supported: true };
    } catch (error) {
      if (error instanceof OnlineStoreInputError) return reply.code(400).send({ error: error.message });
      throw error;
    }
  });

  fastify.get('/online-store/storefront', async (request, reply) => {
    const auth = await ensurePosOwner(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    return getStorefrontContent(auth.storeId);
  });

  fastify.patch('/online-store/storefront', { bodyLimit: 32 * 1024 }, async (request, reply) => {
    const auth = await ensurePosOwner(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    try {
      return await updateStorefrontContent(auth.storeId, request.body);
    } catch (error) {
      if (error instanceof ContentInputError) {
        return reply.code(400).send({ error: error.message, field: error.field });
      }
      if (error instanceof ContentConflict) {
        return reply.code(409).send({ code: 'storefront_changed', error: error.message, current: error.current });
      }
      throw error;
    }
  });

  fastify.get('/online-orders', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    try {
      return await listOnlineOrders(auth.storeId, (request.query ?? {}) as Record<string, unknown>);
    } catch (error) {
      return sendOrderError(reply, error);
    }
  });

  fastify.get('/online-orders/reserved', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    return { variants: await listReservedByVariant(auth.storeId) };
  });

  fastify.get('/online-orders/:id', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    try {
      return await getOnlineOrder(auth.storeId, idOf(request));
    } catch (error) {
      return sendOrderError(reply, error);
    }
  });

  fastify.patch('/online-orders/:id', { bodyLimit: 1024 }, async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    try {
      const body = (request.body ?? {}) as { status?: unknown; ttn?: unknown };
      return await updateOnlineOrder(auth.storeId, idOf(request), auth.staffId, body);
    } catch (error) {
      return sendOrderError(reply, error);
    }
  });

  fastify.post('/online-orders/:id/cancel', { bodyLimit: 2048 }, async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    try {
      const reason = (request.body as { reason?: unknown } | null)?.reason;
      return await cancelOnlineOrder(auth.storeId, idOf(request), auth.staffId, reason);
    } catch (error) {
      return sendOrderError(reply, error);
    }
  });

  fastify.post('/online-orders/:id/release', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    try {
      return await releaseReserve(auth.storeId, idOf(request), auth.staffId);
    } catch (error) {
      return sendOrderError(reply, error);
    }
  });

  // Д27: «Зрозуміло» on an order sold after it was cancelled or had lapsed.
  fastify.post('/online-orders/:id/attention/seen', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    try {
      return await markAttentionSeen(auth.storeId, idOf(request), auth.staffId);
    } catch (error) {
      return sendOrderError(reply, error);
    }
  });

  fastify.post('/online-orders/:id/reserve', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    try {
      const settings = await getOnlineStoreSettings(auth.storeId);
      return await restoreReserve(auth.storeId, idOf(request), auth.staffId, settings.hold_minutes);
    } catch (error) {
      return sendOrderError(reply, error);
    }
  });

  // ── the Nova Poshta waybill (ІМ3-Б) ──────────────────────────────

  fastify.post('/online-orders/:id/waybill', { bodyLimit: 2048 }, async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    try {
      return await createOrderWaybill(auth.storeId, idOf(request), auth.staffId, request.body);
    } catch (error) {
      return sendOrderError(reply, error);
    }
  });

  fastify.delete('/online-orders/:id/waybill', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    try {
      return await deleteOrderWaybill(auth.storeId, idOf(request), auth.staffId);
    } catch (error) {
      return sendOrderError(reply, error);
    }
  });

  // The sticker as base64 in JSON: the till's one request helper reads JSON,
  // and Nova Poshta's address for it carries the store's key.
  fastify.get('/online-orders/:id/waybill/label', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    try {
      const { ttn, pdf } = await orderWaybillLabel(auth.storeId, idOf(request));
      reply.header('Cache-Control', 'no-store');
      return { ttn, pdf_base64: pdf.toString('base64') };
    } catch (error) {
      return sendOrderError(reply, error);
    }
  });
}
