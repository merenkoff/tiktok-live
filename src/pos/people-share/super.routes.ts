// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/people-share/super.routes.ts — the super admin's switch «Гості → база
// людей транспорту» of one store (TechDocs/POS_PEOPLE_SHARE.md, migration 136).
//
//   GET /super/stores/:id/people — the switch, the town, since when, and how
//                                  many guests carry the cookie;
//   PUT /super/stores/:id/people — { people_share, people_city }.
//
// Only the super admin: the owner's `PATCH /store` never reaches these columns.
// Switching it ON stamps `people_share_at` — phones go only from that moment.
// The journal reads the store's people state before and after (super-audit.ts).

import type { FastifyInstance } from 'fastify';
import { pool } from '../../db.js';
import { ensureSuper } from '../core/superAuth.js';
import { peopleExportConfig } from './export.js';
import { resetPeopleShareCache } from './guest-cookie.js';

export class PeopleShareValidationError extends Error {}

export interface PeopleShareView {
  people_share: boolean;
  people_share_at: string | null;
  people_city: string | null;
  /** The two variables are set: events really leave for the people base. */
  export_configured: boolean;
  /** Different guest cookies on this store's menu and storefront in the last 30 days. */
  guests_30d: number;
}

const CITY_RE = /^[A-Za-z]{2,40}$/;

export async function peopleShareOf(storeId: number): Promise<PeopleShareView | null> {
  const found = await pool.query(
    `SELECT s.people_share, s.people_share_at, s.people_city,
            (SELECT count(*)::int FROM (
                SELECT o.guest_id FROM pos_menu_opens o
                 WHERE o.store_id = $1 AND o.guest_id IS NOT NULL
                   AND o.opened_at >= NOW() - INTERVAL '30 days'
                UNION
                SELECT x.guest_id FROM pos_shop_opens x
                 WHERE x.store_id = $1 AND x.opened_at >= NOW() - INTERVAL '30 days'
              ) g) AS guests_30d
       FROM pos_stores s WHERE s.id = $1`,
    [storeId]
  );
  if (found.rows.length === 0) return null;
  const row = found.rows[0];
  return {
    people_share: row.people_share === true,
    people_share_at: row.people_share_at ? new Date(row.people_share_at).toISOString() : null,
    people_city: typeof row.people_city === 'string' ? row.people_city : null,
    export_configured: peopleExportConfig() !== null,
    guests_30d: Number(row.guests_30d ?? 0),
  };
}

export async function setPeopleShare(storeId: number, body: { people_share?: unknown; people_city?: unknown }): Promise<PeopleShareView | null> {
  if (body.people_share !== undefined && typeof body.people_share !== 'boolean') {
    throw new PeopleShareValidationError('people_share must be true or false');
  }
  let city: string | null | undefined;
  if (body.people_city !== undefined) {
    if (body.people_city === null || body.people_city === '') city = null;
    else if (typeof body.people_city === 'string' && CITY_RE.test(body.people_city.trim())) city = body.people_city.trim();
    else throw new PeopleShareValidationError('people_city: місто латиницею, напр. Malyn');
  }
  const updated = await pool.query(
    `UPDATE pos_stores
        SET people_share_at = CASE WHEN $2::boolean IS TRUE AND people_share IS NOT TRUE THEN NOW() ELSE people_share_at END,
            people_share = COALESCE($2::boolean, people_share),
            people_city = CASE WHEN $3::boolean THEN $4::varchar ELSE people_city END
      WHERE id = $1
      RETURNING id`,
    [storeId, typeof body.people_share === 'boolean' ? body.people_share : null, city !== undefined, city ?? null]
  );
  if (updated.rows.length === 0) return null;
  resetPeopleShareCache();
  return peopleShareOf(storeId);
}

export function registerSuperPeopleShareRoutes(fastify: FastifyInstance): void {
  const storeIdOf = (params: unknown): number | null => {
    const n = Number((params as { id?: string }).id);
    return Number.isInteger(n) && n > 0 ? n : null;
  };

  fastify.get('/super/stores/:id/people', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const storeId = storeIdOf(request.params);
    if (!storeId) return reply.code(400).send({ error: 'bad store id' });
    const view = await peopleShareOf(storeId);
    if (!view) return reply.code(404).send({ error: 'Store not found' });
    return view;
  });

  fastify.put('/super/stores/:id/people', async (request, reply) => {
    if (!(await ensureSuper(request, reply))) return;
    const storeId = storeIdOf(request.params);
    if (!storeId) return reply.code(400).send({ error: 'bad store id' });
    try {
      const view = await setPeopleShare(storeId, (request.body ?? {}) as Record<string, unknown>);
      if (!view) return reply.code(404).send({ error: 'Store not found' });
      return view;
    } catch (error) {
      if (error instanceof PeopleShareValidationError) return reply.code(400).send({ error: error.message });
      throw error;
    }
  });
}
