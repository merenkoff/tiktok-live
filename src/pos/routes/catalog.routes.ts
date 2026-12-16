// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import type { FastifyInstance } from 'fastify';
import { ensurePosAuth } from '../core/auth.js';
import * as productsService from '../products.service.js';
import { getVertical } from '../verticals/index.js';

export function registerCatalogRoutes(fastify: FastifyInstance): void {
  fastify.get('/catalog', async (request, reply) => {
    const auth = await ensurePosAuth(request, reply);
    if (!auth) return;
    const query = request.query as {
      q?: string;
      barcode?: string;
      tag_id?: string;
      all?: string;
      snapshot?: string;
      include_unsellable?: string;
      home?: string;
      limit?: string;
      offset?: string;
      code?: string;
      scan?: string;
    };
    return productsService.getCatalog(auth.storeId, {
      q: query.q,
      barcode: query.barcode,
      tag_id: query.tag_id ? Number(query.tag_id) : undefined,
      snapshot: query.all === '1' || query.snapshot === '1',
      // The stock count counts ingredients; the sell screen never sees them.
      includeUnsellable: query.include_unsellable === '1',
      // The till's home screen (migration 112) and a page of «Усі товари».
      home: query.home === '1',
      limit: query.limit ? Number(query.limit) : undefined,
      offset: query.offset ? Number(query.offset) : undefined,
      // One word read as a code — «Точний збіг» (track ТП); `scan=1` is the
      // scanner's narrower path. A string or nothing: a repeated key is ignored.
      code: typeof query.code === 'string' ? query.code : undefined,
      scan: query.scan === '1',
      // Already on the session — saves the service a round trip, and the
      // search needs it to know which attributes are searchable.
      vertical: getVertical(auth.vertical),
    });
  });

  // ── Stock ─────────────────────────────────────────────
}
