// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/routes/store-group.routes.ts — the owner's side of a store group
// (TechDocs/POS_STORE_GROUPS.md): the consolidated «Сьогодні» (СК3), the
// menu from store to store (СК4) and one person in several stores (СК5).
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
import {
  addPersonToStore,
  listPeople,
  mergePeople,
  patchPerson,
  peopleRefusal,
  setGroupPersonPin,
  setPersonRowActive,
  untiePersonRow,
} from '../store-group-people.service.js';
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

function personIdParam(request: FastifyRequest): number | null {
  const n = Number((request.params as { personId?: string }).personId);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function peopleRefused(reply: FastifyReply, error: unknown): FastifyReply {
  const refusal = peopleRefusal(error);
  if (refusal) return reply.code(refusal.status).send({ error: refusal.message });
  throw error;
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

  // One person in several stores (СК5, `store-group-people.service.ts`): the
  // group's people and each store's own staff, «Додати в магазин», «Це та сама
  // людина», the person's name, PIN and switch for every store at once, one
  // store's row on and off, «Відʼєднати». Every store named is one of the
  // owner's group stores, or the same 404.
  fastify.get('/store-group/people', async (request, reply) => {
    const auth = await groupOwner(request, reply);
    if (!auth) return;
    const people = await listPeople(auth);
    if (!people) return reply.code(404).send({ error: 'Not found' });
    return people;
  });

  fastify.post('/store-group/people/add-to-store', async (request, reply) => {
    const auth = await groupOwner(request, reply);
    if (!auth) return;
    try {
      return await addPersonToStore(auth, (request.body ?? {}) as Record<string, unknown>);
    } catch (error) {
      return peopleRefused(reply, error);
    }
  });

  fastify.post('/store-group/people/merge', async (request, reply) => {
    const auth = await groupOwner(request, reply);
    if (!auth) return;
    try {
      return await mergePeople(auth, (request.body ?? {}) as Record<string, unknown>);
    } catch (error) {
      return peopleRefused(reply, error);
    }
  });

  fastify.patch('/store-group/people/:personId', async (request, reply) => {
    const auth = await groupOwner(request, reply);
    if (!auth) return;
    const personId = personIdParam(request);
    if (personId === null) return reply.code(400).send({ error: 'bad person id' });
    try {
      return await patchPerson(auth, personId, (request.body ?? {}) as Record<string, unknown>);
    } catch (error) {
      return peopleRefused(reply, error);
    }
  });

  fastify.post('/store-group/people/:personId/pin', async (request, reply) => {
    const auth = await groupOwner(request, reply);
    if (!auth) return;
    const personId = personIdParam(request);
    if (personId === null) return reply.code(400).send({ error: 'bad person id' });
    try {
      return await setGroupPersonPin(auth, personId, (request.body ?? {}) as Record<string, unknown>);
    } catch (error) {
      return peopleRefused(reply, error);
    }
  });

  fastify.patch('/store-group/people/:personId/stores/:storeId', async (request, reply) => {
    const auth = await groupOwner(request, reply);
    if (!auth) return;
    const personId = personIdParam(request);
    const storeId = storeIdParam(request);
    if (personId === null || storeId === null) return reply.code(400).send({ error: 'bad id' });
    try {
      return await setPersonRowActive(auth, personId, storeId, (request.body ?? {}) as Record<string, unknown>);
    } catch (error) {
      return peopleRefused(reply, error);
    }
  });

  fastify.delete('/store-group/people/:personId/stores/:storeId', async (request, reply) => {
    const auth = await groupOwner(request, reply);
    if (!auth) return;
    const personId = personIdParam(request);
    const storeId = storeIdParam(request);
    if (personId === null || storeId === null) return reply.code(400).send({ error: 'bad id' });
    try {
      return await untiePersonRow(auth, personId, storeId);
    } catch (error) {
      return peopleRefused(reply, error);
    }
  });
}
