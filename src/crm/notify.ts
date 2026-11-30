// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/crm/notify.ts — the operator's Telegram (TechDocs/CRM_LEADS.md, L4;
// TechDocs/POS_SUPER_ADMIN_V2.md, СА7; the owner's decision Д6).
//
// A lead that sits unanswered for a day is a lead somebody else called first.
// So a new form, a door closed on wrong passwords and a shop that stopped
// selling reach the operator's phone — as a message from a bot the operator
// made, to a chat the operator named:
//
//   OPS_TELEGRAM_BOT_TOKEN   the bot's token (infrastructure, like every key here)
//   OPS_TELEGRAM_CHAT_ID     the chat or channel it writes to
//   OPS_TELEGRAM_LEAD_PHONE  `1` to put the lead's phone in the message
//   OPS_SUPER_URL            where `/super` lives, for the links (default below)
//
// Unset — nothing is sent and nothing fails: the page says «не налаштовано».
//
// What leaves the server. Telegram is somebody else's service, so a message
// carries what the operator needs to decide to open the CRM — who, what they
// want, where they came from — and a link to the card. The PHONE stays here
// unless `OPS_TELEGRAM_LEAD_PHONE=1` says otherwise: it is the one personal
// datum a lead gave us, and the server's own log does not print it either.
//
// A message is never worth a lead: sending is fire-and-forget with a short
// timeout, its failure is a warning in the log, and under vitest nothing
// touches the network unless a test gives it a sender.

import { logger } from '../logger.js';
import type { LeadCard } from './leads.service.js';

const DEFAULT_SUPER_URL = 'https://pos.the-live.shop/super';
const SEND_TIMEOUT_MS = 5000;
/** Telegram's own ceiling for a message is 4096 characters. */
const MESSAGE_MAX = 3500;

export interface OpsSendResult {
  ok: boolean;
  /** Why not, in the operator's words. */
  error?: string;
}

type Sender = (text: string) => Promise<OpsSendResult>;

let testSender: Sender | null = null;

/** Tests: catch what would be sent (and say it is configured), or `null` for the real thing. */
export function setOpsSenderForTests(sender: Sender | null): void {
  testSender = sender;
}

function config(): { token: string; chat: string } | null {
  const token = process.env.OPS_TELEGRAM_BOT_TOKEN?.trim();
  const chat = process.env.OPS_TELEGRAM_CHAT_ID?.trim();
  return token && chat ? { token, chat } : null;
}

export function opsTelegramConfigured(): boolean {
  return testSender !== null || config() !== null;
}

export function leadPhoneInMessages(): boolean {
  return process.env.OPS_TELEGRAM_LEAD_PHONE === '1';
}

export function superUrl(path = ''): string {
  const base = (process.env.OPS_SUPER_URL?.trim() || DEFAULT_SUPER_URL).replace(/\/+$/, '');
  return `${base}${path}`;
}

/** Send one plain-text message to the operator's chat. Never throws. */
export async function sendOps(text: string): Promise<OpsSendResult> {
  const body = text.length > MESSAGE_MAX ? `${text.slice(0, MESSAGE_MAX)}…` : text;
  if (testSender) return testSender(body);
  const cfg = config();
  if (!cfg) return { ok: false, error: 'Telegram не налаштовано: задайте OPS_TELEGRAM_BOT_TOKEN і OPS_TELEGRAM_CHAT_ID на сервері.' };
  // The suite never talks to Telegram, whatever the developer's own `.env` holds.
  if (process.env.VITEST) return { ok: false, error: 'under test' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    const res = await fetch(`https://api.telegram.org/bot${cfg.token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // Plain text on purpose: a name typed into a form is not markup.
      body: JSON.stringify({ chat_id: cfg.chat, text: body, disable_web_page_preview: true }),
      signal: controller.signal,
    });
    if (res.ok) return { ok: true };
    const answer = (await res.json().catch(() => null)) as { description?: unknown } | null;
    const why = typeof answer?.description === 'string' ? answer.description : `HTTP ${res.status}`;
    // Never the URL: it carries the token.
    logger.warn('ops telegram: message refused', { status: res.status, why });
    return { ok: false, error: `Telegram відмовив: ${why}` };
  } catch (error) {
    const why = error instanceof Error && error.name === 'AbortError' ? 'немає відповіді за 5 с' : 'немає зв’язку з Telegram';
    logger.warn('ops telegram: message not sent', { why });
    return { ok: false, error: `Не надіслано: ${why}` };
  } finally {
    clearTimeout(timer);
  }
}

const INTEREST_WORD: Record<string, string> = {
  pos: 'каса',
  odyah: 'одяг',
  kvity: 'квіти',
  kafe: 'кафе',
  restoran: 'ресторан',
  produkty: 'продукти',
  live: 'TikTok LIVE',
  other: 'інше',
};

const INTENT_WORD: Record<string, string> = {
  demo: 'хоче демо',
  waitlist: 'у список очікування',
  question: 'питання',
  callback: 'просить передзвонити',
  'live-trial': 'хоче спробувати LIVE',
};

/** The message about a form — pure, so its words are tested without a network. */
export function leadMessage(lead: LeadCard, opts: { withPhone: boolean; url: string }): string {
  const touch = lead.history[0];
  const repeat = lead.history.length > 1;
  const interest = lead.interest ? (INTEREST_WORD[lead.interest] ?? lead.interest) : null;
  const lines = [`${repeat ? 'Повторна заявка' : 'Нова заявка'}${interest ? ` · ${interest}` : ''}`];
  const who = [lead.name ?? 'Без імені', touch?.intent ? (INTENT_WORD[touch.intent] ?? touch.intent) : null].filter(Boolean);
  lines.push(who.join(' · '));
  if (opts.withPhone) lines.push(lead.phone);
  if (touch) {
    lines.push(`Звідки: ${touch.source}`);
    if (touch.first_source !== touch.source) lines.push(`Уперше прийшов: ${touch.first_source}`);
    if (touch.signals.length > 0) lines.push(`Сигнали: ${touch.signals.join(', ')}`);
    if (touch.page_path) lines.push(`Сторінка: ${touch.page_path}`);
  }
  if (repeat) lines.push(`Заявок від цієї людини: ${lead.history.length}`);
  lines.push(opts.url);
  return lines.join('\n');
}

/** Tell the operator about a form that has just been saved. Fire-and-forget: never throws, never waits on a lead. */
export async function notifyNewLead(load: () => Promise<LeadCard | null>): Promise<void> {
  if (!opsTelegramConfigured()) return;
  try {
    const lead = await load();
    if (!lead) return;
    await sendOps(leadMessage(lead, { withPhone: leadPhoneInMessages(), url: superUrl(`/leads?lead=${lead.id}`) }));
  } catch (error) {
    logger.warn('ops telegram: lead not announced', { error: error instanceof Error ? error.message : 'error' });
  }
}

/** At most one «the door closed» message this often; the doors closed in between ride on the next one. */
export const DOOR_ALERT_EVERY_MS = 15 * 60 * 1000;
let doorAlert = { lastAt: Number.NEGATIVE_INFINITY, held: 0 };

/** Tests: forget when the last «door closed» message went out. */
export function resetDoorAlertsForTests(): void {
  doorAlert = { lastAt: Number.NEGATIVE_INFINITY, held: 0 };
}

/**
 * Tell the operator that wrong passwords closed the super admin's door for an
 * address (`super-login.ts`). Anyone without a token can cause this, from as
 * many addresses as they have, so — like the journal's ceiling for the same
 * misses — it is held to one message per `DOOR_ALERT_EVERY_MS`, the doors
 * closed in between counted into the next: a flood costs a few messages an
 * hour and cannot crowd the leads out of the chat or spend the bot's rate
 * limit on Telegram's side. In memory, which is right for the one replica the
 * API runs (TechDocs/POS_SINGLE_INSTANCE.md). Returns whether a message went.
 */
export function notifyDoorClosed(ip: string, now = Date.now()): boolean {
  if (!opsTelegramConfigured()) return false;
  if (now - doorAlert.lastAt < DOOR_ALERT_EVERY_MS) {
    doorAlert.held += 1;
    return false;
  }
  const held = doorAlert.held;
  doorAlert = { lastAt: now, held: 0 };
  const lines = [`Супер-адмін: вхід з адреси ${ip || 'невідомої'} закрито після невірних паролів.`];
  if (held > 0) lines.push(`Ще закрито без окремого повідомлення (від попереднього): ${held}. Усе — в журналі.`);
  lines.push(superUrl('/audit?group=login'));
  void sendOps(lines.join('\n'));
  return true;
}

/** The morning list of shops that sold nearly every day and have gone quiet. Pure. */
export function silentStoresMessage(stores: Array<{ name: string; text: string }>, url: string): string | null {
  if (stores.length === 0) return null;
  const lines = [`Замовкли магазини: ${stores.length}`];
  for (const store of stores.slice(0, 20)) lines.push(`• ${store.name} — ${store.text}`);
  if (stores.length > 20) lines.push(`…і ще ${stores.length - 20}`);
  lines.push(url);
  return lines.join('\n');
}
