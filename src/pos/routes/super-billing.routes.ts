// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/routes/super-billing.routes.ts — `/api/pos/super/billing*` and a
// store's account and notice (TechDocs/POS_SUPER_ADMIN_V2.md, СА8).
//
// The operator's ledger: tariffs, extras, payments written by hand, and the one
// line of text the operator may show a store. Every route is `ensureSuper`;
// every write is journalled by the hooks `registerSuperRoutes` hangs on the
// plugin (`SUPER_AUDIT`), so this file must be registered on the same instance.
// Nothing here is read by a sale or a login, and nothing blocks a store.

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { logger } from '../../logger.js';
import { ensureSuper } from '../core/superAuth.js';
import { clearStoreNotice, setStoreNotice, StoreNoticeError } from '../store-notice.js';
import * as billing from '../super-billing.service.js';
import { issueKey } from '../super-billing.js';

function storeIdOf(request: FastifyRequest, reply: FastifyReply): number | null {
  const id = Number((request.params as { id?: string }).id);
  if (!Number.isInteger(id) || id <= 0) {
    reply.code(400).send({ error: 'Invalid store id' });
    return null;
  }
  return id;
}

function fail(error: unknown, reply: FastifyReply) {
  if (error instanceof billing.BillingError) return reply.code(error.status).send({ error: error.message });
  if (error instanceof StoreNoticeError) return reply.code(400).send({ error: error.message });
  throw error;
}

const bodyOf = (request: FastifyRequest) => (request.body ?? {}) as Record<string, unknown>;

export function registerSuperBillingRoutes(fastify: FastifyInstance): void {
  // «Білінг»: every store with its account, where it stands and the sums.
  fastify.get('/super/billing', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    return billing.getBillingOverview();
  });

  // The price list of extras: which modules are paid and what one costs today.
  fastify.put('/super/billing/addons/:moduleId', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    try {
      const prices = await billing.setAddonPrice((request.params as { moduleId?: string }).moduleId, bodyOf(request));
      return { prices };
    } catch (error) {
      return fail(error, reply);
    }
  });

  fastify.delete('/super/billing/addons/:moduleId', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    try {
      return { prices: await billing.deleteAddonPrice((request.params as { moduleId?: string }).moduleId) };
    } catch (error) {
      return fail(error, reply);
    }
  });

  fastify.get('/super/stores/:id/billing', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const storeId = storeIdOf(request, reply);
    if (storeId === null) return;
    const found = await billing.getStoreBilling(storeId);
    if (!found) return reply.code(404).send({ error: 'Store not found' });
    return found;
  });

  // Start keeping a store's account, or change it.
  fastify.put('/super/stores/:id/billing', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const storeId = storeIdOf(request, reply);
    if (storeId === null) return;
    try {
      return await billing.saveAccount(storeId, bodyOf(request));
    } catch (error) {
      return fail(error, reply);
    }
  });

  fastify.delete('/super/stores/:id/billing', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const storeId = storeIdOf(request, reply);
    if (storeId === null) return;
    try {
      return await billing.stopAccount(storeId);
    } catch (error) {
      return fail(error, reply);
    }
  });

  fastify.put('/super/stores/:id/billing/addons/:moduleId', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const storeId = storeIdOf(request, reply);
    if (storeId === null) return;
    try {
      return await billing.setStoreAddon(storeId, (request.params as { moduleId?: string }).moduleId, bodyOf(request));
    } catch (error) {
      return fail(error, reply);
    }
  });

  // The owner's decision on a one-time extra taken during the free launch (Д22).
  fastify.post('/super/stores/:id/billing/addons/:moduleId/settle', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const storeId = storeIdOf(request, reply);
    if (storeId === null) return;
    try {
      return await billing.settleStoreAddon(storeId, (request.params as { moduleId?: string }).moduleId, bodyOf(request));
    } catch (error) {
      return fail(error, reply);
    }
  });

  fastify.delete('/super/stores/:id/billing/addons/:moduleId', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const storeId = storeIdOf(request, reply);
    if (storeId === null) return;
    try {
      return await billing.removeStoreAddon(storeId, (request.params as { moduleId?: string }).moduleId);
    } catch (error) {
      return fail(error, reply);
    }
  });

  fastify.post('/super/stores/:id/billing/payments', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const storeId = storeIdOf(request, reply);
    if (storeId === null) return;
    try {
      const result = await billing.addPayment(storeId, bodyOf(request));
      return reply.code(201).send(result);
    } catch (error) {
      return fail(error, reply);
    }
  });

  fastify.delete('/super/stores/:id/billing/payments/:paymentId', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const storeId = storeIdOf(request, reply);
    if (storeId === null) return;
    const paymentId = Number((request.params as { paymentId?: string }).paymentId);
    if (!Number.isInteger(paymentId) || paymentId <= 0) return reply.code(400).send({ error: 'Invalid payment id' });
    try {
      return await billing.deletePayment(storeId, paymentId);
    } catch (error) {
      return fail(error, reply);
    }
  });

  // «Натяк»: one line the store's own screens show as a strip. Text only —
  // it changes nothing about how the store works. It remembers what the store
  // is over as it is sent, so that a write leaving none of that takes it back.
  fastify.put('/super/stores/:id/notice', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const storeId = storeIdOf(request, reply);
    if (storeId === null) return;
    try {
      const now = await billing.getStoreBilling(storeId);
      if (!now) return reply.code(404).send({ error: 'Store not found' });
      await setStoreNotice(storeId, bodyOf(request), now.issues.map(issueKey));
      logger.info('pos super: store notice set', { ip: request.ip, storeId });
      return await billing.getStoreBilling(storeId);
    } catch (error) {
      return fail(error, reply);
    }
  });

  fastify.delete('/super/stores/:id/notice', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const storeId = storeIdOf(request, reply);
    if (storeId === null) return;
    await clearStoreNotice(storeId);
    const found = await billing.getStoreBilling(storeId);
    if (!found) return reply.code(404).send({ error: 'Store not found' });
    logger.info('pos super: store notice cleared', { ip: request.ip, storeId });
    return found;
  });
}
