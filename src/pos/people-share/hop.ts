// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/people-share/hop.ts — the guest's quiet trip through the transport
// site, so the people base knows the menu's guest and the stops' visitor are
// one person (TechDocs/POS_PEOPLE_SHARE.md, «Склейка»).
//
// The first time a browser opens the menu of a store that shares its guests —
// and again once `HOP_REPEAT_DAYS` have passed since its last trip — the menu
// answers 302 to `PEOPLE_HOP_URL` (malin.kiev.ua/hop.html) with the menu's own
// address in `ret`. That page reads the transport site's anonymous browser id
// from its own storage and sends the browser straight back with `_w=<that id>`.
// The menu checks the signed `_hop` it put in `ret`, keeps the pair, and
// answers 302 to the clean address — the guest sees the menu, a fraction of a
// second later than usual, and nothing else.
//
//   — once a month per browser, not once for good: what the trip leaves behind
//     fades. Meta forgets a browser it has not seen at the pixel for a while
//     (hop.html sends the `MenuOpen` beacon on every trip), and the transport
//     site's id is only as old as that browser's storage — one that was
//     cleared hands out a new id, which the pair must follow;
//   — the `ls_hop` cookie is set on the way out, whatever happens after, and
//     its value is the time of that trip. A cookie with no time in it (the
//     first version wrote `1`) is a trip nobody can date, so it goes again;
//   — never for a messenger's preview, a crawler, or a fetch of anything that
//     is not a page;
//   — `_hop` is HMAC(PEOPLE_INGEST_SECRET, guest id + time), good for 10
//     minutes: a pasted link that still carries `_w` links nobody, and a
//     browser without cookies is not sent round again;
//   — off without `PEOPLE_HOP_URL` (https) and `PEOPLE_INGEST_SECRET`.

import { createHmac, timingSafeEqual } from 'crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { pool } from '../../db.js';
import { logger } from '../../logger.js';
import { isPreviewAgent } from '../menu-opens.service.js';
import { publicBaseUrl } from '../public-menu/urls.js';

export const HOP_COOKIE = 'ls_hop';
const HOP_COOKIE_MAX_AGE = 395 * 24 * 60 * 60;
/** A browser makes the trip again once this many days have passed since its last one. */
export const HOP_REPEAT_DAYS = 30;
const HOP_REPEAT_S = HOP_REPEAT_DAYS * 24 * 60 * 60;
const HOP_TTL_S = 600;
/** The transport site's browser id (its `visitorId()`): a UUID, or its fallback. */
export const WEB_ID_RE = /^[A-Za-z0-9-]{8,64}$/;

export interface HopConfig {
  url: string;
  secret: string;
}

export function hopConfig(env: NodeJS.ProcessEnv = process.env): HopConfig | null {
  const url = env.PEOPLE_HOP_URL?.trim();
  const secret = env.PEOPLE_INGEST_SECRET?.trim();
  if (!url || !secret) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.search || parsed.hash) return null;
  } catch {
    return null;
  }
  return { url, secret };
}

export function hopSignature(secret: string, guestId: string, ts: number): string {
  return createHmac('sha256', secret).update(`hop.${guestId}.${ts}`).digest('base64url').slice(0, 22);
}

/** `<unix seconds>.<signature>` for this guest, now. */
export function hopToken(secret: string, guestId: string, nowS: number): string {
  return `${nowS}.${hopSignature(secret, guestId, nowS)}`;
}

export function hopTokenValid(secret: string, guestId: string, token: unknown, nowS: number): boolean {
  if (typeof token !== 'string') return false;
  const m = /^(\d{9,11})\.([A-Za-z0-9_-]{22})$/.exec(token);
  if (!m) return false;
  const ts = Number(m[1]);
  if (nowS - ts > HOP_TTL_S || ts - nowS > 60) return false;
  const want = Buffer.from(hopSignature(secret, guestId, ts));
  const got = Buffer.from(m[2]);
  return want.length === got.length && timingSafeEqual(want, got);
}

function cookieValue(request: Pick<FastifyRequest, 'headers'>, name: string): string | null {
  const header = request.headers.cookie;
  if (typeof header !== 'string') return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq >= 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

/**
 * When this browser last went out, in unix seconds — what its `ls_hop` cookie
 * says. Null for no cookie, for one without a time (the first version's `1`)
 * and for a time that has not come yet: none of them dates a trip.
 */
export function lastHopAt(request: Pick<FastifyRequest, 'headers'>, nowS: number): number | null {
  const value = cookieValue(request, HOP_COOKIE);
  if (!value || !/^\d{9,11}$/.test(value)) return null;
  const at = Number(value);
  return at <= nowS + 60 ? at : null;
}

/** Whether this browser owes a trip: it never made one we can date, or the last was over `HOP_REPEAT_DAYS` ago. */
export function hopDue(request: Pick<FastifyRequest, 'headers'>, nowS: number): boolean {
  const at = lastHopAt(request, nowS);
  return at === null || nowS - at > HOP_REPEAT_S;
}

/** A person opening a page: the browser says it wants HTML, and it is no preview or crawler. */
export function isPageNavigation(request: Pick<FastifyRequest, 'headers'>): boolean {
  const { headers } = request;
  if (isPreviewAgent(headers['user-agent'])) return false;
  const dest = headers['sec-fetch-dest'];
  if (typeof dest === 'string') return dest === 'document';
  const accept = headers.accept;
  return typeof accept === 'string' && accept.includes('text/html');
}

/** The request's own path and query, with the hop's two parameters taken out. */
export function withoutHopParams(rawUrl: string): string {
  const url = new URL(rawUrl, 'http://x');
  url.searchParams.delete('_hop');
  url.searchParams.delete('_w');
  return `${url.pathname}${url.search}`;
}

/** The cookie of a trip that leaves at `nowS`: its value is that time, so the next trip is counted from it. */
export function hopCookieHeader(nowS: number): string {
  return `${HOP_COOKIE}=${nowS}; Path=/; Max-Age=${HOP_COOKIE_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`;
}

/**
 * Keep the pair «guest cookie — the transport site's browser id» a trip back
 * from the transport site brought, for the menu and for a storefront alike.
 * A later trip may bring another id — the transport site's storage was cleared
 * in between. The pair follows the id the browser has now; the people base
 * already holds the earlier one and joins both to one person. The same id
 * again changes nothing, and the first trip's `created_at` stays.
 */
export async function linkGuestWeb(guestId: string, webId: string): Promise<void> {
  await pool.query(
    `INSERT INTO pos_people_guest_web (guest_id, web_id) VALUES ($1, $2)
     ON CONFLICT (guest_id) DO UPDATE SET web_id = EXCLUDED.web_id
       WHERE pos_people_guest_web.web_id <> EXCLUDED.web_id`,
    [guestId, webId]
  );
}

/**
 * Run before the menu page counts its open. Answers a 302 and returns true when
 * the page must not be sent: the trip out, or the clean return. `guestId` is
 * what `guestForMenuOpen` gave — null for a store that does not share.
 */
export async function hopForMenuOpen(
  request: FastifyRequest,
  reply: FastifyReply,
  guestId: string | null,
  options: { cfg?: HopConfig | null; nowS?: number } = {}
): Promise<boolean> {
  if (!guestId) return false;
  const cfg = options.cfg === undefined ? hopConfig() : options.cfg;
  if (!cfg) return false;
  const nowS = options.nowS ?? Math.floor(Date.now() / 1000);
  const query = (request.query ?? {}) as Record<string, unknown>;
  try {
    if (query._hop !== undefined) {
      // Back from the transport site. A token that is not this browser's —
      // a pasted link, a browser that dropped the cookie — is left alone and
      // the page opens as it is: no second trip, nothing linked.
      if (!hopTokenValid(cfg.secret, guestId, query._hop, nowS)) return false;
      const webId = typeof query._w === 'string' && WEB_ID_RE.test(query._w) ? query._w : null;
      if (webId) await linkGuestWeb(guestId, webId);
      reply.code(302).header('Location', withoutHopParams(request.url)).header('Cache-Control', 'no-store').send();
      return true;
    }
    if (!hopDue(request, nowS) || !isPageNavigation(request)) return false;
    // Only on the menu's own address: the cookie lives there, and so must the
    // return (a store's other domain keeps its guests unlinked).
    const base = new URL(`${publicBaseUrl()}/`);
    if (String(request.headers.host ?? '').toLowerCase() !== base.host) return false;
    const back = new URL(request.url, base);
    back.searchParams.delete('_w');
    back.searchParams.set('_hop', hopToken(cfg.secret, guestId, nowS));
    const out = new URL(cfg.url);
    out.searchParams.set('ret', back.toString());
    reply
      .code(302)
      .header('Set-Cookie', hopCookieHeader(nowS))
      .header('Location', out.toString())
      .header('Cache-Control', 'no-store')
      .header('Referrer-Policy', 'no-referrer')
      .send();
    return true;
  } catch (error) {
    logger.warn('Guest hop skipped', { error: error instanceof Error ? error.message : String(error) });
    return false;
  }
}
