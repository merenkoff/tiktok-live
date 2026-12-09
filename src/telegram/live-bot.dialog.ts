// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/telegram/live-bot.dialog.ts — what the broadcast's Telegram bot answers
// (track ЕФ, phase ЕФ7, TechDocs/POS_LIVE_DESK.md §17). Kept apart from
// Telegraf so it can be tested with plain strings.
//
// The bot no longer takes orders itself (П5): the old «ім'я → телефон →
// місто» flow is gone. It does one thing in a conversation — ties the chat to
// a TikTok buyer by the code the buyer writes in the broadcast's chat — and
// everything after that (the cart, «тримаємо», reminders) is sent by
// `sweepLiveBot` from the server's own state.
//
// Any text that is not a command is read as a TikTok nick while the chat is
// not tied; a tied chat answers with its cart and asks «/nick» first, so a
// «дякую» does not start a code under the nick «дякую».

import { BOT_OFF, chatBuyer, liveBotEnabled, startBotVerification, unlinkChat } from '../pos/live-bot.service.js';
import { OnlineOrderError } from '../pos/online-store/orders.service.js';

export interface DialogInput {
  /** The store whose broadcast this bot serves now; null when it runs without one. */
  storeId: number | null;
  chatId: number;
  text: string;
  /**
   * Every store this bot writes for (the LIVE account's): «/stop» unties the
   * chat in all of them — the sweep writes whether or not a desk is on now.
   */
  stores?: () => Promise<number[]>;
}

/** Chats that said «/nick» and whose next text is a nick (per bot, in memory). */
export type AwaitingNick = Set<number>;

const NO_DESK =
  'Привіт! Тут ми надсилаємо посилання на ваш кошик з ефіру. Зараз ефір іде без кошиків на сайті — із замовленням допоможе продавчиня.';

const ASK_NICK =
  'Привіт! Тут ми надсилаємо посилання на ваш кошик з ефіру.\n\nНадішліть свій нік у TikTok — так, як його видно в чаті ефіру (наприклад, @olena). Я дам код, який треба написати в чаті.';

const HELP =
  'Команди:\n/cart — посилання на кошик\n/nick — змінити нік у TikTok\n/stop — більше не писати мені сюди';

function command(text: string): string | null {
  const m = /^\/([a-z]+)(?:@\w+)?(?:\s|$)/i.exec(text.trim());
  return m ? m[1]!.toLowerCase() : null;
}

function tiedText(handle: string | null, url: string | null): string {
  const who = handle ? `@${handle.replace(/^@+/, '')}` : 'ваш акаунт TikTok';
  const cart = url ? `Ваш кошик: ${url}` : 'Оформити замовлення допоможе продавчиня.';
  return `Ви під'єднані як ${who}. Коли щось триматимемо для вас, я напишу сюди.\n\n${cart}\n\n${HELP}`;
}

function codeText(handle: string, code: string, minutes: number): string {
  return `Напишіть у чаті ефіру з акаунта @${handle} лише цей код:\n\n${code}\n\nКод діє ${minutes} хвилин. Щойно побачу його в чаті, надішлю сюди ваш кошик.`;
}

/** The bot's answer to one private message, or null for nothing to say. */
export async function replyTo(input: DialogInput, awaiting: AwaitingNick): Promise<string | null> {
  const text = input.text.trim();
  if (!text) return null;
  const cmd = command(text);
  // Before the desk check: a session without a desk still has a sweep that
  // writes to this chat from earlier broadcasts.
  if (cmd === 'stop') {
    awaiting.delete(input.chatId);
    const stores = new Set(input.stores ? await input.stores() : []);
    if (input.storeId !== null) stores.add(input.storeId);
    let was = false;
    for (const storeId of stores) {
      if (await unlinkChat(storeId, input.chatId)) was = true;
    }
    return was
      ? 'Готово, більше не писатиму сюди. Повернутися — /start.'
      : 'Я й так нічого вам не надсилаю. Щоб отримувати кошик сюди — /start.';
  }
  if (input.storeId === null) return NO_DESK;
  const storeId = input.storeId;
  if (!(await liveBotEnabled(storeId))) return BOT_OFF;
  if (cmd === 'nick') {
    awaiting.add(input.chatId);
    return 'Надішліть свій нік у TikTok — так, як його видно в чаті ефіру.';
  }
  const tied = await chatBuyer(storeId, input.chatId);
  if (cmd === 'start' || cmd === 'cart' || cmd === 'help') {
    if (tied) return tiedText(tied.handle, tied.url);
    if (cmd === 'help') return `${ASK_NICK}\n\n${HELP}`;
    return ASK_NICK;
  }
  if (cmd !== null) return tied ? tiedText(tied.handle, tied.url) : `${ASK_NICK}\n\n${HELP}`;
  if (tied && !awaiting.has(input.chatId)) return tiedText(tied.handle, tied.url);
  try {
    const started = await startBotVerification(storeId, input.chatId, text);
    awaiting.delete(input.chatId);
    return codeText(started.handle, started.code, started.expires_minutes);
  } catch (error) {
    if (error instanceof OnlineOrderError) return error.message;
    throw error;
  }
}
