// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/routes/store-group.routes.ts — the owner's side of a store group
// (TechDocs/POS_STORE_GROUPS.md, СК3): the consolidated «Сьогодні».
//
// A core group, like `registerDeliveryRoutes`: the `store-group` module
// arrives through `module_remotes`, so there is no `enabled_modules` entry to
// gate on — the route answers 404 for a store that has not connected it. Only
// the group's owner reads it: a seller is refused by `ensurePosOwner`, a
// marketer by its default-deny, a support visit by `SUPPORT_CLOSED_READS`
// (a visit is ONE store's, and this reads the person's other stores).

import type { FastifyInstance } from 'fastify';
import { ensurePosOwner } from '../core/auth.js';
import { hasStoreGroupModule, storeGroupSummary } from '../store-group-summary.service.js';
import { badRange } from './analytics.routes.js';

export function registerStoreGroupOwnerRoutes(fastify: FastifyInstance): void {
  fastify.get('/store-group/summary', async (request, reply) => {
    const auth = await ensurePosOwner(request, reply);
    if (!auth) return;
    if (!hasStoreGroupModule(auth.moduleRemotes)) return reply.code(404).send({ error: 'Not found' });

    const q = request.query as { from?: string; to?: string };
    const bad = badRange(q);
    if (bad) return reply.code(400).send({ error: bad });

    const summary = await storeGroupSummary(auth, { from: q.from, to: q.to });
    if (!summary) return reply.code(404).send({ error: 'Not found' });
    return summary;
  });
}
