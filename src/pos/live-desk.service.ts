// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com


// src/pos/live-desk.service.ts — a broadcast's claims and holds on the
// server (track ЕФ, phase ЕФ2, TechDocs/POS_LIVE_DESK.md §5.2–5.4).
//
// A store with a catalogue — `tiktok-live` connected and at least one live
// «код продажу» — no longer keeps a broadcast's reservations as free text:
//   - every broadcast is a `pos_live_broadcasts` row, opened when the LIVE
//     session starts and ended by «Стоп», TikTok's own `streamEnd`, or the
//     12-hour cap (the cron);
//   - a comment naming one of the store's codes becomes a CLAIM, read by
//     `parseClaimComment`/`resolveClaim` (live-claims.ts) against the set's
//     variants with the free quantity read under a lock on their `pos_stock`
//     rows (two buyers of the last dress: one holds, one waits);
//   - a comment that looks like an order (the old parser) but names no code
//     is an `unmatched` claim (Ф14: «не з каталогу»); any other comment is
//     chat and leaves nothing;
//   - a held claim holds through `pos_stock_reserved` while the broadcast is
//     live, then until `holdExpiry(end)` (Ф13, П6's night pause);
//   - a claim that lapses or is cancelled hands its goods to the first in the
//     queue for that variant (§3.5), whose claim holds again with a new term.
//
// Nothing here is guessed: a comment without a size for a set of several, or a
// size the model lacks, is `needs_size` and waits for the desk (§4).
// Every change is announced on `liveDeskEvents` after its COMMIT, for the
// desk's WebSocket (src/api/websocket.ts) — in process memory, one replica
// (TechDocs/POS_SINGLE_INSTANCE.md).

import { EventEmitter } from 'events';
import { pool } from '../db.js';
import { logger } from '../logger.js';
import { parseOrder, validateOrder } from '../parser.js';
import { CLAIM_MAX_QUANTITY, parseClaimComment, plainComment, resolveClaim, takesFrame, type ClaimVariant } from './live-claims.js';
import { normalizeSaleCode } from './sale-code.js';
import { BROADCAST_MAX_MINUTES, WAITLIST_DAYS, holdExpiry, type HoldRule } from './live-hold.js';

type DbClient = { query: typeof pool.query };

const COMMENT_MAX = 200;
const NAME_MAX = 100;
/** The store's codes are read again at most this often per broadcast store. */
const CODES_TTL_MS = 10_000;

export const LIVE_CLAIM_STATUSES = [
  'held',
  'waitlist',
  'needs_size',
  'unmatched',
  'cancelled',
  'expired',
  'ordered',
] as const;
export type LiveClaimStatus = (typeof LIVE_CLAIM_STATUSES)[number];
/** Claims the desk still has to act on or that still hold. */
const OPEN_STATUSES: readonly LiveClaimStatus[] = ['held', 'waitlist', 'needs_size', 'unmatched'];

export class LiveDeskError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code: string
  ) {
    super(message);
    this.name = 'LiveDeskError';
  }
}

// ── events ──────────────────────────────────────────────────────────

export type LiveDeskEvent =
  | { storeId: number; kind: 'claim'; claim: LiveClaimView }
  | { storeId: number; kind: 'broadcast'; broadcast: LiveBroadcastView };

export const liveDeskEvents = new EventEmitter();
liveDeskEvents.setMaxListeners(0);

/**
 * What a desk's socket is told of a change, or null for nothing. A cart put
 * aside at the till (ЕФ10) is no claim of the broadcast: it lives in «Кошики»,
 * and a desk that got it would ring and draw it among the comments. The bot
 * hears every event (`startLiveBotKicks`), this one included.
 */
export function deskFrameOf(event: LiveDeskEvent): Record<string, unknown> | null {
  if (event.kind === 'broadcast') return { type: 'liveBroadcast', storeId: event.storeId, broadcast: event.broadcast };
  if (event.claim.source === 'till') return null;
  return { type: 'liveClaim', storeId: event.storeId, claim: event.claim };
}

function emit(event: LiveDeskEvent): void {
  try {
    liveDeskEvents.emit('change', event);
  } catch (error) {
    logger.warn('Live desk: a listener failed', { error: error instanceof Error ? error.message : String(error) });
  }
}

export async function emitClaims(storeId: number, ids: readonly number[]): Promise<void> {
  if (ids.length === 0) return;
  try {
    for (const claim of await claimViews(pool, storeId, { ids })) emit({ storeId, kind: 'claim', claim });
  } catch (error) {
    logger.warn('Live desk: could not announce claims', { error: error instanceof Error ? error.message : String(error) });
  }
}

// ── transactions ────────────────────────────────────────────────────

export async function inTransaction<T>(work: (client: DbClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// ── settings ────────────────────────────────────────────────────────

export interface LiveDeskSettings {
  hold_minutes: number;
  night_pause: boolean;
  waitlist_limit: number;
  /** Ф16, ЕФ8: which ways to the cart the store offers. */
  paths: { link: boolean; reserves: boolean; bot: boolean };
  /** П3, ЕФ8: a «беру» without a code takes the goods in the frame. */
  frame_claims: boolean;
  /** ЕФ8: after this many lapsed holds a buyer is «лише після оплати» (0 = never). */
  hoarder_lapses: number;
  /** ЕФ10, Е21: how long a cart put aside at the till holds (3 days by default). */
  till_hold_minutes: number;
  /** ЕФ10, Е19: «Кошик за ніком» — the buyer opens their cart by nick alone. */
  nick_cart: boolean;
  timezone: string;
}

/** The hold after a broadcast: 15 minutes to 3 days (139's CHECK). */
export const HOLD_MINUTES_MIN = 15;
export const HOLD_MINUTES_MAX = 3 * 24 * 60;
export const WAITLIST_LIMIT_MAX = 50;
export const HOARDER_LAPSES_MAX = 10;
/** A cart from the till: an hour to a week (157's CHECK). */
export const TILL_HOLD_MINUTES_MIN = 60;
export const TILL_HOLD_MINUTES_MAX = 7 * 24 * 60;
export const TILL_HOLD_MINUTES_DEFAULT = 3 * 24 * 60;

export async function readLiveSettings(client: DbClient, storeId: number): Promise<LiveDeskSettings> {
  const { rows } = await client.query(
    `SELECT COALESCE(ls.hold_minutes, 120) AS hold_minutes,
            COALESCE(ls.night_pause, TRUE) AS night_pause,
            COALESCE(ls.waitlist_limit, 10) AS waitlist_limit,
            COALESCE(ls.path_link, TRUE) AS path_link,
            COALESCE(ls.path_reserves, TRUE) AS path_reserves,
            COALESCE(ls.path_bot, TRUE) AS path_bot,
            COALESCE(ls.frame_claims, TRUE) AS frame_claims,
            COALESCE(ls.hoarder_lapses, 3) AS hoarder_lapses,
            COALESCE(ls.till_hold_minutes, ${TILL_HOLD_MINUTES_DEFAULT}) AS till_hold_minutes,
            COALESCE(ls.nick_cart, FALSE) AS nick_cart,
            COALESCE(NULLIF(s.timezone, ''), 'Europe/Kyiv') AS timezone
       FROM pos_stores s
       LEFT JOIN pos_live_settings ls ON ls.store_id = s.id
      WHERE s.id = $1`,
    [storeId]
  );
  const row = rows[0] ?? {};
  return {
    hold_minutes: Number(row.hold_minutes ?? 120),
    night_pause: row.night_pause !== false,
    waitlist_limit: Number(row.waitlist_limit ?? 10),
    paths: { link: row.path_link !== false, reserves: row.path_reserves !== false, bot: row.path_bot !== false },
    frame_claims: row.frame_claims !== false,
    hoarder_lapses: Number(row.hoarder_lapses ?? 3),
    till_hold_minutes: Number(row.till_hold_minutes ?? TILL_HOLD_MINUTES_DEFAULT),
    nick_cart: row.nick_cart === true,
    timezone: typeof row.timezone === 'string' ? row.timezone : 'Europe/Kyiv',
  };
}

function wholeIn(value: unknown, min: number, max: number, sentence: string, code: string): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) {
    throw new LiveDeskError(400, sentence, code);
  }
  return n;
}

function flag(value: unknown, name: string): boolean {
  if (typeof value !== 'boolean') throw new LiveDeskError(400, `«${name}» — так або ні.`, 'bad_flag');
  return value;
}

/**
 * The owner saves the broadcast's settings (ЕФ8). A field left out keeps its
 * value; one bad field refuses the whole save. Applies to the next claim —
 * a hold already counting keeps its end.
 */
export async function saveLiveSettings(storeId: number, patch: unknown): Promise<LiveDeskSettings> {
  const body = (patch && typeof patch === 'object' ? patch : {}) as Record<string, unknown>;
  const sets: Array<[string, unknown]> = [];
  if (body.hold_minutes !== undefined) {
    sets.push([
      'hold_minutes',
      wholeIn(
        body.hold_minutes,
        HOLD_MINUTES_MIN,
        HOLD_MINUTES_MAX,
        'Бронь після ефіру — від 15 хвилин до 3 днів.',
        'bad_hold_minutes'
      ),
    ]);
  }
  if (body.night_pause !== undefined) sets.push(['night_pause', flag(body.night_pause, 'Нічна пауза')]);
  if (body.waitlist_limit !== undefined) {
    sets.push([
      'waitlist_limit',
      wholeIn(
        body.waitlist_limit,
        1,
        WAITLIST_LIMIT_MAX,
        `Черга на розмір — від 1 до ${WAITLIST_LIMIT_MAX} людей.`,
        'bad_waitlist_limit'
      ),
    ]);
  }
  if (body.paths !== undefined) {
    const paths = body.paths as Record<string, unknown> | null;
    if (!paths || typeof paths !== 'object' || Array.isArray(paths)) {
      throw new LiveDeskError(400, 'Шляхи покупця — так або ні.', 'bad_paths');
    }
    if (paths.link !== undefined) sets.push(['path_link', flag(paths.link, 'Посилання від продавчині')]);
    if (paths.reserves !== undefined) sets.push(['path_reserves', flag(paths.reserves, 'Мої резерви')]);
    if (paths.bot !== undefined) sets.push(['path_bot', flag(paths.bot, 'Бот Telegram')]);
  }
  if (body.frame_claims !== undefined) {
    sets.push(['frame_claims', flag(body.frame_claims, '«Беру» — на товар у кадрі')]);
  }
  if (body.hoarder_lapses !== undefined) {
    sets.push([
      'hoarder_lapses',
      wholeIn(
        body.hoarder_lapses,
        0,
        HOARDER_LAPSES_MAX,
        `«Лише після оплати» — після 1–${HOARDER_LAPSES_MAX} згорілих броней або ніколи.`,
        'bad_hoarder_lapses'
      ),
    ]);
  }
  if (body.till_hold_minutes !== undefined) {
    sets.push([
      'till_hold_minutes',
      wholeIn(
        body.till_hold_minutes,
        TILL_HOLD_MINUTES_MIN,
        TILL_HOLD_MINUTES_MAX,
        'Кошик з каси тримається від 1 години до 7 днів.',
        'bad_till_hold_minutes'
      ),
    ]);
  }
  if (body.nick_cart !== undefined) sets.push(['nick_cart', flag(body.nick_cart, 'Кошик за ніком')]);
  if (sets.length > 0) {
    const columns = sets.map(([name]) => name);
    const values = sets.map(([, value]) => value);
    await pool.query(
      `INSERT INTO pos_live_settings (store_id, ${columns.join(', ')})
       VALUES ($1, ${columns.map((_, i) => `$${i + 2}`).join(', ')})
       ON CONFLICT (store_id) DO UPDATE
         SET ${columns.map((name) => `${name} = EXCLUDED.${name}`).join(', ')}, updated_at = NOW()`,
      [storeId, ...values]
    );
  }
  return readLiveSettings(pool, storeId);
}

function ruleOf(settings: LiveDeskSettings): HoldRule {
  return { holdMinutes: settings.hold_minutes, nightPause: settings.night_pause, timezone: settings.timezone };
}

// ── which store a broadcast belongs to ──────────────────────────────

function ownKey(obj: unknown, key: string): boolean {
  return !!obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key);
}

/** Does this store run the broadcast module? */
export async function liveDeskAvailable(storeId: number): Promise<boolean> {
  const { rows } = await pool.query(`SELECT module_remotes FROM pos_stores WHERE id = $1`, [storeId]);
  return ownKey(rows[0]?.module_remotes, 'tiktok-live');
}

/**
 * The store whose catalogue a broadcast as `nickname` sells from: the one store
 * that names this TikTok account, runs `tiktok-live` and has a live code. Two
 * such stores (one account shared between shops — the super admin flags it)
 * is ambiguous, and the broadcast runs without a catalogue as before (Ф14).
 */
export async function catalogStoreForNickname(
  nickname: string | null | undefined
): Promise<{ storeId: number | null; reason: 'none' | 'ambiguous' | null }> {
  const name = typeof nickname === 'string' ? nickname.trim() : '';
  if (!name) return { storeId: null, reason: 'none' };
  const { rows } = await pool.query(
    `SELECT s.id
       FROM pos_stores s
      WHERE trim(s.live_tiktok_username) = $1
        AND s.module_remotes ? 'tiktok-live'
        AND EXISTS (SELECT 1 FROM pos_sale_codes c WHERE c.store_id = s.id AND c.archived_at IS NULL)
      ORDER BY s.id`,
    [name]
  );
  if (rows.length === 1) return { storeId: Number(rows[0].id), reason: null };
  return { storeId: null, reason: rows.length === 0 ? 'none' : 'ambiguous' };
}

/** The stores a LIVE user's socket hears about (the LIVE `users` row by its nickname). */
export async function liveStoreIdsOfUser(userId: number): Promise<number[]> {
  try {
    const { rows } = await pool.query(
      `SELECT s.id FROM pos_stores s JOIN users u ON trim(s.live_tiktok_username) = u.tiktok_username
        WHERE u.id = $1`,
      [userId]
    );
    return rows.map((r) => Number(r.id));
  } catch (error) {
    logger.warn('Live desk: could not read the stores of a LIVE user', {
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}

// ── the store's codes, cached briefly ───────────────────────────────

const codesCache = new Map<number, { at: number; codes: Set<string> }>();

async function storeCodes(storeId: number): Promise<Set<string>> {
  const hit = codesCache.get(storeId);
  if (hit && Date.now() - hit.at < CODES_TTL_MS) return hit.codes;
  const { rows } = await pool.query<{ code: string }>(
    `SELECT code FROM pos_sale_codes WHERE store_id = $1 AND archived_at IS NULL`,
    [storeId]
  );
  const codes = new Set(rows.map((r) => r.code));
  codesCache.set(storeId, { at: Date.now(), codes });
  return codes;
}

/** A code was written, archived or restored: the next comment reads them again. */
export function invalidateLiveCodes(storeId: number): void {
  codesCache.delete(storeId);
}

/**
 * Whether a comment names one of the store's sale codes — a claim. «Мої
 * резерви» (ЕФ6) asks before it takes a four-digit comment from another nick
 * as a code: a store's numeric code «1234» is a claim, not a stranger's code.
 */
export async function namesSaleCode(storeId: number, comment: string): Promise<boolean> {
  return parseClaimComment(comment, await storeCodes(storeId)).code !== null;
}

// ── broadcasts ──────────────────────────────────────────────────────

export interface LiveBroadcastView {
  id: number;
  started_at: string;
  ended_at: string | null;
  end_reason: string | null;
  live: boolean;
  /**
   * ЕФ8: what the server gives a «беру» without a code to (`PUT /live/frame`),
   * null when nothing. A desk that opens mid-broadcast leaves a frame someone
   * else set alone and fills only an empty one.
   */
  frame: { product_id: number; code: string | null } | null;
}

function broadcastView(row: Record<string, unknown>): LiveBroadcastView {
  const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());
  return {
    id: Number(row.id),
    started_at: iso(row.started_at)!,
    ended_at: iso(row.ended_at),
    end_reason: (row.end_reason as string | null) ?? null,
    live: row.ended_at == null,
    frame:
      row.frame_product_id == null
        ? null
        : { product_id: Number(row.frame_product_id), code: (row.frame_code as string | null) ?? null },
  };
}

/**
 * The store's broadcast for a LIVE session that is starting: the one still
 * open (a server restart or a reconnection mid-stream) if it began under
 * 12 hours ago, else a new one — an older open one is ended by the cap first.
 */
export async function openBroadcast(storeId: number, liveSessionId: number | null): Promise<LiveBroadcastView> {
  const { view, stale } = await inTransaction(async (client) => {
    await client.query(`SELECT id FROM pos_stores WHERE id = $1 FOR UPDATE`, [storeId]);
    const open = await client.query(
      `SELECT * FROM pos_live_broadcasts WHERE store_id = $1 AND ended_at IS NULL FOR UPDATE`,
      [storeId]
    );
    let stale: number | null = null;
    if (open.rows[0]) {
      const startedAt = new Date(open.rows[0].started_at as string);
      if (Date.now() - startedAt.getTime() < BROADCAST_MAX_MINUTES * 60_000) {
        const { rows } = await client.query(
          `UPDATE pos_live_broadcasts SET live_session_id = COALESCE($2, live_session_id) WHERE id = $1 RETURNING *`,
          [open.rows[0].id, liveSessionId]
        );
        return { view: broadcastView(rows[0]), stale };
      }
      stale = Number(open.rows[0].id);
      await endBroadcastTx(client, storeId, stale, 'timeout', new Date(startedAt.getTime() + BROADCAST_MAX_MINUTES * 60_000));
    }
    const { rows } = await client.query(
      `INSERT INTO pos_live_broadcasts (store_id, live_session_id) VALUES ($1, $2) RETURNING *`,
      [storeId, liveSessionId]
    );
    return { view: broadcastView(rows[0]), stale };
  });
  if (stale !== null) await emitBroadcastClaims(storeId, stale);
  emit({ storeId, kind: 'broadcast', broadcast: view });
  return view;
}

/** Inside a transaction: end one broadcast and date its holds and queue. */
async function endBroadcastTx(
  client: DbClient,
  storeId: number,
  broadcastId: number,
  reason: string,
  endedAt: Date
): Promise<Record<string, unknown> | null> {
  const ended = await client.query(
    `UPDATE pos_live_broadcasts SET ended_at = $3, end_reason = $4
      WHERE id = $1 AND store_id = $2 AND ended_at IS NULL
      RETURNING *`,
    [broadcastId, storeId, endedAt, reason]
  );
  if (!ended.rows[0]) return null;
  const settings = await readLiveSettings(client, storeId);
  const holdUntil = holdExpiry(endedAt, ruleOf(settings));
  const waitUntil = new Date(endedAt.getTime() + WAITLIST_DAYS * 24 * 60 * 60_000);
  await client.query(
    `UPDATE pos_live_claims SET expires_at = $2, updated_at = NOW()
      WHERE broadcast_id = $1 AND status = 'held' AND expires_at IS NULL`,
    [broadcastId, holdUntil]
  );
  await client.query(
    `UPDATE pos_live_claims SET expires_at = $2, updated_at = NOW()
      WHERE broadcast_id = $1 AND status = 'waitlist' AND expires_at IS NULL`,
    [broadcastId, waitUntil]
  );
  return ended.rows[0];
}

async function emitBroadcastClaims(storeId: number, broadcastId: number): Promise<void> {
  const { rows } = await pool.query(
    `SELECT id FROM pos_live_claims WHERE broadcast_id = $1 AND status IN ('held', 'waitlist')`,
    [broadcastId]
  );
  await emitClaims(storeId, rows.map((r) => Number(r.id)));
}

/**
 * End the store's open broadcast («Стоп», `streamEnd`): every hold of it gets
 * its end, every queue entry a week. Nothing open — nothing to do (a second
 * «Стоп», a `streamEnd` after «Стоп»).
 */
export async function endBroadcast(
  storeId: number,
  reason: 'stream_end' | 'stop' | 'timeout',
  at: Date = new Date()
): Promise<LiveBroadcastView | null> {
  const row = await inTransaction(async (client) => {
    const open = await client.query(
      `SELECT id FROM pos_live_broadcasts WHERE store_id = $1 AND ended_at IS NULL FOR UPDATE`,
      [storeId]
    );
    if (!open.rows[0]) return null;
    return endBroadcastTx(client, storeId, Number(open.rows[0].id), reason, at);
  });
  if (!row) return null;
  const view = broadcastView(row);
  emit({ storeId, kind: 'broadcast', broadcast: view });
  await emitBroadcastClaims(storeId, view.id);
  return view;
}

async function currentBroadcast(client: DbClient, storeId: number): Promise<Record<string, unknown> | null> {
  const { rows } = await client.query(
    `SELECT * FROM pos_live_broadcasts WHERE store_id = $1 ORDER BY (ended_at IS NULL) DESC, started_at DESC, id DESC LIMIT 1`,
    [storeId]
  );
  return rows[0] ?? null;
}

/** When a claim that holds from now runs out: never while its broadcast is live. */
export async function expiryFor(
  client: DbClient,
  storeId: number,
  broadcastId: number | null,
  status: 'held' | 'waitlist',
  /** ЕФ10: a claim put aside at the till holds for the till's own term (Е21). */
  source: string | null = null
): Promise<Date | null> {
  if (broadcastId !== null && source !== 'till') {
    const { rows } = await client.query(`SELECT ended_at FROM pos_live_broadcasts WHERE id = $1`, [broadcastId]);
    if (rows[0] && rows[0].ended_at == null) return null;
  }
  const now = new Date();
  if (status === 'waitlist') return new Date(now.getTime() + WAITLIST_DAYS * 24 * 60 * 60_000);
  const settings = await readLiveSettings(client, storeId);
  if (source === 'till') {
    return holdExpiry(now, { ...ruleOf(settings), holdMinutes: settings.till_hold_minutes });
  }
  return holdExpiry(now, ruleOf(settings));
}

// ── buyers ──────────────────────────────────────────────────────────

export interface LiveBuyerInput {
  /** TikTok's permanent numeric user id; the handle stands in only when it is missing. */
  tiktok_user_id?: string | null;
  handle?: string | null;
  nickname?: string | null;
}

export function clean(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const t = value.replace(/\s+/g, ' ').trim();
  return t === '' ? null : t.slice(0, max);
}

/**
 * The buyer a comment, a «+» or a chat code belongs to, made on first sight.
 * One the shop joined into another (ЕФ10, `merged_into_id`) IS that other one:
 * its row stays only so that TikTok's id and the old link still lead there, so
 * the claim, the marks and the block are the joined buyer's. The joined row is
 * read and never locked — a merge locks it after its target, and the other
 * order would let the two wait on each other.
 */
export async function upsertBuyer(
  client: DbClient,
  storeId: number,
  input: LiveBuyerInput
): Promise<{ id: number; blocked: boolean; firstPaid: boolean } | null> {
  const handle = clean(input.handle, NAME_MAX)?.replace(/^@+/, '') ?? null;
  const userId = clean(input.tiktok_user_id, 40) ?? (handle ? `@${handle.toLowerCase()}` : null);
  if (!userId) return null;
  const nickname = clean(input.nickname, NAME_MAX);
  const seen = await client.query(
    `SELECT merged_into_id FROM pos_live_buyers WHERE store_id = $1 AND tiktok_user_id = $2`,
    [storeId, userId]
  );
  let joined = seen.rows[0]?.merged_into_id == null ? null : Number(seen.rows[0].merged_into_id);
  if (joined === null) {
    const { rows } = await client.query(
      `INSERT INTO pos_live_buyers (store_id, tiktok_user_id, handle, nickname)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (store_id, tiktok_user_id) DO UPDATE
         SET handle = COALESCE(EXCLUDED.handle, pos_live_buyers.handle),
             nickname = COALESCE(EXCLUDED.nickname, pos_live_buyers.nickname),
             last_seen_at = NOW()
       RETURNING id, blocked_at, first_paid, merged_into_id`,
      [storeId, userId, handle, nickname]
    );
    if (rows[0].merged_into_id == null) {
      return { id: Number(rows[0].id), blocked: rows[0].blocked_at != null, firstPaid: rows[0].first_paid === true };
    }
    // A merge committed between the read and the write.
    joined = Number(rows[0].merged_into_id);
  }
  // Its own nick stays; the one that wrote only fills what it lacks. A merge of
  // the joined buyer into yet another one may have just committed: step on.
  for (let step = 0; step < 5; step += 1) {
    const moved: { rows: Array<Record<string, unknown>> } = await client.query(
      `UPDATE pos_live_buyers
          SET handle = COALESCE(handle, $2), nickname = COALESCE(nickname, $3), last_seen_at = NOW()
        WHERE id = $1
        RETURNING id, blocked_at, first_paid, merged_into_id`,
      [joined, handle, nickname]
    );
    const row = moved.rows[0];
    if (!row) return null;
    if (row.merged_into_id == null) {
      return { id: Number(row.id), blocked: row.blocked_at != null, firstPaid: row.first_paid === true };
    }
    joined = Number(row.merged_into_id);
  }
  return null;
}

// ── stock ───────────────────────────────────────────────────────────

/** Lock the variants' shelf rows and read what is free (shelf less every reserve). */
export async function lockAndReadFree(client: DbClient, storeId: number, variantIds: readonly number[]): Promise<Map<number, number>> {
  const ids = [...new Set(variantIds)].sort((a, b) => a - b);
  const free = new Map<number, number>(ids.map((id) => [id, 0]));
  if (ids.length === 0) return free;
  await client.query(
    `SELECT s.variant_id FROM pos_stock s JOIN pos_variants v ON v.id = s.variant_id
      WHERE s.variant_id = ANY($1::bigint[]) AND v.store_id = $2
      ORDER BY s.variant_id FOR UPDATE OF s`,
    [ids, storeId]
  );
  const { rows } = await client.query(
    `SELECT v.id, GREATEST(COALESCE(s.quantity, 0) - COALESCE(res.reserved, 0), 0)::int AS free
       FROM pos_variants v
       LEFT JOIN pos_stock s ON s.variant_id = v.id
       LEFT JOIN pos_stock_reserved res ON res.variant_id = v.id AND res.store_id = v.store_id
      WHERE v.id = ANY($1::bigint[]) AND v.store_id = $2`,
    [ids, storeId]
  );
  for (const row of rows) free.set(Number(row.id), Number(row.free));
  return free;
}

/**
 * How many wait for this variant. A «лише після оплати» buyer's entry (ЕФ8,
 * `soft`) takes no place: it would hold nothing when its turn came, and it
 * must not make the queue «повна» for anyone else.
 */
export async function waitlistLength(
  client: DbClient,
  storeId: number,
  variantId: number,
  exceptClaimId: number | null = null
): Promise<number> {
  const { rows } = await client.query(
    `SELECT COUNT(*)::int AS n FROM pos_live_claims
      WHERE store_id = $1 AND variant_id = $2 AND status = 'waitlist'
        AND NOT soft
        AND (expires_at IS NULL OR expires_at > NOW())
        AND ($3::bigint IS NULL OR id <> $3)`,
    [storeId, variantId, exceptClaimId]
  );
  return Number(rows[0]?.n ?? 0);
}

/**
 * Give freed goods of these variants to the queue, oldest first, while any
 * are free. The caller holds the variants' shelf locks. Returns the claims
 * that now hold.
 */
async function promoteWaitlist(client: DbClient, storeId: number, variantIds: readonly number[]): Promise<number[]> {
  const promoted: number[] = [];
  for (const variantId of [...new Set(variantIds)].sort((a, b) => a - b)) {
    for (let turn = 0; turn < 50; turn += 1) {
      const free = (await lockAndReadFree(client, storeId, [variantId])).get(variantId) ?? 0;
      if (free <= 0) break;
      const next = await client.query(
        `SELECT id, broadcast_id, requested, source FROM pos_live_claims
          WHERE store_id = $1 AND variant_id = $2 AND status = 'waitlist'
            AND (expires_at IS NULL OR expires_at > NOW())
          ORDER BY created_at, id LIMIT 1 FOR UPDATE`,
        [storeId, variantId]
      );
      const claim = next.rows[0];
      if (!claim) break;
      const broadcastId = claim.broadcast_id == null ? null : Number(claim.broadcast_id);
      const expires = await expiryFor(client, storeId, broadcastId, 'held', String(claim.source));
      await client.query(
        `UPDATE pos_live_claims
            SET status = 'held', reason = NULL, quantity = LEAST($2::int, requested),
                expires_at = $3, held_at = NOW(), promoted_at = NOW(), updated_at = NOW()
          WHERE id = $1`,
        [claim.id, free, expires]
      );
      promoted.push(Number(claim.id));
      const rest = await queueRemainderTx(client, storeId, Number(claim.id));
      if (rest !== null) promoted.push(rest);
    }
  }
  return promoted;
}

// ── claims ──────────────────────────────────────────────────────────

export interface LiveClaimView {
  id: number;
  broadcast_id: number | null;
  status: LiveClaimStatus;
  reason: string | null;
  note: string | null;
  source: string;
  comment: string;
  code: string | null;
  quantity: number;
  requested: number;
  size_text: string | null;
  expires_at: string | null;
  created_at: string;
  held_at: string | null;
  closed_at: string | null;
  online_order_id: number | null;
  /** Place in the queue for its variant (1 = next), for a `waitlist` claim. */
  waitlist_position: number | null;
  /** ЕФ8: the buyer is «лише після оплати» — this claim holds nothing; the first to order takes the goods. */
  soft: boolean;
  /**
   * ЕФ9, Е8: for a `waitlist` claim, how many of its variant are free on the
   * shelf right now (stock less every reserve) — the desk offers «Віддати
   * черзі» when it is above 0. Null for any other claim.
   */
  free_now: number | null;
  /**
   * ЕФ10, Е22: the price of one unit agreed with this buyer, or null — the
   * card's (`variant.price_cents`) at the time of the order.
   */
  price_cents: number | null;
  buyer: {
    id: number;
    /** Null for a buyer the till made without a nick (ЕФ10). */
    tiktok_user_id: string | null;
    handle: string | null;
    nickname: string | null;
    /** ЕФ10: what the shop calls a buyer it put goods aside for. */
    display_name: string | null;
    /** tiktok | till — who first knew the buyer. */
    source: string;
    /** ЕФ8: «лише після оплати», and whether the rule (not the desk) put it. */
    first_paid: boolean;
    first_paid_auto: boolean;
    blocked: boolean;
  } | null;
  /**
   * `name` is the till's — what the desk and the seller say. `site_name` is the
   * website's own (migration 153), only where the store runs the online store
   * and it differs: what a message to the BUYER calls the goods, as the cart
   * page and the bot do.
   */
  product: { id: number; name: string; site_name: string | null } | null;
  variant: { id: number; label: string; price_cents: number } | null;
}

export async function claimViews(
  client: DbClient,
  storeId: number,
  where: { ids?: readonly number[]; broadcastId?: number | null; buyerIds?: readonly number[] }
): Promise<LiveClaimView[]> {
  const params: unknown[] = [storeId];
  let filter = '';
  if (where.ids) {
    params.push([...where.ids]);
    filter = `AND c.id = ANY($2::bigint[])`;
  } else if (where.broadcastId === null) {
    // Before the store's first broadcast: the claims taken by hand — never a
    // cart put aside at the till, which lives in «Кошики» (ЕФ10).
    filter = `AND c.broadcast_id IS NULL AND c.source <> 'till'`;
  } else if (where.buyerIds) {
    params.push([...where.buyerIds]);
    filter = `AND c.buyer_id = ANY($2::bigint[]) AND c.status IN ('held', 'waitlist')`;
  } else if (where.broadcastId !== undefined) {
    params.push(where.broadcastId);
    filter = `AND c.broadcast_id = $2`;
  }
  const { rows } = await client.query(
    `SELECT c.*, b.tiktok_user_id, b.handle, b.nickname, b.first_paid, b.first_paid_auto, b.blocked_at,
            b.display_name, b.source AS buyer_source, c.price_cents AS claim_price_cents,
            p.name AS product_name, v.label AS variant_label, v.price_cents,
            CASE WHEN s.module_remotes ? 'online-store' THEN p.online_name END AS site_name,
            CASE WHEN c.status = 'waitlist' THEN (
              SELECT COUNT(*)::int FROM pos_live_claims w
               WHERE w.store_id = c.store_id AND w.variant_id = c.variant_id AND w.status = 'waitlist'
                 AND (NOT w.soft OR w.id = c.id)
                 AND (w.expires_at IS NULL OR w.expires_at > NOW())
                 AND (w.created_at, w.id) <= (c.created_at, c.id)
            ) END AS waitlist_position,
            CASE WHEN c.status = 'waitlist' AND c.variant_id IS NOT NULL THEN GREATEST(
              COALESCE((SELECT s.quantity FROM pos_stock s WHERE s.variant_id = c.variant_id), 0)
              - COALESCE((SELECT r.reserved FROM pos_stock_reserved r
                           WHERE r.variant_id = c.variant_id AND r.store_id = c.store_id), 0), 0)::int
            END AS free_now
       FROM pos_live_claims c
       JOIN pos_stores s ON s.id = c.store_id
       LEFT JOIN pos_live_buyers b ON b.id = c.buyer_id
       LEFT JOIN pos_products p ON p.id = c.product_id
       LEFT JOIN pos_variants v ON v.id = c.variant_id
      WHERE c.store_id = $1 ${filter}
      ORDER BY c.id DESC
      LIMIT 2000`,
    params
  );
  const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());
  return rows.map((row) => ({
    id: Number(row.id),
    broadcast_id: row.broadcast_id == null ? null : Number(row.broadcast_id),
    status: row.status as LiveClaimStatus,
    reason: row.reason ?? null,
    note: row.note ?? null,
    source: String(row.source),
    comment: String(row.comment ?? ''),
    code: row.code ?? null,
    quantity: Number(row.quantity),
    requested: Number(row.requested),
    size_text: row.size_text ?? null,
    expires_at: iso(row.expires_at),
    created_at: iso(row.created_at)!,
    held_at: iso(row.held_at),
    closed_at: iso(row.closed_at),
    online_order_id: row.online_order_id == null ? null : Number(row.online_order_id),
    waitlist_position: row.waitlist_position == null ? null : Number(row.waitlist_position),
    soft: row.soft === true,
    free_now: row.free_now == null ? null : Number(row.free_now),
    price_cents: row.claim_price_cents == null ? null : Number(row.claim_price_cents),
    buyer:
      row.buyer_id == null
        ? null
        : {
            id: Number(row.buyer_id),
            tiktok_user_id: row.tiktok_user_id == null ? null : String(row.tiktok_user_id),
            handle: row.handle ?? null,
            nickname: row.nickname ?? null,
            display_name: row.display_name ?? null,
            source: String(row.buyer_source ?? 'tiktok'),
            first_paid: row.first_paid === true,
            first_paid_auto: row.first_paid_auto === true,
            blocked: row.blocked_at != null,
          },
    product:
      row.product_id == null
        ? null
        : {
            id: Number(row.product_id),
            name: String(row.product_name ?? ''),
            site_name: row.site_name && row.site_name !== row.product_name ? String(row.site_name) : null,
          },
    variant:
      row.variant_id == null
        ? null
        : { id: Number(row.variant_id), label: String(row.variant_label ?? ''), price_cents: Number(row.price_cents ?? 0) },
  }));
}

export interface NewClaim {
  storeId: number;
  broadcastId: number | null;
  buyerId: number | null;
  comment: string;
  code: string | null;
  productId: number | null;
  variantId: number | null;
  quantity: number;
  requested: number;
  sizeText: string | null;
  status: LiveClaimStatus;
  reason: string | null;
  note: string | null;
  /** comment | manual (the desk's «+») | frame (a «беру» for the goods in the frame, ЕФ8). */
  /** … or till (a cart put aside for a buyer at the till, ЕФ10). */
  source: 'comment' | 'manual' | 'frame' | 'till';
  expiresAt: Date | null;
  createdBy: number | null;
  /** ЕФ8: the buyer is «лише після оплати» — the claim holds nothing. */
  soft?: boolean;
  /** ЕФ10, Е22: the price of one unit agreed with the buyer; null — the card's. */
  priceCents?: number | null;
}

export async function insertClaim(client: DbClient, c: NewClaim): Promise<number> {
  const { rows } = await client.query(
    `INSERT INTO pos_live_claims
       (store_id, broadcast_id, buyer_id, comment, code, product_id, variant_id, quantity, requested,
        size_text, status, reason, note, source, expires_at, created_by, held_at, closed_at, soft,
        price_cents, price_set_by, price_set_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
             CASE WHEN $11 = 'held' THEN NOW() END,
             CASE WHEN $11 = 'cancelled' THEN NOW() END, $17,
             $18::int, CASE WHEN $18::int IS NOT NULL THEN $16::bigint END,
             CASE WHEN $18::int IS NOT NULL THEN NOW() END)
     RETURNING id`,
    [
      c.storeId,
      c.broadcastId,
      c.buyerId,
      c.comment,
      c.code,
      c.productId,
      c.variantId,
      Math.min(Math.max(c.quantity, 1), CLAIM_MAX_QUANTITY),
      Math.min(Math.max(c.requested, 1), CLAIM_MAX_QUANTITY),
      c.sizeText,
      c.status,
      c.reason,
      c.note,
      c.source,
      c.expiresAt,
      c.createdBy,
      c.soft === true,
      c.priceCents ?? null,
    ]
  );
  return Number(rows[0].id);
}

/** Hold one variant for a claim, or queue it, under the variant's shelf lock. */
async function holdOrQueue(
  client: DbClient,
  storeId: number,
  broadcastId: number | null,
  variantId: number,
  requested: number,
  free: number,
  /** A queued claim choosing again does not count against its own queue. */
  exceptClaimId: number | null = null
): Promise<Pick<NewClaim, 'status' | 'quantity' | 'reason' | 'expiresAt'>> {
  if (free > 0) {
    return {
      status: 'held',
      quantity: Math.min(requested, free),
      reason: null,
      expiresAt: await expiryFor(client, storeId, broadcastId, 'held'),
    };
  }
  const settings = await readLiveSettings(client, storeId);
  if ((await waitlistLength(client, storeId, variantId, exceptClaimId)) >= settings.waitlist_limit) {
    return { status: 'cancelled', quantity: requested, reason: 'waitlist_full', expiresAt: null };
  }
  return {
    status: 'waitlist',
    quantity: requested,
    reason: null,
    expiresAt: await expiryFor(client, storeId, broadcastId, 'waitlist'),
  };
}

/**
 * ЕФ9, Е7: a claim that holds less than it asked («A12 98 x2», one free)
 * queues the rest as a claim of its own — the same buyer, comment and size,
 * keeping the first claim's place in the queue (its `created_at`) — and the
 * first one asks for what it holds. The rest goes with its claim: closed with
 * it (`closeRemaindersTx`), and behind the others once it lapsed
 * (`requeueRemaindersTx`). Nothing for a soft claim (no queue place,
 * ЕФ8), a full queue (the rest is simply not taken) or a claim that holds all.
 * The caller holds the variant's shelf lock. Returns the queued claim's id.
 */
async function queueRemainderTx(client: DbClient, storeId: number, claimId: number): Promise<number | null> {
  const { rows } = await client.query(
    `SELECT * FROM pos_live_claims WHERE id = $1 AND store_id = $2 FOR UPDATE`,
    [claimId, storeId]
  );
  const claim = rows[0];
  if (!claim || claim.status !== 'held' || claim.soft === true || claim.variant_id == null) return null;
  const rest = Number(claim.requested) - Number(claim.quantity);
  if (rest <= 0) return null;
  const variantId = Number(claim.variant_id);
  const settings = await readLiveSettings(client, storeId);
  await client.query(`UPDATE pos_live_claims SET requested = quantity, updated_at = NOW() WHERE id = $1`, [claimId]);
  if ((await waitlistLength(client, storeId, variantId)) >= settings.waitlist_limit) return null;
  const broadcastId = claim.broadcast_id == null ? null : Number(claim.broadcast_id);
  const expires = await expiryFor(client, storeId, broadcastId, 'waitlist', String(claim.source));
  const inserted = await client.query(
    `INSERT INTO pos_live_claims
       (store_id, broadcast_id, buyer_id, comment, code, product_id, variant_id, quantity, requested,
        size_text, status, reason, note, source, expires_at, created_by, soft, created_at,
        price_cents, price_set_by, price_set_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9, 'waitlist', NULL, 'remainder', $10, $11, $12, FALSE,
             -- Copied in SQL: a JS date drops the microseconds the two are matched by.
             (SELECT created_at FROM pos_live_claims WHERE id = $13),
             $14, $15, $16)
     RETURNING id`,
    [
      storeId,
      broadcastId,
      claim.buyer_id,
      claim.comment ?? '',
      claim.code,
      claim.product_id,
      variantId,
      rest,
      claim.size_text,
      claim.source,
      expires,
      claim.created_by,
      claimId,
      claim.price_cents,
      claim.price_set_by,
      claim.price_set_at,
    ]
  );
  return Number(inserted.rows[0].id);
}

/** The queued rest `r` of a claim `c`: the same buyer, variant and place (`queueRemainderTx`). */
const REMAINDER_OF_SQL = `c.id = ANY($1::bigint[]) AND c.store_id = $2 AND r.store_id = c.store_id AND r.id <> c.id
        AND r.buyer_id = c.buyer_id AND r.variant_id = c.variant_id AND r.created_at = c.created_at
        AND r.status = 'waitlist' AND r.note = 'remainder'`;

/**
 * The buyer or the desk let these holds go: the rest of the same «x2» goes too
 * — it is first in the queue, so the goods would come straight back to the one
 * who gave them up. Before `promoteWaitlist`. Returns the closed claims.
 */
async function closeRemaindersTx(
  client: DbClient,
  storeId: number,
  claimIds: readonly number[],
  reason: 'desk' | 'buyer_removed'
): Promise<number[]> {
  const { rows } = await client.query(
    `UPDATE pos_live_claims r
        SET status = 'cancelled', reason = $3, closed_at = NOW(), updated_at = NOW()
       FROM pos_live_claims c
      WHERE ${REMAINDER_OF_SQL}
      RETURNING r.id`,
    [[...claimIds], storeId, reason]
  );
  return rows.map((r) => Number(r.id));
}

/**
 * These holds lapsed: the rest of the same «x2» waits on, but behind everyone
 * already in the queue, or one buyer would keep the only one for as many holds
 * as they asked for. Before `promoteWaitlist`. Returns the moved claims.
 */
async function requeueRemaindersTx(client: DbClient, storeId: number, claimIds: readonly number[]): Promise<number[]> {
  const { rows } = await client.query(
    `UPDATE pos_live_claims r
        SET created_at = NOW(), updated_at = NOW()
       FROM pos_live_claims c
      WHERE ${REMAINDER_OF_SQL}
      RETURNING r.id`,
    [[...claimIds], storeId]
  );
  return rows.map((r) => Number(r.id));
}

interface CodeSetRow {
  product_id: number;
  variants: Array<{ id: number; label: string; attributes: Record<string, unknown> }>;
}

async function codeSet(client: DbClient, storeId: number, code: string): Promise<CodeSetRow | null> {
  const { rows } = await client.query(
    `SELECT p.id AS product_id, v.id, v.label, v.attributes
       FROM pos_sale_codes sc
       JOIN pos_products p ON p.id = sc.product_id AND p.is_active
       LEFT JOIN pos_variants v ON v.product_id = p.id AND v.is_active AND v.attributes @> sc.filter
      WHERE sc.store_id = $1 AND sc.code = $2 AND sc.archived_at IS NULL
      ORDER BY v.label, v.id`,
    [storeId, code]
  );
  if (rows.length === 0) return null;
  return {
    product_id: Number(rows[0].product_id),
    variants: rows
      .filter((r) => r.id != null)
      .map((r) => ({ id: Number(r.id), label: String(r.label ?? ''), attributes: (r.attributes ?? {}) as Record<string, unknown> })),
  };
}

// ── the frame on the server (ЕФ8) ────────────────────────────────────

interface FrameRow {
  productId: number;
  code: string | null;
}

/** The frame a «беру» goes to — only while the setting is on and the broadcast is live. */
async function frameForClaims(storeId: number, broadcastId: number | null): Promise<FrameRow | null> {
  if (broadcastId === null) return null;
  const { rows } = await pool.query(
    `SELECT b.frame_product_id, b.frame_code
       FROM pos_live_broadcasts b
       LEFT JOIN pos_live_settings ls ON ls.store_id = b.store_id
      WHERE COALESCE(ls.frame_claims, TRUE) AND b.id = $1 AND b.store_id = $2 AND b.ended_at IS NULL AND b.frame_product_id IS NOT NULL`,
    [broadcastId, storeId]
  );
  const row = rows[0];
  return row ? { productId: Number(row.frame_product_id), code: row.frame_code ?? null } : null;
}

/** The frame's variants: its code's set, else every live variant of the product. */
async function frameSet(client: DbClient, storeId: number, frame: FrameRow): Promise<CodeSetRow | null> {
  if (frame.code) {
    const set = await codeSet(client, storeId, frame.code);
    if (set && set.product_id === frame.productId) return set;
  }
  const { rows } = await client.query(
    `SELECT p.id AS product_id, v.id, v.label, v.attributes
       FROM pos_products p
       LEFT JOIN pos_variants v ON v.product_id = p.id AND v.is_active
      WHERE p.id = $1 AND p.store_id = $2 AND p.is_active
      ORDER BY v.label, v.id`,
    [frame.productId, storeId]
  );
  if (rows.length === 0) return null;
  return {
    product_id: Number(rows[0].product_id),
    variants: rows
      .filter((r) => r.id != null)
      .map((r) => ({ id: Number(r.id), label: String(r.label ?? ''), attributes: (r.attributes ?? {}) as Record<string, unknown> })),
  };
}

export interface LiveFrameMark {
  /** A broadcast is live: the frame was written. */
  live: boolean;
  product_id: number | null;
  code: string | null;
}

/**
 * The desk says what is in the frame (ЕФ8), so a «беру» without a code can go
 * to it. Kept on the open broadcast only; with none, nothing is written.
 * A code that does not name this product is dropped — the whole product then.
 */
export async function setLiveFrame(storeId: number, body: unknown): Promise<LiveFrameMark> {
  const input = (body && typeof body === 'object' ? body : {}) as { product_id?: unknown; code?: unknown };
  let productId: number | null = null;
  let code: string | null = null;
  if (input.product_id !== null && input.product_id !== undefined) {
    const id = Number(input.product_id);
    if (!Number.isInteger(id) || id <= 0) throw new LiveDeskError(400, 'Оберіть товар.', 'product_required');
    const { rows } = await pool.query(`SELECT id FROM pos_products WHERE id = $1 AND store_id = $2 AND is_active`, [
      id,
      storeId,
    ]);
    if (!rows[0]) throw new LiveDeskError(404, 'Такого товару немає.', 'product_not_found');
    productId = id;
    if (typeof input.code === 'string' && input.code.trim() !== '') {
      let folded: string | null;
      try {
        folded = normalizeSaleCode(input.code);
      } catch {
        folded = null;
      }
      if (folded) {
        const known = await pool.query(
          `SELECT 1 FROM pos_sale_codes WHERE store_id = $1 AND code = $2 AND product_id = $3 AND archived_at IS NULL`,
          [storeId, folded, id]
        );
        if (known.rows[0]) code = folded;
      }
    }
  }
  const { rows } = await pool.query(
    `UPDATE pos_live_broadcasts
        SET frame_product_id = $2, frame_code = $3, frame_at = NOW()
      WHERE store_id = $1 AND ended_at IS NULL
      RETURNING id`,
    [storeId, productId, code]
  );
  return { live: rows.length > 0, product_id: rows.length > 0 ? productId : null, code: rows.length > 0 ? code : null };
}

export interface RecordCommentInput {
  storeId: number;
  broadcastId: number | null;
  buyer: LiveBuyerInput;
  comment: string;
}

/**
 * A broadcast comment. Chat leaves nothing (null); a comment that names one of
 * the store's codes, or looks like an order without one, is a claim.
 */
export async function recordComment(input: RecordCommentInput): Promise<LiveClaimView | null> {
  const comment = String(input.comment ?? '').replace(/\s+/g, ' ').trim().slice(0, COMMENT_MAX);
  if (comment === '') return null;
  const codes = await storeCodes(input.storeId);
  const coded = parseClaimComment(comment, codes);
  // ЕФ8, П3 as an option: a «беру» without a code takes the goods in the frame.
  const frame = coded.code === null && takesFrame(comment) ? await frameForClaims(input.storeId, input.broadcastId) : null;
  // Its size and count are read without the emoji and «@mentions» around them
  // («моє 104❤️» is 104).
  const parse = frame ? { ...parseClaimComment(plainComment(comment), codes), code: null } : coded;
  if (parse.code === null && !frame) {
    const old = parseOrder(comment);
    if (!old || !validateOrder(old)) return null;
  }

  const extra: number[] = [];
  const id = await inTransaction(async (client) => {
    extra.length = 0;
    const buyer = await upsertBuyer(client, input.storeId, input.buyer);
    const base: NewClaim = {
      storeId: input.storeId,
      broadcastId: input.broadcastId,
      buyerId: buyer?.id ?? null,
      comment,
      code: frame ? frame.code : parse.code,
      productId: null,
      variantId: null,
      quantity: parse.quantity,
      requested: parse.quantity,
      sizeText: parse.sizeText,
      status: 'unmatched',
      reason: 'unknown_code',
      note: null,
      source: frame ? 'frame' : 'comment',
      expiresAt: null,
      createdBy: null,
      soft: buyer?.firstPaid === true,
    };
    if (buyer?.blocked) return insertClaim(client, { ...base, status: 'cancelled', reason: 'blocked' });
    if (parse.code === null && !frame) return insertClaim(client, base);

    const set = frame
      ? await frameSet(client, input.storeId, frame)
      : await codeSet(client, input.storeId, parse.code as string);
    if (!set) return insertClaim(client, base);
    const free = await lockAndReadFree(client, input.storeId, set.variants.map((v) => v.id));
    const variants: ClaimVariant[] = set.variants.map((v) => ({ ...v, free: free.get(v.id) ?? 0 }));
    const resolution = resolveClaim(frame ? { ...parse, code: frame.code ?? 'frame' } : parse, variants);
    const withProduct = { ...base, productId: set.product_id };
    switch (resolution.status) {
      case 'unmatched':
        return insertClaim(client, { ...withProduct, reason: resolution.reason === 'no_variants' ? 'no_variants' : 'unknown_code' });
      case 'needs_size':
        return insertClaim(client, {
          ...withProduct,
          status: 'needs_size',
          reason: resolution.size_text === null ? 'no_size' : 'ambiguous',
        });
      case 'no_such_size':
        return insertClaim(client, { ...withProduct, status: 'needs_size', reason: 'no_such_size' });
      case 'held':
      case 'waitlist': {
        const variantFree = free.get(resolution.variant_id) ?? 0;
        const outcome = await holdOrQueue(
          client,
          input.storeId,
          input.broadcastId,
          resolution.variant_id,
          parse.quantity,
          variantFree
        );
        const claimId = await insertClaim(client, {
          ...withProduct,
          variantId: resolution.variant_id,
          ...outcome,
          note: resolution.status === 'held' ? resolution.note : null,
        });
        const rest = await queueRemainderTx(client, input.storeId, claimId);
        if (rest !== null) extra.push(rest);
        return claimId;
      }
    }
    return insertClaim(client, base);
  });
  const [view] = await claimViews(pool, input.storeId, { ids: [id] });
  if (view) emit({ storeId: input.storeId, kind: 'claim', claim: view });
  await emitClaims(input.storeId, extra);
  return view ?? null;
}

async function variantOfStore(
  client: DbClient,
  storeId: number,
  variantId: unknown
): Promise<{ id: number; product_id: number }> {
  const id = Number(variantId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new LiveDeskError(400, 'Оберіть варіант товару.', 'variant_required');
  }
  const { rows } = await client.query(
    `SELECT v.id, v.product_id FROM pos_variants v JOIN pos_products p ON p.id = v.product_id
      WHERE v.id = $1 AND v.store_id = $2 AND v.is_active AND p.is_active`,
    [id, storeId]
  );
  if (!rows[0]) throw new LiveDeskError(404, 'Такого варіанта в магазині немає.', 'variant_not_found');
  return { id: Number(rows[0].id), product_id: Number(rows[0].product_id) };
}

function quantityOf(value: unknown, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > CLAIM_MAX_QUANTITY) {
    throw new LiveDeskError(400, `Кількість — ціле число від 1 до ${CLAIM_MAX_QUANTITY}.`, 'bad_quantity');
  }
  return n;
}

/**
 * ЕФ10, Е22: a price was agreed for the goods the claim named. It goes with
 * the claim to another size of the same product at the same card price, and to
 * nothing else — a hat's 150 ₴ is no price for a dress.
 */
async function priceStillHolds(client: DbClient, claim: Record<string, unknown>, variantId: number): Promise<boolean> {
  if (claim.price_cents == null || claim.variant_id == null) return false;
  if (Number(claim.variant_id) === variantId) return true;
  const { rows } = await client.query(
    `SELECT 1 FROM pos_variants was JOIN pos_variants now ON now.product_id = was.product_id AND now.price_cents = was.price_cents
      WHERE was.id = $1 AND now.id = $2`,
    [claim.variant_id, variantId]
  );
  return rows.length > 0;
}

/**
 * The desk picks the variant for a claim that waits for one (a size, a code
 * not in the catalogue) or changes a queued one's size: it holds if the goods
 * are free, else it queues.
 */
export async function chooseClaimVariant(
  storeId: number,
  claimId: number,
  body: { variant_id?: unknown; quantity?: unknown }
): Promise<LiveClaimView> {
  const changed = await inTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM pos_live_claims WHERE id = $1 AND store_id = $2 FOR UPDATE`,
      [claimId, storeId]
    );
    const claim = rows[0];
    if (!claim) throw new LiveDeskError(404, 'Заявку не знайдено.', 'claim_not_found');
    if (!['needs_size', 'unmatched', 'waitlist'].includes(claim.status)) {
      throw new LiveDeskError(409, 'Ця заявка вже не чекає на вибір товару.', 'claim_closed');
    }
    const variant = await variantOfStore(client, storeId, body.variant_id);
    const requested = quantityOf(body.quantity, Number(claim.requested));
    const free = (await lockAndReadFree(client, storeId, [variant.id])).get(variant.id) ?? 0;
    const broadcastId = claim.broadcast_id == null ? null : Number(claim.broadcast_id);
    const outcome = await holdOrQueue(client, storeId, broadcastId, variant.id, requested, free, claimId);
    await client.query(
      `UPDATE pos_live_claims
          SET product_id = $2, variant_id = $3, status = $4, quantity = $5, requested = $6,
              reason = $7, note = NULL, expires_at = $8, updated_at = NOW(),
              price_cents = CASE WHEN $9 THEN price_cents END,
              price_set_by = CASE WHEN $9 THEN price_set_by END,
              price_set_at = CASE WHEN $9 THEN price_set_at END,
              held_at = CASE WHEN $4 = 'held' THEN NOW() ELSE held_at END,
              closed_at = CASE WHEN $4 = 'cancelled' THEN NOW() ELSE NULL END,
              created_at = CASE WHEN $4 = 'waitlist' AND status <> 'waitlist' THEN NOW() ELSE created_at END
        WHERE id = $1`,
      [
        claimId,
        variant.product_id,
        variant.id,
        outcome.status,
        outcome.quantity,
        requested,
        outcome.reason,
        outcome.expiresAt,
        await priceStillHolds(client, claim, variant.id),
      ]
    );
    const rest = await queueRemainderTx(client, storeId, claimId);
    // A queued claim that moved to another size leaves room in its old queue.
    const promoted =
      claim.status === 'waitlist' && claim.variant_id != null && Number(claim.variant_id) !== variant.id
        ? await promoteWaitlist(client, storeId, [Number(claim.variant_id)])
        : [];
    return [claimId, ...(rest !== null ? [rest] : []), ...promoted];
  });
  await emitClaims(storeId, changed.slice(1));
  const [view] = await claimViews(pool, storeId, { ids: [claimId] });
  emit({ storeId, kind: 'claim', claim: view });
  return view;
}

/**
 * The desk's «Скасувати»: the claim closes; goods it held go to the queue —
 * past the queued rest of the same «x2», which closes with it.
 */
export async function cancelClaim(storeId: number, claimId: number): Promise<LiveClaimView> {
  const changed = await inTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM pos_live_claims WHERE id = $1 AND store_id = $2 FOR UPDATE`,
      [claimId, storeId]
    );
    const claim = rows[0];
    if (!claim) throw new LiveDeskError(404, 'Заявку не знайдено.', 'claim_not_found');
    if (claim.status === 'cancelled') return [claimId];
    if (!OPEN_STATUSES.includes(claim.status)) {
      throw new LiveDeskError(409, 'Цю заявку вже закрито — скасовувати нічого.', 'claim_closed');
    }
    const variantId = claim.variant_id == null ? null : Number(claim.variant_id);
    if (claim.status === 'held' && variantId !== null) await lockAndReadFree(client, storeId, [variantId]);
    await client.query(
      `UPDATE pos_live_claims SET status = 'cancelled', reason = 'desk', closed_at = NOW(), updated_at = NOW()
        WHERE id = $1`,
      [claimId]
    );
    const rest = claim.status === 'held' ? await closeRemaindersTx(client, storeId, [claimId], 'desk') : [];
    const promoted =
      variantId !== null && (claim.status === 'held' || claim.status === 'waitlist')
        ? await promoteWaitlist(client, storeId, [variantId])
        : [];
    return [claimId, ...rest, ...promoted];
  });
  await emitClaims(storeId, changed);
  const [view] = await claimViews(pool, storeId, { ids: [claimId] });
  return view;
}

/**
 * ЕФ9, Е6: the buyer takes one hold out of their own cart («Прибрати»). Only
 * a claim of this buyer that holds now (a soft one too); it closes as
 * `buyer_removed`, with the queued rest of the same «x2», and the goods go to
 * the queue in the same transaction. The
 * caller holds the buyer's row (the cart's order: buyer → claim → shelf).
 * Returns the claims that changed, or null when the claim is not the buyer's
 * or no longer holds.
 */
export async function removeBuyerClaimTx(
  client: DbClient,
  storeId: number,
  buyerId: number,
  claimId: number
): Promise<number[] | null> {
  const { rows } = await client.query(
    `SELECT id, status, variant_id, soft FROM pos_live_claims
      WHERE id = $1 AND store_id = $2 AND buyer_id = $3 FOR UPDATE`,
    [claimId, storeId, buyerId]
  );
  const claim = rows[0];
  if (!claim || claim.status !== 'held') return null;
  const variantId = claim.variant_id == null ? null : Number(claim.variant_id);
  if (variantId !== null) await lockAndReadFree(client, storeId, [variantId]);
  await client.query(
    `UPDATE pos_live_claims SET status = 'cancelled', reason = 'buyer_removed', closed_at = NOW(), updated_at = NOW()
      WHERE id = $1`,
    [claimId]
  );
  const rest = await closeRemaindersTx(client, storeId, [claimId], 'buyer_removed');
  const promoted = variantId !== null && claim.soft !== true ? await promoteWaitlist(client, storeId, [variantId]) : [];
  return [claimId, ...rest, ...promoted];
}

/**
 * ЕФ9, Е8: goods came back to the shelf (a receipt, a return) and a size has a
 * queue — the desk's «Віддати черзі» holds what is free for the oldest in it,
 * never by itself. Returns the claims that now hold (none when nothing is
 * free or nobody waits).
 */
export async function promoteWaitlistNow(storeId: number, variantId: unknown): Promise<number[]> {
  const promoted = await inTransaction(async (client) => {
    const variant = await variantOfStore(client, storeId, variantId);
    return promoteWaitlist(client, storeId, [variant.id]);
  });
  await emitClaims(storeId, promoted);
  return promoted;
}

/**
 * The desk's «+»: a buyer from the chat takes a variant the comment did not
 * name in so many words (§3.4, П3 — by hand only). Joins the store's current
 * broadcast while it is live, else stands alone with a term from now.
 */
export async function addManualClaim(
  storeId: number,
  staffId: number | null,
  body: {
    variant_id?: unknown;
    quantity?: unknown;
    tiktok_user_id?: unknown;
    handle?: unknown;
    nickname?: unknown;
    comment?: unknown;
  }
): Promise<LiveClaimView> {
  const id = await inTransaction(async (client) => {
    const variant = await variantOfStore(client, storeId, body.variant_id);
    const requested = quantityOf(body.quantity, 1);
    const buyer = await upsertBuyer(client, storeId, {
      tiktok_user_id: typeof body.tiktok_user_id === 'string' ? body.tiktok_user_id : null,
      handle: typeof body.handle === 'string' ? body.handle : null,
      nickname: typeof body.nickname === 'string' ? body.nickname : null,
    });
    if (!buyer) throw new LiveDeskError(400, 'Вкажіть покупця: нік у TikTok.', 'buyer_required');
    const current = await currentBroadcast(client, storeId);
    const broadcastId = current ? Number(current.id) : null;
    const free = (await lockAndReadFree(client, storeId, [variant.id])).get(variant.id) ?? 0;
    const outcome = buyer.blocked
      ? { status: 'cancelled' as const, quantity: requested, reason: 'blocked', expiresAt: null }
      : await holdOrQueue(client, storeId, broadcastId, variant.id, requested, free);
    const claimId = await insertClaim(client, {
      storeId,
      broadcastId,
      buyerId: buyer.id,
      comment: clean(body.comment, COMMENT_MAX) ?? '',
      code: null,
      productId: variant.product_id,
      variantId: variant.id,
      requested,
      sizeText: null,
      note: null,
      source: 'manual',
      createdBy: staffId,
      soft: buyer.firstPaid,
      ...outcome,
    });
    const rest = await queueRemainderTx(client, storeId, claimId);
    return { claimId, rest };
  });
  const [view] = await claimViews(pool, storeId, { ids: [id.claimId] });
  emit({ storeId, kind: 'claim', claim: view });
  if (id.rest !== null) await emitClaims(storeId, [id.rest]);
  return view;
}

// ── the buyer's marks (ЕФ8: «лише після оплати», блокування) ─────────

export interface LiveBuyerMarks {
  id: number;
  first_paid: boolean;
  first_paid_auto: boolean;
  blocked: boolean;
}

function marksOf(row: Record<string, unknown>): LiveBuyerMarks {
  return {
    id: Number(row.id),
    first_paid: row.first_paid === true,
    first_paid_auto: row.first_paid_auto === true,
    blocked: row.blocked_at != null,
  };
}

/**
 * «Лише після оплати» on: the buyer's open claims stop holding (soft) and the
 * goods they held go to the queue. What the shop itself put aside at the till
 * (ЕФ10, `source = 'till'`) keeps holding: that is the shop's word, not the
 * buyer's, and three lapsed comments must not take it back. The caller holds
 * the buyer's row. The
 * claims are locked before their shelves, as the desk's cancel and the expiry
 * lock them — the other order would let the two wait on each other.
 */
export async function softenBuyerTx(client: DbClient, storeId: number, buyerId: number): Promise<number[]> {
  const { rows } = await client.query(
    `SELECT id, variant_id, status FROM pos_live_claims
      WHERE store_id = $1 AND buyer_id = $2 AND status IN ('held', 'waitlist') AND NOT soft AND source <> 'till'
      ORDER BY id FOR UPDATE`,
    [storeId, buyerId]
  );
  if (rows.length === 0) return [];
  const heldVariants = rows
    .filter((r) => r.status === 'held' && r.variant_id != null)
    .map((r) => Number(r.variant_id));
  await lockAndReadFree(client, storeId, heldVariants);
  const ids = rows.map((r) => Number(r.id));
  await client.query(`UPDATE pos_live_claims SET soft = TRUE, updated_at = NOW() WHERE id = ANY($1::bigint[])`, [ids]);
  const promoted = await promoteWaitlist(client, storeId, heldVariants);
  return [...ids, ...promoted];
}

/**
 * «Лише після оплати» off: a queued claim queues as anyone's, a held one holds
 * again where the goods are still free — else it stays soft (someone else holds
 * them now). Oldest first.
 */
async function hardenBuyerTx(client: DbClient, storeId: number, buyerId: number): Promise<number[]> {
  const { rows } = await client.query(
    `SELECT id, variant_id, status, quantity FROM pos_live_claims
      WHERE store_id = $1 AND buyer_id = $2 AND status IN ('held', 'waitlist') AND soft
      ORDER BY id FOR UPDATE`,
    [storeId, buyerId]
  );
  const changed: number[] = [];
  for (const row of rows) {
    const id = Number(row.id);
    if (row.status === 'waitlist' || row.variant_id == null) {
      await client.query(`UPDATE pos_live_claims SET soft = FALSE, updated_at = NOW() WHERE id = $1`, [id]);
      changed.push(id);
      continue;
    }
    const variantId = Number(row.variant_id);
    const free = (await lockAndReadFree(client, storeId, [variantId])).get(variantId) ?? 0;
    if (free >= Number(row.quantity)) {
      await client.query(`UPDATE pos_live_claims SET soft = FALSE, updated_at = NOW() WHERE id = $1`, [id]);
      changed.push(id);
    }
  }
  return changed;
}

/** Blocked: the buyer's open claims close; goods they held go to the queue. */
async function closeBuyerClaimsTx(client: DbClient, storeId: number, buyerId: number): Promise<number[]> {
  const { rows } = await client.query(
    `SELECT id, variant_id, status FROM pos_live_claims
      WHERE store_id = $1 AND buyer_id = $2 AND status IN ('held', 'waitlist', 'needs_size', 'unmatched')
      ORDER BY id FOR UPDATE`,
    [storeId, buyerId]
  );
  if (rows.length === 0) return [];
  const variants = rows
    .filter((r) => (r.status === 'held' || r.status === 'waitlist') && r.variant_id != null)
    .map((r) => Number(r.variant_id));
  await lockAndReadFree(client, storeId, variants);
  const ids = rows.map((r) => Number(r.id));
  await client.query(
    `UPDATE pos_live_claims SET status = 'cancelled', reason = 'blocked', closed_at = NOW(), updated_at = NOW()
      WHERE id = ANY($1::bigint[])`,
    [ids]
  );
  const promoted = await promoteWaitlist(client, storeId, variants);
  return [...ids, ...promoted];
}

function optionalFlag(value: unknown, name: string): boolean | undefined {
  if (value === undefined) return undefined;
  return flag(value, name);
}

/**
 * The desk marks a buyer (ЕФ8): `first_paid` — «лише після оплати»: whatever
 * they write is seen, but holds nothing, and the goods go to whoever orders
 * first; `blocked` — their comments hold nothing at all and their open claims
 * close. Taking a mark off gives nothing back that someone else holds now.
 */
export async function markBuyer(storeId: number, namedId: number, body: unknown): Promise<LiveBuyerMarks> {
  const input = (body && typeof body === 'object' ? body : {}) as { first_paid?: unknown; blocked?: unknown };
  const firstPaid = optionalFlag(input.first_paid, 'Лише після оплати');
  const blocked = optionalFlag(input.blocked, 'Заблокувати');
  if (firstPaid === undefined && blocked === undefined) {
    throw new LiveDeskError(400, 'Що змінити: «лише після оплати» чи блокування?', 'marks_required');
  }
  const { marks, changed } = await inTransaction(async (client) => {
    // A desk not read since a merge names the joined row: the marks are the other one's.
    const joined = await client.query(
      `SELECT COALESCE(merged_into_id, id) AS id FROM pos_live_buyers WHERE id = $1 AND store_id = $2`,
      [namedId, storeId]
    );
    const buyerId = joined.rows[0] ? Number(joined.rows[0].id) : namedId;
    const { rows } = await client.query(
      `SELECT * FROM pos_live_buyers WHERE id = $1 AND store_id = $2 FOR UPDATE`,
      [buyerId, storeId]
    );
    const row = rows[0];
    if (!row) throw new LiveDeskError(404, 'Такого покупця немає.', 'buyer_not_found');
    const touched: number[] = [];
    if (firstPaid === true && row.first_paid !== true) {
      await client.query(
        `UPDATE pos_live_buyers SET first_paid = TRUE, first_paid_at = NOW(), first_paid_auto = FALSE WHERE id = $1`,
        [buyerId]
      );
      touched.push(...(await softenBuyerTx(client, storeId, buyerId)));
    } else if (firstPaid === false && row.first_paid === true) {
      await client.query(
        `UPDATE pos_live_buyers
            SET first_paid = FALSE, first_paid_at = NULL, first_paid_auto = FALSE, first_paid_cleared_at = NOW()
          WHERE id = $1`,
        [buyerId]
      );
      touched.push(...(await hardenBuyerTx(client, storeId, buyerId)));
    }
    if (blocked === true && row.blocked_at == null) {
      await client.query(`UPDATE pos_live_buyers SET blocked_at = NOW() WHERE id = $1`, [buyerId]);
      touched.push(...(await closeBuyerClaimsTx(client, storeId, buyerId)));
    } else if (blocked === false && row.blocked_at != null) {
      await client.query(`UPDATE pos_live_buyers SET blocked_at = NULL WHERE id = $1`, [buyerId]);
    }
    const after = await client.query(`SELECT * FROM pos_live_buyers WHERE id = $1`, [buyerId]);
    const shown = await buyerClaimIds(client, storeId, buyerId);
    return { marks: marksOf(after.rows[0]), changed: [...touched, ...shown] };
  });
  await emitClaims(storeId, [...new Set(changed)]);
  return marks;
}

/**
 * The buyer's claims a desk may be showing — open ones and the last day's —
 * so a change of their marks reaches every row with that buyer's pill, not
 * only the rows whose hold moved.
 */
async function buyerClaimIds(client: DbClient, storeId: number, buyerId: number): Promise<number[]> {
  const { rows } = await client.query(
    `SELECT id FROM pos_live_claims
      WHERE store_id = $1 AND buyer_id = $2
        AND (status IN ('held', 'waitlist', 'needs_size', 'unmatched') OR created_at > NOW() - INTERVAL '1 day')
      ORDER BY id DESC
      LIMIT 200`,
    [storeId, buyerId]
  );
  return rows.map((r) => Number(r.id));
}

/**
 * The rule (ЕФ8, `hoarder_lapses`): a buyer whose holds lapsed this many times
 * since their last order is «лише після оплати» from now on. Only holds that
 * held (`held_at`), never a queue entry that waited for nothing. An order the
 * buyer let lapse unpaid or that was cancelled is no order here — ordering and
 * not paying is the same hoarding — and a lapse before the desk last took the
 * mark off («Знову тримати бронь») no longer counts: the seller decided.
 */
async function markHoardersTx(client: DbClient, storeId: number, buyerIds: readonly number[]): Promise<number[]> {
  if (buyerIds.length === 0) return [];
  const { rows } = await client.query(
    `SELECT b.id
       FROM pos_live_buyers b
       LEFT JOIN pos_live_settings ls ON ls.store_id = b.store_id
      WHERE COALESCE(ls.hoarder_lapses, 3) > 0 AND b.store_id = $1 AND b.id = ANY($2::bigint[]) AND NOT b.first_paid AND b.blocked_at IS NULL
        AND (SELECT COUNT(*) FROM pos_live_claims c
              WHERE c.buyer_id = b.id AND c.status = 'expired' AND c.held_at IS NOT NULL AND NOT c.soft
                AND c.source <> 'till'
                AND c.created_at > COALESCE(
                  (SELECT MAX(o.created_at) FROM pos_online_orders o
                    WHERE o.live_buyer_id = b.id AND o.status NOT IN ('cancelled', 'expired')),
                  '-infinity'::timestamptz)
                AND c.closed_at > COALESCE(b.first_paid_cleared_at, '-infinity'::timestamptz)
            ) >= COALESCE(ls.hoarder_lapses, 3)
      ORDER BY b.id
      FOR UPDATE OF b`,
    [storeId, [...new Set(buyerIds)]]
  );
  const changed: number[] = [];
  for (const row of rows) {
    const id = Number(row.id);
    await client.query(
      `UPDATE pos_live_buyers SET first_paid = TRUE, first_paid_at = NOW(), first_paid_auto = TRUE WHERE id = $1`,
      [id]
    );
    changed.push(...(await softenBuyerTx(client, storeId, id)));
    // Every desk shows the new pill, even on rows whose hold did not move.
    changed.push(...(await buyerClaimIds(client, storeId, id)));
  }
  return [...new Set(changed)];
}

export interface LiveDeskView {
  /** Whose desk — the WebSocket's frames name their store, and a LIVE account may serve several. */
  store_id: number;
  broadcast: LiveBroadcastView | null;
  settings: Omit<LiveDeskSettings, 'timezone'>;
  claims: LiveClaimView[];
}

/** A broadcast in the list «Розбір ефіру» picks from (ЕФ4): when, and what it left. */
export interface LiveBroadcastSummary extends LiveBroadcastView {
  claims: number;
  buyers: number;
  /** Claims that hold goods or became an order. */
  held: number;
  /** What those are worth, at the variants' prices now. */
  held_cents: number;
  waitlist: number;
  /** Rows still waiting for the desk: no size, not from the catalogue. */
  action: number;
}

/** The store's broadcasts, newest first (ЕФ4): the list the review picks from. */
export async function listBroadcasts(storeId: number, limit = 30): Promise<LiveBroadcastSummary[]> {
  const { rows } = await pool.query(
    `SELECT b.*,
            COUNT(c.id)::int AS claims,
            COUNT(DISTINCT c.buyer_id)::int AS buyers,
            COUNT(c.id) FILTER (WHERE c.status IN ('held', 'ordered'))::int AS held,
            COALESCE(SUM(v.price_cents * c.quantity) FILTER (WHERE c.status IN ('held', 'ordered')), 0)::bigint AS held_cents,
            COUNT(c.id) FILTER (WHERE c.status = 'waitlist')::int AS waitlist,
            COUNT(c.id) FILTER (WHERE c.status IN ('needs_size', 'unmatched'))::int AS action
       FROM pos_live_broadcasts b
       LEFT JOIN pos_live_claims c ON c.broadcast_id = b.id AND c.store_id = b.store_id
       LEFT JOIN pos_variants v ON v.id = c.variant_id
      WHERE b.store_id = $1
      GROUP BY b.id
      ORDER BY (b.ended_at IS NULL) DESC, b.started_at DESC, b.id DESC
      LIMIT $2`,
    [storeId, Math.max(1, Math.min(100, limit))]
  );
  return rows.map((row) => ({
    ...broadcastView(row),
    claims: Number(row.claims),
    buyers: Number(row.buyers),
    held: Number(row.held),
    held_cents: Number(row.held_cents),
    waitlist: Number(row.waitlist),
    action: Number(row.action),
  }));
}

/** The desk: the store's current (or a named) broadcast and its claims, newest first. */
export async function readDesk(storeId: number, broadcastId?: number): Promise<LiveDeskView> {
  let row: Record<string, unknown> | null;
  if (broadcastId !== undefined) {
    const { rows } = await pool.query(`SELECT * FROM pos_live_broadcasts WHERE id = $1 AND store_id = $2`, [
      broadcastId,
      storeId,
    ]);
    row = rows[0] ?? null;
    if (!row) throw new LiveDeskError(404, 'Такого ефіру не знайдено.', 'broadcast_not_found');
  } else {
    row = await currentBroadcast(pool, storeId);
  }
  const settings = await readLiveSettings(pool, storeId);
  const { timezone: _tz, ...shown } = settings;
  return {
    store_id: storeId,
    broadcast: row ? broadcastView(row) : null,
    settings: shown,
    // Before the store's first broadcast, the claims taken by hand.
    claims: await claimViews(pool, storeId, { broadcastId: row ? Number(row.id) : null }),
  };
}

// ── the cron ────────────────────────────────────────────────────────

/**
 * Every few minutes: end broadcasts nobody ended within 12 hours, mark lapsed
 * claims `expired` and hand their goods to the queue. Housekeeping for the
 * holds (the reserve view already stopped counting them) and the one way the
 * queue moves on a lapse.
 */
export async function expireLiveClaims(): Promise<{ ended: number; expired: number; promoted: number }> {
  let ended = 0;
  const stale = await pool.query(
    `SELECT store_id, started_at FROM pos_live_broadcasts
      WHERE ended_at IS NULL AND started_at < NOW() - make_interval(mins => $1)`,
    [BROADCAST_MAX_MINUTES]
  );
  for (const row of stale.rows) {
    const startedAt = new Date(row.started_at as string);
    const done = await endBroadcast(
      Number(row.store_id),
      'timeout',
      new Date(startedAt.getTime() + BROADCAST_MAX_MINUTES * 60_000)
    );
    if (done) ended += 1;
  }

  const lapsed = await pool.query(
    `SELECT id, store_id, variant_id, status FROM pos_live_claims
      WHERE status IN ('held', 'waitlist') AND expires_at IS NOT NULL AND expires_at <= NOW()
      ORDER BY store_id, variant_id, id
      LIMIT 2000`
  );
  const byStoreVariant = new Map<string, { storeId: number; variantId: number | null; ids: number[] }>();
  for (const row of lapsed.rows) {
    const key = `${row.store_id}:${row.variant_id ?? ''}`;
    const group = byStoreVariant.get(key) ?? {
      storeId: Number(row.store_id),
      variantId: row.variant_id == null ? null : Number(row.variant_id),
      ids: [],
    };
    group.ids.push(Number(row.id));
    byStoreVariant.set(key, group);
  }
  let expired = 0;
  let promoted = 0;
  const lapsedByStore = new Map<number, number[]>();
  for (const group of byStoreVariant.values()) {
    try {
      const changed = await inTransaction(async (client) => {
        if (group.variantId !== null) await lockAndReadFree(client, group.storeId, [group.variantId]);
        const done = await client.query(
          `UPDATE pos_live_claims SET status = 'expired', reason = 'expired', closed_at = NOW(), updated_at = NOW()
            WHERE id = ANY($1::bigint[]) AND status IN ('held', 'waitlist')
              AND expires_at IS NOT NULL AND expires_at <= NOW()
            RETURNING id, buyer_id, held_at, soft, source`,
          [group.ids]
        );
        const expiredIds = done.rows.map((r) => Number(r.id));
        const requeued = await requeueRemaindersTx(client, group.storeId, expiredIds);
        const up = group.variantId !== null ? await promoteWaitlist(client, group.storeId, [group.variantId]) : [];
        return {
          expired: expiredIds,
          requeued,
          promoted: up,
          // Holds that held and lapsed — what the «лише після оплати» rule counts.
          lapsedBuyers: done.rows
            .filter((r) => r.held_at != null && r.soft !== true && r.buyer_id != null && r.source !== 'till')
            .map((r) => Number(r.buyer_id)),
        };
      });
      expired += changed.expired.length;
      promoted += changed.promoted.length;
      if (changed.lapsedBuyers.length > 0) {
        const list = lapsedByStore.get(group.storeId) ?? [];
        list.push(...changed.lapsedBuyers);
        lapsedByStore.set(group.storeId, list);
      }
      await emitClaims(group.storeId, [...new Set([...changed.expired, ...changed.requeued, ...changed.promoted])]);
    } catch (error) {
      logger.error('Live desk: expiry failed for a variant', {
        storeId: group.storeId,
        variantId: group.variantId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  // ЕФ8: buyers whose holds keep lapsing become «лише після оплати».
  for (const [storeId, buyerIds] of lapsedByStore) {
    try {
      const changed = await inTransaction((client) => markHoardersTx(client, storeId, buyerIds));
      await emitClaims(storeId, changed);
    } catch (error) {
      logger.error('Live desk: the «лише після оплати» rule failed', {
        storeId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { ended, expired, promoted };
}
