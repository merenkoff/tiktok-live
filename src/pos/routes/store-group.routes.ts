// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/routes/store-group.routes.ts — the owner's side of a store group
// (TechDocs/POS_STORE_GROUPS.md): the consolidated «Сьогодні» (СК3) and the
// menu from store to store (СК4).
//
// A core group, like `registerDeliveryRoutes`: the `store-group` module
// arrives through `module_remotes`, so there is no `enabled_modules` entry to
// gate on — the route answers 404 for a store that has not connected it. Only
// the group's owner reads it: a seller is refused by `ensurePosOwner`, a
// marketer by its default-deny, a support visit by `SUPPORT_CLOSED_READS` for
// the reads and by `SUPPORT_WRITES` not naming the copy (a visit is ONE
// store's, and these read the person's other stores).

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ensurePosOwner } from '../core/auth.js';
import { copyMenu, listCopySources, listSourceProducts, MenuCopyError, type CopyInput } from '../menu-copy.service.js';
import type { PosAuthContext } from '../types.js';
import { hasStoreGroupModule, storeGroupSummary } from '../store-group-summary.service.js';
import { badRange } from './analytics.routes.js';

/** The group's owner in a store that connected the module — or the reply already sent. */
async function groupOwner(request: FastifyRequest, reply: FastifyReply): Promise<PosAuthContext | null> {
  const auth = await ensurePosOwner(request, reply);
  if (!auth) return null;
  if (!hasStoreGroupModule(auth.moduleRemotes)) {
    await reply.code(404).send({ error: 'Not found' });
    return null;
  }
  return auth;
}

function storeIdParam(request: FastifyRequest): number | null {
  const n = Number((request.params as { storeId?: string }).storeId);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function copyRefused(reply: FastifyReply, error: unknown): FastifyReply {
  if (error instanceof MenuCopyError) return reply.code(error.status).send({ error: error.message });
  throw error;
}

export function registerStoreGroupOwnerRoutes(fastify: FastifyInstance): void {
  fastify.get('/store-group/summary', async (request, reply) => {
    const auth = await ensurePosOwner(request, reply);
    if (!auth) return;
    if (!hasStoreGroupModule(auth.moduleRemotes)) return reply.code(404).send({ error: 'Not found' });

    const q = request.query as { from?: string; to?: string };
    const bad = badRange(q);
    if (bad) return reply.code(400).send({ error: bad });
    // `to` alone would read every store from its first sale — the 366-day cap
    // is checked only between two dates. A day alone is `from`.
    if (q.to && !q.from) return reply.code(400).send({ error: 'to needs from' });

    const summary = await storeGroupSummary(auth, { from: q.from, to: q.to });
    if (!summary) return reply.code(404).send({ error: 'Not found' });
    return summary;
  });

  // The menu from store to store (СК4, `menu-copy.service.ts`): always INTO the
  // session's store, A only read after the group is checked; one 404 for a
  // store outside the group, whatever the reason.
  fastify.get('/store-group/menu/sources', async (request, reply) => {
    const auth = await groupOwner(request, reply);
    if (!auth) return;
    const sources = await listCopySources(auth);
    if (!sources) return reply.code(404).send({ error: 'Not found' });
    return sources;
  });

  fastify.get('/store-group/menu/sources/:storeId/products', async (request, reply) => {
    const auth = await groupOwner(request, reply);
    if (!auth) return;
    const storeId = storeIdParam(request);
    if (storeId === null) return reply.code(400).send({ error: 'bad store id' });
    try {
      return await listSourceProducts(auth, storeId);
    } catch (error) {
      return copyRefused(reply, error);
    }
  });

  for (const mode of ['preview', 'apply'] as const) {
    fastify.post(`/store-group/menu/sources/:storeId/${mode}`, async (request, reply) => {
      const auth = await groupOwner(request, reply);
      if (!auth) return;
      const storeId = storeIdParam(request);
      if (storeId === null) return reply.code(400).send({ error: 'bad store id' });
      try {
        return await copyMenu(auth, storeId, (request.body ?? {}) as CopyInput, mode);
      } catch (error) {
        return copyRefused(reply, error);
      }
    });
  }
}
