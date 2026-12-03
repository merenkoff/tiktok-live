// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/routes/guest-orders.routes.ts — the WAITER's side of what guests
// send from the QR menu (TechDocs/POS_QR_MENU.md): requests for dishes to
// accept or reject (phase Q6), orders that went straight to the kitchen to
// acknowledge with «Бачу» (Q9), and calls to answer with «Іду» (Q8) — all three
// in the one answer the screens poll. The guest's side is in
// `public-menu.routes.ts`, behind the store token and the table's key.
//
// Core, like `tables.routes.ts` and `kitchen.routes.ts`: the `tables` module
// that will show these requests opts in through `module_remotes`, so there is
// no `enabled_modules` entry to gate on. `ensurePosAuth` — a waiter is a
// seller, and «everyone sees every table» (POS_TABLES.md §4.7) covers what
// the guests of every table are asking for too.

import type { FastifyInstance, FastifyReply } from 'fastify';
import { ensurePosAuth } from '../core/auth.js';
import * as bills from '../bills.service.js';
import * as modifiers from '../modifiers.service.js';
import {
  GuestOrderConflict,
  GuestOrderError,
  GuestOrderLineProblem,
  GuestOrderNotFound,
  acceptGuestOrder,
  loadGuestFeed,
  markGuestOrderSeen,
  rejectGuestOrder,
} from '../guest-orders.service.js';
import { WaiterCallConflict, WaiterCallNotFound, answerCall } from '../waiter-calls.service.js';
import {
  GuestPhoneConflict,
  GuestPhoneError,
  GuestPhoneNotFound,
  dismissPhone,
  markPhoneLinked,
} from '../guest-phones.service.js';

function idOf(value: unknown): number | null {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function sendError(reply: FastifyReply, error: unknown): unknown {
  // One line cannot be accepted (ran out, taken off the menu): name it, so the
  // screen can offer «Прийняти без цієї».
  if (error instanceof GuestOrderLineProblem) {
    return reply.code(409).send({ error: error.message, item_id: error.itemId });
  }
  if (error instanceof GuestOrderNotFound || error instanceof bills.BillNotFound) {
    return reply.code(404).send({ error: error.message });
  }
  if (error instanceof GuestOrderConflict || error instanceof bills.BillConflict) {
    return reply.code(409).send({ error: error.message });
  }
  if (error instanceof GuestOrderError || error instanceof bills.BillError || error instanceof modifiers.ModifierError) {
    return reply.code(400).send({ error: error.message });
  }
  throw error;
}

export function registerGuestOrdersRoutes(fastify: FastifyInstance): void {
  // Everything waiting for a waiter, or one table's: `orders` (requests to
  // accept — the only key an older `tables` remote reads), `sent` (orders a
  // guest sent straight to the kitchen, not yet seen) and `calls`. Requests
  // and calls older than their time-to-live are dropped here, as they are
  // wherever they are read.
  fastify.get('/guest-orders', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth) return;
    const raw = (request.query as { table_id?: unknown }).table_id;
    const tableId = raw === undefined ? undefined : idOf(raw);
    if (raw !== undefined && tableId == null) return reply.code(400).send({ error: 'Некоректний стіл' });
    return loadGuestFeed(auth.storeId, tableId ?? undefined);
  });

  // «Бачу» on an order a guest sent straight to the kitchen. If that order
  // opened the bill, the table becomes this waiter's. Idempotent.
  fastify.post('/guest-orders/:id/seen', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth) return;
    const id = idOf((request.params as { id: string }).id);
    if (id == null) return reply.code(404).send({ error: 'Запит не знайдено' });
    try {
      return await markGuestOrderSeen({ storeId: auth.storeId, staffId: auth.staffId, orderId: id });
    } catch (error) {
      return sendError(reply, error);
    }
  });

  // «Іду» on a guest's call. Idempotent; a cancelled or expired call is a 409.
  fastify.post('/waiter-calls/:id/answer', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth) return;
    const id = idOf((request.params as { id: string }).id);
    if (id == null) return reply.code(404).send({ error: 'Виклик не знайдено' });
    try {
      return await answerCall({ storeId: auth.storeId, staffId: auth.staffId, callId: id });
    } catch (error) {
      if (error instanceof WaiterCallNotFound) return reply.code(404).send({ error: error.message });
      if (error instanceof WaiterCallConflict) return reply.code(409).send({ error: error.message });
      throw error;
    }
  });

  // A phone a guest left (phase Q11), closed after the waiter put a card on
  // the table's bill through the bill's own PATCH. Idempotent; an offer the
  // guest took back or that expired is a 409 the screen drops.
  fastify.post('/guest-phones/:id/linked', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth) return;
    const id = idOf((request.params as { id: string }).id);
    if (id == null) return reply.code(404).send({ error: 'Номер не знайдено' });
    try {
      return await markPhoneLinked({
        storeId: auth.storeId,
        staffId: auth.staffId,
        phoneId: id,
        customerId: (request.body as { customer_id?: unknown } | undefined)?.customer_id,
      });
    } catch (error) {
      if (error instanceof GuestPhoneNotFound) return reply.code(404).send({ error: error.message });
      if (error instanceof GuestPhoneConflict) return reply.code(409).send({ error: error.message });
      if (error instanceof GuestPhoneError) return reply.code(400).send({ error: error.message });
      throw error;
    }
  });

  // «Не зараз» on a guest's phone. Idempotent.
  fastify.post('/guest-phones/:id/dismiss', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth) return;
    const id = idOf((request.params as { id: string }).id);
    if (id == null) return reply.code(404).send({ error: 'Номер не знайдено' });
    try {
      return await dismissPhone({ storeId: auth.storeId, staffId: auth.staffId, phoneId: id });
    } catch (error) {
      if (error instanceof GuestPhoneNotFound) return reply.code(404).send({ error: error.message });
      throw error;
    }
  });

  // Accept: the lines go into the table's bill (opened if there is none) under
  // THIS waiter's name. A second tap on an accepted request answers with the
  // bill and `already: true` and does nothing again.
  fastify.post('/guest-orders/:id/accept', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth) return;
    const id = idOf((request.params as { id: string }).id);
    if (id == null) return reply.code(404).send({ error: 'Запит не знайдено' });
    const body = (request.body ?? {}) as { exclude_item_ids?: unknown; guests?: unknown };
    let exclude: number[] | undefined;
    if (body.exclude_item_ids !== undefined) {
      if (!Array.isArray(body.exclude_item_ids) || body.exclude_item_ids.some((v) => idOf(v) == null)) {
        return reply.code(400).send({ error: 'exclude_item_ids має бути списком id' });
      }
      exclude = (body.exclude_item_ids as unknown[]).map((v) => idOf(v) as number);
    }
    try {
      return await acceptGuestOrder({
        storeId: auth.storeId,
        staffId: auth.staffId,
        orderId: id,
        excludeItemIds: exclude,
        guests: body.guests,
      });
    } catch (error) {
      return sendError(reply, error);
    }
  });

  fastify.post('/guest-orders/:id/reject', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth) return;
    const id = idOf((request.params as { id: string }).id);
    if (id == null) return reply.code(404).send({ error: 'Запит не знайдено' });
    try {
      return await rejectGuestOrder({
        storeId: auth.storeId,
        staffId: auth.staffId,
        orderId: id,
        reason: (request.body as { reason?: unknown } | undefined)?.reason,
      });
    } catch (error) {
      return sendError(reply, error);
    }
  });
}
