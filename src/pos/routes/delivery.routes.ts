// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/routes/delivery.routes.ts — «Доставка» (track ДС, phase ДС1).
//
// A core group, like `registerLiveRoutes`: the modules that ship parcels
// (`tiktok-live`, `online-store`) arrive through `module_remotes`, so there is
// no `enabled_modules` entry to gate on. The gate is `deliveryAvailable` —
// every route answers 404 for a store that runs neither.
//
//   the owner   — the account: read, save, prove the key works;
//   any seller  — the address book (cities, warehouses), asked through this
//                 backend so the store's key never reaches a browser.
//
// Nothing here returns the key: the view says `secrets_set`.

import type { FastifyInstance, FastifyReply } from 'fastify';
import { ensurePosAuth, ensurePosOwner } from '../core/auth.js';
import { logger } from '../../logger.js';
import {
  deliveryAvailable,
  DeliveryInputError,
  DeliverySecretsUnavailableError,
  getDeliveryView,
  novaPoshtaForStore,
  saveNovaPoshta,
} from '../delivery/settings.service.js';
import { directoryQuery, findWarehouses, searchCities } from '../delivery/directory.js';
import type { NovaPoshtaWarehouse } from '../../novaposhta.js';

const NOT_CONNECTED = {
  error: 'Нова Пошта ще не підключена: власник має зберегти ключ API в розділі «Доставка».',
  code: 'novaposhta_not_configured',
};
const REF_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS = new Set<NovaPoshtaWarehouse['kind']>(['branch', 'postomat', 'store']);

function carrierFailed(reply: FastifyReply, error: unknown) {
  // Its words only: an error object that carried the request would carry the key.
  logger.warn('Delivery: Nova Poshta refused or did not answer', {
    error: error instanceof Error ? error.message : String(error),
  });
  const words = error instanceof Error ? error.message.replace(/^Nova Poshta error:\s*/, '') : '';
  return reply.code(502).send({
    error: words
      ? `Нова Пошта відповіла помилкою: ${words}`
      : 'Нова Пошта не відповіла. Спробуйте ще раз за хвилину.',
    code: 'novaposhta_failed',
  });
}

export function registerDeliveryRoutes(fastify: FastifyInstance): void {
  async function gate(storeId: number, reply: FastifyReply): Promise<boolean> {
    if (await deliveryAvailable(storeId)) return true;
    await reply.code(404).send({ error: 'Not found' });
    return false;
  }

  fastify.get('/delivery/settings', async (request, reply) => {
    const auth = await ensurePosOwner(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    return getDeliveryView(auth.storeId);
  });

  fastify.put('/delivery/novaposhta', { bodyLimit: 4096 }, async (request, reply) => {
    const auth = await ensurePosOwner(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    const body = (request.body ?? {}) as { api_key?: unknown; sender?: unknown };
    try {
      return await saveNovaPoshta(auth.storeId, body);
    } catch (error) {
      if (error instanceof DeliveryInputError) return reply.code(400).send({ error: error.message });
      if (error instanceof DeliverySecretsUnavailableError) {
        return reply.code(503).send({ error: error.message, code: 'secrets_unavailable' });
      }
      throw error;
    }
  });

  // Prove a key — the one typed into the form, else the stored one — and list
  // the account's senders and contact people for the owner to pick from.
  fastify.post('/delivery/novaposhta/check', { bodyLimit: 1024 }, async (request, reply) => {
    const auth = await ensurePosOwner(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    const typed = (request.body as { api_key?: unknown } | null)?.api_key;
    // A form that shows the stored key as «***» (or sends nothing typed) checks the stored one.
    const fresh = typeof typed === 'string' ? typed.trim() : '';
    const np = await novaPoshtaForStore(auth.storeId, fresh && fresh !== '***' ? fresh : null);
    if (!np) return reply.code(409).send(NOT_CONNECTED);
    try {
      return { ok: true, senders: await np.getSenders() };
    } catch (error) {
      return carrierFailed(reply, error);
    }
  });

  fastify.get('/delivery/novaposhta/cities', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    const query = directoryQuery((request.query as { q?: unknown }).q);
    if (query.length < 2) return { cities: [] };
    const np = await novaPoshtaForStore(auth.storeId);
    if (!np) return reply.code(409).send(NOT_CONNECTED);
    try {
      return { cities: await searchCities(np, query) };
    } catch (error) {
      return carrierFailed(reply, error);
    }
  });

  fastify.get('/delivery/novaposhta/warehouses', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth || !(await gate(auth.storeId, reply))) return;
    const q = request.query as { city?: unknown; q?: unknown; kind?: unknown };
    const city = typeof q.city === 'string' ? q.city.trim() : '';
    if (!REF_RE.test(city)) {
      return reply.code(400).send({ error: 'Спершу оберіть місто зі списку.' });
    }
    const kind = typeof q.kind === 'string' && KINDS.has(q.kind as NovaPoshtaWarehouse['kind'])
      ? (q.kind as NovaPoshtaWarehouse['kind'])
      : undefined;
    const np = await novaPoshtaForStore(auth.storeId);
    if (!np) return reply.code(409).send(NOT_CONNECTED);
    try {
      return { warehouses: await findWarehouses(np, city, directoryQuery(q.q), kind) };
    } catch (error) {
      return carrierFailed(reply, error);
    }
  });
}
