// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/live-bot.service.ts — path (б) of the broadcast desk (track ЕФ,
// phase ЕФ7, TechDocs/POS_LIVE_DESK.md §7, §17): the shop's Telegram bot as
// the buyer's channel.
//
// The buyer opens the bot from the link in the shop's TikTok profile and
// sends their TikTok nick; the bot gives them ЕФ6's four-digit code to write
// in the broadcast's chat. When the code comes from that nick, the chat is
// tied to the buyer (`pos_live_buyers.telegram_chat_id`), and from then on the
// bot writes by itself: the cart link, «тримаємо для вас», «річ звільнилась»,
// a summary when the broadcast ends and a reminder before the hold runs out.
// Delivery and payment are the site's (П6): the bot only sends the cart.
//
// Rules that are easy to get backwards:
//
// - **The bot never decides who the buyer is**: the chat proves itself in the
//   broadcast's chat exactly as the «Мої резерви» page does (verifyFromComment
//   — the nick must match, another nick spends the code). A Telegram name or
//   number proves nothing.
// - **Every message is a row before it is a send** (`pos_live_bot_notices`,
//   unique on store + kind + ref + chat): the cron and a kick may sweep at once,
//   and only the one whose INSERT won sends. A failed send is tried twice more,
//   a minute apart, then left; a message whose subject is gone by then
//   (nothing held any more) is not sent at all. A token that could not be
//   read is a failed send, never «no bot».
// - **The text is built when it is sent**, from what holds NOW — a message
//   never lists a thing the buyer already ordered or lost — and every hold
//   is said with its own end: one time in the heading only when they share
//   it, «поки йде ефір» for one whose broadcast is live. A reminder lists
//   only what runs out.
// - **A buyer who blocked the bot is unlinked** on Telegram's 403, and «/stop»
//   unlinks too: the bot writes only to a chat that asked.
// - **«Тримаємо» only after «Готово»**: what held when «Готово» read the holds
//   is in it, not sent again one by one; while «Готово» waits for a retry, no
//   «Тримаємо» goes before it.
// - **«Ефір закінчився» only for the store's latest broadcast**, and only to
//   chats tied while it ran: a restarted stream is live again, and a chat
//   tied later had its holds in «Готово».
// - **No reminder at night** when the store's night pause is on (П6) — the
//   hold clock sleeps then too; the reminder waits for the morning.
// - **The bot's token is the store's own** (ЕФ9-Б, `pos_live_bot_tokens`,
//   src/pos/live-bot-token.ts), else the LIVE account's (`user_settings`),
//   found through the store's TikTok nick; a store with no bot sends nothing.
//   The always-online bot (src/telegram/live-bots.ts) polls with the same
//   token, so a chat is always written to by the bot it talked to — and a
//   token the owner replaces is another bot, which Telegram refuses (403) for
//   the chats tied through the old one: they are untied, as they must be.
// - **An order from the cart is said twice** (ЕФ9-Б, Е10): «прийнято» once the
//   shop confirms it, «відправлено, ТТН …» once it ships with a waybill — only
//   to the chat tied to the buyer whose cart it was, and only within a day of
//   the step, so an old order never reaches a chat tied since.

import { Telegram } from 'telegraf';
import { pool } from '../db.js';
import { logger } from '../logger.js';
import { liveDeskEvents, readLiveSettings, type LiveDeskEvent } from './live-desk.service.js';
import { localMinuteOfDay, NIGHT_END_MIN, NIGHT_START_MIN } from './live-hold.js';
import { LINK_TOKEN_RE, shopLinkBase } from './live-link.service.js';
import {
  foldHandle,
  HANDLE_MAX,
  insertAttempt,
  STORE_WINDOW_MS,
  takeSlots,
  VERIFY_PER_STORE,
  VERIFY_TTL_MINUTES,
} from './live-verify.service.js';
import { OnlineOrderError } from './online-store/orders.service.js';
import { SHOP_NAME_SQL } from './online-store/sql.js';
import { formatUahGuestCompact } from './public-menu/format.js';
import { onBotTokenChanged, storeBotToken } from './live-bot-token.js';
import { orderNumberText } from './online-store/orders.service.js';

/** Codes one chat may ask for in an hour. */
export const BOT_CODES_PER_CHAT = 6;
const CHAT_WINDOW_MS = 60 * 60_000;
/** A reminder goes this long before a hold runs out… */
export const REMIND_BEFORE_MINUTES = 30;
/**
 * …and an earlier one this long before (ЕФ9, Е11: «за 2 години і за 30 хв»),
 * only for a hold that still has more than REMIND_BEFORE_MINUTES to go — a
 * short hold gets the last one alone — and only for one that has stood for
 * REMIND_EARLY_AFTER_MINUTES: a default hold is exactly as long as this window,
 * so a claim given goods from the queue would be reminded in the same minute
 * its «Річ звільнилась» came.
 */
export const REMIND_EARLY_MINUTES = 120;
const REMIND_EARLY_AFTER_MINUTES = 30;
/** …and never sooner than this after the broadcast ended (the summary went then). */
const REMIND_AFTER_END_MINUTES = 30;
/** The «ефір закінчився» summary is for broadcasts that ended this recently. */
const ENDED_WITHIN_HOURS = 6;
/** Tries per message, a minute apart… */
const MAX_ATTEMPTS = 3;
/** …within this long of its first try. */
const RETRY_WITHIN_HOURS = 2;
/** Holds a message lists before «і ще N». */
const LINES_MAX = 15;

export type BotNoticeKind =
  | 'linked'
  | 'mismatch'
  | 'held'
  | 'ended'
  | 'reminder'
  | 'reminder_early'
  | 'till_reminder'
  | 'till_reminder_early'
  | 'order_accepted'
  | 'order_shipped';

/** The two reminders of a kind of hold: a broadcast's, and a cart's from the till (ЕФ10). */
const REMINDERS: ReadonlySet<BotNoticeKind> = new Set(['reminder', 'reminder_early', 'till_reminder', 'till_reminder_early']);
const EARLY: ReadonlySet<BotNoticeKind> = new Set(['reminder_early', 'till_reminder_early']);
/** One notice per claim, a chat's several going out as one message. */
const PER_CLAIM: ReadonlySet<BotNoticeKind> = new Set(['held', 'till_reminder', 'till_reminder_early']);

// ── seams ───────────────────────────────────────────────────────────

export type BotSender = (token: string, chatId: string, text: string) => Promise<void>;

const defaultSender: BotSender = async (token, chatId, text) => {
  await new Telegram(token).sendMessage(chatId, text, { link_preview_options: { is_disabled: true } });
};

let sender: BotSender = defaultSender;
let tokenResolver: ((storeId: number) => Promise<string | null>) | null = null;

export function setLiveBotSenderForTests(fn: BotSender | null): void {
  sender = fn ?? defaultSender;
}

export function setLiveBotTokenForTests(fn: ((storeId: number) => Promise<string | null>) | null): void {
  tokenResolver = fn;
  tokenCache.clear();
}

const tokenCache = new Map<number, { at: number; token: string | null }>();
const TOKEN_TTL_MS = 60_000;
// A token written here is read at once, not a minute later.
onBotTokenChanged((storeIds) => {
  for (const id of storeIds) tokenCache.delete(id);
});

/**
 * The bot token for this store: its own (ЕФ9-Б), else that of the LIVE account
 * that broadcasts as the store's TikTok nick. Throws when it could not be read
 * — a message is then tried again, never taken for «no bot».
 */
export async function liveBotToken(storeId: number): Promise<string | null> {
  return botTokenOf(storeId);
}

async function botTokenOf(storeId: number): Promise<string | null> {
  if (tokenResolver) return tokenResolver(storeId);
  const hit = tokenCache.get(storeId);
  if (hit && Date.now() - hit.at < TOKEN_TTL_MS) return hit.token;
  let token: string | null;
  try {
    token = await storeBotToken(storeId);
    if (token) {
      tokenCache.set(storeId, { at: Date.now(), token });
      return token;
    }
    const exists = await pool.query(
      `SELECT to_regclass('users') IS NOT NULL AND to_regclass('user_settings') IS NOT NULL AS ok`
    );
    if (exists.rows[0]?.ok === true) {
      const { rows } = await pool.query(
        `SELECT us.telegram_bot_token
           FROM pos_stores s
           JOIN users u ON u.tiktok_username = trim(s.live_tiktok_username)
           JOIN user_settings us ON us.user_id = u.id
          WHERE s.id = $1 AND us.telegram_bot_token IS NOT NULL AND trim(us.telegram_bot_token) <> ''
          ORDER BY u.id LIMIT 1`,
        [storeId]
      );
      token = rows[0]?.telegram_bot_token ? String(rows[0].telegram_bot_token).trim() : null;
    }
  } catch (error) {
    // Not cached and not «no bot»: the caller's message stays to be tried again.
    logger.warn('Live bot: could not read the bot token', {
      storeId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
  tokenCache.set(storeId, { at: Date.now(), token });
  return token;
}

// ── the chat asks ───────────────────────────────────────────────────

export interface BotCodeStart {
  code: string;
  handle: string;
  expires_minutes: number;
}

/** What the bot says when the store switched this way off (ЕФ8). */
export const BOT_OFF =
  'Цей магазин зараз не надсилає кошики через бота. Посилання на ваш кошик дасть продавчиня або сторінка магазину.';

/** Whether the store offers the bot as a way to the cart (ЕФ8, Ф16; on unless switched off). */
export async function liveBotEnabled(storeId: number): Promise<boolean> {
  const { rows } = await pool.query(`SELECT path_bot FROM pos_live_settings WHERE store_id = $1`, [storeId]);
  return rows[0]?.path_bot !== false;
}

/**
 * A chat asks for a code under a TikTok nick. Refused in words: no broadcast
 * of this store is on, a nick that is not one, too many codes.
 */
export async function startBotVerification(storeId: number, chatId: number, rawHandle: unknown): Promise<BotCodeStart> {
  const handle = foldHandle(rawHandle);
  if (!handle || handle.length < 2 || handle.length > HANDLE_MAX || handle.startsWith('/')) {
    throw new OnlineOrderError('Надішліть свій нік у TikTok — так, як його видно в чаті ефіру, наприклад @olena.', 400, 'bad_handle');
  }
  if (!(await liveBotEnabled(storeId))) {
    throw new OnlineOrderError(BOT_OFF, 409, 'path_off');
  }
  const { rows } = await pool.query(
    `SELECT s.module_remotes ? 'tiktok-live' AS module,
            EXISTS (SELECT 1 FROM pos_live_broadcasts b WHERE b.store_id = s.id AND b.ended_at IS NULL) AS live
       FROM pos_stores s WHERE s.id = $1`,
    [storeId]
  );
  if (rows[0]?.module !== true || rows[0]?.live !== true) {
    throw new OnlineOrderError(
      'Ефір зараз не йде. Код пишуть у чаті ефіру — надішліть свій нік, коли ефір почнеться.',
      409,
      'not_live'
    );
  }
  const giveBack = takeSlots([
    { key: `s:${storeId}`, limit: VERIFY_PER_STORE, windowMs: STORE_WINDOW_MS, message: 'Зараз забагато запитів — спробуйте за кілька хвилин.' },
    {
      key: `t:${storeId}:${chatId}`,
      limit: BOT_CODES_PER_CHAT,
      windowMs: CHAT_WINDOW_MS,
      message: 'Ви вже кілька разів просили код за годину — спробуйте пізніше.',
    },
  ]);
  try {
    const started = await insertAttempt(storeId, handle, { chatId });
    return { code: started.code, handle, expires_minutes: VERIFY_TTL_MINUTES };
  } catch (error) {
    giveBack();
    throw error;
  }
}

export interface ChatBuyer {
  buyer_id: number;
  handle: string | null;
  url: string | null;
}

/** The buyer this chat is tied to in the store, with their cart link (null: the storefront is off). */
export async function chatBuyer(storeId: number, chatId: number): Promise<ChatBuyer | null> {
  const { rows } = await pool.query(
    `SELECT id, handle, nickname, link_token FROM pos_live_buyers
      WHERE store_id = $1 AND telegram_chat_id = $2::bigint`,
    [storeId, String(chatId)]
  );
  const row = rows[0];
  if (!row) return null;
  return {
    buyer_id: Number(row.id),
    handle: row.handle ?? row.nickname ?? null,
    url: await cartUrl(storeId, row.link_token),
  };
}

/** «/stop»: the chat stops hearing about the buyer. True when it was tied. */
export async function unlinkChat(storeId: number, chatId: number): Promise<boolean> {
  const result = await pool.query(
    `UPDATE pos_live_buyers SET telegram_chat_id = NULL, telegram_linked_at = NULL
      WHERE store_id = $1 AND telegram_chat_id = $2::bigint`,
    [storeId, String(chatId)]
  );
  await pool.query(
    `UPDATE pos_live_verifications SET state = 'expired'
      WHERE store_id = $1 AND telegram_chat_id = $2::bigint AND state = 'pending'`,
    [storeId, String(chatId)]
  );
  return (result.rowCount ?? 0) > 0;
}

async function cartUrl(storeId: number, rawToken: unknown): Promise<string | null> {
  if (typeof rawToken !== 'string' || !LINK_TOKEN_RE.test(rawToken)) return null;
  const base = await shopLinkBase(storeId);
  return base ? `${base}/l/${rawToken}` : null;
}

// ── words ───────────────────────────────────────────────────────────

export interface HoldLine {
  claim_id: number;
  name: string;
  label: string;
  quantity: number;
  price_cents: number;
  expires_at: Date | null;
  promoted: boolean;
  /** When it began to hold. */
  held_at?: Date | null;
  /** Put aside at the till (ЕФ10): its reminders are its own, not the broadcast's. */
  till?: boolean;
}

/** «• Сукня «Ромашка» · 98 · червона — 690 ₴», «× 2» for two. */
export function holdLineText(line: HoldLine): string {
  const what = line.label ? `${line.name} · ${line.label}` : line.name;
  const qty = line.quantity > 1 ? ` × ${line.quantity}` : '';
  return `• ${what}${qty} — ${formatUahGuestCompact(line.price_cents * line.quantity)}`;
}

/** When a hold runs out: «до 20:40»; «поки йде ефір» while its broadcast is live. */
function endWords(line: HoldLine, timezone: string, now: Date): string {
  return line.expires_at ? `до ${untilText(line.expires_at, timezone, now)}` : 'поки йде ефір';
}

/**
 * The holds as lines. When they all run out at one time, that time is the
 * heading's (`common`, «до 20:40»); otherwise every line says its own — a hold
 * is never filed under another's end, nor one that has none under a time.
 */
function holdBlock(lines: readonly HoldLine[], timezone: string, now: Date): { common: string | null; list: string } {
  const ends = lines.map((l) => endWords(l, timezone, now));
  const same = ends.every((e) => e === ends[0]);
  const shown = lines.slice(0, LINES_MAX).map((l, i) => (same ? holdLineText(l) : `${holdLineText(l)} (${ends[i]})`));
  if (lines.length > LINES_MAX) shown.push(`і ще ${lines.length - LINES_MAX}`);
  return { common: same && lines[0]?.expires_at ? ends[0]! : null, list: shown.join('\n') };
}

function totalText(lines: readonly HoldLine[]): string {
  return formatUahGuestCompact(lines.reduce((sum, l) => sum + l.price_cents * l.quantity, 0));
}

/** «20:40», or «10:00, 09.12» when it is not today on the store's clock. */
export function untilText(at: Date, timezone: string, now = new Date()): string {
  const day = new Intl.DateTimeFormat('uk-UA', { timeZone: timezone, day: '2-digit', month: '2-digit' });
  const time = new Intl.DateTimeFormat('uk-UA', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return day.format(at) === day.format(now) ? time.format(at) : `${time.format(at)}, ${day.format(at)}`;
}

/** The earliest end among the holds that have one. */
function earliestEnd(lines: readonly HoldLine[]): Date | null {
  const ends = lines.map((l) => l.expires_at).filter((d): d is Date => d !== null);
  return ends.length === 0 ? null : new Date(Math.min(...ends.map((d) => d.getTime())));
}

function cartLine(url: string | null, lead = 'Ваш кошик'): string {
  return url ? `${lead}: ${url}` : 'Оформити замовлення допоможе продавчиня.';
}

/** An order from the buyer's cart, for «прийнято» / «відправлено» (ЕФ9-Б, Е10). */
export interface OrderLine {
  number: string;
  total_cents: number;
  ttn: string | null;
  /** The buyer's own page of the order on the shop's website, when there is one. */
  url: string | null;
}

/** Nova Poshta's own tracking page for a waybill. */
export function trackingUrl(ttn: string): string {
  return `https://novaposhta.ua/tracking/?cargo_number=${encodeURIComponent(ttn)}`;
}

export interface NoticeWords {
  kind: BotNoticeKind;
  /** The order an `order_*` message is about; null once it is gone. */
  order?: OrderLine | null;
  handle: string | null;
  code?: string | null;
  url: string | null;
  /** Everything the buyer holds now. */
  holds: readonly HoldLine[];
  /**
   * The holds this message is about: the new ones (`held`), the ones about to
   * run out (`reminder`, by default every hold that has an end).
   */
  subject?: readonly HoldLine[];
  timezone: string;
  now?: Date;
}

/** The message, or null when there is nothing to say any more. */
export function noticeText(words: NoticeWords): string | null {
  const now = words.now ?? new Date();
  const nick = words.handle ? `@${words.handle.replace(/^@+/, '')}` : 'ви';
  const all = holdBlock(words.holds, words.timezone, now);
  const until = all.common ? ` ${all.common}` : '';
  switch (words.kind) {
    case 'linked': {
      const head = `Готово, ${nick}! Тепер я писатиму вам сюди про речі з ефіру.`;
      if (words.holds.length === 0) {
        return `${head}\n\nПоки що нічого не тримаємо — напишіть код речі в чаті ефіру.\n\n${cartLine(words.url)}`;
      }
      return `${head}\n\nТримаємо для вас${until}:\n${all.list}\nРазом: ${totalText(words.holds)}\n\n${cartLine(words.url)}`;
    }
    case 'mismatch':
      return `Код${words.code ? ` ${words.code}` : ''} написали в чаті ефіру з іншого акаунта, тож він більше не діє. Надішліть свій нік у TikTok ще раз — дам новий код.`;
    case 'held': {
      const subject = words.subject ?? [];
      if (subject.length === 0) return null;
      const freed = subject.every((l) => l.promoted);
      const subjectEnd = earliestEnd(subject);
      const head = freed
        ? subject.length === 1
          ? 'Річ звільнилась — тепер тримаємо її для вас:'
          : 'Речі звільнились — тепер тримаємо їх для вас:'
        : 'Тримаємо для вас:';
      const tail = subjectEnd
        ? cartLine(words.url, `Оформіть до ${untilText(subjectEnd, words.timezone, now)}`)
        : cartLine(words.url);
      return `${head}\n${holdBlock(subject, words.timezone, now).list}\n\n${tail}`;
    }
    case 'ended':
      if (words.holds.length === 0) return null;
      return `Ефір закінчився. Тримаємо для вас${until}:\n${all.list}\nРазом: ${totalText(words.holds)}\n\n${cartLine(words.url, 'Оформіть замовлення')}`;
    case 'order_accepted': {
      const o = words.order;
      if (!o) return null;
      const page = o.url ? `\n\nЗамовлення на сайті: ${o.url}` : '';
      return `Замовлення ${o.number} прийнято — ${formatUahGuestCompact(o.total_cents)}. Напишу сюди, коли відправимо.${page}`;
    }
    case 'order_shipped': {
      const o = words.order;
      if (!o?.ttn) return null;
      return `Замовлення ${o.number} відправили Новою Поштою, ТТН ${o.ttn}.\n\nВідстежити: ${trackingUrl(o.ttn)}`;
    }
    case 'reminder':
    case 'reminder_early':
    case 'till_reminder':
    case 'till_reminder_early': {
      // Only what is about to run out: a hold with a later end, or one whose
      // broadcast is still live, is not going back on sale at this time.
      const soon = (words.subject ?? words.holds).filter((l) => l.expires_at !== null);
      if (soon.length === 0) return null;
      const block = holdBlock(soon, words.timezone, now);
      const back = soon.length === 1 ? 'річ повернеться' : 'речі повернуться';
      const head = block.common
        ? `Нагадуємо: бронь діє ${block.common}, потім ${back} в продаж.`
        : `Нагадуємо: скоро закінчується бронь, потім ${back} в продаж:`;
      return `${head}\n${block.list}\n\n${cartLine(words.url, 'Оформіть замовлення')}`;
    }
  }
}

// ── the sweep ───────────────────────────────────────────────────────

interface Candidate {
  store_id: number;
  buyer_id: number | null;
  chat_id: string;
  kind: BotNoticeKind;
  ref: number;
}

function candidateOf(row: Record<string, unknown>, kind: BotNoticeKind): Candidate {
  return {
    store_id: Number(row.store_id),
    buyer_id: row.buyer_id == null ? null : Number(row.buyer_id),
    chat_id: String(row.chat_id),
    kind,
    ref: Number(row.ref),
  };
}

/**
 * The holds of an ended broadcast that run out more than `afterMin` and at
 * most `withinMin` minutes from now, per chat that was not reminded of this
 * kind for this broadcast yet; `heldForMin` — only holds that have stood that
 * long. `$1` is the store (or NULL for all).
 */
function remindQuery(kind: 'reminder' | 'reminder_early', afterMin: number, withinMin: number, heldForMin = 0): string {
  return `SELECT DISTINCT br.store_id, b.id AS buyer_id, b.telegram_chat_id AS chat_id, br.id AS ref
         FROM pos_live_broadcasts br
         JOIN pos_live_claims c ON c.broadcast_id = br.id AND c.status = 'held' AND NOT c.soft
              AND c.expires_at > NOW() + make_interval(mins => ${afterMin})
              AND c.expires_at <= NOW() + make_interval(mins => ${withinMin})
              AND COALESCE(c.held_at, c.created_at) <= NOW() - make_interval(mins => ${heldForMin})
         JOIN pos_live_buyers b ON b.id = c.buyer_id
        WHERE ($1::bigint IS NULL OR br.store_id = $1::bigint) AND br.ended_at IS NOT NULL
          AND br.ended_at < NOW() - make_interval(mins => ${REMIND_AFTER_END_MINUTES})
          AND b.telegram_chat_id IS NOT NULL AND b.blocked_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM pos_live_bot_notices n
                           WHERE n.store_id = br.store_id AND n.kind = '${kind}' AND n.ref = br.id
                             AND n.chat_id = b.telegram_chat_id)`;
}

/**
 * The same two reminders for what the shop put aside at the till (ЕФ10): no
 * broadcast to key them by, so a notice per claim — the claims of one cart run
 * out together and go as one message (`groupDeliveries`).
 */
function tillRemindQuery(
  kind: 'till_reminder' | 'till_reminder_early',
  afterMin: number,
  withinMin: number,
  heldForMin = 0
): string {
  return `SELECT c.store_id, b.id AS buyer_id, b.telegram_chat_id AS chat_id, c.id AS ref
         FROM pos_live_claims c
         JOIN pos_live_buyers b ON b.id = c.buyer_id
        WHERE ($1::bigint IS NULL OR c.store_id = $1::bigint) AND c.source = 'till' AND c.status = 'held' AND NOT c.soft
          AND c.expires_at > NOW() + make_interval(mins => ${afterMin})
          AND c.expires_at <= NOW() + make_interval(mins => ${withinMin})
          AND COALESCE(c.held_at, c.created_at) <= NOW() - make_interval(mins => ${heldForMin})
          AND b.telegram_chat_id IS NOT NULL AND b.blocked_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM pos_live_bot_notices n
                           WHERE n.store_id = c.store_id AND n.kind = '${kind}' AND n.ref = c.id
                             AND n.chat_id = b.telegram_chat_id)
        ORDER BY c.id`;
}

async function findCandidates(storeId: number | null): Promise<Candidate[]> {
  const params = [storeId];
  const scope = (col: string) => `($1::bigint IS NULL OR ${col} = $1::bigint)`;
  const [linked, mismatch, held, ended, remind, remindEarly, tillRemind, tillRemindEarly, accepted, shipped] = await Promise.all([
    pool.query(
      `SELECT v.store_id, v.buyer_id, v.telegram_chat_id AS chat_id, v.id AS ref
         FROM pos_live_verifications v
         JOIN pos_live_buyers b ON b.id = v.buyer_id AND b.telegram_chat_id = v.telegram_chat_id
        WHERE ${scope('v.store_id')} AND v.state = 'verified' AND v.telegram_chat_id IS NOT NULL
          AND v.verified_at > NOW() - INTERVAL '1 hour'
          AND NOT EXISTS (SELECT 1 FROM pos_live_bot_notices n
                           WHERE n.store_id = v.store_id AND n.kind = 'linked' AND n.ref = v.id)`,
      params
    ),
    pool.query(
      `SELECT v.store_id, NULL AS buyer_id, v.telegram_chat_id AS chat_id, v.id AS ref
         FROM pos_live_verifications v
        WHERE ${scope('v.store_id')} AND v.state = 'expired' AND v.telegram_chat_id IS NOT NULL
          AND v.mismatch_at > NOW() - INTERVAL '1 hour'
          AND NOT EXISTS (SELECT 1 FROM pos_live_bot_notices n
                           WHERE n.store_id = v.store_id AND n.kind = 'mismatch' AND n.ref = v.id)`,
      params
    ),
    pool.query(
      `SELECT c.store_id, b.id AS buyer_id, b.telegram_chat_id AS chat_id, c.id AS ref
         FROM pos_live_claims c
         JOIN pos_live_buyers b ON b.id = c.buyer_id
        WHERE ${scope('c.store_id')} AND c.status = 'held' AND NOT c.soft
          AND (c.expires_at IS NULL OR c.expires_at > NOW())
          AND b.telegram_chat_id IS NOT NULL AND b.blocked_at IS NULL
          AND c.held_at > NOW() - INTERVAL '1 day'
          -- After the link, and after the moment a SENT «Готово» read what held
          -- (its tried_at, stamped just before that read): those were in it.
          AND c.held_at > GREATEST(b.telegram_linked_at, COALESCE(
                (SELECT MAX(COALESCE(l.tried_at, l.created_at)) FROM pos_live_bot_notices l
                  WHERE l.store_id = c.store_id AND l.kind = 'linked' AND l.chat_id = b.telegram_chat_id
                    AND l.sent_at IS NOT NULL),
                b.telegram_linked_at))
          -- A «Готово» still to be tried lists them itself when it goes.
          AND NOT EXISTS (SELECT 1 FROM pos_live_bot_notices l
                           WHERE l.store_id = c.store_id AND l.kind = 'linked' AND l.chat_id = b.telegram_chat_id
                             AND l.sent_at IS NULL AND l.attempts < ${MAX_ATTEMPTS}
                             AND l.created_at > NOW() - INTERVAL '${RETRY_WITHIN_HOURS} hours')
          AND NOT EXISTS (SELECT 1 FROM pos_live_bot_notices n
                           WHERE n.store_id = c.store_id AND n.kind = 'held' AND n.ref = c.id
                             AND n.chat_id = b.telegram_chat_id)
        ORDER BY c.held_at, c.id`,
      params
    ),
    pool.query(
      `SELECT DISTINCT br.store_id, b.id AS buyer_id, b.telegram_chat_id AS chat_id, br.id AS ref
         FROM pos_live_broadcasts br
         JOIN pos_live_claims c ON c.broadcast_id = br.id AND c.status = 'held' AND NOT c.soft AND c.expires_at > NOW()
         JOIN pos_live_buyers b ON b.id = c.buyer_id
        WHERE ${scope('br.store_id')} AND br.ended_at IS NOT NULL
          AND br.ended_at > NOW() - make_interval(hours => ${ENDED_WITHIN_HOURS})
          AND b.telegram_chat_id IS NOT NULL AND b.blocked_at IS NULL
          -- Only to a chat that was tied while it ran: one tied later was told
          -- what it holds in «Готово».
          AND b.telegram_linked_at <= br.ended_at
          -- Only the store's latest broadcast: once another has started (a
          -- dropped stream restarted), «ефір закінчився» would be untrue, and
          -- that one's own summary lists every hold.
          AND NOT EXISTS (SELECT 1 FROM pos_live_broadcasts nb
                           WHERE nb.store_id = br.store_id
                             AND (nb.started_at, nb.id) > (br.started_at, br.id))
          AND NOT EXISTS (SELECT 1 FROM pos_live_bot_notices n
                           WHERE n.store_id = br.store_id AND n.kind = 'ended' AND n.ref = br.id
                             AND n.chat_id = b.telegram_chat_id)`,
      params
    ),
    pool.query(remindQuery('reminder', 0, REMIND_BEFORE_MINUTES), params),
    pool.query(remindQuery('reminder_early', REMIND_BEFORE_MINUTES, REMIND_EARLY_MINUTES, REMIND_EARLY_AFTER_MINUTES), params),
    pool.query(tillRemindQuery('till_reminder', 0, REMIND_BEFORE_MINUTES), params),
    pool.query(
      tillRemindQuery('till_reminder_early', REMIND_BEFORE_MINUTES, REMIND_EARLY_MINUTES, REMIND_EARLY_AFTER_MINUTES),
      params
    ),
    pool.query(orderQuery('order_accepted'), params),
    pool.query(orderQuery('order_shipped'), params),
  ]);
  return [
    ...linked.rows.map((r) => candidateOf(r, 'linked')),
    ...mismatch.rows.map((r) => candidateOf(r, 'mismatch')),
    ...held.rows.map((r) => candidateOf(r, 'held')),
    ...ended.rows.map((r) => candidateOf(r, 'ended')),
    ...remind.rows.map((r) => candidateOf(r, 'reminder')),
    ...remindEarly.rows.map((r) => candidateOf(r, 'reminder_early')),
    ...tillRemind.rows.map((r) => candidateOf(r, 'till_reminder')),
    ...tillRemindEarly.rows.map((r) => candidateOf(r, 'till_reminder_early')),
    ...accepted.rows.map((r) => candidateOf(r, 'order_accepted')),
    ...shipped.rows.map((r) => candidateOf(r, 'order_shipped')),
  ];
}

/** How recent a step of an order must be for the bot to say it. */
const ORDER_STEP_WITHIN_HOURS = 24;

/**
 * Orders from a buyer's cart (`live_buyer_id`) whose step the bot has not
 * said yet (ЕФ9-Б, Е10): «прийнято» once the shop confirmed it, «відправлено»
 * once it shipped with a waybill (the waybill may be typed after the step).
 * Only a step of the last day, so an old order never reaches a chat tied
 * since; an order that went past «confirmed» without it says only its waybill.
 */
function orderQuery(kind: 'order_accepted' | 'order_shipped'): string {
  const step =
    kind === 'order_accepted'
      ? `o.status IN ('confirmed', 'packed') AND e.kind = 'confirmed'`
      : `o.status IN ('shipped', 'done') AND o.ttn IS NOT NULL AND e.kind IN ('shipped', 'ttn', 'waybill')`;
  return `SELECT DISTINCT o.store_id, b.id AS buyer_id, b.telegram_chat_id AS chat_id, o.id AS ref
         FROM pos_online_orders o
         JOIN pos_online_order_events e ON e.order_id = o.id AND e.store_id = o.store_id
              AND e.created_at > NOW() - make_interval(hours => ${ORDER_STEP_WITHIN_HOURS})
         JOIN pos_live_buyers b ON b.id = o.live_buyer_id AND b.store_id = o.store_id
        WHERE ($1::bigint IS NULL OR o.store_id = $1::bigint) AND o.live_buyer_id IS NOT NULL
          AND ${step}
          AND b.telegram_chat_id IS NOT NULL AND b.blocked_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM pos_live_bot_notices n
                           WHERE n.store_id = o.store_id AND n.kind = '${kind}' AND n.ref = o.id
                             AND n.chat_id = b.telegram_chat_id)`;
}

const ORDER_KINDS: ReadonlySet<BotNoticeKind> = new Set(['order_accepted', 'order_shipped']);

/** The order a message is about, as it stands now; null when it is no longer at that step. */
async function orderOf(storeId: number, orderId: number, kind: BotNoticeKind, buyerId: number | null): Promise<OrderLine | null> {
  const { rows } = await pool.query(
    `SELECT o.number, o.total_cents, o.ttn, o.status, o.client_uuid, o.live_buyer_id
       FROM pos_online_orders o WHERE o.store_id = $1 AND o.id = $2`,
    [storeId, orderId]
  );
  const row = rows[0];
  if (!row || (buyerId !== null && Number(row.live_buyer_id) !== buyerId)) return null;
  const status = String(row.status);
  const ok =
    kind === 'order_accepted' ? status === 'confirmed' || status === 'packed' : (status === 'shipped' || status === 'done') && row.ttn;
  if (!ok) return null;
  const base = await shopLinkBase(storeId);
  return {
    number: orderNumberText(Number(row.number)),
    total_cents: Number(row.total_cents),
    ttn: row.ttn == null ? null : String(row.ttn),
    url: base && row.client_uuid ? `${base}/order/${String(row.client_uuid)}` : null,
  };
}

/** One message to send: the notice rows it answers for (several `held` go as one). */
interface Delivery {
  store_id: number;
  buyer_id: number | null;
  chat_id: string;
  kind: BotNoticeKind;
  refs: number[];
  noticeIds: number[];
}

/**
 * What the buyer holds, by the name the cart page the message links to shows:
 * the website's (migration 153) in a store that runs the online store, the
 * till's where there is no website to read another one on.
 */
async function holdsOf(storeId: number, buyerId: number): Promise<HoldLine[]> {
  const { rows } = await pool.query(
    `SELECT c.id, c.quantity, c.expires_at, c.promoted_at, c.held_at,
            CASE WHEN s.module_remotes ? 'online-store' THEN ${SHOP_NAME_SQL} ELSE p.name END AS product_name,
            -- ЕФ10, Е22: the price agreed with the buyer, as the cart the link opens.
            v.label, COALESCE(c.price_cents, v.price_cents) AS price_cents, c.source
       FROM pos_live_claims c
       JOIN pos_stores s ON s.id = c.store_id
       JOIN pos_variants v ON v.id = c.variant_id
       JOIN pos_products p ON p.id = v.product_id
      WHERE c.store_id = $1 AND c.buyer_id = $2 AND c.status = 'held' AND NOT c.soft
        AND (c.expires_at IS NULL OR c.expires_at > NOW())
      ORDER BY c.created_at, c.id
      LIMIT 100`,
    [storeId, buyerId]
  );
  return rows.map((r) => ({
    claim_id: Number(r.id),
    name: String(r.product_name),
    label: String(r.label ?? ''),
    quantity: Number(r.quantity),
    price_cents: Number(r.price_cents),
    expires_at: r.expires_at == null ? null : new Date(r.expires_at),
    promoted: r.promoted_at != null && r.held_at != null && new Date(r.promoted_at).getTime() === new Date(r.held_at).getTime(),
    held_at: r.held_at == null ? null : new Date(r.held_at),
    till: r.source === 'till',
  }));
}

/** Whether the store's night (П6) is on right now. */
async function storeAsleep(storeId: number, now: Date): Promise<boolean> {
  const settings = await readLiveSettings(pool, storeId);
  if (!settings.night_pause) return false;
  const minute = localMinuteOfDay(now, settings.timezone);
  return minute >= NIGHT_START_MIN || minute < NIGHT_END_MIN;
}

async function claimNotices(candidates: readonly Candidate[]): Promise<Map<string, number>> {
  const won = new Map<string, number>();
  for (const c of candidates) {
    const { rows } = await pool.query(
      `INSERT INTO pos_live_bot_notices (store_id, buyer_id, chat_id, kind, ref, attempts, tried_at)
       VALUES ($1, $2, $3::bigint, $4, $5, 1, NOW())
       ON CONFLICT (store_id, kind, ref, chat_id) DO NOTHING
       RETURNING id`,
      [c.store_id, c.buyer_id, c.chat_id, c.kind, c.ref]
    );
    if (rows[0]) won.set(keyOf(c), Number(rows[0].id));
  }
  return won;
}

function keyOf(c: Pick<Candidate, 'store_id' | 'kind' | 'ref' | 'chat_id'>): string {
  return `${c.store_id}:${c.kind}:${c.ref}:${c.chat_id}`;
}

/** Messages from notices: one per notice, several per-claim ones of a kind and chat as one. */
function groupDeliveries(single: readonly Delivery[]): Delivery[] {
  const out: Delivery[] = [];
  const held = new Map<string, Delivery>();
  for (const s of single) {
    if (!PER_CLAIM.has(s.kind)) {
      out.push(s);
      continue;
    }
    const key = `${s.kind}:${s.store_id}:${s.chat_id}:${s.buyer_id}`;
    const d = held.get(key);
    if (d) {
      d.refs.push(...s.refs);
      d.noticeIds.push(...s.noticeIds);
      continue;
    }
    const fresh: Delivery = { ...s, refs: [...s.refs], noticeIds: [...s.noticeIds] };
    held.set(key, fresh);
    out.push(fresh);
  }
  return out;
}

/** The won notices as messages. */
function deliveriesOf(candidates: readonly Candidate[], won: Map<string, number>): Delivery[] {
  const single: Delivery[] = [];
  for (const c of candidates) {
    const id = won.get(keyOf(c));
    if (id === undefined) continue;
    single.push({ store_id: c.store_id, buyer_id: c.buyer_id, chat_id: c.chat_id, kind: c.kind, refs: [c.ref], noticeIds: [id] });
  }
  return groupDeliveries(single);
}

/** Telegram said this chat is gone for us: it blocked the bot, or never was. */
function chatGone(error: unknown): boolean {
  const e = error as { code?: number; response?: { error_code?: number; description?: string } } | null;
  const code = e?.response?.error_code ?? e?.code;
  const text = String(e?.response?.description ?? (error instanceof Error ? error.message : '')).toLowerCase();
  return code === 403 || (code === 400 && text.includes('chat not found'));
}

async function deliver(d: Delivery, now: Date): Promise<'sent' | 'skipped' | 'failed'> {
  const settle = async (sent: boolean, error: string | null) => {
    await pool.query(
      `UPDATE pos_live_bot_notices
          SET sent_at = CASE WHEN $2 THEN NOW() ELSE sent_at END,
              last_error = $3,
              attempts = CASE WHEN $3 = 'skipped' OR $3 = 'chat_gone' THEN ${MAX_ATTEMPTS} ELSE attempts END
        WHERE id = ANY($1::bigint[])`,
      [d.noticeIds, sent, error]
    );
  };
  const token = await botTokenOf(d.store_id);
  if (!token) {
    await settle(false, 'skipped');
    return 'skipped';
  }
  let buyer: { handle: string | null; link_token: unknown; chat_id: string | null } | null = null;
  if (d.buyer_id !== null) {
    const { rows } = await pool.query(
      `SELECT handle, nickname, link_token, telegram_chat_id FROM pos_live_buyers WHERE id = $1 AND store_id = $2`,
      [d.buyer_id, d.store_id]
    );
    const row = rows[0];
    buyer = row
      ? { handle: row.handle ?? row.nickname ?? null, link_token: row.link_token, chat_id: row.telegram_chat_id == null ? null : String(row.telegram_chat_id) }
      : null;
    // The chat was untied meanwhile (/stop, another nick): nothing to say there.
    if (!buyer || buyer.chat_id !== d.chat_id) {
      await settle(false, 'skipped');
      return 'skipped';
    }
  }
  let code: string | null = null;
  let handle = buyer?.handle ?? null;
  if (d.kind === 'mismatch') {
    const { rows } = await pool.query(`SELECT code, handle FROM pos_live_verifications WHERE id = $1`, [d.refs[0]]);
    code = rows[0]?.code ?? null;
    handle = rows[0]?.handle ?? null;
  }
  const settings = await readLiveSettings(pool, d.store_id);
  if (d.kind === 'linked') {
    // «Готово» lists what holds as of this read; a claim held after it gets a
    // «Тримаємо» of its own (the `held` query compares with this stamp).
    await pool.query(`UPDATE pos_live_bot_notices SET tried_at = clock_timestamp() WHERE id = ANY($1::bigint[])`, [
      d.noticeIds,
    ]);
  }
  const orderKind = ORDER_KINDS.has(d.kind);
  const holds = d.buyer_id !== null && !orderKind ? await holdsOf(d.store_id, d.buyer_id) : [];
  const order = orderKind ? await orderOf(d.store_id, d.refs[0]!, d.kind, d.buyer_id) : undefined;
  const refs = new Set(d.refs);
  // The reminder's subject: what runs out within its window (a minute's slack
  // for the database's clock against ours).
  const soonBy = now.getTime() + ((EARLY.has(d.kind) ? REMIND_EARLY_MINUTES : REMIND_BEFORE_MINUTES) + 1) * 60_000;
  // An early one leaves out what was just given: its «Річ звільнилась» says so.
  const heldBy =
    EARLY.has(d.kind) ? now.getTime() - (REMIND_EARLY_AFTER_MINUTES - 1) * 60_000 : Number.POSITIVE_INFINITY;
  const subject =
    PER_CLAIM.has(d.kind)
      ? holds.filter((h) => refs.has(h.claim_id))
      : REMINDERS.has(d.kind)
        ? holds.filter((h) => !h.till && h.expires_at !== null && h.expires_at.getTime() <= soonBy && (h.held_at?.getTime() ?? 0) <= heldBy)
        : undefined;
  const text = noticeText({
    kind: d.kind,
    order,
    handle,
    code,
    url: buyer ? await cartUrl(d.store_id, buyer.link_token) : null,
    holds,
    subject,
    timezone: settings.timezone,
    now,
  });
  if (text === null) {
    await settle(false, 'skipped');
    return 'skipped';
  }
  try {
    await sender(token, d.chat_id, text);
    await settle(true, null);
    return 'sent';
  } catch (error) {
    if (chatGone(error)) {
      if (d.buyer_id !== null) {
        await pool.query(
          `UPDATE pos_live_buyers SET telegram_chat_id = NULL, telegram_linked_at = NULL
            WHERE id = $1 AND telegram_chat_id = $2::bigint`,
          [d.buyer_id, d.chat_id]
        );
      }
      await settle(false, 'chat_gone');
      logger.info('Live bot: a chat blocked the bot, untied', { storeId: d.store_id, buyerId: d.buyer_id });
      return 'failed';
    }
    const message = error instanceof Error ? error.message.slice(0, 300) : 'send failed';
    await settle(false, message);
    logger.warn('Live bot: could not send a message', { storeId: d.store_id, kind: d.kind, error: message });
    return 'failed';
  }
}

/** Notices that failed and may be tried again — a burst of `held` again as one message. */
async function retries(storeId: number | null): Promise<Delivery[]> {
  const { rows } = await pool.query(
    `UPDATE pos_live_bot_notices
        SET attempts = attempts + 1, tried_at = NOW()
      WHERE id IN (
        SELECT id FROM pos_live_bot_notices
         WHERE ($1::bigint IS NULL OR store_id = $1::bigint)
           AND sent_at IS NULL AND attempts < ${MAX_ATTEMPTS}
           AND tried_at < NOW() - INTERVAL '1 minute'
           AND created_at > NOW() - INTERVAL '${RETRY_WITHIN_HOURS} hours'
         ORDER BY id LIMIT 200
         FOR UPDATE SKIP LOCKED)
      RETURNING id, store_id, buyer_id, chat_id, kind, ref`,
    [storeId]
  );
  const single = rows
    .map((r) => ({
      store_id: Number(r.store_id),
      buyer_id: r.buyer_id == null ? null : Number(r.buyer_id),
      chat_id: String(r.chat_id),
      kind: r.kind as BotNoticeKind,
      refs: [Number(r.ref)],
      noticeIds: [Number(r.id)],
    }))
    .sort((a, b) => a.noticeIds[0]! - b.noticeIds[0]!);
  return groupDeliveries(single);
}

export interface BotSweepResult {
  sent: number;
  skipped: number;
  failed: number;
}

/**
 * Send what the bot owes: new messages found from the state of things, then
 * the failed ones again. `storeId` narrows it to one store (a kick).
 */
export async function sweepLiveBot(options: { storeId?: number; now?: Date } = {}): Promise<BotSweepResult> {
  const now = options.now ?? new Date();
  const storeId = options.storeId ?? null;
  const result: BotSweepResult = { sent: 0, skipped: 0, failed: 0 };
  // ЕФ8: a store that switched the bot off gets nothing written by it — and
  // what the bot would have said meanwhile is recorded as skipped, never sent
  // once it is back on: an hours-old «Тримаємо» or «Ефір закінчився» is no
  // longer true.
  const off = new Map<number, boolean>();
  const isOff = async (id: number) => {
    if (!off.has(id)) off.set(id, !(await liveBotEnabled(id)));
    return off.get(id) === true;
  };
  let candidates: Candidate[] = [];
  const silenced: Candidate[] = [];
  for (const c of await findCandidates(storeId)) {
    if (await isOff(c.store_id)) silenced.push(c);
    else candidates.push(c);
  }
  const silencedIds = [...(await claimNotices(silenced)).values()];
  // A reminder waits for the morning where the night does not count.
  const asleep = new Map<number, boolean>();
  const kept: Candidate[] = [];
  for (const c of candidates) {
    if (REMINDERS.has(c.kind)) {
      if (!asleep.has(c.store_id)) asleep.set(c.store_id, await storeAsleep(c.store_id, now));
      if (asleep.get(c.store_id)) continue;
    }
    kept.push(c);
  }
  // A chat greeted in this sweep has its holds in the greeting.
  const greeted = new Set(kept.filter((c) => c.kind === 'linked').map((c) => `${c.store_id}:${c.chat_id}`));
  candidates = kept.filter((c) => c.kind !== 'held' || !greeted.has(`${c.store_id}:${c.chat_id}`));
  const won = await claimNotices(candidates);
  const pending: Delivery[] = [];
  for (const d of await retries(storeId)) {
    if (await isOff(d.store_id)) silencedIds.push(...d.noticeIds);
    else pending.push(d);
  }
  if (silencedIds.length > 0) {
    await pool.query(
      `UPDATE pos_live_bot_notices SET attempts = ${MAX_ATTEMPTS}, last_error = 'bot_off' WHERE id = ANY($1::bigint[])`,
      [silencedIds]
    );
    result.skipped += silencedIds.length;
  }
  const deliveries = [...deliveriesOf(candidates, won), ...pending];
  for (const d of deliveries) {
    try {
      result[await deliver(d, now)] += 1;
    } catch (error) {
      result.failed += 1;
      logger.error('Live bot: a message failed', { storeId: d.store_id, kind: d.kind, error });
    }
  }
  return result;
}

// ── kicks ───────────────────────────────────────────────────────────

const kicks = new Map<number, ReturnType<typeof setTimeout>>();
const KICK_DELAY_MS = 2_000;
let listening = false;

/**
 * Sweep one store soon: after a code was read from the chat, after a claim
 * changed. Several kicks within two seconds are one sweep, so claims written
 * in a burst go as one message. Off under vitest — tests sweep themselves.
 */
export function kickLiveBot(storeId: number): void {
  if (process.env.VITEST) return;
  if (kicks.has(storeId)) return;
  kicks.set(
    storeId,
    setTimeout(() => {
      kicks.delete(storeId);
      sweepLiveBot({ storeId }).catch((error) => logger.error('Live bot sweep failed', { storeId, error }));
    }, KICK_DELAY_MS)
  );
}

/** Kick the store's sweep on every claim the desk announces (index.ts). */
export function startLiveBotKicks(): void {
  if (listening) return;
  listening = true;
  liveDeskEvents.on('change', (event: LiveDeskEvent) => {
    if (event.kind === 'claim' && event.claim.status === 'held') kickLiveBot(event.storeId);
    if (event.kind === 'broadcast' && event.broadcast.ended_at) kickLiveBot(event.storeId);
  });
}

/** The cron's: notices are history for a month. */
export async function pruneLiveBotNotices(): Promise<void> {
  await pool.query(`DELETE FROM pos_live_bot_notices WHERE created_at < NOW() - INTERVAL '30 days'`);
}
