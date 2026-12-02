// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/routes/store-groups.routes.ts — `/api/pos/super/store-groups*`, the
// super admin's side of several stores of one owner (TechDocs/POS_STORE_GROUPS.md,
// СК1). Store-less like the rest of `/super`: the gate is `ensureSuper`, and
// every write is journalled by `super-audit.ts` (an entry in `SUPER_AUDIT`),
// so a write here needs a reason. A body may carry a new password: nothing of
// it is logged, and the journal blots it out by its key's name.

import type { FastifyInstance, FastifyReply } from 'fastify';
import { ensureSuper } from '../core/superAuth.js';
import { SuperConflictError, SuperValidationError } from '../super.service.js';
import * as groups from '../store-groups.service.js';
import { errorMessage } from './_shared.js';

function idParam(value: string | undefined): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function reasonMissing(body: { reason?: unknown }): boolean {
  return typeof body.reason !== 'string' || body.reason.trim().length < 3;
}

function refused(reply: FastifyReply, error: unknown): FastifyReply {
  if (error instanceof SuperValidationError) return reply.code(400).send({ error: errorMessage(error) });
  if (error instanceof SuperConflictError) return reply.code(409).send({ error: errorMessage(error) });
  throw error;
}

const NOT_FOUND = 'Мережу не знайдено';

export async function registerStoreGroupRoutes(fastify: FastifyInstance): Promise<void> {
  fastify.get('/super/store-groups', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    return { groups: await groups.listStoreGroups() };
  });

  fastify.get('/super/store-groups/:id', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const id = idParam((request.params as { id?: string }).id);
    if (id === null) return reply.code(400).send({ error: 'bad store group id' });
    const group = await groups.getStoreGroup(id);
    if (!group) return reply.code(404).send({ error: NOT_FOUND });
    return group;
  });

  fastify.post('/super/store-groups', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const body = (request.body ?? {}) as groups.CreateStoreGroupInput & { reason?: unknown };
    if (reasonMissing(body)) return reply.code(400).send({ error: 'Вкажіть причину: хто попросив об’єднати магазини' });
    try {
      return reply.code(201).send(await groups.createStoreGroup(body));
    } catch (error) {
      return refused(reply, error);
    }
  });

  fastify.patch('/super/store-groups/:id', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const id = idParam((request.params as { id?: string }).id);
    if (id === null) return reply.code(400).send({ error: 'bad store group id' });
    const body = (request.body ?? {}) as groups.StoreGroupPatch & { reason?: unknown };
    if (reasonMissing(body)) return reply.code(400).send({ error: 'Вкажіть причину: хто попросив змінити мережу' });
    try {
      const group = await groups.patchStoreGroup(id, body);
      if (!group) return reply.code(404).send({ error: NOT_FOUND });
      return group;
    } catch (error) {
      return refused(reply, error);
    }
  });

  fastify.post('/super/store-groups/:id/stores', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const id = idParam((request.params as { id?: string }).id);
    if (id === null) return reply.code(400).send({ error: 'bad store group id' });
    const body = (request.body ?? {}) as { store_id?: unknown; staff_id?: unknown; reason?: unknown };
    if (reasonMissing(body)) return reply.code(400).send({ error: 'Вкажіть причину: хто попросив додати магазин' });
    try {
      const group = await groups.addStoreToGroup(id, body);
      if (!group) return reply.code(404).send({ error: NOT_FOUND });
      return group;
    } catch (error) {
      return refused(reply, error);
    }
  });

  fastify.delete('/super/store-groups/:id/stores/:storeId', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const params = request.params as { id?: string; storeId?: string };
    const id = idParam(params.id);
    const storeId = idParam(params.storeId);
    if (id === null || storeId === null) return reply.code(400).send({ error: 'bad store group or store id' });
    const body = (request.body ?? {}) as { reason?: unknown };
    if (reasonMissing(body)) return reply.code(400).send({ error: 'Вкажіть причину: хто попросив прибрати магазин' });
    const group = await groups.removeStoreFromGroup(id, storeId);
    if (!group) return reply.code(404).send({ error: 'Такого магазину в цій мережі немає' });
    return group;
  });

  // «Підключити на всіх» (СК3): one module from the catalog in every store of
  // the group that lacks it — checked in every store before anything is written.
  fastify.post('/super/store-groups/:id/connect', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const id = idParam((request.params as { id?: string }).id);
    if (id === null) return reply.code(400).send({ error: 'bad store group id' });
    const body = (request.body ?? {}) as { module_id?: unknown; reason?: unknown };
    if (reasonMissing(body)) return reply.code(400).send({ error: 'Вкажіть причину: хто попросив підключити модуль' });
    try {
      const done = await groups.connectModuleInGroup(id, body.module_id);
      if (!done) return reply.code(404).send({ error: NOT_FOUND });
      return done;
    } catch (error) {
      return refused(reply, error);
    }
  });

  fastify.post('/super/store-groups/:id/owner/password', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const id = idParam((request.params as { id?: string }).id);
    if (id === null) return reply.code(400).send({ error: 'bad store group id' });
    const body = (request.body ?? {}) as { new_password?: unknown; reason?: unknown };
    if (reasonMissing(body)) {
      return reply.code(400).send({ error: 'Вкажіть причину: хто попросив змінити пароль і чому' });
    }
    try {
      const done = await groups.resetGroupPassword(id, body.new_password);
      if (!done) return reply.code(404).send({ error: NOT_FOUND });
      return done;
    } catch (error) {
      return refused(reply, error);
    }
  });
}
