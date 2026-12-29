// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/telegram/live-bots.ts — the shop's Telegram bot, always online (track
// ЕФ, phase ЕФ9-Б, TechDocs/POS_LIVE_DESK.md §20, the owner's Е9).
//
// Until ЕФ9-Б the bot polled only while a LIVE session ran: between broadcasts
// a buyer who wrote «/cart» or a nick got no answer. Now the API keeps one
// bot per TOKEN polling for every store that runs `tiktok-live` and has a
// token (its own, `pos_live_bot_tokens`, else the LIVE account's):
//
// - **One poller per token.** Telegram allows one `getUpdates` per bot (a
//   second is a 409), so two stores naming one TikTok account — one token —
//   share one bot; a conversation is about the store broadcasting now, else the
//   first of them, and «/stop» unties the chat in all.
// - **Reconciled, never assumed**: on boot, a second after a token is written
//   (`onBotTokenChanged`) and every five minutes, the set of bots is read again
//   — a store that connected the module, a token typed or cleared, a bot whose
//   polling died (another poller, a revoked token) all settle there. A token
//   Telegram refuses is not tried again until the next pass.
// - **One API replica** (CLAUDE.md, TechDocs/POS_SINGLE_INSTANCE.md): a second
//   replica would be a second poller per token. `LIVE_BOTS=off` keeps a copy
//   from polling at all — a developer's copy pointed at a database with real
//   tokens would otherwise steal the shop's bot. Off under vitest.

import { pool } from '../db.js';
import { logger } from '../logger.js';
import { onBotTokenChanged } from '../pos/live-bot-token.js';
import { liveBotToken } from '../pos/live-bot.service.js';
import { TelegramInstance } from './telegram.instance.js';

const RECONCILE_EVERY_MS = 5 * 60_000;
const KICK_DELAY_MS = 1_000;

interface RunningBot {
  instance: BotHandle;
  storeIds: number[];
}

/** What the owner's page says about a store's bot. */
export interface LiveBotStatus {
  state: 'polling' | 'starting' | 'refused' | 'none' | 'off';
  username: string | null;
  error: string | null;
}

/** What a bot must do here; a test gives one that needs no network. */
export interface BotHandle {
  readonly username: string | null;
  onStopped: ((error: unknown) => void) | null;
  start(): Promise<void>;
  stop(): Promise<void>;
}

type BotFactory = (token: string, stores: ReturnType<typeof storesOf>) => BotHandle;
const defaultFactory: BotFactory = (token, stores) => new TelegramInstance(token, stores);
let factory: BotFactory = defaultFactory;
let enabledForTests = false;

/** Tests: bots made without Telegram, and the manager on under vitest. */
export function setLiveBotFactoryForTests(fn: BotFactory | null): void {
  factory = fn ?? defaultFactory;
  enabledForTests = fn !== null;
  if (!fn) {
    running.clear();
    refused.clear();
    storeTokens.clear();
  }
}

const running = new Map<string, RunningBot>();
const starting = new Set<string>();
/** Tokens that failed this pass, with Telegram's word — not retried until the next. */
const refused = new Map<string, { at: number; error: string }>();
/** Each store's token as the last pass read it. */
const storeTokens = new Map<number, string | null>();

let started = false;
let reconciling: Promise<void> | null = null;
let again = false;
let kick: ReturnType<typeof setTimeout> | null = null;

export function liveBotsEnabled(): boolean {
  if (enabledForTests) return true;
  return !process.env.VITEST && process.env.LIVE_BOTS !== 'off';
}

function errorText(error: unknown): string {
  const e = error as { response?: { description?: string } } | null;
  return String(e?.response?.description ?? (error instanceof Error ? error.message : error)).slice(0, 200);
}

let onlyStores: readonly number[] | null = null;

/** Tests on a shared database: the manager sees only these stores. */
export function setLiveBotStoresForTests(ids: readonly number[] | null): void {
  onlyStores = ids;
}

/** The stores that run the broadcast desk, each with its bot token. */
async function wantedBots(): Promise<Map<string, number[]> | null> {
  const { rows } = await pool.query(
    `SELECT id FROM pos_stores
      WHERE jsonb_typeof(module_remotes) = 'object' AND module_remotes ? 'tiktok-live'
        AND ($1::bigint[] IS NULL OR id = ANY($1::bigint[]))
      ORDER BY id`,
    [onlyStores ? [...onlyStores] : null]
  );
  const wanted = new Map<string, number[]>();
  for (const row of rows) {
    const storeId = Number(row.id);
    let token: string | null;
    try {
      token = await liveBotToken(storeId);
    } catch {
      // Unreadable now: the bot this store had keeps running as it is.
      const kept = storeTokens.get(storeId);
      if (kept === undefined) continue;
      token = kept;
    }
    storeTokens.set(storeId, token);
    if (!token) continue;
    wanted.set(token, [...(wanted.get(token) ?? []), storeId]);
  }
  for (const id of [...storeTokens.keys()]) {
    if (!rows.some((r) => Number(r.id) === id)) storeTokens.delete(id);
  }
  return wanted;
}

function storesOf(token: string): { all(): Promise<number[]>; current(): Promise<number | null> } {
  return {
    all: async () => [...(running.get(token)?.storeIds ?? [])],
    current: async (): Promise<number | null> => {
      const ids = running.get(token)?.storeIds ?? [];
      if (ids.length <= 1) return ids[0] ?? null;
      const { rows } = await pool.query(
        `SELECT store_id FROM pos_live_broadcasts
          WHERE store_id = ANY($1::bigint[]) AND ended_at IS NULL
          ORDER BY started_at DESC, id DESC LIMIT 1`,
        [ids]
      );
      return rows[0] ? Number(rows[0].store_id) : ids[0]!;
    },
  };
}

async function startBot(token: string, storeIds: number[]): Promise<void> {
  starting.add(token);
  const instance = factory(token, storesOf(token));
  running.set(token, { instance, storeIds });
  instance.onStopped = (error) => {
    if (running.get(token)?.instance === instance) running.delete(token);
    refused.set(token, { at: Date.now(), error: errorText(error) });
  };
  try {
    await instance.start();
    refused.delete(token);
  } catch (error) {
    if (running.get(token)?.instance === instance) running.delete(token);
    refused.set(token, { at: Date.now(), error: errorText(error) });
    logger.warn('Live bot: Telegram refused the bot', { stores: storeIds, error: errorText(error) });
  } finally {
    starting.delete(token);
  }
}

async function reconcileOnce(): Promise<void> {
  const wanted = await wantedBots();
  if (!wanted) return;
  for (const [token, bot] of [...running]) {
    if (!wanted.has(token)) {
      running.delete(token);
      await bot.instance.stop();
    }
  }
  for (const [token, storeIds] of wanted) {
    const bot = running.get(token);
    if (bot) {
      bot.storeIds = storeIds;
      continue;
    }
    if (starting.has(token)) continue;
    await startBot(token, storeIds);
  }
  // A refusal is remembered for this pass only: the next one tries again.
  for (const token of [...refused.keys()]) if (!wanted.has(token)) refused.delete(token);
}

/** Read the set of bots again and make it so; passes never overlap. */
export function reconcileLiveBots(): Promise<void> {
  if (reconciling) {
    again = true;
    return reconciling;
  }
  reconciling = (async () => {
    do {
      again = false;
      try {
        await reconcileOnce();
      } catch (error) {
        logger.error('Live bots: reconcile failed', { error: errorText(error) });
      }
    } while (again);
  })().finally(() => {
    reconciling = null;
  });
  return reconciling;
}

function kickReconcile(): void {
  if (!started || kick) return;
  kick = setTimeout(() => {
    kick = null;
    void reconcileLiveBots();
  }, KICK_DELAY_MS);
}

/** index.ts: keep the shops' bots online until the process ends. */
export function startLiveBots(): void {
  if (started || !liveBotsEnabled()) return;
  started = true;
  onBotTokenChanged(() => kickReconcile());
  void reconcileLiveBots();
  setInterval(() => void reconcileLiveBots(), RECONCILE_EVERY_MS).unref();
  logger.info('Live bots: always online');
}

/** Stop every bot (shutdown). */
export async function stopLiveBots(): Promise<void> {
  const bots = [...running.values()];
  running.clear();
  await Promise.all(bots.map((b) => b.instance.stop()));
}

/** The bot of one store as this process runs it. */
export async function liveBotStatus(storeId: number): Promise<LiveBotStatus> {
  if (!liveBotsEnabled()) return { state: 'off', username: null, error: null };
  let token: string | null;
  try {
    token = await liveBotToken(storeId);
  } catch {
    token = storeTokens.get(storeId) ?? null;
  }
  if (!token) return { state: 'none', username: null, error: null };
  const bot = running.get(token);
  if (bot && !starting.has(token)) return { state: 'polling', username: bot.instance.username, error: null };
  const failed = refused.get(token);
  if (failed) return { state: 'refused', username: null, error: failed.error };
  return { state: 'starting', username: null, error: null };
}
