// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: see LICENSE for the contact.

// src/pos/people-share/shop-guest.ts — the guest's mark on the online store's
// storefront, and its quiet trip through the transport site's hop page.
//
// The storefront (`shop/`) is a service of its own with no secret and no
// settings: it keeps the guest's two cookies on its own address and asks this
// API what to do. The secret that signs the trip and the write of the pair
// «guest — the transport site's browser» stay here, built from the same pieces
// the QR menu uses (hop.ts, guest-cookie.ts, menu-opens.service.ts):
//
//   shopGuestHop   — «does this browser go out through malin.kiev.ua now?»:
//                    the address of the hop page and a token signed for this
//                    guest, or nothing. The storefront builds the way back
//                    itself, with the token in `_hop`;
//   shopGuestLink  — the browser came back with the transport site's id in
//                    `_w`: check the token, keep the pair;
//   shopGuestOpen  — the guest opened a browsing page: one row for the people
//                    base (`pos_shop_opens`, migration `pos_shop_guest_mark`).
//
// Nothing happens for a store whose `people_share` the super admin has not
// switched on; nothing for a messenger's preview or a crawler (the menu's own
// list, `isPreviewAgent`); and nothing here may fail the storefront — a
// database that does not answer is «no mark», never an error in front of a
// buyer. The storefront, for its part, opens its pages as before when this
// API does not answer.

import type { FastifyRequest } from 'fastify';
import { pool } from '../../db.js';
import { logger } from '../../logger.js';
import { cleanTag, isPreviewAgent } from '../menu-opens.service.js';
import { isGuestId, storeSharesPeople } from './guest-cookie.js';
import { hopConfig, hopToken, hopTokenValid, linkGuestWeb, WEB_ID_RE, type HopConfig } from './hop.js';

// The two writes of this file are open to anyone who can reach the API — the
// storefront is only the caller that means well — so each has a ceiling per
// minute. In process memory: right for the one-replica API
// (TechDocs/POS_SINGLE_INSTANCE.md), and with a second replica the ceilings
// merely double.
const WINDOW_MS = 60_000;
/** Opens one store's storefront may write in a minute: far more than a living crowd, far less than a script. */
export const OPEN_LIMIT_PER_STORE = 1200;
/** …and one guest mark may: a person opens a page a second at most. */
export const OPEN_LIMIT_PER_GUEST = 60;
/** Browsers one store may link in a minute: each makes the trip once a month. */
export const LINK_LIMIT_PER_STORE = 300;

const windows = new Map<string, { start: number; count: number }>();

/** Test seam: forget every window. */
export function resetShopGuestLimits(): void {
  windows.clear();
}

function take(key: string, limit: number, now: number): boolean {
  const current = windows.get(key);
  if (!current || now - current.start >= WINDOW_MS) {
    windows.set(key, { start: now, count: 1 });
    return true;
  }
  if (current.count >= limit) return false;
  current.count += 1;
  return true;
}

/** The pages a guest browses — never the cart, the checkout or an order. */
export const SHOP_PAGES = ['home', 'category', 'product', 'search', 'info'] as const;
export type ShopPage = (typeof SHOP_PAGES)[number];

/** The header the storefront's order relay carries the guest's mark in. */
export const SHOP_GUEST_HEADER = 'x-shop-guest';

const asRecord = (body: unknown): Record<string, unknown> =>
  body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};

/** A product id as the storefront writes it: a whole number, or its digits. */
function productIdOf(raw: unknown): number | null {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d{1,12}$/.test(raw) ? Number(raw) : NaN;
  return Number.isInteger(n) && n > 0 && n < 1e12 ? n : null;
}

/**
 * Whether the storefront of this store puts the mark on its guests: the store
 * shares them. Never throws — it is read for every shop description.
 */
export async function shopGuestMark(storeId: number): Promise<boolean> {
  try {
    return await storeSharesPeople(storeId);
  } catch (error) {
    logger.warn('Shop guest mark skipped', { storeId, error: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

// ── the trip out ─────────────────────────────────────────────────────────

export interface ShopHop {
  /** The hop page (`PEOPLE_HOP_URL`); the storefront adds `?ret=<the way back>`. */
  url: string;
  /** `<unix seconds>.<signature>` for this guest, for the way back's `_hop`. */
  token: string;
}

/**
 * The trip for `body.guest_id`, or null when there is none to make: no store
 * sharing, no `PEOPLE_HOP_URL` or secret, a guest id that is not ours, a
 * preview or crawler (`body.ua`, the visitor's own User-Agent).
 */
export async function shopGuestHop(
  storeId: number,
  body: unknown,
  options: { cfg?: HopConfig | null; nowS?: number } = {}
): Promise<ShopHop | null> {
  const input = asRecord(body);
  if (!isGuestId(input.guest_id) || isPreviewAgent(input.ua)) return null;
  if (!(await shopGuestMark(storeId))) return null;
  const cfg = options.cfg === undefined ? hopConfig() : options.cfg;
  if (!cfg) return null;
  const nowS = options.nowS ?? Math.floor(Date.now() / 1000);
  return { url: cfg.url, token: hopToken(cfg.secret, input.guest_id, nowS) };
}

// ── the way back ─────────────────────────────────────────────────────────

/**
 * Keep the pair a trip back brought. True when the token is this guest's, fresh
 * and signed by us and the transport site's id is one it hands out — the pair
 * is then the browser's (a repeat of the same id changes nothing). False for
 * anything else, a missing id included: the storefront opens the page as it
 * is. Null when there is nothing to link at all (no store sharing, no secret).
 */
export async function shopGuestLink(
  storeId: number,
  body: unknown,
  options: { cfg?: HopConfig | null; nowS?: number } = {}
): Promise<boolean | null> {
  const input = asRecord(body);
  if (!(await shopGuestMark(storeId))) return null;
  const cfg = options.cfg === undefined ? hopConfig() : options.cfg;
  if (!cfg) return null;
  const nowS = options.nowS ?? Math.floor(Date.now() / 1000);
  if (!isGuestId(input.guest_id) || !hopTokenValid(cfg.secret, input.guest_id, input.token, nowS)) return false;
  if (typeof input.web_id !== 'string' || !WEB_ID_RE.test(input.web_id)) return false;
  // A token costs nothing to ask for, so what a store may write in a minute has a ceiling.
  if (!take(`l:${storeId}`, LINK_LIMIT_PER_STORE, Date.now())) return false;
  try {
    await linkGuestWeb(input.guest_id, input.web_id);
    return true;
  } catch (error) {
    logger.warn('Shop guest not linked', { storeId, error: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

// ── a page opened ────────────────────────────────────────────────────────

function takeOpenSlot(storeId: number, guestId: string, now: number): boolean {
  if (windows.size > 20_000) {
    for (const [key, w] of windows) if (now - w.start >= WINDOW_MS) windows.delete(key);
  }
  // The guest first: one that is refused must not spend the store's budget.
  return take(`g:${storeId}:${guestId}`, OPEN_LIMIT_PER_GUEST, now) && take(`s:${storeId}`, OPEN_LIMIT_PER_STORE, now);
}

/**
 * One row for a page a guest opened. True when it was written. Not written —
 * and nothing said about it — for a store that does not share, a preview or
 * crawler, a guest id that is not ours, a page that is not one a guest browses
 * (a product page names its product), or a store or guest over its minute's
 * limit. The product must be this store's, else the row says no product.
 */
export async function shopGuestOpen(storeId: number, body: unknown, now = Date.now()): Promise<boolean> {
  const input = asRecord(body);
  if (!isGuestId(input.guest_id) || isPreviewAgent(input.ua)) return false;
  const page = SHOP_PAGES.find((p) => p === input.page);
  if (!page) return false;
  const productId = page === 'product' ? productIdOf(input.product_id) : null;
  if (page === 'product' && productId === null) return false;
  if (!(await shopGuestMark(storeId))) return false;
  if (!takeOpenSlot(storeId, input.guest_id, now)) return false;
  try {
    await pool.query(
      `INSERT INTO pos_shop_opens (store_id, guest_id, page, product_id, tag)
       VALUES ($1, $2, $3, (SELECT id FROM pos_products WHERE id = $4 AND store_id = $1), $5)`,
      [storeId, input.guest_id, page, productId, cleanTag(input.tag)]
    );
    return true;
  } catch (error) {
    logger.warn('Shop open not recorded', { storeId, error: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

// ── an order ─────────────────────────────────────────────────────────────

/**
 * The guest's mark an order carries: what the storefront's relay put in
 * `X-Shop-Guest`, and only for a store that shares. Null for anything else,
 * and for anything that goes wrong — it never fails the buyer's order.
 */
export async function shopGuestOfRequest(request: Pick<FastifyRequest, 'headers'>, storeId: number): Promise<string | null> {
  const raw = request.headers[SHOP_GUEST_HEADER];
  const guestId = typeof raw === 'string' ? raw.trim() : '';
  if (!isGuestId(guestId)) return null;
  return (await shopGuestMark(storeId)) ? guestId : null;
}
