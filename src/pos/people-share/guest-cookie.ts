// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/people-share/guest-cookie.ts — the guest's own cookie on the QR menu
// of a store that shares its guests (TechDocs/POS_PEOPLE_SHARE.md, migration 136).
//
// `ls_guest` is a random id and nothing else: no name, no phone, no table. It
// is set — and its life renewed — only by a store whose `people_share` the super
// admin switched on, so a guest of any other store gets no cookie at all and its
// journal stays a journal of page opens (099). HttpOnly: the menu's own script
// never reads it, and the guest sees nothing new on the page.
//
// Nothing here may fail a menu page: a database that does not answer is «no
// cookie», never an error in front of a guest.

import { randomBytes } from 'crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { pool } from '../../db.js';
import { logger } from '../../logger.js';

export const GUEST_COOKIE = 'ls_guest';
/** 395 days: a browser keeps a cookie at most 400, and a guest of last New Year is still the same guest. */
export const GUEST_COOKIE_MAX_AGE = 395 * 24 * 60 * 60;
const GUEST_ID_RE = /^g[A-Za-z0-9_-]{20,40}$/;

/** A fresh guest id: «g» and 24 url-safe characters. */
export function newGuestId(): string {
  return `g${randomBytes(18).toString('base64url')}`;
}

export const isGuestId = (value: unknown): value is string => typeof value === 'string' && GUEST_ID_RE.test(value);

/** The guest id the request carries, when it is one of ours. */
export function guestIdOf(request: Pick<FastifyRequest, 'headers'>): string | null {
  const header = request.headers.cookie;
  if (typeof header !== 'string' || !header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== GUEST_COOKIE) continue;
    const value = part.slice(eq + 1).trim();
    return isGuestId(value) ? value : null;
  }
  return null;
}

export function guestCookieHeader(guestId: string): string {
  return `${GUEST_COOKIE}=${guestId}; Path=/; Max-Age=${GUEST_COOKIE_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`;
}

// ── Which stores share — read once a minute, not on every open ──────────────

const CACHE_MS = 60_000;
let cache: { at: number; ids: Set<number> } | null = null;

/** Test seam, and what the super admin's switch calls so it works at once. */
export function resetPeopleShareCache(): void {
  cache = null;
}

export async function storeSharesPeople(storeId: number): Promise<boolean> {
  const now = Date.now();
  if (!cache || now - cache.at > CACHE_MS) {
    const rows = await pool.query(`SELECT id FROM pos_stores WHERE people_share = TRUE`);
    cache = { at: now, ids: new Set(rows.rows.map((r) => Number(r.id))) };
  }
  return cache.ids.has(storeId);
}

/**
 * The guest id for this open of the menu of `storeId`: the one the browser has,
 * or a new one — and the cookie renewed either way. Null for a store that does
 * not share, and for anything that goes wrong.
 */
export async function guestForMenuOpen(request: FastifyRequest, reply: FastifyReply, storeId: number): Promise<string | null> {
  try {
    if (!(await storeSharesPeople(storeId))) return null;
    const guestId = guestIdOf(request) ?? newGuestId();
    reply.header('Set-Cookie', guestCookieHeader(guestId));
    return guestId;
  } catch (error) {
    logger.warn('Guest cookie skipped', { storeId, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

/**
 * The guest's id for a row this request writes from the menu: the cookie the
 * browser carries, and only for a store that shares. Null for anything else,
 * and for anything that goes wrong — it never fails the guest's write.
 */
export async function guestIdForStore(request: Pick<FastifyRequest, 'headers'>, storeId: number): Promise<string | null> {
  try {
    const guestId = guestIdOf(request);
    return guestId && (await storeSharesPeople(storeId)) ? guestId : null;
  } catch (error) {
    logger.warn('Guest id skipped', { storeId, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

/** Rows a guest makes from the menu, by their `client_uuid`, that carry the guest's id. */
type GuestTable = 'pos_guest_orders' | 'pos_guest_feedback';

function tagGuestRow(
  table: GuestTable,
  request: Pick<FastifyRequest, 'headers'>,
  storeId: number,
  clientUuid: unknown
): Promise<void> {
  const guestId = guestIdOf(request);
  if (!guestId || typeof clientUuid !== 'string') return Promise.resolve();
  return storeSharesPeople(storeId)
    .then((shares) =>
      shares
        ? pool.query(
            `UPDATE ${table} SET guest_id = $3
              WHERE store_id = $1 AND client_uuid::text = lower($2) AND guest_id IS NULL`,
            [storeId, clientUuid.trim(), guestId]
          )
        : null
    )
    .then(() => undefined)
    .catch((error: unknown) => {
      logger.warn('Guest row not tagged', { table, storeId, error: error instanceof Error ? error.message : String(error) });
    });
}

/**
 * A guest's order (Q6) gets the guest's id — for a store that shares, when the
 * browser carries one. In the tail of the response, like the menu open.
 */
export function tagGuestOrder(request: Pick<FastifyRequest, 'headers'>, storeId: number, clientUuid: unknown): Promise<void> {
  return tagGuestRow('pos_guest_orders', request, storeId, clientUuid);
}

/** A guest's feedback (F3) gets the guest's id the same way, so the review joins the person. */
export function tagGuestFeedback(request: Pick<FastifyRequest, 'headers'>, storeId: number, clientUuid: unknown): Promise<void> {
  return tagGuestRow('pos_guest_feedback', request, storeId, clientUuid);
}
