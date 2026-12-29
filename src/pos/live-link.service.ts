// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/live-link.service.ts — path (в) of the broadcast desk (track ЕФ,
// phase ЕФ5, TechDocs/POS_LIVE_DESK.md §6.4, §7, §15): every buyer of a
// broadcast gets a personal link to their cart on the storefront, and the
// cart becomes an ordinary site order with `source = 'live'`.
//
// Rules that are easy to get backwards:
//
// - **The token names a buyer, not a cart.** It is made the first time the
//   desk asks for it and never changes; what the page shows is the buyer's
//   claims of that store that hold RIGHT NOW (any broadcast) — so a link sent
//   last week still opens, and shows whatever holds today.
// - **The page orders exactly what it showed.** The buyer's browser sends the
//   claim ids it drew; anything else holding now (a claim the desk added, one
//   that lapsed, one cancelled) is a 409 `stale_cart` and the page reloads —
//   never an order for goods the buyer did not see. So is another sum than the
//   page showed (`shown_total_cents`, ЕФ10): a price may change under it.
// - **The hold moves, it is not taken again.** In one transaction the claims
//   become `ordered` (they stop holding) and the order is written (it starts
//   holding, for the online store's own `hold_minutes`). `pos_stock_reserved`
//   counts both, so nothing reads the goods free in between and no shelf is
//   locked — the claims already hold them.
// - **Every way of being wrong is the same 404**: no store, no online store,
//   a switched-off storefront, an unknown token, another store's token.
// - **The cart is what the till can sell as it is** (`SHOP_ORDERABLE_SQL`):
//   a hold on an archived, excise, weighed, unpriced or must-ask product is
//   not ordered from the page — the page names it apart, the seller settles it.
//   Hidden from the site's catalogue is no reason: the seller sold it on air.
// - **The page calls the goods as the website does** (`online_name`, migration
//   153); the desk, the order the shop packs and the receipt keep the till's
//   name.
// - **At most `CART_MAX_CLAIMS` at once, the oldest**: the page shows them
//   and says more follow; the order takes exactly those, the rest keep holding
//   and the page shows them next.
// - **A repeated key is the same order, even mid-flight**: a retry that waited
//   on the buyer's lock while the first attempt committed finds that order
//   again under the lock, rather than «nothing holds».
// - **The rate limits count real attempts only**: an unknown token, a changed
//   cart or nothing held takes no slot of the store's or the phone's window.
// - **«Opened» is the page's own word** (`POST …/seen` from its script): a
//   messenger fetching the link for a preview does not run it.

import { randomBytes } from 'crypto';
import { pool } from '../db.js';
import { logger } from '../logger.js';
import { emitClaims, LiveDeskError, readLiveSettings, removeBuyerClaimTx } from './live-desk.service.js';
import { safeImageUrl } from './public-menu/menu.service.js';
import { primaryDomainOf } from './store-domains.service.js';
import { SHOP_NAME_SQL, SHOP_ORDERABLE_SQL } from './online-store/sql.js';
import { thumbUrlOf } from './uploads.service.js';
import {
  buyerView,
  cleanOrder,
  findByUuid,
  isUniqueViolation,
  OnlineOrderError,
  orderNumberText,
  STATUS_WORDS,
  takeOrderSlots,
  writeOrderTx,
  type BuyerOrderView,
  type FreeRow,
  type OrderInput,
  type OrderStatus,
} from './online-store/orders.service.js';
import { ONLINE_STORE_MODULE, type ShopStore } from './online-store/settings.service.js';
import { storefrontCard } from './acquiring/settings.service.js';

type DbClient = { query: typeof pool.query };

/** Where the storefront lives for stores without a domain of their own (Д14). */
export function shopPublicBase(): string {
  const raw = (process.env.SHOP_PUBLIC_BASE ?? '').trim().replace(/\/+$/, '');
  return /^https?:\/\/[^\s/]+$/.test(raw) ? raw : 'https://shop.the-live.shop';
}

/** 18 random bytes, base64url: 24 characters. */
export const LINK_TOKEN_RE = /^[A-Za-z0-9_-]{24}$/;
/** Buyers one request may ask links for («Посилання всім»). */
export const LINKS_MAX = 200;
/** Claims one cart may order at once. */
const CART_MAX_CLAIMS = 60;
/** The buyer's recent orders from the page, shown under the cart. */
const ORDERS_SHOWN = 5;
const ORDERS_DAYS = 30;

export function newLinkToken(): string {
  return randomBytes(18).toString('base64url');
}

function iso(value: unknown): string | null {
  return value == null ? null : new Date(value as string).toISOString();
}

function ownKey(obj: unknown, key: string): boolean {
  return !!obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key);
}

// ── the desk ────────────────────────────────────────────────────────

/**
 * The address a store's buyer links start with, or null when the store
 * does not sell online right now (no module, or the storefront switched off) —
 * then a link would open a 404, so the desk keeps its old message.
 */
export async function shopLinkBase(storeId: number): Promise<string | null> {
  const { rows } = await pool.query(
    `SELECT s.slug, s.module_remotes, COALESCE(o.enabled, FALSE) AS enabled
       FROM pos_stores s LEFT JOIN pos_online_store o ON o.store_id = s.id
      WHERE s.id = $1`,
    [storeId]
  );
  const row = rows[0];
  if (!row || row.enabled !== true || !ownKey(row.module_remotes, ONLINE_STORE_MODULE)) return null;
  const domain = await primaryDomainOf(storeId);
  return domain ? `https://${domain}` : `${shopPublicBase()}/${String(row.slug).toLowerCase()}`;
}

export interface LiveBuyerLink {
  buyer_id: number;
  url: string;
  given_at: string | null;
  opened_at: string | null;
}

/**
 * The buyers' links, a token made for whoever has none. `given` stamps
 * `link_given_at` — the desk is about to copy or share them. Buyers of other
 * stores are left out without a word (the ids came from this store's desk).
 */
export async function buyerLinks(
  storeId: number,
  rawIds: unknown,
  options: { given?: boolean } = {}
): Promise<LiveBuyerLink[]> {
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    throw new LiveDeskError(400, 'Оберіть покупців.', 'buyers_required');
  }
  if (rawIds.length > LINKS_MAX) {
    throw new LiveDeskError(400, `Не більше ${LINKS_MAX} покупців за раз.`, 'too_many_buyers');
  }
  const ids = [...new Set(rawIds.map(Number))];
  if (ids.some((id) => !Number.isInteger(id) || id <= 0)) {
    throw new LiveDeskError(400, 'Некоректний покупець.', 'bad_buyer');
  }
  const base = await shopLinkBase(storeId);
  if (!base) {
    throw new LiveDeskError(
      409,
      'Особисті посилання працюють, коли в магазині увімкнено інтернет-магазин — підключіть модуль «Інтернет-магазин» і ввімкніть вітрину.',
      'shop_off'
    );
  }
  if (!(await readLiveSettings(pool, storeId)).paths.link) {
    throw new LiveDeskError(
      409,
      'Посилання від продавчині вимкнено в налаштуваннях ефіру — увімкніть їх там, щоб надсилати покупцям.',
      'path_off'
    );
  }
  // A token is made once; a race between two desks is settled by the
  // COALESCE — the second keeps the first one's token.
  for (const id of ids) {
    await pool.query(
      `UPDATE pos_live_buyers SET link_token = COALESCE(link_token, $3) WHERE id = $1 AND store_id = $2`,
      [id, storeId, newLinkToken()]
    );
  }
  const { rows } = await pool.query(
    `UPDATE pos_live_buyers
        SET link_given_at = CASE WHEN $3 THEN NOW() ELSE link_given_at END
      WHERE store_id = $1 AND id = ANY($2::bigint[])
      RETURNING id, link_token, link_given_at, link_opened_at`,
    [storeId, ids, options.given === true]
  );
  const byId = new Map(rows.map((row) => [Number(row.id), row]));
  return ids
    .filter((id) => byId.has(id))
    .map((id) => {
      const row = byId.get(id)!;
      return {
        buyer_id: id,
        url: `${base}/l/${String(row.link_token)}`,
        given_at: iso(row.link_given_at),
        opened_at: iso(row.link_opened_at),
      };
    });
}

/** An order a broadcast's claim became, as the desk shows it. */
export interface LiveDeskOrder {
  id: number;
  number: string;
  status: OrderStatus;
  status_text: string;
  /** A sale closed it: paid at the till or rung before the parcel left. */
  sold: boolean;
  /**
   * The buyer has paid. Not the same as `sold`: cash on delivery is rung
   * before the parcel leaves and paid only when the buyer collects it, so such
   * an order is paid once it is `done`; every other way of paying is rung once
   * the money is in (a transfer confirmed, the shop's counter).
   */
  paid: boolean;
  total_cents: number;
  /** How the buyer chose to pay (`cod_np`, `card_online`, …). */
  payment: string;
  /**
   * ЕФ10-Г: the card payment of an order paid by card on the site, as its
   * buyer reads it (`awaiting` — not paid yet, `pending` — the bank thinks,
   * `paid`, `failed`, `expired`, `reversed`); null for any other way to pay.
   */
  card: CardState | null;
}

export type CardState = 'awaiting' | 'pending' | 'paid' | 'failed' | 'expired' | 'reversed';

/**
 * The state of an order's card payment, for `o` — the attempt that counts is
 * the paid or returned one, else the newest; an open attempt past its end
 * reads `expired` (the reconcile closes it in a minute). The same rule as the
 * buyer's own page (`cardPaymentView`).
 */
export const CARD_STATE_SQL = `CASE WHEN o.payment <> 'card_online' THEN NULL ELSE COALESCE((
      SELECT CASE WHEN p.state IN ('created', 'pending') AND p.expires_at <= NOW() THEN 'expired'
                  WHEN p.state = 'created' THEN 'awaiting'
                  ELSE p.state END
        FROM pos_online_payments p
       WHERE p.order_id = o.id
       ORDER BY (p.state IN ('paid', 'reversed')) DESC, p.id DESC
       LIMIT 1), 'awaiting') END`;

/** An order row read with `CARD_STATE_SQL AS card`, as the desk shows it. */
export function deskOrderOf(row: Record<string, unknown>): LiveDeskOrder {
  const status = row.status as OrderStatus;
  const sold = row.sale_id != null;
  const card = (row.card as CardState | null) ?? null;
  return {
    id: Number(row.id),
    number: orderNumberText(Number(row.number)),
    status,
    status_text: STATUS_WORDS[status],
    sold,
    // ЕФ10-Г: a card payment is the money in, rung or not (a receipt at
    // handover comes later); a returned one is not. A card order the shop
    // sold another way (the buyer paid cash at the counter) is paid by that sale.
    paid:
      card === 'reversed'
        ? false
        : card === 'paid' || (sold && (row.payment !== 'cod_np' || status === 'done')),
    total_cents: Number(row.total_cents),
    payment: String(row.payment),
    card,
  };
}

/**
 * ЕФ10-Г: card payment as the storefront offers it to an ordinary buyer — on
 * the store's real keys only (a test pair offers it to the owner's link, not
 * to a buyer the message goes to) — or null. `child_cards`: the owner's
 * switch for the state child payment cards (ОП §6.3).
 */
export interface CardOffer {
  child_cards: boolean;
}

export async function cardOffer(storeId: number): Promise<CardOffer | null> {
  try {
    const { rows } = await pool.query(
      `SELECT s.module_remotes, o.enabled, o.payment_methods
         FROM pos_stores s LEFT JOIN pos_online_store o ON o.store_id = s.id
        WHERE s.id = $1`,
      [storeId]
    );
    const row = rows[0];
    if (!row?.enabled || !Array.isArray(row.payment_methods) || !row.payment_methods.includes('card_online')) return null;
    const card = await storefrontCard(storeId, row.module_remotes);
    return card ? { child_cards: card.child_cards } : null;
  } catch (error) {
    // The message only loses a line: never the desk.
    logger.warn('Live desk: could not read card payment', { storeId, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

/** What «Розбір» shows per buyer beside the goods (ЕФ5). */
export interface LiveDeskBuyer {
  id: number;
  link: { made: boolean; given_at: string | null; opened_at: string | null };
  /** The buyer found their cart themselves — a code in the chat from «Мої резерви» (ЕФ6). */
  verified_at: string | null;
}

export interface LiveDeskLinks {
  /** The storefront is on, so the desk may give links. */
  links: boolean;
  /**
   * «Мої резерви з ефіру» (ЕФ6) — the address for the shop's TikTok profile,
   * where buyers find their own holds; null while the storefront is off.
   */
  reserve_url: string | null;
  buyers: LiveDeskBuyer[];
  orders: LiveDeskOrder[];
  /** ЕФ10-Г: card payment the buyer's cart offers, for the message's line about it. */
  card_payment: CardOffer | null;
}

/** The link and order state of the buyers and orders a desk's claims name. */
export async function deskLinks(
  storeId: number,
  claims: ReadonlyArray<{ buyer: { id: number } | null; online_order_id: number | null }>
): Promise<LiveDeskLinks> {
  const buyerIds = [...new Set(claims.map((c) => c.buyer?.id).filter((id): id is number => id != null))];
  const orderIds = [...new Set(claims.map((c) => c.online_order_id).filter((id): id is number => id != null))];
  const [base, settings, buyers, orders, card] = await Promise.all([
    shopLinkBase(storeId),
    readLiveSettings(pool, storeId),
    buyerIds.length
      ? pool.query(
          `SELECT id, link_token IS NOT NULL AS made, link_given_at, link_opened_at, verified_at
             FROM pos_live_buyers WHERE store_id = $1 AND id = ANY($2::bigint[])`,
          [storeId, buyerIds]
        )
      : Promise.resolve({ rows: [] as Record<string, unknown>[] }),
    orderIds.length
      ? pool.query(
          `SELECT o.id, o.number, o.status, o.sale_id, o.payment, o.total_cents, ${CARD_STATE_SQL} AS card
             FROM pos_online_orders o WHERE o.store_id = $1 AND o.id = ANY($2::bigint[])`,
          [storeId, orderIds]
        )
      : Promise.resolve({ rows: [] as Record<string, unknown>[] }),
    cardOffer(storeId),
  ]);
  return {
    // ЕФ8: a way the owner switched off is not offered.
    links: base != null && settings.paths.link,
    // ЕФ10: the same page opens a cart by nick, so it is the profile's address then too.
    reserve_url: base && (settings.paths.reserves || settings.nick_cart) ? `${base}/live` : null,
    buyers: buyers.rows.map((row) => ({
      id: Number(row.id),
      link: { made: row.made === true, given_at: iso(row.link_given_at), opened_at: iso(row.link_opened_at) },
      verified_at: iso(row.verified_at),
    })),
    orders: orders.rows.map(deskOrderOf),
    card_payment: card,
  };
}

// ── the buyer's page ────────────────────────────────────────────────

export interface LiveCartItem {
  claim_id: number;
  product_id: number;
  variant_id: number;
  name: string;
  label: string;
  quantity: number;
  price_cents: number;
  compare_at_cents: number | null;
  image_url: string | null;
  thumb_url: string | null;
}

/** What `/<code>/l/<token>` shows. No phone, no comment text, nothing of the shop's staff. */
export interface LiveCartView {
  /** The name the buyer wrote under in the broadcast (or the shop's name for them). */
  /**
   * `day_key` (ЕФ10, Е19): opened by «Кошик за ніком» — a key that lives a day,
   * so the page must not remember it as the device's cart.
   */
  buyer: { name: string | null; asks_handle?: boolean; contact_known?: boolean; day_key?: boolean };
  items: LiveCartItem[];
  total_cents: number;
  /** Some of the goods are held by a broadcast still on: they hold until it ends and then some. */
  live: boolean;
  /**
   * The earliest end among the holds shown that have one — while `live` too,
   * when goods of an earlier, ended broadcast sit in the same cart.
   */
  hold_until: string | null;
  /** More holds than one order takes: they show here after this order. */
  more: boolean;
  /** Holds the page cannot order (`SHOP_ORDERABLE_SQL`): the seller settles them. */
  other: Array<{ name: string; label: string }>;
  /**
   * ЕФ8: the buyer is «лише після оплати» and someone else took these first —
   * the claim holds nothing, so it is not in the cart.
   */
  taken: Array<{ name: string; label: string }>;
  /** ЕФ8: what is in the cart is not held for this buyer — the first to order takes it. */
  first_paid: boolean;
  waitlist: Array<{ name: string; label: string; position: number }>;
  orders: Array<{ client_uuid: string; number: string; status_text: string; total_cents: number; created_at: string }>;
}

export interface TokenBuyer {
  id: number;
  handle: string | null;
  nickname: string | null;
  display_name: string | null;
  claimed_handle: string | null;
  phone: string | null;
  /** The key «Кошик за ніком» gave (ЕФ10, Е19) opened it, not the buyer's own link. */
  by_nick: boolean;
}

/**
 * The buyer a page's token opens: their own link, or a day's key found by
 * nick. A key opens only while the cart is tied to no phone, or to the one the
 * key was given for — whoever knew just the nick is out once the buyer's phone
 * is known.
 */
export async function buyerByToken(
  client: DbClient,
  storeId: number,
  rawToken: unknown,
  lock = false,
  step = 0
): Promise<TokenBuyer | null> {
  if (typeof rawToken !== 'string' || !LINK_TOKEN_RE.test(rawToken)) return null;
  const read = `SELECT t.id, t.handle, t.nickname, t.display_name, t.claimed_handle, t.phone, t.merged_into_id`;
  const forUpdate = lock ? ' FOR UPDATE OF t' : '';
  // ЕФ10: a buyer the shop joined into another opens that other one's cart.
  let { rows } = await client.query(
    `${read}, NULL AS key_phone, FALSE AS by_nick
       FROM pos_live_buyers b
       JOIN pos_live_buyers t ON t.id = COALESCE(b.merged_into_id, b.id)
      WHERE b.store_id = $1 AND b.link_token = $2${forUpdate}`,
    [storeId, rawToken]
  );
  if (!rows[0]) {
    ({ rows } = await client.query(
      `${read}, k.phone AS key_phone, TRUE AS by_nick
         FROM pos_live_nick_keys k
         JOIN pos_live_buyers b ON b.id = k.buyer_id
         JOIN pos_live_buyers t ON t.id = COALESCE(b.merged_into_id, b.id)
        WHERE k.store_id = $1 AND k.token = $2 AND k.expires_at > NOW()${forUpdate}`,
      [storeId, rawToken]
    ));
  }
  const row = rows[0];
  if (!row) return null;
  // Joined into another while the lock was waited for: that other one's cart.
  if (row.merged_into_id != null) return step < 5 ? buyerByToken(client, storeId, rawToken, lock, step + 1) : null;
  if (row.by_nick === true && row.phone != null && row.phone !== row.key_phone) return null;
  return {
    id: Number(row.id),
    handle: row.handle ?? null,
    nickname: row.nickname ?? null,
    display_name: row.display_name ?? null,
    claimed_handle: row.claimed_handle ?? null,
    phone: row.phone ?? null,
    by_nick: row.by_nick === true,
  };
}

interface HeldRow extends FreeRow {
  claim_id: number;
  /** ЕФ10, Е22: the price agreed with the buyer for one unit, or null — the card's. */
  claim_price_cents: number | null;
  product_id: number;
  quantity: number;
  expires_at: string | null;
  image_url: string | null;
}

/**
 * The buyer's claims that hold right now and can be ordered, oldest first:
 * up to one more than a cart takes, so the caller knows whether more follow.
 */
async function heldClaims(client: DbClient, storeId: number, buyerId: number, lock = false): Promise<HeldRow[]> {
  const { rows } = await client.query(
    `SELECT c.id AS claim_id, c.variant_id, c.quantity, c.expires_at, c.price_cents AS claim_price_cents,
            p.id AS product_id, p.name AS product_name, p.online_name, p.image_url,
            v.label, v.price_cents, v.compare_at_cents
       FROM pos_live_claims c
       JOIN pos_variants v ON v.id = c.variant_id
       JOIN pos_products p ON p.id = v.product_id
      WHERE c.store_id = $1 AND c.buyer_id = $2 AND c.status = 'held'
        AND (c.expires_at IS NULL OR c.expires_at > NOW())
        AND ${SHOP_ORDERABLE_SQL}
        AND (NOT c.soft OR ${SOFT_FREE_SQL})
      ORDER BY c.created_at, c.id
      LIMIT ${CART_MAX_CLAIMS + 1}${lock ? ' FOR UPDATE OF c' : ''}`,
    [storeId, buyerId]
  );
  return rows.map((row) => ({
    claim_id: Number(row.claim_id),
    claim_price_cents: row.claim_price_cents == null ? null : Number(row.claim_price_cents),
    product_id: Number(row.product_id),
    variant_id: Number(row.variant_id),
    quantity: Number(row.quantity),
    expires_at: iso(row.expires_at),
    product_name: String(row.product_name),
    online_name: row.online_name ?? null,
    label: String(row.label ?? ''),
    price_cents: Number(row.price_cents),
    compare_at_cents: row.compare_at_cents == null ? null : Number(row.compare_at_cents),
    free: 0,
    image_url: row.image_url ?? null,
  }));
}

/** What is free of a claim's variant: the shelf less every reserve (a soft claim is none). */
const SHELF_FREE_SQL = `(
  COALESCE((SELECT s.quantity FROM pos_stock s WHERE s.variant_id = c.variant_id), 0)
  - COALESCE((SELECT r.reserved FROM pos_stock_reserved r
               WHERE r.variant_id = c.variant_id AND r.store_id = c.store_id), 0))`;

/**
 * A soft claim (ЕФ8, «лише після оплати») is orderable only while what it asks
 * for is free: it holds nothing itself, so the shelf less every reserve — and
 * less every OLDER soft claim of the same buyer on that variant, or two
 * «A12 104» on the last dress would both reach one order (2 of 1 on the shelf).
 */
const SOFT_FREE_SQL = `(
  ${SHELF_FREE_SQL}
  - COALESCE((SELECT SUM(e.quantity) FROM pos_live_claims e
               WHERE e.store_id = c.store_id AND e.buyer_id = c.buyer_id AND e.variant_id = c.variant_id
                 AND e.status = 'held' AND e.soft AND (e.expires_at IS NULL OR e.expires_at > NOW())
                 AND (e.created_at, e.id) < (c.created_at, c.id)), 0)
  >= c.quantity)`;

/**
 * A «лише після оплати» buyer's claims someone else took first: the shelf no
 * longer covers them. One that only repeats the buyer's own older claim on the
 * last unit is not «taken» — it is simply not offered twice.
 */
async function takenClaims(storeId: number, buyerId: number): Promise<Array<{ name: string; label: string }>> {
  const { rows } = await pool.query(
    `SELECT ${SHOP_NAME_SQL} AS product_name, v.label
       FROM pos_live_claims c
       JOIN pos_variants v ON v.id = c.variant_id
       JOIN pos_products p ON p.id = v.product_id
      WHERE c.store_id = $1 AND c.buyer_id = $2 AND c.status = 'held' AND c.soft
        AND (c.expires_at IS NULL OR c.expires_at > NOW())
        AND NOT (${SHELF_FREE_SQL} >= c.quantity)
      ORDER BY c.created_at, c.id
      LIMIT 30`,
    [storeId, buyerId]
  );
  return rows.map((row) => ({ name: String(row.product_name), label: String(row.label ?? '') }));
}

/**
 * Lock the shelves of the buyer's soft claims, so «free» stays free until the
 * order commits. The buyer's held claims are locked FIRST: the desk's cancel
 * and the expiry lock a claim and then its shelf, and the other order would
 * let the two wait on each other.
 */
async function lockSoftShelves(client: DbClient, storeId: number, buyerId: number): Promise<void> {
  await client.query(
    `SELECT id FROM pos_live_claims
      WHERE store_id = $1 AND buyer_id = $2 AND status = 'held'
      ORDER BY id FOR UPDATE`,
    [storeId, buyerId]
  );
  await client.query(
    `SELECT s.variant_id FROM pos_stock s
      WHERE s.variant_id IN (
        SELECT c.variant_id FROM pos_live_claims c
         WHERE c.store_id = $1 AND c.buyer_id = $2 AND c.status = 'held' AND c.soft AND c.variant_id IS NOT NULL)
      ORDER BY s.variant_id FOR UPDATE OF s`,
    [storeId, buyerId]
  );
}

/** The buyer's holds the page cannot order — named, never priced or ordered. */
async function otherHolds(storeId: number, buyerId: number): Promise<Array<{ name: string; label: string }>> {
  const { rows } = await pool.query(
    `SELECT ${SHOP_NAME_SQL} AS product_name, v.label
       FROM pos_live_claims c
       JOIN pos_variants v ON v.id = c.variant_id
       JOIN pos_products p ON p.id = v.product_id
      WHERE c.store_id = $1 AND c.buyer_id = $2 AND c.status = 'held'
        AND (c.expires_at IS NULL OR c.expires_at > NOW())
        AND NOT (${SHOP_ORDERABLE_SQL})
      ORDER BY c.created_at, c.id
      LIMIT 30`,
    [storeId, buyerId]
  );
  return rows.map((row) => ({ name: String(row.product_name), label: String(row.label ?? '') }));
}

/**
 * What one unit of a held claim costs the buyer, and the old price beside it:
 * the price agreed with them (ЕФ10, Е22) with the card's struck through when
 * it is dearer — or, with none agreed, the card's price and its markdown.
 */
export function pricedOf(row: Pick<HeldRow, 'claim_price_cents' | 'price_cents' | 'compare_at_cents'>): {
  price_cents: number;
  compare_at_cents: number | null;
} {
  const was = Math.max(row.compare_at_cents ?? 0, row.price_cents);
  if (row.claim_price_cents != null) {
    return { price_cents: row.claim_price_cents, compare_at_cents: was > row.claim_price_cents ? was : null };
  }
  return {
    price_cents: row.price_cents,
    compare_at_cents:
      row.compare_at_cents != null && row.compare_at_cents > row.price_cents ? row.compare_at_cents : null,
  };
}

/** The buyer's cart by their token, or null (the same for every way of being wrong). */
export async function readLiveCart(store: ShopStore, rawToken: unknown): Promise<LiveCartView | null> {
  const buyer = await buyerByToken(pool, store.id, rawToken);
  if (!buyer) return null;
  const cart = await cartView(store, buyer);
  if (!buyer.by_nick) return cart;
  // Found by nick alone (Е19): the goods, never the name or the orders — an
  // order's page has the city, the warehouse and the parcel's number.
  return { ...cart, buyer: { ...cart.buyer, name: buyer.handle ? `@${buyer.handle}` : null, day_key: true }, orders: [] };
}

/** The same cart by the buyer's id, for the server's own use: whoever shows it decides what of it. */
export async function readBuyerCart(store: ShopStore, buyerId: number): Promise<LiveCartView | null> {
  const { rows } = await pool.query(
    `SELECT id, handle, nickname, display_name, claimed_handle, phone FROM pos_live_buyers WHERE id = $1 AND store_id = $2`,
    [buyerId, store.id]
  );
  const row = rows[0];
  return row ? cartView(store, { ...row, id: Number(row.id) }) : null;
}

async function cartView(store: ShopStore, buyer: Omit<TokenBuyer, 'by_nick'>): Promise<LiveCartView> {
  const held = await heldClaims(pool, store.id, buyer.id);
  const shown = held.slice(0, CART_MAX_CLAIMS);
  const other = await otherHolds(store.id, buyer.id);
  const taken = await takenClaims(store.id, buyer.id);
  const marks = await pool.query(`SELECT first_paid FROM pos_live_buyers WHERE id = $1`, [buyer.id]);
  const waiting = await pool.query(
    `SELECT ${SHOP_NAME_SQL} AS product_name, v.label,
            (SELECT COUNT(*)::int FROM pos_live_claims w
              WHERE w.store_id = c.store_id AND w.variant_id = c.variant_id AND w.status = 'waitlist'
                AND (NOT w.soft OR w.id = c.id)
                AND (w.expires_at IS NULL OR w.expires_at > NOW())
                AND (w.created_at, w.id) <= (c.created_at, c.id)) AS position
       FROM pos_live_claims c
       JOIN pos_variants v ON v.id = c.variant_id
       JOIN pos_products p ON p.id = v.product_id
      WHERE c.store_id = $1 AND c.buyer_id = $2 AND c.status = 'waitlist'
        AND (c.expires_at IS NULL OR c.expires_at > NOW())
      ORDER BY c.created_at, c.id
      LIMIT 30`,
    [store.id, buyer.id]
  );
  const orders = await pool.query(
    `SELECT client_uuid, number, status, total_cents, created_at
       FROM pos_online_orders
      WHERE store_id = $1 AND live_buyer_id = $2 AND created_at > NOW() - ($3 || ' days')::interval
      ORDER BY created_at DESC, id DESC
      LIMIT ${ORDERS_SHOWN}`,
    [store.id, buyer.id, String(ORDERS_DAYS)]
  );
  const items = shown.map((row) => {
    const image = safeImageUrl(row.image_url);
    return {
      claim_id: row.claim_id,
      product_id: row.product_id,
      variant_id: row.variant_id,
      name: row.online_name ?? row.product_name,
      label: row.label,
      quantity: row.quantity,
      ...pricedOf(row),
      image_url: image,
      thumb_url: image ? thumbUrlOf(image) : null,
    };
  });
  const live = shown.some((row) => row.expires_at == null);
  const ends = shown.map((row) => row.expires_at).filter((at): at is string => at != null).sort();
  return {
    buyer: {
      name: buyer.nickname ?? (buyer.handle ? `@${buyer.handle}` : buyer.display_name),
      // ЕФ10: the page asks the nick only of a buyer nobody knows by one (Е20)…
      asks_handle: buyer.handle === null && buyer.claimed_handle === null,
      // …and asks to follow the shop's channels when there is no phone to call (Е18).
      contact_known: buyer.phone !== null,
    },
    items,
    total_cents: items.reduce((sum, item) => sum + item.price_cents * item.quantity, 0),
    live,
    hold_until: ends[0] ?? null,
    more: held.length > CART_MAX_CLAIMS,
    other,
    taken,
    first_paid: marks.rows[0]?.first_paid === true,
    waitlist: waiting.rows.map((row) => ({
      name: String(row.product_name),
      label: String(row.label ?? ''),
      position: Number(row.position),
    })),
    orders: orders.rows.map((row) => ({
      client_uuid: String(row.client_uuid),
      number: orderNumberText(Number(row.number)),
      status_text: STATUS_WORDS[row.status as OrderStatus],
      total_cents: Number(row.total_cents),
      created_at: iso(row.created_at)!,
    })),
  };
}

/** The page says it was opened: the desk's «відкрито». False for a token that is not this store's. */
export async function markLiveCartSeen(store: ShopStore, rawToken: unknown): Promise<boolean> {
  const buyer = await buyerByToken(pool, store.id, rawToken);
  if (!buyer) return false;
  // «Посилання відкрито» is about the link the shop sent, not a cart found by nick.
  if (!buyer.by_nick) await pool.query(`UPDATE pos_live_buyers SET link_opened_at = NOW() WHERE id = $1`, [buyer.id]);
  return true;
}

/**
 * ЕФ9, Е6: «Прибрати» on the cart — the buyer takes one hold out. Locks the
 * buyer first (as an order does), then the claim and its shelf; the goods go
 * to the queue at once. Null for a token that is not this store's; a 409
 * `stale_cart` when the claim is not the buyer's or no longer holds. Answers
 * the cart as it is now.
 */
export async function removeLiveCartClaim(
  store: ShopStore,
  rawToken: unknown,
  rawClaimId: unknown
): Promise<LiveCartView | null> {
  if (typeof rawToken !== 'string' || !LINK_TOKEN_RE.test(rawToken)) return null;
  const claimId = Number(rawClaimId);
  const client = await pool.connect();
  let changed: number[];
  try {
    await client.query('BEGIN');
    const buyer = await buyerByToken(client, store.id, rawToken, true);
    if (!buyer) {
      await client.query('ROLLBACK');
      return null;
    }
    const removed = Number.isInteger(claimId) && claimId > 0
      ? await removeBuyerClaimTx(client, store.id, buyer.id, claimId)
      : null;
    if (removed === null) {
      throw new OnlineOrderError('Ваш кошик змінився — ми оновили сторінку.', 409, 'stale_cart');
    }
    await client.query('COMMIT');
    changed = removed;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  logger.info('Live cart: the buyer removed a hold', { storeId: store.id, claimId });
  await emitClaims(store.id, changed);
  return readLiveCart(store, rawToken);
}

function claimIdsOf(raw: unknown): number[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > CART_MAX_CLAIMS) {
    throw new OnlineOrderError('Оновіть сторінку — кошик змінився.', 409, 'stale_cart');
  }
  const ids = raw.map(Number);
  if (ids.some((id) => !Number.isInteger(id) || id <= 0)) {
    throw new OnlineOrderError('Оновіть сторінку — кошик змінився.', 409, 'stale_cart');
  }
  return [...new Set(ids)].sort((a, b) => a - b);
}

/**
 * The buyer orders their broadcast cart: the form as on the site, the lines
 * the claims that hold — exactly those the page showed. A repeated
 * `client_uuid` is the same order.
 */
export async function createLiveOrder(
  store: ShopStore,
  rawToken: unknown,
  input: OrderInput & { claim_ids?: unknown; shown_total_cents?: unknown }
): Promise<{ order: BuyerOrderView; created: boolean } | null> {
  if (typeof rawToken !== 'string' || !LINK_TOKEN_RE.test(rawToken)) return null;
  const clean = cleanOrder(store, input, { items: false });

  const existing = await findByUuid(pool, store.id, clean.clientUuid);
  if (existing) return { order: await buyerView(pool, store, existing), created: false };

  const shown = claimIdsOf(input.claim_ids);

  const client = await pool.connect();
  let ordered: number[];
  try {
    await client.query('BEGIN');
    const buyer = await buyerByToken(client, store.id, rawToken, true);
    if (!buyer) {
      await client.query('ROLLBACK');
      return null;
    }
    // A retry of this very order (the storefront timed out, the buyer tapped
    // again) waited here on the buyer's lock while the first attempt wrote it:
    // that order, not «nothing holds».
    const mine = await findByUuid(client, store.id, clean.clientUuid);
    if (mine) {
      await client.query('ROLLBACK');
      return { order: await buyerView(pool, store, mine), created: false };
    }
    // ЕФ8: a «лише після оплати» buyer's claims are in the cart only while the
    // goods are free — their shelves are locked before that is read.
    await lockSoftShelves(client, store.id, buyer.id);
    // The oldest a cart takes — exactly what the page showed; the rest keep holding.
    const held = (await heldClaims(client, store.id, buyer.id, true)).slice(0, CART_MAX_CLAIMS);
    if (held.length === 0) {
      throw new OnlineOrderError(
        'Бронь на ці речі вже закінчилась. Напишіть продавцю — він підкаже, що ще є.',
        409,
        'nothing_held'
      );
    }
    const now = held.map((row) => row.claim_id).sort((a, b) => a - b);
    if (now.length !== shown.length || now.some((id, i) => id !== shown[i])) {
      throw new OnlineOrderError('Ваш кошик змінився — ми оновили сторінку, перевірте й підтвердіть ще раз.', 409, 'stale_cart');
    }
    // ЕФ10, Е22: the same goods at another price is another cart too — the desk
    // may change a hold's price, or the shop the card's, while the page is open.
    // A page drawn before it could say its sum says none.
    const total = held.reduce((sum, row) => sum + pricedOf(row).price_cents * row.quantity, 0);
    if (input.shown_total_cents != null && input.shown_total_cents !== total) {
      throw new OnlineOrderError('Ціна в кошику змінилась — ми оновили сторінку, перевірте й підтвердіть ще раз.', 409, 'stale_cart');
    }
    // Е19: a cart found by nick is ordered only for the phone it is tied to.
    if (buyer.by_nick && buyer.phone !== null && clean.phone !== buyer.phone) {
      throw new OnlineOrderError('Цей кошик закріплено за іншим номером. Напишіть продавцю.', 409, 'phone_locked');
    }
    // Only now is it an attempt to order: an unknown token, a changed cart or
    // nothing held must not use up the store's or the buyer's window.
    takeOrderSlots(store, clean.phone);

    // One line per variant and price (ЕФ10, Е22: two holds of one dress at two
    // agreed prices are two lines), in the order the buyer took them.
    const grouped = new Map<string, { variant_id: number; quantity: number; unit_price_cents: number; compare_at_cents: number | null }>();
    const prices = new Map<number, FreeRow>();
    for (const row of held) {
      const priced = pricedOf(row);
      const key = `${row.variant_id}:${priced.price_cents}`;
      const line = grouped.get(key);
      if (line) line.quantity += row.quantity;
      else grouped.set(key, { variant_id: row.variant_id, quantity: row.quantity, unit_price_cents: priced.price_cents, compare_at_cents: priced.compare_at_cents });
      prices.set(row.variant_id, row);
    }
    const lines = [...grouped.values()];

    const order = await writeOrderTx(client, store, clean, lines, prices, {
      source: 'live',
      liveBuyerId: buyer.id,
      event: { claims: now.length },
    });
    await client.query(
      `UPDATE pos_live_claims
          SET status = 'ordered', online_order_id = $3, closed_at = NOW(), updated_at = NOW()
        WHERE store_id = $1 AND id = ANY($2::bigint[])`,
      [store.id, now, order.id]
    );
    await client.query(`UPDATE pos_live_buyers SET phone = $3, customer_id = $4 WHERE id = $1 AND store_id = $2`, [
      buyer.id,
      store.id,
      clean.phone,
      order.customerId,
    ]);
    // The phone that ordered is the cart's now: the key it ordered with goes on.
    if (buyer.by_nick) {
      await client.query(`UPDATE pos_live_nick_keys SET phone = $3 WHERE store_id = $1 AND token = $2`, [
        store.id,
        rawToken,
        clean.phone,
      ]);
    }
    await client.query('COMMIT');
    ordered = now;
    logger.info('Live cart ordered', { storeId: store.id, orderId: order.id, number: order.number, claims: now.length });
  } catch (error) {
    await client.query('ROLLBACK');
    if (isUniqueViolation(error)) {
      const row = await findByUuid(pool, store.id, clean.clientUuid);
      if (row) return { order: await buyerView(pool, store, row), created: false };
    }
    throw error;
  } finally {
    client.release();
  }
  await emitClaims(store.id, ordered);
  const row = await findByUuid(pool, store.id, clean.clientUuid);
  return { order: await buyerView(pool, store, row!), created: true };
}
