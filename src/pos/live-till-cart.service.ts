/**
 * The cart made at the till (track ЕФ, phase ЕФ10-А, TechDocs/POS_LIVE_DESK.md
 * §21). The shop puts goods aside for a buyer — known by phone or by TikTok
 * nick — at the price it agreed with them, and sends the cart's link through
 * Viber; the buyer orders on the site. It is the broadcast's cart (ЕФ5): the
 * same `pos_live_buyers` row, holds as `pos_live_claims` (`source = 'till'`,
 * no broadcast), the same `/l/<token>` page and the same order.
 *
 * Rules that are easy to get backwards:
 *  - a buyer is found, never guessed: by the id the desk names, else by phone
 *    and by nick — and a phone of one buyer with the nick of another is a 409
 *    for the shop to settle (`POST /live/buyers/:id/merge`), never a silent
 *    pick;
 *  - a nick the BUYER types on the cart page is only remembered
 *    (`claimed_handle`) and never finds a buyer for the till — joining it with
 *    the broadcast's buyer is the shop's act (Е20);
 *  - a joined buyer (`merged_into_id`) still answers for its phone and nick,
 *    with the buyer it was joined into;
 *  - a nick alone opens a cart by a key of its own for a day, never by the
 *    buyer's permanent link;
 *  - what is not on the shelf is not put aside unless the line says `queue`
 *    (Е23), and a line that gets nothing is named in the answer;
 *  - a repeated «Відкласти» (`client_uuid`) answers what the first one did
 *    and puts nothing aside twice.
 */

import { pool } from '../db.js';
import { logger } from '../logger.js';
import {
  claimViews,
  emitClaims,
  expiryFor,
  inTransaction,
  insertClaim,
  LiveDeskError,
  lockAndReadFree,
  readLiveSettings,
  softenBuyerTx,
  waitlistLength,
  type LiveClaimView,
} from './live-desk.service.js';
import {
  buyerByToken,
  buyerLinks,
  CARD_STATE_SQL,
  cardOffer,
  deskOrderOf,
  newLinkToken,
  readBuyerCart,
  readLiveCart,
  shopLinkBase,
  type CardOffer,
  type LiveCartView,
  type LiveDeskOrder,
} from './live-link.service.js';
import { runsOf, unitPrices } from './live-till-price.js';
import { foldHandle, takeSlots } from './live-verify.service.js';
import { normalizeBuyerPhone, OnlineOrderError } from './online-store/orders.service.js';
import type { ShopStore } from './online-store/settings.service.js';
import { SHOP_ORDERABLE_SQL } from './online-store/sql.js';

type DbClient = { query: typeof pool.query };

/** One «Відкласти» takes at most this many lines, each at most this many units. */
export const CART_LINES_MAX = 60;
export const CART_LINE_QUANTITY_MAX = 100;
/** The highest price a line may carry, in kopecks (a typo guard, not a business rule). */
export const PRICE_MAX_CENTS = 10_000_000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A TikTok nick as we keep it: letters, digits, dot and underscore. */
const HANDLE_RE = /^[a-z0-9._]{2,40}$/;
const NAME_MAX = 100;

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const t = value.replace(/\s+/g, ' ').trim();
  return t === '' ? null : t.slice(0, max);
}

/** A nick from a form: folded, or null when none was given. A bad one is a 400. */
export function handleOf(raw: unknown): string | null {
  if (raw == null || raw === '') return null;
  const folded = foldHandle(raw);
  if (folded === null) return null;
  if (!HANDLE_RE.test(folded)) {
    throw new LiveDeskError(400, 'Нік у TikTok — латинські літери, цифри, крапка й підкреслення.', 'bad_handle');
  }
  return folded;
}

function phoneOf(raw: unknown): string | null {
  if (raw == null || raw === '') return null;
  const phone = normalizeBuyerPhone(raw);
  if (!phone) throw new LiveDeskError(400, 'Телефон — у форматі 067 123 45 67.', 'bad_phone');
  return phone;
}

function idOf(raw: unknown, sentence: string, code: string): number {
  const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0) throw new LiveDeskError(400, sentence, code);
  return n;
}

// ── who the cart is for ──────────────────────────────────────────────

export interface TillBuyerSpec {
  buyer_id?: unknown;
  phone?: unknown;
  handle?: unknown;
  name?: unknown;
  customer_id?: unknown;
}

interface BuyerRow {
  id: number;
  phone: string | null;
  handle: string | null;
  claimed_handle: string | null;
  nickname: string | null;
  display_name: string | null;
  blocked: boolean;
}

function buyerRow(row: Record<string, unknown>): BuyerRow {
  return {
    id: Number(row.id),
    phone: (row.phone as string | null) ?? null,
    handle: (row.handle as string | null) ?? null,
    claimed_handle: (row.claimed_handle as string | null) ?? null,
    nickname: (row.nickname as string | null) ?? null,
    display_name: (row.display_name as string | null) ?? null,
    blocked: row.blocked_at != null,
  };
}

/** How the shop names a buyer in a sentence. */
export function buyerWords(b: Pick<BuyerRow, 'display_name' | 'nickname' | 'handle' | 'phone'>): string {
  if (b.handle) return `@${b.handle}`;
  return b.display_name ?? b.nickname ?? (b.phone ? `+${b.phone}` : 'покупець');
}

const BUYER_COLUMNS = `id, phone, handle, claimed_handle, nickname, display_name, blocked_at`;

async function lockBuyer(client: DbClient, storeId: number, namedId: number): Promise<BuyerRow | null> {
  // A buyer joined into another is that other one. Merges re-point, so one step
  // is enough — unless one commits while the lock is waited for: then step on.
  let id: number | null = namedId;
  for (let step = 0; id !== null && step < 5; step += 1) {
    const { rows }: { rows: Array<Record<string, unknown>> } = await client.query(
      `SELECT COALESCE(merged_into_id, id) AS id FROM pos_live_buyers WHERE id = $1 AND store_id = $2`,
      [id, storeId]
    );
    if (!rows[0]) return null;
    const locked: { rows: Array<Record<string, unknown>> } = await client.query(
      `SELECT ${BUYER_COLUMNS}, merged_into_id FROM pos_live_buyers WHERE id = $1 AND store_id = $2 FOR UPDATE`,
      [Number(rows[0].id), storeId]
    );
    const row = locked.rows[0];
    if (!row) return null;
    if (row.merged_into_id == null) return buyerRow(row);
    id = Number(row.merged_into_id);
  }
  return null;
}

/**
 * Whom this phone and this nick belong to. A joined row still answers for its
 * phone and its nick — with the buyer it was joined into — or the shop would
 * get a third buyer for a number it has already settled. A nick is one TikTok
 * or the shop itself named (`handle`), never one a buyer wrote about
 * themselves (`claimed_handle`): anyone can type anyone's nick on their own
 * cart page, and the goods would go to them (Е20 — the shop joins the two).
 */
async function findTillBuyer(
  client: DbClient,
  storeId: number,
  phone: string | null,
  handle: string | null
): Promise<{ byPhone: number | null; byHandle: number | null }> {
  const phones = phone
    ? (
        await client.query(
          `SELECT t.id FROM pos_live_buyers b JOIN pos_live_buyers t ON t.id = COALESCE(b.merged_into_id, b.id)
            WHERE b.store_id = $1 AND b.phone = $2
            ORDER BY (t.blocked_at IS NOT NULL), (b.merged_into_id IS NOT NULL), t.id`,
          [storeId, phone]
        )
      ).rows.map((r) => Number(r.id))
    : [];
  // A buyer the broadcast saw comes first (a numeric TikTok id), then one the
  // desk or the till named by nick.
  const handles = handle
    ? (
        await client.query(
          `SELECT t.id FROM pos_live_buyers b JOIN pos_live_buyers t ON t.id = COALESCE(b.merged_into_id, b.id)
            WHERE b.store_id = $1 AND (lower(b.handle) = $2 OR b.tiktok_user_id = '@' || $2)
            ORDER BY (b.tiktok_user_id IS NOT NULL AND b.tiktok_user_id NOT LIKE '@%') DESC,
                     (b.merged_into_id IS NOT NULL), t.id
            LIMIT 1`,
          [storeId, handle]
        )
      ).rows.map((r) => Number(r.id))
    : [];
  const byHandle = handles[0] ?? null;
  return { byPhone: byHandle !== null && phones.includes(byHandle) ? byHandle : (phones[0] ?? null), byHandle };
}

/**
 * The buyer a cart is for: the one the desk named, else the one this phone or
 * this nick already belongs to, else a new one the till makes (`source =
 * 'till'`). Locked for the caller's transaction.
 */
export async function resolveTillBuyer(
  client: DbClient,
  storeId: number,
  spec: TillBuyerSpec
): Promise<{ buyer: BuyerRow; created: boolean }> {
  if (spec.buyer_id != null && spec.buyer_id !== '') {
    const buyer = await lockBuyer(client, storeId, idOf(spec.buyer_id, 'Некоректний покупець.', 'bad_buyer'));
    if (!buyer) throw new LiveDeskError(404, 'Такого покупця не знайдено.', 'buyer_not_found');
    if (buyer.blocked) throw new LiveDeskError(409, `${buyerWords(buyer)} заблоковано — кошик не складається.`, 'blocked');
    return { buyer, created: false };
  }

  let phone = phoneOf(spec.phone);
  const handle = handleOf(spec.handle);
  let name = cleanText(spec.name, NAME_MAX);
  if (spec.customer_id != null && spec.customer_id !== '') {
    const customerId = idOf(spec.customer_id, 'Некоректний клієнт.', 'bad_customer');
    const { rows } = await client.query(`SELECT name, phone FROM pos_customers WHERE id = $1 AND store_id = $2`, [
      customerId,
      storeId,
    ]);
    if (!rows[0]) throw new LiveDeskError(404, 'Такого клієнта не знайдено.', 'customer_not_found');
    phone = phone ?? normalizeBuyerPhone(rows[0].phone ?? '');
    name = name ?? cleanText(rows[0].name, NAME_MAX);
  }
  if (!phone && !handle) {
    throw new LiveDeskError(400, 'Вкажіть телефон або нік покупця в TikTok.', 'buyer_required');
  }

  // One cart at a time per store looks for its buyer and makes one: two tills
  // with one phone (which nothing keeps unique) would otherwise make two.
  await client.query(`SELECT pg_advisory_xact_lock(hashtext('pos_live_till_buyer'), $1::int)`, [storeId]);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { byPhone, byHandle } = await findTillBuyer(client, storeId, phone, handle);
    if (byPhone !== null && byHandle !== null && byPhone !== byHandle) {
      const { rows } = await client.query(`SELECT ${BUYER_COLUMNS} FROM pos_live_buyers WHERE id = ANY($1::bigint[])`, [
        [byPhone, byHandle],
      ]);
      const words = (id: number) => buyerWords(buyerRow(rows.find((r) => Number(r.id) === id) ?? {}));
      throw new LiveDeskError(
        409,
        `Телефон уже записано за ${words(byPhone)}, а нік @${handle} — за ${words(byHandle)}. ` +
          'Об’єднайте їх у «Кошиках» або вкажіть щось одне.',
        'buyer_conflict'
      );
    }
    const found = byPhone ?? byHandle;
    if (found !== null) {
      const buyer = await lockBuyer(client, storeId, found);
      if (!buyer) throw new LiveDeskError(404, 'Такого покупця не знайдено.', 'buyer_not_found');
      if (buyer.blocked) throw new LiveDeskError(409, `${buyerWords(buyer)} заблоковано — кошик не складається.`, 'blocked');
      // What the shop typed fills what the buyer lacks; nothing it knows is
      // overwritten. A nick it typed is the shop's word, so it is `handle`.
      const { rows } = await client.query(
        `UPDATE pos_live_buyers
            SET phone = COALESCE(phone, $2),
                display_name = COALESCE(display_name, $3),
                handle = COALESCE(handle, $4),
                last_seen_at = NOW()
          WHERE id = $1
          RETURNING ${BUYER_COLUMNS}`,
        [buyer.id, phone, name, handle]
      );
      return { buyer: buyerRow(rows[0]), created: false };
    }
    // A new buyer of the till. A nick the shop typed is a nick of a TikTok user
    // the broadcast has not seen yet: kept as the desk's «+» keeps one
    // (`@<nick>` in place of TikTok's id), so the broadcast's comments find it.
    // The desk's «+» may make that very row meanwhile — then it is found.
    const { rows } = await client.query(
      `INSERT INTO pos_live_buyers (store_id, tiktok_user_id, handle, phone, display_name, source)
       VALUES ($1, $2, $3, $4, $5, 'till')
       ON CONFLICT (store_id, tiktok_user_id) DO NOTHING
       RETURNING ${BUYER_COLUMNS}`,
      [storeId, handle ? `@${handle}` : null, handle, phone, name]
    );
    if (rows[0]) return { buyer: buyerRow(rows[0]), created: true };
  }
  throw new LiveDeskError(409, 'Цього покупця щойно змінили на іншому пристрої — спробуйте ще раз.', 'buyer_busy');
}

// ── «Відкласти для покупця» ─────────────────────────────────────────

interface CartLineInput {
  variant_id: number;
  quantity: number;
  total_cents: number | null;
  queue: boolean;
}

function linesOf(raw: unknown): CartLineInput[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new LiveDeskError(400, 'У кошику немає товарів.', 'lines_required');
  }
  if (raw.length > CART_LINES_MAX) {
    throw new LiveDeskError(400, `Не більше ${CART_LINES_MAX} рядків за раз.`, 'too_many_lines');
  }
  return raw.map((line, index) => {
    const l = (line && typeof line === 'object' ? line : {}) as Record<string, unknown>;
    const quantity = l.quantity;
    if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > CART_LINE_QUANTITY_MAX) {
      throw new LiveDeskError(
        400,
        `Рядок ${index + 1}: кількість — ціле число від 1 до ${CART_LINE_QUANTITY_MAX}.`,
        'bad_quantity'
      );
    }
    let total: number | null = null;
    if (l.total_cents != null) {
      if (typeof l.total_cents !== 'number' || !Number.isInteger(l.total_cents) || l.total_cents < 0 || l.total_cents > PRICE_MAX_CENTS * quantity) {
        throw new LiveDeskError(400, `Рядок ${index + 1}: сума — ціле число копійок, не менше нуля.`, 'bad_price');
      }
      total = l.total_cents;
    }
    return {
      variant_id: idOf(l.variant_id, `Рядок ${index + 1}: некоректний товар.`, 'bad_variant'),
      quantity,
      total_cents: total,
      queue: l.queue === true,
    };
  });
}

/** A line that got less than it asked: what it wanted, what holds, what waits. */
export interface ShortLine {
  variant_id: number;
  name: string;
  label: string;
  wanted: number;
  held: number;
  queued: number;
}

export interface TillCartResult {
  buyer: TillCartBuyer;
  /** The claims this «Відкласти» made (an answer to a repeat names the same ones). */
  claims: LiveClaimView[];
  short: ShortLine[];
  /** The buyer's link, or why there is none (no storefront, links switched off). */
  link: { url: string } | null;
  link_error: string | null;
  replay: boolean;
  /** ЕФ10-Г: card payment the buyer's cart offers — the message says so. */
  card_payment: CardOffer | null;
}

export interface TillCartBuyer {
  id: number;
  name: string;
  phone: string | null;
  handle: string | null;
  claimed_handle: string | null;
  created: boolean;
}

function cartBuyer(b: BuyerRow, created: boolean): TillCartBuyer {
  return {
    id: b.id,
    name: buyerWords(b),
    phone: b.phone,
    handle: b.handle,
    claimed_handle: b.claimed_handle,
    created,
  };
}

async function linkFor(storeId: number, buyerId: number): Promise<{ link: { url: string } | null; link_error: string | null }> {
  try {
    const [link] = await buyerLinks(storeId, [buyerId]);
    return { link: link ? { url: link.url } : null, link_error: null };
  } catch (error) {
    if (error instanceof LiveDeskError) return { link: null, link_error: error.message };
    throw error;
  }
}

/**
 * Put the till's cart aside for a buyer. One transaction: the request's key
 * first (a repeat waits for the first and answers it), the buyer, the shelves
 * of every variant in ascending order, then one or more holds per line at the
 * line's price. Nothing held and nothing queued at all is a 409 with nothing
 * written.
 */
export async function putAsideForBuyer(
  storeId: number,
  staffId: number | null,
  body: { client_uuid?: unknown; buyer?: unknown; lines?: unknown }
): Promise<TillCartResult> {
  const uuid = typeof body.client_uuid === 'string' && UUID_RE.test(body.client_uuid) ? body.client_uuid : null;
  if (!uuid) throw new LiveDeskError(400, 'Немає ключа запиту (client_uuid).', 'bad_client_uuid');
  const lines = linesOf(body.lines);
  const spec = (body.buyer && typeof body.buyer === 'object' ? body.buyer : {}) as TillBuyerSpec;

  const done = await inTransaction(async (client) => {
    const claimed = await client.query(
      `INSERT INTO pos_live_cart_requests (store_id, client_uuid, created_by)
       VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING client_uuid`,
      [storeId, uuid, staffId]
    );
    if (claimed.rows.length === 0) {
      const { rows } = await client.query(
        `SELECT buyer_id, result FROM pos_live_cart_requests WHERE store_id = $1 AND client_uuid = $2`,
        [storeId, uuid]
      );
      const result = (rows[0]?.result ?? {}) as { claim_ids?: number[]; short?: ShortLine[]; created?: boolean };
      return {
        replay: true,
        buyerId: rows[0]?.buyer_id == null ? null : Number(rows[0].buyer_id),
        claimIds: result.claim_ids ?? [],
        short: result.short ?? [],
        created: result.created === true,
      };
    }

    const { buyer, created } = await resolveTillBuyer(client, storeId, spec);

    const variantIds = [...new Set(lines.map((l) => l.variant_id))];
    const { rows: found } = await client.query(
      `SELECT v.id, v.product_id, v.price_cents, v.label, p.name, (${SHOP_ORDERABLE_SQL}) AS orderable
         FROM pos_variants v JOIN pos_products p ON p.id = v.product_id
        WHERE v.id = ANY($1::bigint[]) AND v.store_id = $2`,
      [variantIds, storeId]
    );
    const variants = new Map(found.map((row) => [Number(row.id), row]));
    for (const line of lines) {
      const v = variants.get(line.variant_id);
      if (!v) throw new LiveDeskError(404, 'Товару з кошика немає в цьому магазині.', 'variant_not_found');
      if (v.orderable !== true) {
        const caption = v.label ? `${v.name} · ${v.label}` : String(v.name);
        throw new LiveDeskError(
          409,
          `«${caption}» не оформити через сайт (вага, набір, підакцизний, обов’язкове питання чи архів) — продайте на касі.`,
          'not_orderable'
        );
      }
    }

    const free = await lockAndReadFree(client, storeId, variantIds);
    const settings = await readLiveSettings(client, storeId);
    const holdUntil = await expiryFor(client, storeId, null, 'held', 'till');
    const waitUntil = await expiryFor(client, storeId, null, 'waitlist', 'till');
    const claimIds: number[] = [];
    const short: ShortLine[] = [];
    for (const line of lines) {
      const v = variants.get(line.variant_id)!;
      const card = Number(v.price_cents);
      const prices = unitPrices(line.quantity, card, line.total_cents);
      const left = free.get(line.variant_id) ?? 0;
      const held = Math.min(line.quantity, left);
      free.set(line.variant_id, left - held);
      for (const run of runsOf(prices.slice(0, held))) {
        claimIds.push(
          await insertClaim(client, {
            storeId,
            broadcastId: null,
            buyerId: buyer.id,
            comment: '',
            code: null,
            productId: Number(v.product_id),
            variantId: line.variant_id,
            quantity: run.quantity,
            requested: run.quantity,
            sizeText: null,
            status: 'held',
            reason: null,
            note: null,
            source: 'till',
            expiresAt: holdUntil,
            createdBy: staffId,
            priceCents: run.price,
          })
        );
      }
      let queued = 0;
      if (held < line.quantity && line.queue) {
        // Е23: the queue only on the shop's word, and never past its length.
        for (const run of runsOf(prices.slice(held))) {
          if ((await waitlistLength(client, storeId, line.variant_id)) >= settings.waitlist_limit) break;
          claimIds.push(
            await insertClaim(client, {
              storeId,
              broadcastId: null,
              buyerId: buyer.id,
              comment: '',
              code: null,
              productId: Number(v.product_id),
              variantId: line.variant_id,
              quantity: run.quantity,
              requested: run.quantity,
              sizeText: null,
              status: 'waitlist',
              reason: null,
              note: null,
              source: 'till',
              expiresAt: waitUntil,
              createdBy: staffId,
              priceCents: run.price,
            })
          );
          queued += run.quantity;
        }
      }
      if (held + queued < line.quantity) {
        short.push({
          variant_id: line.variant_id,
          name: String(v.name),
          label: String(v.label ?? ''),
          wanted: line.quantity,
          held,
          queued,
        });
      }
    }
    if (claimIds.length === 0) {
      throw new LiveDeskError(409, 'Нічого з цього кошика зараз немає на полиці — нічого не відкладено.', 'nothing_free');
    }
    await client.query(
      `UPDATE pos_live_cart_requests SET buyer_id = $3, result = $4::jsonb WHERE store_id = $1 AND client_uuid = $2`,
      [storeId, uuid, buyer.id, JSON.stringify({ claim_ids: claimIds, short, created })]
    );
    return { replay: false, buyerId: buyer.id, claimIds, short, created };
  });

  if (!done.replay) {
    await emitClaims(storeId, done.claimIds);
    logger.info('Live till cart put aside', { storeId, buyerId: done.buyerId, claims: done.claimIds.length, short: done.short.length });
  }
  const buyerRowNow = done.buyerId == null ? null : await lockBuyer(pool, storeId, done.buyerId);
  if (!buyerRowNow) throw new LiveDeskError(404, 'Такого покупця не знайдено.', 'buyer_not_found');
  const claims = done.claimIds.length > 0 ? await claimViews(pool, storeId, { ids: done.claimIds }) : [];
  return {
    buyer: cartBuyer(buyerRowNow, done.created),
    claims,
    short: done.short,
    ...(await linkFor(storeId, buyerRowNow.id)),
    replay: done.replay,
    card_payment: await cardOffer(storeId),
  };
}

// ── «Кошики» ─────────────────────────────────────────────────────────

export interface TillCartSummary {
  buyer: {
    id: number;
    name: string;
    source: string;
    display_name: string | null;
    handle: string | null;
    nickname: string | null;
    claimed_handle: string | null;
    phone: string | null;
    first_paid: boolean;
  };
  claims: LiveClaimView[];
  /** What the holds come to at the prices agreed (the card's where none was). */
  total_cents: number;
  hold_until: string | null;
  link: { url: string; given_at: string | null; opened_at: string | null } | null;
  /**
   * Е20: other buyers that look like the same person — the nick one of them
   * typed is the other's nick, or one phone. The shop joins them, or not.
   */
  same_as: Array<{ id: number; name: string; source: string }>;
  /**
   * ЕФ10-Г: the buyer's site orders of the last `CART_ORDER_DAYS` days, newest
   * first, with how a card payment stands — so a cart that became an order
   * (and one whose card did not go through) stays on «Кошики» a while.
   */
  orders: LiveDeskOrder[];
}

/** How long a buyer's order keeps them on «Кошики» with nothing held. */
export const CART_ORDER_DAYS = 3;

/**
 * Every buyer with something held or queued, or a site order of the last
 * `CART_ORDER_DAYS` days, the most recently touched first.
 */
export async function listTillCarts(storeId: number): Promise<TillCartSummary[]> {
  const { rows: buyers } = await pool.query(
    `SELECT b.id, b.source, b.display_name, b.handle, b.nickname, b.claimed_handle, b.phone, b.first_paid,
            b.link_token, b.link_given_at, b.link_opened_at, t.touched
       FROM pos_live_buyers b
       JOIN (SELECT buyer_id, MAX(at) AS touched FROM (
               SELECT c.buyer_id, c.updated_at AS at FROM pos_live_claims c
                WHERE c.store_id = $1 AND c.status IN ('held', 'waitlist')
               UNION ALL
               SELECT o.live_buyer_id, o.updated_at FROM pos_online_orders o
                WHERE o.store_id = $1 AND o.live_buyer_id IS NOT NULL
                  AND o.created_at > NOW() - make_interval(days => ${CART_ORDER_DAYS})
             ) x GROUP BY buyer_id) t ON t.buyer_id = b.id
      WHERE b.store_id = $1 AND b.merged_into_id IS NULL
      ORDER BY t.touched DESC, b.id DESC
      LIMIT 200`,
    [storeId]
  );
  if (buyers.length === 0) return [];
  const ids = buyers.map((b) => Number(b.id));
  const claims = await claimViews(pool, storeId, { buyerIds: ids });
  const { rows: twins } = await pool.query(
    `SELECT a.id AS buyer_id, o.id, o.source, o.display_name, o.handle, o.nickname, o.phone
       FROM pos_live_buyers a
       JOIN pos_live_buyers o ON o.store_id = a.store_id AND o.id <> a.id AND o.merged_into_id IS NULL
        AND (
          (a.claimed_handle IS NOT NULL
            AND (lower(o.handle) = lower(a.claimed_handle) OR lower(o.claimed_handle) = lower(a.claimed_handle)))
          -- A nick alone in place of TikTok's id (the till's, the desk's «+») and
          -- the same nick seen in a broadcast are two rows of one person.
          OR (a.handle IS NOT NULL
            AND (lower(o.handle) = lower(a.handle) OR lower(o.claimed_handle) = lower(a.handle)))
          OR (a.phone IS NOT NULL AND o.phone = a.phone)
        )
      WHERE a.store_id = $1 AND a.id = ANY($2::bigint[])
      ORDER BY o.id`,
    [storeId, ids]
  );
  const { rows: orderRows } = await pool.query(
    `SELECT o.id, o.live_buyer_id, o.number, o.status, o.sale_id, o.payment, o.total_cents, ${CARD_STATE_SQL} AS card
       FROM pos_online_orders o
      WHERE o.store_id = $1 AND o.live_buyer_id = ANY($2::bigint[])
        AND o.created_at > NOW() - make_interval(days => ${CART_ORDER_DAYS})
      ORDER BY o.created_at DESC, o.id DESC`,
    [storeId, ids]
  );
  const base = await shopLinkBase(storeId);
  const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());
  return buyers.map((b) => {
    const id = Number(b.id);
    const mine = claims.filter((c) => c.buyer?.id === id);
    const held = mine.filter((c) => c.status === 'held' && !c.soft);
    const ends = held.map((c) => c.expires_at).filter((at): at is string => at != null).sort();
    return {
      buyer: {
        id,
        name: buyerWords(buyerRow(b)),
        source: String(b.source),
        display_name: b.display_name ?? null,
        handle: b.handle ?? null,
        nickname: b.nickname ?? null,
        claimed_handle: b.claimed_handle ?? null,
        phone: b.phone ?? null,
        first_paid: b.first_paid === true,
      },
      claims: mine,
      total_cents: held.reduce((sum, c) => sum + (c.price_cents ?? c.variant?.price_cents ?? 0) * c.quantity, 0),
      hold_until: ends[0] ?? null,
      link:
        base && b.link_token
          ? { url: `${base}/l/${String(b.link_token)}`, given_at: iso(b.link_given_at), opened_at: iso(b.link_opened_at) }
          : null,
      same_as: twins
        .filter((t) => Number(t.buyer_id) === id)
        .map((t) => ({ id: Number(t.id), name: buyerWords(buyerRow(t)), source: String(t.source) })),
      orders: orderRows.filter((o) => Number(o.live_buyer_id) === id).map(deskOrderOf),
    };
  });
}

// ── «Ціна для покупця» ───────────────────────────────────────────────

/**
 * Е22: the price of one unit for this buyer, or null — back to the card's.
 * Only an open claim (held, queued); the next order takes it.
 */
export async function setClaimPrice(
  storeId: number,
  staffId: number | null,
  rawClaimId: unknown,
  body: { price_cents?: unknown }
): Promise<LiveClaimView> {
  const claimId = idOf(rawClaimId, 'Некоректна заявка.', 'bad_claim');
  const price = body.price_cents;
  if (
    price !== null &&
    (typeof price !== 'number' || !Number.isInteger(price) || price < 0 || price > PRICE_MAX_CENTS)
  ) {
    throw new LiveDeskError(400, 'Ціна — ціле число копійок, не менше нуля, або порожньо (ціна картки).', 'bad_price');
  }
  const before = await inTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT id, status, price_cents FROM pos_live_claims WHERE id = $1 AND store_id = $2 FOR UPDATE`,
      [claimId, storeId]
    );
    const claim = rows[0];
    if (!claim) throw new LiveDeskError(404, 'Такої заявки не знайдено.', 'claim_not_found');
    if (claim.status !== 'held' && claim.status !== 'waitlist') {
      throw new LiveDeskError(409, 'Ціну змінюють лише в броні чи в черзі — ця заявка вже закрита.', 'claim_closed');
    }
    await client.query(
      `UPDATE pos_live_claims
          SET price_cents = $2::int, price_set_by = CASE WHEN $2::int IS NULL THEN NULL ELSE $3::bigint END,
              price_set_at = CASE WHEN $2::int IS NULL THEN NULL ELSE NOW() END, updated_at = NOW()
        WHERE id = $1`,
      [claimId, price, staffId]
    );
    return claim.price_cents == null ? null : Number(claim.price_cents);
  });
  logger.info('Live claim price set', { storeId, claimId, staffId, from: before, to: price });
  await emitClaims(storeId, [claimId]);
  const [view] = await claimViews(pool, storeId, { ids: [claimId] });
  return view;
}

// ── «Це той самий покупець» ──────────────────────────────────────────

/**
 * Е20: join a buyer into another — the shop's act. Holds, queue places,
 * orders, the phone, the bot's chat and the link move to `into`; the old
 * link still opens the cart (its row points at `into`). «Лише після оплати» of
 * either one is the joined buyer's: a second nick must not wash it off. Both
 * rows are locked
 * in ascending id order.
 */
export async function mergeBuyers(storeId: number, rawFrom: unknown, body: { into?: unknown }): Promise<TillCartBuyer> {
  const fromId = idOf(rawFrom, 'Некоректний покупець.', 'bad_buyer');
  const intoId = idOf(body.into, 'Оберіть, з ким об’єднати.', 'bad_into');
  if (fromId === intoId) throw new LiveDeskError(400, 'Це той самий покупець.', 'same_buyer');
  const { moved, into } = await inTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT ${BUYER_COLUMNS}, merged_into_id, link_token, telegram_chat_id, telegram_linked_at, customer_id, verified_at,
              first_paid, first_paid_at, first_paid_auto, first_paid_cleared_at
         FROM pos_live_buyers WHERE store_id = $1 AND id = ANY($2::bigint[])
        ORDER BY id FOR UPDATE`,
      [storeId, [fromId, intoId]]
    );
    const from = rows.find((r) => Number(r.id) === fromId);
    const target = rows.find((r) => Number(r.id) === intoId);
    if (!from || !target) throw new LiveDeskError(404, 'Такого покупця не знайдено.', 'buyer_not_found');
    if (from.merged_into_id != null || target.merged_into_id != null) {
      throw new LiveDeskError(409, 'Одного з покупців уже об’єднано з іншим — оновіть «Кошики».', 'already_merged');
    }
    if (from.blocked_at != null || target.blocked_at != null) {
      throw new LiveDeskError(409, 'Заблокованого покупця не об’єднують — спершу розблокуйте.', 'blocked');
    }
    const claims = await client.query(
      `UPDATE pos_live_claims SET buyer_id = $2, updated_at = NOW() WHERE store_id = $3 AND buyer_id = $1 RETURNING id`,
      [fromId, intoId, storeId]
    );
    await client.query(`UPDATE pos_online_orders SET live_buyer_id = $2 WHERE store_id = $3 AND live_buyer_id = $1`, [
      fromId,
      intoId,
      storeId,
    ]);
    await client.query(`UPDATE pos_live_buyers SET merged_into_id = $2 WHERE store_id = $3 AND merged_into_id = $1`, [
      fromId,
      intoId,
      storeId,
    ]);
    // Unique per store: free the old row's chat and token before `into` takes them.
    const takeChat = target.telegram_chat_id == null && from.telegram_chat_id != null;
    const takeToken = target.link_token == null && from.link_token != null;
    await client.query(
      `UPDATE pos_live_buyers
          SET merged_into_id = $2, merged_at = NOW(), claimed_handle = NULL,
              telegram_chat_id = CASE WHEN $3 THEN NULL ELSE telegram_chat_id END,
              telegram_linked_at = CASE WHEN $3 THEN NULL ELSE telegram_linked_at END,
              link_token = CASE WHEN $4 THEN NULL ELSE link_token END
        WHERE id = $1`,
      [fromId, intoId, takeChat, takeToken]
    );
    const { rows: merged } = await client.query(
      `UPDATE pos_live_buyers
          SET phone = COALESCE(phone, $2),
              customer_id = COALESCE(customer_id, $3),
              display_name = COALESCE(display_name, $4),
              verified_at = COALESCE(verified_at, $5),
              telegram_chat_id = CASE WHEN $6 THEN $7::bigint ELSE telegram_chat_id END,
              telegram_linked_at = CASE WHEN $6 THEN $8::timestamptz ELSE telegram_linked_at END,
              link_token = CASE WHEN $9 THEN $10 ELSE link_token END,
              handle = COALESCE(handle, $11),
              claimed_handle = COALESCE(claimed_handle, $12),
              first_paid = first_paid OR $13,
              first_paid_at = CASE WHEN $13 AND NOT first_paid THEN $14::timestamptz ELSE first_paid_at END,
              first_paid_auto = CASE WHEN $13 AND NOT first_paid THEN $15 ELSE first_paid_auto END,
              first_paid_cleared_at = GREATEST(first_paid_cleared_at, $16::timestamptz),
              last_seen_at = NOW()
        WHERE id = $1
        RETURNING ${BUYER_COLUMNS}`,
      [
        intoId,
        from.phone,
        from.customer_id,
        from.display_name,
        from.verified_at,
        takeChat,
        from.telegram_chat_id,
        from.telegram_linked_at,
        takeToken,
        from.link_token,
        from.handle,
        from.claimed_handle,
        from.first_paid === true,
        from.first_paid_at,
        from.first_paid_auto === true,
        from.first_paid_cleared_at,
      ]
    );
    // What either of them held by their own comments holds nothing now.
    const softened =
      from.first_paid === true || target.first_paid === true ? await softenBuyerTx(client, storeId, intoId) : [];
    return { moved: [...new Set([...claims.rows.map((r) => Number(r.id)), ...softened])], into: buyerRow(merged[0]) };
  });
  logger.info('Live buyers merged', { storeId, from: fromId, into: intoId, claims: moved.length });
  await emitClaims(storeId, moved);
  return cartBuyer(into, false);
}

// ── the buyer's side ─────────────────────────────────────────────────

/**
 * Е20: the buyer names their TikTok nick on the cart page. Remembered only —
 * the shop joins the two buyers. A buyer the broadcast already knows by nick
 * gives nothing to remember. Null for a token that is not this store's.
 */
export async function claimCartHandle(
  store: ShopStore,
  rawToken: unknown,
  rawHandle: unknown
): Promise<{ claimed_handle: string | null } | null> {
  let handle: string | null;
  try {
    handle = handleOf(rawHandle);
  } catch (error) {
    if (error instanceof LiveDeskError) throw new OnlineOrderError(error.message, 400, error.code);
    throw error;
  }
  if (!handle) throw new OnlineOrderError('Вкажіть нік у TikTok.', 400, 'handle_required');
  const buyer = await buyerByToken(pool, store.id, rawToken);
  if (!buyer) return null;
  const { rows } = await pool.query(
    `UPDATE pos_live_buyers
        SET claimed_handle = CASE WHEN handle IS NULL THEN $2 ELSE claimed_handle END,
            claimed_at = CASE WHEN handle IS NULL THEN NOW() ELSE claimed_at END
      WHERE id = $1
      RETURNING claimed_handle`,
    [buyer.id, handle]
  );
  if (!rows[0]) return null;
  return { claimed_handle: rows[0].claimed_handle ?? null };
}

/** «Кошик за ніком»: windows per store and per nick, in this process (one replica). */
export const NICK_CART_STORE_LIMIT = 60;
export const NICK_CART_NICK_LIMIT = 10;
const NICK_CART_WINDOW_MS = 10 * 60_000;

/** How long a key found by nick opens the cart; then the nick is typed again. */
export const NICK_KEY_HOURS = 24;

export interface NickCartAnswer {
  /**
   * A key of this visit — the page opens `/l/<key>` — or null when a phone must
   * match first. Never the buyer's own link: that one opens for ever, with
   * every order made since, and a nick is known to everyone in the chat.
   */
  token: string | null;
  /** The cart has a phone and none (or another) was given: «Вкажіть номер, на який оформлено кошик». */
  phone_needed: boolean;
  cart: LiveCartView;
}

/**
 * Е19: the buyer finds their cart by nick alone, without a code in the chat —
 * where the shop switched «Кошик за ніком» on. The page shows the goods; to
 * order, a cart that has a phone wants that phone, and a cart that has none
 * takes the one given. Never the buyer's phone, name or address — so the key
 * it hands out (`pos_live_nick_keys`) lives a day, shows no orders, and dies
 * once the cart is tied to a phone it was not opened with. Null — the
 * same for every way of being wrong — when the switch is off or the nick has
 * nothing held.
 */
export async function cartByNick(
  store: ShopStore,
  body: { nick?: unknown; phone?: unknown }
): Promise<NickCartAnswer | null> {
  const settings = await readLiveSettings(pool, store.id);
  if (!settings.nick_cart) return null;
  let handle: string | null;
  try {
    handle = handleOf(body.nick);
  } catch (error) {
    if (error instanceof LiveDeskError) throw new OnlineOrderError(error.message, 400, error.code);
    throw error;
  }
  if (!handle) throw new OnlineOrderError('Вкажіть свій нік у TikTok.', 400, 'handle_required');
  const phone = body.phone == null || body.phone === '' ? null : normalizeBuyerPhone(body.phone);
  if (body.phone != null && body.phone !== '' && !phone) {
    throw new OnlineOrderError('Телефон — у форматі 067 123 45 67.', 400, 'bad_phone');
  }
  takeSlots([
    {
      key: `nick:s:${store.id}`,
      limit: NICK_CART_STORE_LIMIT,
      windowMs: NICK_CART_WINDOW_MS,
      message: 'Забагато пошуків кошика — спробуйте за кілька хвилин.',
    },
    {
      key: `nick:n:${store.id}:${handle}`,
      limit: NICK_CART_NICK_LIMIT,
      windowMs: NICK_CART_WINDOW_MS,
      message: 'Забагато спроб для цього ніку — спробуйте за кілька хвилин.',
    },
  ]);
  const found = await inTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT t.id, t.phone FROM pos_live_buyers b
         JOIN pos_live_buyers t ON t.id = COALESCE(b.merged_into_id, b.id)
        WHERE b.store_id = $1 AND t.blocked_at IS NULL
          AND (lower(b.handle) = $2 OR lower(b.claimed_handle) = $2)
          AND EXISTS (SELECT 1 FROM pos_live_claims c
                       WHERE c.buyer_id = t.id AND c.status = 'held'
                         AND (c.expires_at IS NULL OR c.expires_at > NOW()))
        ORDER BY COALESCE(lower(b.handle) = $2, FALSE) DESC, b.id
        LIMIT 1
        FOR UPDATE OF t`,
      [store.id, handle]
    );
    const buyer = rows[0];
    if (!buyer) return null;
    const id = Number(buyer.id);
    const stored: string | null = buyer.phone ?? null;
    // No phone yet: the nick opens the cart (the owner's Е19), and a phone given is kept.
    const opens = stored === null || phone === stored;
    if (stored === null && phone !== null) {
      await client.query(`UPDATE pos_live_buyers SET phone = $2 WHERE id = $1`, [id, phone]);
    }
    if (!opens) return { id, key: null };
    const key = newLinkToken();
    await client.query(`DELETE FROM pos_live_nick_keys WHERE store_id = $1 AND expires_at < NOW()`, [store.id]);
    await client.query(
      `INSERT INTO pos_live_nick_keys (token, store_id, buyer_id, phone, expires_at)
       VALUES ($1, $2, $3, $4, NOW() + make_interval(hours => ${NICK_KEY_HOURS}))`,
      [key, store.id, id, phone]
    );
    return { id, key };
  });
  if (!found) return null;
  if (found.key !== null) {
    const cart = await readLiveCart(store, found.key);
    return cart ? { token: found.key, phone_needed: false, cart } : null;
  }
  const cart = await readBuyerCart(store, found.id);
  if (!cart) return null;
  // Until the phone matches: the goods and nothing that leads further — no
  // name, no orders (their keys open the order pages).
  return { token: null, phone_needed: true, cart: { ...cart, buyer: { ...cart.buyer, name: null }, orders: [] } };
}
