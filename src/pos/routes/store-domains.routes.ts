// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/routes/store-domains.routes.ts — `/api/pos/super/stores/:id/domains*`:
// a store's own domains for its online storefront (track ІМ, phase ІМ6,
// TechDocs/POS_ONLINE_STORE.md).
//
// The super admin's alone — a host here makes the storefront service answer for
// that address. Every write is journalled by the hooks `registerSuperRoutes`
// hangs on the plugin (`SUPER_AUDIT`, group `domains`), so this file must be
// registered on the same instance.

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { logger } from '../../logger.js';
import { ensureSuper } from '../core/superAuth.js';
import * as domains from '../store-domains.service.js';

function idOf(request: FastifyRequest, key: 'id' | 'domainId', reply: FastifyReply): number | null {
  const id = Number((request.params as Record<string, string | undefined>)[key]);
  if (!Number.isInteger(id) || id <= 0) {
    reply.code(400).send({ error: key === 'id' ? 'Invalid store id' : 'Invalid domain id' });
    return null;
  }
  return id;
}

function fail(error: unknown, reply: FastifyReply) {
  if (error instanceof domains.StoreDomainError) return reply.code(error.status).send({ error: error.message });
  throw error;
}

const bodyOf = (request: FastifyRequest) => (request.body ?? {}) as Record<string, unknown>;

export function registerStoreDomainRoutes(fastify: FastifyInstance): void {
  fastify.get('/super/stores/:id/domains', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const storeId = idOf(request, 'id', reply);
    if (storeId === null) return;
    return { domains: await domains.listStoreDomains(storeId) };
  });

  fastify.post('/super/stores/:id/domains', { bodyLimit: 2048 }, async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const storeId = idOf(request, 'id', reply);
    if (storeId === null) return;
    try {
      const list = await domains.addStoreDomain(storeId, bodyOf(request));
      logger.info('pos super: store domain added', { storeId });
      return reply.code(201).send({ domains: list });
    } catch (error) {
      return fail(error, reply);
    }
  });

  fastify.patch('/super/stores/:id/domains/:domainId', { bodyLimit: 1024 }, async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const storeId = idOf(request, 'id', reply);
    if (storeId === null) return;
    const domainId = idOf(request, 'domainId', reply);
    if (domainId === null) return;
    try {
      return { domains: await domains.setPrimaryDomain(storeId, domainId, bodyOf(request)) };
    } catch (error) {
      return fail(error, reply);
    }
  });

  fastify.delete('/super/stores/:id/domains/:domainId', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const storeId = idOf(request, 'id', reply);
    if (storeId === null) return;
    const domainId = idOf(request, 'domainId', reply);
    if (domainId === null) return;
    try {
      return { domains: await domains.removeStoreDomain(storeId, domainId) };
    } catch (error) {
      return fail(error, reply);
    }
  });
}
