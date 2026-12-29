// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/live-bot-token.ts — the shop's Telegram bot token on the store
// (track ЕФ, phase ЕФ9-Б, TechDocs/POS_LIVE_DESK.md §20, the owner's Е4).
//
// The token was the LIVE account's (`user_settings.telegram_bot_token`, plain
// text), reached from a store only through its TikTok nick. Now the store
// keeps its own copy, encrypted (`pos_live_bot_tokens`, migration 161, AAD
// "<store>:live:bot"), the way ДС1 moved the Nova Poshta key:
//
// - **The owner still types it where they always did** (`PUT /live/settings`
//   on «Прямий ефір» → «Telegram»): that save is mirrored onto every store
//   that broadcasts as the account (`mirrorLiveBotToken`), so no module needs
//   a release for it. A copy that could not follow the edit is dropped — the
//   store then falls back to the row that has just been saved, never to an
//   older token.
// - **A store with no row of its own falls back to `user_settings`**, and
//   `copyLiveBotTokens()` moves an existing token over once at boot, never over
//   one the store has.
// - **The token never leaves the server**; every write tells the bots to look
//   again (`onBotTokenChanged`), so a new token is polling within a second and
//   a cleared one stops.

import { pool } from '../db.js';
import { logger } from '../logger.js';
import { decryptSecrets, encryptSecrets, isSecretsKeyConfigured } from './core/secrets.js';
import { storesOfLiveUser } from './delivery/settings.service.js';

const AAD = 'live:bot';
/** What an older client sends back for «unchanged» (users.service.ts). */
const MASK_PLACEHOLDER = '***';

type Listener = (storeIds: readonly number[]) => void;
const listeners = new Set<Listener>();

/** Someone wants to hear that a store's bot token changed (live-bot.service, live-bots). */
export function onBotTokenChanged(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function changed(storeIds: readonly number[]): void {
  for (const fn of listeners) {
    try {
      fn(storeIds);
    } catch (error) {
      logger.warn('Live bot: a token listener failed', { error: error instanceof Error ? error.message : String(error) });
    }
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The store's own token, or null when it keeps none. Throws when the row
 * could not be read or opened — a caller must not take that for «no bot».
 */
export async function storeBotToken(storeId: number): Promise<string | null> {
  const { rows } = await pool.query(`SELECT secrets_encrypted FROM pos_live_bot_tokens WHERE store_id = $1`, [storeId]);
  const envelope = rows[0]?.secrets_encrypted as Buffer | undefined;
  if (!envelope) return null;
  const token = decryptSecrets(storeId, AAD, envelope).token;
  return typeof token === 'string' && token.trim() ? token.trim() : null;
}

/** Write (or with null, drop) the store's own token. */
export async function setStoreBotToken(storeId: number, token: string | null): Promise<void> {
  if (token === null) {
    await pool.query(`DELETE FROM pos_live_bot_tokens WHERE store_id = $1`, [storeId]);
  } else {
    const envelope = encryptSecrets(storeId, AAD, { token });
    await pool.query(
      `INSERT INTO pos_live_bot_tokens (store_id, secrets_encrypted) VALUES ($1, $2)
       ON CONFLICT (store_id) DO UPDATE SET secrets_encrypted = EXCLUDED.secrets_encrypted, updated_at = NOW()`,
      [storeId, envelope]
    );
  }
  changed([storeId]);
}

/**
 * The token as `PUT /live/settings` carries it, read as `saveUserSettings`
 * reads it: absent = keep, null/blank = clear, «***» = keep, else the text.
 */
function tokenPatch(value: unknown): { value: string | null } | null {
  if (value === undefined) return null;
  if (value === null) return { value: null };
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return { value: null };
  if (trimmed === MASK_PLACEHOLDER) return null;
  return { value: trimmed };
}

/**
 * Keep the stores' copy in step with an edit of the broadcast's own settings.
 * Every store bridged to this LIVE user gets it; one whose copy could not
 * follow (no POS_SECRETS_KEY, a failed write) loses its copy, so the token
 * just saved in `user_settings` is what it reads.
 */
export async function mirrorLiveBotToken(
  userId: number,
  sessionStoreId: number,
  patch: { telegram_bot_token?: unknown }
): Promise<void> {
  const next = tokenPatch(patch.telegram_bot_token);
  if (!next) return;
  let stores: number[] = [sessionStoreId];
  try {
    stores = [...new Set([sessionStoreId, ...(await storesOfLiveUser(userId))])];
  } catch (error) {
    logger.warn("Live bot: the stores of a broadcast could not be read; mirroring to the session's store only", {
      userId,
      error: errorText(error),
    });
  }
  for (const storeId of stores) {
    try {
      if (next.value !== null && !isSecretsKeyConfigured()) {
        logger.warn('Live bot: POS_SECRETS_KEY is not set, the store keeps no copy of the bot token', { storeId });
        await setStoreBotToken(storeId, null);
        continue;
      }
      await setStoreBotToken(storeId, next.value);
    } catch (error) {
      logger.warn("Live bot: the store's bot token did not follow a LIVE settings edit", { storeId, error: errorText(error) });
      try {
        await setStoreBotToken(storeId, null);
      } catch (dropError) {
        logger.error("Live bot: a stale bot token could not be dropped from the store", { storeId, error: errorText(dropError) });
      }
    }
  }
}

/**
 * Move every broadcast's bot token onto its store once. A store that already
 * has its own row is left alone, and `user_settings` is never changed.
 * `onlyStores` — these stores only (a test on a shared database).
 */
export async function copyLiveBotTokens(onlyStores?: readonly number[]): Promise<number> {
  if (!isSecretsKeyConfigured()) return 0;
  const exists = await pool.query(
    `SELECT to_regclass('users') IS NOT NULL AND to_regclass('user_settings') IS NOT NULL AS ok`
  );
  if (exists.rows[0]?.ok !== true) return 0;
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (s.id) s.id AS store_id, us.telegram_bot_token AS token
       FROM pos_stores s
       JOIN users u ON u.tiktok_username = BTRIM(s.live_tiktok_username)
       JOIN user_settings us ON us.user_id = u.id
      WHERE NULLIF(BTRIM(us.telegram_bot_token), '') IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM pos_live_bot_tokens t WHERE t.store_id = s.id)
        AND ($1::bigint[] IS NULL OR s.id = ANY($1::bigint[]))
      ORDER BY s.id, u.id`,
    [onlyStores ? [...onlyStores] : null]
  );
  const copied: number[] = [];
  for (const row of rows) {
    const storeId = Number(row.store_id);
    const envelope = encryptSecrets(storeId, AAD, { token: String(row.token).trim() });
    const result = await pool.query(
      `INSERT INTO pos_live_bot_tokens (store_id, secrets_encrypted) VALUES ($1, $2) ON CONFLICT (store_id) DO NOTHING`,
      [storeId, envelope]
    );
    if ((result.rowCount ?? 0) > 0) copied.push(storeId);
  }
  if (copied.length > 0) {
    logger.info('Live bot: bot tokens moved onto their stores', { copied: copied.length });
    changed(copied);
  }
  return copied.length;
}
