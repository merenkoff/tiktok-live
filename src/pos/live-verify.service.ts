// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/live-verify.service.ts — path (а) of the broadcast desk (track ЕФ,
// phase ЕФ6, TechDocs/POS_LIVE_DESK.md §6.4, §7, §16): «Мої резерви з ефіру».
// The buyer opens `/<code>/live` from the link in the shop's TikTok profile,
// types their nick and phone, and is given a four-digit code to write in the
// broadcast's chat. The comment comes from TikTok with the writer's permanent
// user id, so the server knows which buyer it is and hands the page that
// buyer's cart link (ЕФ5's token) — the page then shows their holds.
//
// Rules that are easy to get backwards:
//
// - **The code proves the chat, the nick only narrows it.** A code is four
//   digits, so a comment «4821» from someone else must not take a stranger's
//   cart: the comment counts only when its writer's handle or display name is
//   the nick typed. A code from another nick ENDS the attempt (`mismatch_at`
//   and `expired`; the page says «з іншого ніка — почніть знову»): written in
//   public from the wrong account, it is known to the whole chat, and a display
//   name can be renamed to the typed nick in a minute.
// - **Exactly four digits written together** — «4821», «код 4821», «#4821!» —
//   never digit groups joined: «12 98» is a claim (code 12, size 98).
// - **Only while a broadcast is on.** The chat is read only during one; an
//   attempt asked for with no broadcast open is refused in words, and the
//   seller's own link (ЕФ5) is the way then.
// - **The page asks by its secret, never by the code**: the code is written
//   in a public chat, the secret never leaves the browser that asked.
// - **A verification comment is not a claim**: it is consumed here and never
//   reaches the claim reader — except one from another nick that names one of
//   the store's sale codes (a numeric code «1234»): that is a claim, and the
//   attempt is left as it was.
// - **A blocked buyer gets no cart**: their code ends the attempt (`expired`).
// - **The limits count only an attempt that was made** (a live broadcast, a
//   proper nick and phone): per store and per phone, in process memory — the
//   API runs one replica (TechDocs/POS_SINGLE_INSTANCE.md). Both windows are
//   checked before either is recorded, so a phone over its own limit does not
//   eat the store's; an attempt that then fails gives its slots back.

import { randomBytes, randomInt } from 'crypto';
import { pool } from '../db.js';
import { logger } from '../logger.js';
import { isOnAir } from './live-air.js';
import { namesSaleCode, upsertBuyer, type LiveBuyerInput } from './live-desk.service.js';
import { LINK_TOKEN_RE } from './live-link.service.js';
import { isUniqueViolation, normalizeBuyerPhone, OnlineOrderError } from './online-store/orders.service.js';
import type { ShopStore } from './online-store/settings.service.js';

const LIVE_MODULE = 'tiktok-live';
/** How long a code may be written in the chat. */
export const VERIFY_TTL_MINUTES = 15;
/** Attempts a store takes in `STORE_WINDOW_MS`, and one phone in `PHONE_WINDOW_MS`. */
export const VERIFY_PER_STORE = 120;
export const STORE_WINDOW_MS = 10 * 60_000;
export const VERIFY_PER_PHONE = 6;
const PHONE_WINDOW_MS = 60 * 60_000;
/** Pending attempts a store holds at once — the four digits are 9000 codes. */
const PENDING_MAX = 1000;
export const HANDLE_MAX = 60;
const SECRET_RE = /^[A-Za-z0-9_-]{24}$/;
/** Old attempts are history for a week, then go. */
const KEEP_DAYS = 7;

type DbClient = { query: typeof pool.query };

// ── limits ──────────────────────────────────────────────────────────

const recent = new Map<string, number[]>();

export function resetLiveVerifyLimitsForTests(): void {
  recent.clear();
}

export interface LimitWindow {
  key: string;
  limit: number;
  windowMs: number;
  message: string;
}

/**
 * One slot in each window, or a 429 with the first full window's words and
 * nothing recorded. The returned function gives the slots back — for an
 * attempt that was refused after all (no free code, the database).
 */
export function takeSlots(windows: readonly LimitWindow[], now = Date.now()): () => void {
  const fresh = windows.map((w) => (recent.get(w.key) ?? []).filter((at) => now - at < w.windowMs));
  windows.forEach((w, i) => recent.set(w.key, fresh[i]!));
  const full = windows.findIndex((w, i) => fresh[i]!.length >= w.limit);
  if (full >= 0) throw new OnlineOrderError(windows[full]!.message, 429, 'too_many');
  for (const times of fresh) times.push(now);
  if (recent.size > 20_000) {
    for (const [k, times] of recent) {
      if (times.every((at) => now - at >= PHONE_WINDOW_MS)) recent.delete(k);
    }
  }
  return () => {
    for (const w of windows) {
      const times = recent.get(w.key);
      const at = times ? times.lastIndexOf(now) : -1;
      if (times && at >= 0) times.splice(at, 1);
    }
  };
}

// ── words ───────────────────────────────────────────────────────────

/** A nick as compared: lower case, no leading @, no spaces. Null when nothing is left. */
export function foldHandle(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.normalize('NFC').toLowerCase().replace(/\s+/g, '').replace(/^@+/, '');
  return t === '' ? null : t;
}

/**
 * The code a chat comment carries, when the comment is nothing but the code:
 * «4821», «код 4821», «#4821!», «4️⃣8️⃣2️⃣1️⃣». Null for anything else — a claim
 * «A12 98» or «12 98» (digit groups are never joined), a price, a sentence
 * with a number in it.
 */
export function verifyCodeOf(comment: unknown): string | null {
  if (typeof comment !== 'string') return null;
  const words = comment
    .toLowerCase()
    .replace(/[\uFE0F\u20E3]/g, '') // a keycap emoji «4️⃣» is its digit
    .replace(/код|kod|code/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ');
  return words.length === 1 && /^\d{4}$/.test(words[0]!) ? words[0]! : null;
}

function iso(value: unknown): string | null {
  return value == null ? null : new Date(value as string).toISOString();
}

function ownKey(obj: unknown, key: string): boolean {
  return !!obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key);
}

// ── the page ────────────────────────────────────────────────────────

/** What `/<code>/live` needs before anyone types: is there a broadcast to write in. */
export interface LiveVerifyInfo {
  /** A broadcast whose chat is read for the store's codes (its desk is open). */
  live: boolean;
  /**
   * The store's TikTok account is broadcasting, with a desk or without one (no
   * «код продажу», two stores on one account). The site says «Зараз ефір» by
   * this one and offers a code for the chat by `live` alone.
   */
  on_air: boolean;
  /** Ф16: the code in the chat is a way in (`path_reserves`). */
  codes: boolean;
  /** ЕФ10, Е19: the owner switched «Кошик за ніком без коду» on. */
  nick_cart: boolean;
}

/**
 * Null when the store does not broadcast (no `tiktok-live`). With both ways in
 * switched off the storefront has no `/live` page, but it still asks here
 * whether a broadcast is on.
 */
export async function liveVerifyInfo(store: ShopStore): Promise<LiveVerifyInfo | null> {
  const { rows } = await pool.query(
    `SELECT s.module_remotes, s.live_tiktok_username, COALESCE(ls.path_reserves, TRUE) AS path_reserves,
            COALESCE(ls.nick_cart, FALSE) AS nick_cart,
            EXISTS (SELECT 1 FROM pos_live_broadcasts b WHERE b.store_id = s.id AND b.ended_at IS NULL) AS live
       FROM pos_stores s
       LEFT JOIN pos_live_settings ls ON ls.store_id = s.id
      WHERE s.id = $1`,
    [store.id]
  );
  const row = rows[0];
  if (!row || !ownKey(row.module_remotes, LIVE_MODULE)) return null;
  const live = row.live === true;
  return {
    live,
    on_air: live || isOnAir(row.live_tiktok_username),
    codes: row.path_reserves !== false,
    nick_cart: row.nick_cart === true,
  };
}

export interface LiveVerifyStart {
  secret: string;
  code: string;
  expires_at: string;
}

/**
 * A new attempt: a code for the chat and the secret the page asks by. The same
 * nick and phone asking again ends their earlier attempt — one code each.
 */
export async function startLiveVerification(store: ShopStore, body: Record<string, unknown>): Promise<LiveVerifyStart | null> {
  const info = await liveVerifyInfo(store);
  // The page may be there for «Кошик за ніком» alone: the code is still off.
  if (!info || !info.codes) return null;
  const handle = foldHandle(body.handle);
  if (!handle || handle.length < 2 || handle.length > HANDLE_MAX) {
    throw new OnlineOrderError('Вкажіть свій нік у TikTok — так, як його видно в чаті ефіру.', 400, 'bad_handle');
  }
  const phone = normalizeBuyerPhone(body.phone);
  if (!phone) throw new OnlineOrderError('Вкажіть номер телефону.', 400, 'bad_phone');
  if (!info.live && info.on_air) {
    throw new OnlineOrderError(
      'Цей ефір іде без кодів. Напишіть у чаті, що хочете взяти, — із замовленням допоможе продавчиня.',
      409,
      'no_codes'
    );
  }
  if (!info.live) {
    throw new OnlineOrderError(
      'Ефір зараз не йде. Код пишуть у чаті ефіру — поверніться, коли ефір почнеться, або попросіть продавчиню надіслати вам посилання.',
      409,
      'not_live'
    );
  }
  const giveBack = takeSlots([
    { key: `s:${store.id}`, limit: VERIFY_PER_STORE, windowMs: STORE_WINDOW_MS, message: 'Зараз забагато запитів — спробуйте за кілька хвилин.' },
    {
      key: `p:${store.id}:${phone}`,
      limit: VERIFY_PER_PHONE,
      windowMs: PHONE_WINDOW_MS,
      message: 'З цього номера вже кілька спроб за годину — спробуйте пізніше або попросіть посилання в продавчині.',
    },
  ]);
  try {
    return await insertAttempt(store.id, handle, { phone });
  } catch (error) {
    giveBack();
    throw error;
  }
}

/** Who asked for a code: the page (a phone) or the bot (a Telegram chat, ЕФ7). */
export type AttemptContact = { phone: string; chatId?: undefined } | { chatId: number; phone?: undefined };

/**
 * The attempt's row, under a code no pending attempt of the store holds. The
 * same asker's earlier pending attempt ends: one nick and phone, or one chat,
 * holds one code.
 */
export async function insertAttempt(storeId: number, handle: string, contact: AttemptContact): Promise<LiveVerifyStart> {
  const phone = contact.phone ?? null;
  const chatId = contact.chatId ?? null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE pos_live_verifications SET state = 'expired'
          WHERE store_id = $1 AND state = 'pending'
            AND (expires_at <= NOW()
                 OR ($4::bigint IS NULL AND handle = $2 AND phone = $3)
                 OR telegram_chat_id = $4::bigint)`,
        [storeId, handle, phone, chatId]
      );
      const { rows } = await client.query(
        `SELECT code FROM pos_live_verifications WHERE store_id = $1 AND state = 'pending'`,
        [storeId]
      );
      if (rows.length >= PENDING_MAX) {
        throw new OnlineOrderError('Зараз забагато запитів — спробуйте за кілька хвилин.', 429, 'too_many');
      }
      const taken = new Set(rows.map((r) => String(r.code)));
      let code = String(randomInt(1000, 10_000));
      for (let i = 0; taken.has(code) && i < 50; i++) code = String(randomInt(1000, 10_000));
      if (taken.has(code)) {
        // Never hand the connection back inside a transaction.
        await client.query('ROLLBACK');
        continue;
      }
      const secret = randomBytes(18).toString('base64url');
      const inserted = await client.query(
        `INSERT INTO pos_live_verifications (store_id, code, secret, handle, phone, telegram_chat_id, expires_at)
         VALUES ($1, $2, $3, $4, $5, $7, NOW() + make_interval(mins => $6))
         RETURNING expires_at`,
        [storeId, code, secret, handle, phone, VERIFY_TTL_MINUTES, chatId]
      );
      await client.query('COMMIT');
      return { secret, code, expires_at: iso(inserted.rows[0].expires_at)! };
    } catch (error) {
      await client.query('ROLLBACK');
      if (isUniqueViolation(error)) continue;
      throw error;
    } finally {
      client.release();
    }
  }
  throw new OnlineOrderError('Не вдалося дати код — спробуйте ще раз.', 503, 'no_code');
}

/** Where an attempt stands, as the page polls it. */
export interface LiveVerifyState {
  state: 'pending' | 'verified' | 'expired';
  code: string;
  expires_at: string;
  /** The code was written from another nick than the one typed — which ended the attempt. */
  mismatch: boolean;
  /** The buyer's cart token, once verified. */
  token: string | null;
}

/** Null for a secret that is not this store's. */
export async function readLiveVerification(store: ShopStore, rawSecret: unknown): Promise<LiveVerifyState | null> {
  if (typeof rawSecret !== 'string' || !SECRET_RE.test(rawSecret)) return null;
  const { rows } = await pool.query(
    `SELECT v.state, v.code, v.expires_at, v.mismatch_at, v.expires_at <= NOW() AS lapsed, b.link_token
       FROM pos_live_verifications v LEFT JOIN pos_live_buyers b ON b.id = v.buyer_id
      WHERE v.store_id = $1 AND v.secret = $2`,
    [store.id, rawSecret]
  );
  const row = rows[0];
  if (!row) return null;
  const token = typeof row.link_token === 'string' && LINK_TOKEN_RE.test(row.link_token) ? row.link_token : null;
  let state = row.state as LiveVerifyState['state'];
  if (state === 'pending' && row.lapsed === true) state = 'expired';
  if (state === 'verified' && !token) state = 'expired';
  return {
    state,
    code: String(row.code),
    expires_at: iso(row.expires_at)!,
    mismatch: row.mismatch_at != null,
    token: state === 'verified' ? token : null,
  };
}

// ── the chat ────────────────────────────────────────────────────────

export interface VerifyCommentInput {
  storeId: number;
  buyer: LiveBuyerInput;
  comment: string;
}

/**
 * A chat comment that is a pending code of this store. True when the comment
 * was one (verified, written from another nick, or from a blocked buyer) — it
 * is then not a claim; false for anything else, which goes on to the claim
 * reader, as does a code from another nick that is also one of the store's
 * sale codes.
 */
export async function verifyFromComment(input: VerifyCommentInput): Promise<boolean> {
  const code = verifyCodeOf(input.comment);
  if (!code) return false;
  // A plain read first: most numbers in a chat are nobody's code, and they
  // come before the per-user pause — a transaction each would cost a pooled
  // connection per «1500».
  const pending = await pool.query(
    `SELECT 1 FROM pos_live_verifications
      WHERE store_id = $1 AND code = $2 AND state = 'pending' AND expires_at > NOW() LIMIT 1`,
    [input.storeId, code]
  );
  if ((pending.rowCount ?? 0) === 0) return false;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT id, handle, phone, telegram_chat_id FROM pos_live_verifications
        WHERE store_id = $1 AND code = $2 AND state = 'pending' AND expires_at > NOW()
        FOR UPDATE`,
      [input.storeId, code]
    );
    const row = rows[0];
    if (!row) {
      await client.query('ROLLBACK');
      return false;
    }
    const names = [foldHandle(input.buyer.handle), foldHandle(input.buyer.nickname)].filter(Boolean);
    if (!names.includes(String(row.handle))) {
      // «1234» may be a store's own sale code: from anyone else it is a claim,
      // and nobody's attempt is touched by it.
      if (await namesSaleCode(input.storeId, input.comment)) {
        await client.query('ROLLBACK');
        return false;
      }
      // Now public and from the wrong account: the code is spent.
      await client.query(
        `UPDATE pos_live_verifications SET mismatch_at = NOW(), state = 'expired' WHERE id = $1`,
        [row.id]
      );
      await client.query('COMMIT');
      logger.info('Live verification code from another nick', { storeId: input.storeId, verificationId: Number(row.id) });
      return true;
    }
    const buyer = await upsertBuyer(client, input.storeId, input.buyer);
    if (!buyer) {
      await client.query('ROLLBACK');
      return false;
    }
    if (buyer.blocked) {
      // The seller blocked this buyer: no cart by themselves either.
      await client.query(`UPDATE pos_live_verifications SET state = 'expired' WHERE id = $1`, [row.id]);
      await client.query('COMMIT');
      logger.info('Live verification code from a blocked buyer', { storeId: input.storeId, buyerId: buyer.id });
      return true;
    }
    const chatId = row.telegram_chat_id == null ? null : String(row.telegram_chat_id);
    if (chatId !== null) {
      // One buyer per chat in a store: the chat that now proves another nick
      // stops hearing about the one it proved before.
      await client.query(
        `UPDATE pos_live_buyers SET telegram_chat_id = NULL, telegram_linked_at = NULL
          WHERE store_id = $1 AND telegram_chat_id = $2::bigint AND id <> $3`,
        [input.storeId, chatId, buyer.id]
      );
    }
    // A bot attempt carries no phone: the buyer's phone stays what it was.
    await client.query(
      `UPDATE pos_live_buyers
          SET phone = COALESCE($3, phone), verified_at = NOW(), link_token = COALESCE(link_token, $4),
              telegram_chat_id = COALESCE($5::bigint, telegram_chat_id),
              telegram_linked_at = CASE WHEN $5::bigint IS NULL THEN telegram_linked_at ELSE NOW() END
        WHERE id = $1 AND store_id = $2`,
      [buyer.id, input.storeId, row.phone, randomBytes(18).toString('base64url'), chatId]
    );
    await client.query(
      `UPDATE pos_live_verifications SET state = 'verified', verified_at = NOW(), buyer_id = $2 WHERE id = $1`,
      [row.id, buyer.id]
    );
    await client.query('COMMIT');
    logger.info('Live buyer verified by a chat code', { storeId: input.storeId, buyerId: buyer.id });
    return true;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** The desk's cron: attempts past their time end, and a week later go. */
export async function pruneLiveVerifications(client: DbClient = pool): Promise<void> {
  await client.query(
    `UPDATE pos_live_verifications SET state = 'expired' WHERE state = 'pending' AND expires_at <= NOW()`
  );
  await client.query(
    `DELETE FROM pos_live_verifications WHERE created_at < NOW() - make_interval(days => $1)`,
    [KEEP_DAYS]
  );
}
