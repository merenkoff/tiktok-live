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
import { ensurePosAuth } from '../core/auth.js';
import {
  addManualClaim,
  cancelClaim,
  chooseClaimVariant,
  liveDeskAvailable,
  LiveDeskError,
  listBroadcasts,
  readDesk,
} from '../live-desk.service.js';
import { findLiveProducts, liveFrame } from '../live-frame.service.js';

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
    try {
      return await readDesk(auth.storeId, broadcastId);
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
}
