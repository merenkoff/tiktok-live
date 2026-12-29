// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com


// src/pos/routes/live-desk.routes.ts — the broadcast desk's claims (track ЕФ,
// phase ЕФ2, TechDocs/POS_LIVE_DESK.md §5.4). A core group, like
// `registerDeliveryRoutes`: `tiktok-live` comes through `module_remotes`, so
// every route answers 404 for a store that does not run it. The desk is run
// by a seller (П4: the owner's wife alone, at a laptop), so these are staff
// routes, closed per seller with the «Прямий ефір» section (staffSections.ts)
// and closed to the marketer and to a support visit by their own defaults.

import type { FastifyInstance, FastifyReply } from 'fastify';
import { ensurePosAuth, ensurePosOwner } from '../core/auth.js';
import {
  addManualClaim,
  cancelClaim,
  chooseClaimVariant,
  liveDeskAvailable,
  LiveDeskError,
  listBroadcasts,
  markBuyer,
  promoteWaitlistNow,
  readDesk,
  readLiveSettings,
  saveLiveSettings,
  setLiveFrame,
} from '../live-desk.service.js';
import { pool } from '../../db.js';
import { findLiveProducts, liveFrame } from '../live-frame.service.js';
import { buyerLinks, cardOffer, deskLinks } from '../live-link.service.js';
import { listTillCarts, mergeBuyers, putAsideForBuyer, setClaimPrice } from '../live-till-cart.service.js';
import { logger } from '../../logger.js';

function idParam(raw: unknown): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function refused(reply: FastifyReply, error: unknown) {
  if (error instanceof LiveDeskError) {
    return reply.code(error.status).send({ error: error.message, code: error.code });
  }
  throw error;
}

export function registerLiveDeskRoutes(fastify: FastifyInstance): void {
  async function gate(storeId: number, reply: FastifyReply): Promise<boolean> {
    if (await liveDeskAvailable(storeId)) return true;
    await reply.code(404).send({ error: 'Not found' });
    return false;
  }

  /** The current broadcast (or `?broadcast_id=`) with its claims, newest first. */
  fastify.get('/live/desk', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    const raw = (request.query as { broadcast_id?: string } | undefined)?.broadcast_id;
    const broadcastId = raw === undefined || raw === '' ? undefined : idParam(raw);
    if (broadcastId === null) return reply.code(400).send({ error: 'broadcast_id — номер ефіру.' });
    let desk;
    try {
      desk = await readDesk(auth.storeId, broadcastId);
    } catch (error) {
      return refused(reply, error);
    }
    // ЕФ5: each buyer's link and the orders their claims became. Never the
    // reason the desk does not open — without it «Розбір» shows no links.
    try {
      return { ...desk, ...(await deskLinks(auth.storeId, desk.claims)) };
    } catch (error) {
      logger.warn('Live desk: links unreadable', { storeId: auth.storeId, error: error instanceof Error ? error.message : String(error) });
      return desk;
    }
  });

  /**
   * The buyers' personal links to their cart on the storefront (ЕФ5, path (в)),
   * a token made for whoever has none; `given: true` — the desk is copying or
   * sharing them now («посилання надіслано»).
   */
  fastify.post('/live/buyers/links', { bodyLimit: 8192 }, async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    const body = (request.body ?? {}) as { buyer_ids?: unknown; given?: unknown };
    try {
      return { links: await buyerLinks(auth.storeId, body.buyer_ids, { given: body.given === true }) };
    } catch (error) {
      return refused(reply, error);
    }
  });

  /** The store's broadcasts, newest first, with what each left (ЕФ4: «Розбір ефіру»). */
  fastify.get('/live/broadcasts', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    return { broadcasts: await listBroadcasts(auth.storeId) };
  });

  /** «Зараз у кадрі»: what the host typed or scanned — a code, a barcode, words (ЕФ3). */
  fastify.get('/live/frame/find', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    try {
      return { items: await findLiveProducts(auth.storeId, (request.query as { q?: unknown } | undefined)?.q) };
    } catch (error) {
      return refused(reply, error);
    }
  });

  /** One product in the frame: every size, free right now, held and queued (ЕФ3). */
  fastify.get('/live/frame/:productId', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    const id = idParam((request.params as { productId?: string }).productId);
    if (id === null) return reply.code(404).send({ error: 'Такого товару немає.', code: 'product_not_found' });
    try {
      return await liveFrame(auth.storeId, id, (request.query as { code?: unknown } | undefined)?.code);
    } catch (error) {
      return refused(reply, error);
    }
  });

  /** «+»: a claim typed by the desk for a buyer from the chat. */
  fastify.post('/live/claims', { bodyLimit: 4096 }, async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    try {
      const claim = await addManualClaim(auth.storeId, auth.staffId, (request.body ?? {}) as Record<string, unknown>);
      return reply.code(201).send(claim);
    } catch (error) {
      return refused(reply, error);
    }
  });

  /** The desk picks the variant for a claim that waits for one. */
  fastify.post('/live/claims/:id/variant', { bodyLimit: 1024 }, async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    const id = idParam((request.params as { id?: string }).id);
    if (id === null) return reply.code(404).send({ error: 'Заявку не знайдено.', code: 'claim_not_found' });
    try {
      return await chooseClaimVariant(auth.storeId, id, (request.body ?? {}) as Record<string, unknown>);
    } catch (error) {
      return refused(reply, error);
    }
  });

  /** «Скасувати»: goods the claim held go to the next in the queue. */
  fastify.post('/live/claims/:id/cancel', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    const id = idParam((request.params as { id?: string }).id);
    if (id === null) return reply.code(404).send({ error: 'Заявку не знайдено.', code: 'claim_not_found' });
    try {
      return await cancelClaim(auth.storeId, id);
    } catch (error) {
      return refused(reply, error);
    }
  });

  /**
   * ЕФ9, Е8: «Віддати черзі» — goods came back to the shelf; what is free of
   * this variant now holds for the oldest in its queue. Never by itself.
   */
  fastify.post('/live/waitlist/promote', { bodyLimit: 1024 }, async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    try {
      const ids = await promoteWaitlistNow(auth.storeId, (request.body as { variant_id?: unknown } | undefined)?.variant_id);
      return { promoted: ids.length, claim_ids: ids };
    } catch (error) {
      return refused(reply, error);
    }
  });

  // ── ЕФ10: the cart made at the till ───────────────────────────────────

  /**
   * «Відкласти для покупця» (§21): the till's cart put aside for a buyer found
   * or made by phone, nick or the desk's id, each line at its own price. A
   * repeat with the same `client_uuid` answers what the first one did.
   */
  fastify.post('/live/carts', { bodyLimit: 32768 }, async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    try {
      const done = await putAsideForBuyer(auth.storeId, auth.staffId, (request.body ?? {}) as Record<string, unknown>);
      return reply.code(done.replay ? 200 : 201).send(done);
    } catch (error) {
      return refused(reply, error);
    }
  });

  /** «Кошики»: every buyer with something held or queued, broadcast or till. */
  fastify.get('/live/carts', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    const [carts, card] = await Promise.all([listTillCarts(auth.storeId), cardOffer(auth.storeId)]);
    return { carts, card_payment: card };
  });

  /** Е22: «Ціна для покупця» — one unit's price on an open claim, or null for the card's. */
  fastify.post('/live/claims/:id/price', { bodyLimit: 1024 }, async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    try {
      return await setClaimPrice(
        auth.storeId,
        auth.staffId,
        (request.params as { id?: string }).id,
        (request.body ?? {}) as { price_cents?: unknown }
      );
    } catch (error) {
      return refused(reply, error);
    }
  });

  /** Е20: «Це той самий покупець» — join this buyer into `into`. */
  fastify.post('/live/buyers/:id/merge', { bodyLimit: 1024 }, async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    try {
      return { buyer: await mergeBuyers(auth.storeId, (request.params as { id?: string }).id, (request.body ?? {}) as { into?: unknown }) };
    } catch (error) {
      return refused(reply, error);
    }
  });

  // ── ЕФ8 ─────────────────────────────────────────────────────────────

  /** The broadcast's settings: the hold, the queue, the ways to the cart, «беру», «лише після оплати». */
  fastify.get('/live/broadcast-settings', async (request, reply) => {
    const auth = await ensurePosOwner(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    const { timezone: _tz, ...settings } = await readLiveSettings(pool, auth.storeId);
    return settings;
  });

  fastify.put('/live/broadcast-settings', { bodyLimit: 2048 }, async (request, reply) => {
    const auth = await ensurePosOwner(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    try {
      const { timezone: _tz, ...settings } = await saveLiveSettings(auth.storeId, request.body);
      return settings;
    } catch (error) {
      return refused(reply, error);
    }
  });

  /** What the desk has in the frame, so a «беру» without a code can go to it. */
  fastify.put('/live/frame', { bodyLimit: 1024 }, async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    try {
      return await setLiveFrame(auth.storeId, request.body);
    } catch (error) {
      return refused(reply, error);
    }
  });

  /** «Лише після оплати» and «Заблокувати» for one buyer. */
  fastify.post('/live/buyers/:id/marks', { bodyLimit: 1024 }, async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    const id = idParam((request.params as { id?: string }).id);
    if (id === null) return reply.code(404).send({ error: 'Такого покупця немає.', code: 'buyer_not_found' });
    try {
      return await markBuyer(auth.storeId, id, request.body);
    } catch (error) {
      return refused(reply, error);
    }
  });
}
