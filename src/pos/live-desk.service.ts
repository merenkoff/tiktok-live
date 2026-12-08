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
import { CLAIM_MAX_QUANTITY, parseClaimComment, resolveClaim, type ClaimVariant } from './live-claims.js';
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

async function inTransaction<T>(work: (client: DbClient) => Promise<T>): Promise<T> {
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
  timezone: string;
}

export async function readLiveSettings(client: DbClient, storeId: number): Promise<LiveDeskSettings> {
  const { rows } = await client.query(
    `SELECT COALESCE(ls.hold_minutes, 120) AS hold_minutes,
            COALESCE(ls.night_pause, TRUE) AS night_pause,
            COALESCE(ls.waitlist_limit, 10) AS waitlist_limit,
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
    timezone: typeof row.timezone === 'string' ? row.timezone : 'Europe/Kyiv',
  };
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
}

function broadcastView(row: Record<string, unknown>): LiveBroadcastView {
  const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());
  return {
    id: Number(row.id),
    started_at: iso(row.started_at)!,
    ended_at: iso(row.ended_at),
    end_reason: (row.end_reason as string | null) ?? null,
    live: row.ended_at == null,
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
async function expiryFor(
  client: DbClient,
  storeId: number,
  broadcastId: number | null,
  status: 'held' | 'waitlist'
): Promise<Date | null> {
  if (broadcastId !== null) {
    const { rows } = await client.query(`SELECT ended_at FROM pos_live_broadcasts WHERE id = $1`, [broadcastId]);
    if (rows[0] && rows[0].ended_at == null) return null;
  }
  const now = new Date();
  if (status === 'waitlist') return new Date(now.getTime() + WAITLIST_DAYS * 24 * 60 * 60_000);
  return holdExpiry(now, ruleOf(await readLiveSettings(client, storeId)));
}

// ── buyers ──────────────────────────────────────────────────────────

export interface LiveBuyerInput {
  /** TikTok's permanent numeric user id; the handle stands in only when it is missing. */
  tiktok_user_id?: string | null;
  handle?: string | null;
  nickname?: string | null;
}

function clean(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const t = value.replace(/\s+/g, ' ').trim();
  return t === '' ? null : t.slice(0, max);
}

export async function upsertBuyer(
  client: DbClient,
  storeId: number,
  input: LiveBuyerInput
): Promise<{ id: number; blocked: boolean } | null> {
  const handle = clean(input.handle, NAME_MAX)?.replace(/^@+/, '') ?? null;
  const userId = clean(input.tiktok_user_id, 40) ?? (handle ? `@${handle.toLowerCase()}` : null);
  if (!userId) return null;
  const { rows } = await client.query(
    `INSERT INTO pos_live_buyers (store_id, tiktok_user_id, handle, nickname)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (store_id, tiktok_user_id) DO UPDATE
       SET handle = COALESCE(EXCLUDED.handle, pos_live_buyers.handle),
           nickname = COALESCE(EXCLUDED.nickname, pos_live_buyers.nickname),
           last_seen_at = NOW()
     RETURNING id, blocked_at`,
    [storeId, userId, handle, clean(input.nickname, NAME_MAX)]
  );
  return { id: Number(rows[0].id), blocked: rows[0].blocked_at != null };
}

// ── stock ───────────────────────────────────────────────────────────

/** Lock the variants' shelf rows and read what is free (shelf less every reserve). */
async function lockAndReadFree(client: DbClient, storeId: number, variantIds: readonly number[]): Promise<Map<number, number>> {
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

async function waitlistLength(
  client: DbClient,
  storeId: number,
  variantId: number,
  exceptClaimId: number | null = null
): Promise<number> {
  const { rows } = await client.query(
    `SELECT COUNT(*)::int AS n FROM pos_live_claims
      WHERE store_id = $1 AND variant_id = $2 AND status = 'waitlist'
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
        `SELECT id, broadcast_id, requested FROM pos_live_claims
          WHERE store_id = $1 AND variant_id = $2 AND status = 'waitlist'
            AND (expires_at IS NULL OR expires_at > NOW())
          ORDER BY created_at, id LIMIT 1 FOR UPDATE`,
        [storeId, variantId]
      );
      const claim = next.rows[0];
      if (!claim) break;
      const broadcastId = claim.broadcast_id == null ? null : Number(claim.broadcast_id);
      const expires = await expiryFor(client, storeId, broadcastId, 'held');
      await client.query(
        `UPDATE pos_live_claims
            SET status = 'held', reason = NULL, quantity = LEAST($2::int, requested),
                expires_at = $3, held_at = NOW(), promoted_at = NOW(), updated_at = NOW()
          WHERE id = $1`,
        [claim.id, free, expires]
      );
      promoted.push(Number(claim.id));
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
  buyer: { id: number; tiktok_user_id: string; handle: string | null; nickname: string | null } | null;
  product: { id: number; name: string } | null;
  variant: { id: number; label: string; price_cents: number } | null;
}

async function claimViews(
  client: DbClient,
  storeId: number,
  where: { ids?: readonly number[]; broadcastId?: number | null }
): Promise<LiveClaimView[]> {
  const params: unknown[] = [storeId];
  let filter = '';
  if (where.ids) {
    params.push([...where.ids]);
    filter = `AND c.id = ANY($2::bigint[])`;
  } else if (where.broadcastId === null) {
    filter = `AND c.broadcast_id IS NULL`;
  } else if (where.broadcastId !== undefined) {
    params.push(where.broadcastId);
    filter = `AND c.broadcast_id = $2`;
  }
  const { rows } = await client.query(
    `SELECT c.*, b.tiktok_user_id, b.handle, b.nickname,
            p.name AS product_name, v.label AS variant_label, v.price_cents,
            CASE WHEN c.status = 'waitlist' THEN (
              SELECT COUNT(*)::int FROM pos_live_claims w
               WHERE w.store_id = c.store_id AND w.variant_id = c.variant_id AND w.status = 'waitlist'
                 AND (w.expires_at IS NULL OR w.expires_at > NOW())
                 AND (w.created_at, w.id) <= (c.created_at, c.id)
            ) END AS waitlist_position
       FROM pos_live_claims c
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
    buyer:
      row.buyer_id == null
        ? null
        : {
            id: Number(row.buyer_id),
            tiktok_user_id: String(row.tiktok_user_id),
            handle: row.handle ?? null,
            nickname: row.nickname ?? null,
          },
    product: row.product_id == null ? null : { id: Number(row.product_id), name: String(row.product_name ?? '') },
    variant:
      row.variant_id == null
        ? null
        : { id: Number(row.variant_id), label: String(row.variant_label ?? ''), price_cents: Number(row.price_cents ?? 0) },
  }));
}

interface NewClaim {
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
  source: 'comment' | 'manual';
  expiresAt: Date | null;
  createdBy: number | null;
}

async function insertClaim(client: DbClient, c: NewClaim): Promise<number> {
  const { rows } = await client.query(
    `INSERT INTO pos_live_claims
       (store_id, broadcast_id, buyer_id, comment, code, product_id, variant_id, quantity, requested,
        size_text, status, reason, note, source, expires_at, created_by, held_at, closed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
             CASE WHEN $11 = 'held' THEN NOW() END,
             CASE WHEN $11 = 'cancelled' THEN NOW() END)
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
  const parse = parseClaimComment(comment, await storeCodes(input.storeId));
  if (parse.code === null) {
    const old = parseOrder(comment);
    if (!old || !validateOrder(old)) return null;
  }

  const id = await inTransaction(async (client) => {
    const buyer = await upsertBuyer(client, input.storeId, input.buyer);
    const base: NewClaim = {
      storeId: input.storeId,
      broadcastId: input.broadcastId,
      buyerId: buyer?.id ?? null,
      comment,
      code: parse.code,
      productId: null,
      variantId: null,
      quantity: parse.quantity,
      requested: parse.quantity,
      sizeText: parse.sizeText,
      status: 'unmatched',
      reason: 'unknown_code',
      note: null,
      source: 'comment',
      expiresAt: null,
      createdBy: null,
    };
    if (buyer?.blocked) return insertClaim(client, { ...base, status: 'cancelled', reason: 'blocked' });
    if (parse.code === null) return insertClaim(client, base);

    const set = await codeSet(client, input.storeId, parse.code);
    if (!set) return insertClaim(client, base);
    const free = await lockAndReadFree(client, input.storeId, set.variants.map((v) => v.id));
    const variants: ClaimVariant[] = set.variants.map((v) => ({ ...v, free: free.get(v.id) ?? 0 }));
    const resolution = resolveClaim(parse, variants);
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
        return insertClaim(client, {
          ...withProduct,
          variantId: resolution.variant_id,
          ...outcome,
          note: resolution.status === 'held' ? resolution.note : null,
        });
      }
    }
    return insertClaim(client, base);
  });
  const [view] = await claimViews(pool, input.storeId, { ids: [id] });
  if (view) emit({ storeId: input.storeId, kind: 'claim', claim: view });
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
              held_at = CASE WHEN $4 = 'held' THEN NOW() ELSE held_at END,
              closed_at = CASE WHEN $4 = 'cancelled' THEN NOW() ELSE NULL END,
              created_at = CASE WHEN $4 = 'waitlist' AND status <> 'waitlist' THEN NOW() ELSE created_at END
        WHERE id = $1`,
      [claimId, variant.product_id, variant.id, outcome.status, outcome.quantity, requested, outcome.reason, outcome.expiresAt]
    );
    // A queued claim that moved to another size leaves room in its old queue.
    const promoted =
      claim.status === 'waitlist' && claim.variant_id != null && Number(claim.variant_id) !== variant.id
        ? await promoteWaitlist(client, storeId, [Number(claim.variant_id)])
        : [];
    return [claimId, ...promoted];
  });
  await emitClaims(storeId, changed.slice(1));
  const [view] = await claimViews(pool, storeId, { ids: [claimId] });
  emit({ storeId, kind: 'claim', claim: view });
  return view;
}

/** The desk's «Скасувати»: the claim closes; goods it held go to the queue. */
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
    const promoted =
      variantId !== null && (claim.status === 'held' || claim.status === 'waitlist')
        ? await promoteWaitlist(client, storeId, [variantId])
        : [];
    return [claimId, ...promoted];
  });
  await emitClaims(storeId, changed);
  const [view] = await claimViews(pool, storeId, { ids: [claimId] });
  return view;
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
    return insertClaim(client, {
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
      ...outcome,
    });
  });
  const [view] = await claimViews(pool, storeId, { ids: [id] });
  emit({ storeId, kind: 'claim', claim: view });
  return view;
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
  for (const group of byStoreVariant.values()) {
    try {
      const changed = await inTransaction(async (client) => {
        if (group.variantId !== null) await lockAndReadFree(client, group.storeId, [group.variantId]);
        const done = await client.query(
          `UPDATE pos_live_claims SET status = 'expired', reason = 'expired', closed_at = NOW(), updated_at = NOW()
            WHERE id = ANY($1::bigint[]) AND status IN ('held', 'waitlist')
              AND expires_at IS NOT NULL AND expires_at <= NOW()
            RETURNING id`,
          [group.ids]
        );
        const up = group.variantId !== null ? await promoteWaitlist(client, group.storeId, [group.variantId]) : [];
        return { expired: done.rows.map((r) => Number(r.id)), promoted: up };
      });
      expired += changed.expired.length;
      promoted += changed.promoted.length;
      await emitClaims(group.storeId, [...changed.expired, ...changed.promoted]);
    } catch (error) {
      logger.error('Live desk: expiry failed for a variant', {
        storeId: group.storeId,
        variantId: group.variantId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { ended, expired, promoted };
}
