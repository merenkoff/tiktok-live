// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/telegram/telegram.instance.ts — the shop's Telegram bot for one LIVE
// session (track ЕФ, phase ЕФ7, TechDocs/POS_LIVE_DESK.md §17).
//
// It runs while the broadcast runs (long polling, one bot per LIVE account)
// and only talks: a buyer sends their TikTok nick, gets a code for the
// broadcast's chat, and once that code is read the chat is tied to the buyer.
// What the bot then SENDS — the cart link, «тримаємо», «річ звільнилась», the
// reminder — goes out from `sweepLiveBot` through the Bot API with the same
// token, so it reaches buyers after the broadcast ends too.
//
// The old order flow (name → phone → Nova Poshta city → branch) is gone (П5):
// delivery and payment are the site's, on the buyer's cart page.

import { Telegraf } from 'telegraf';
import { logger } from '../logger.js';
import { sessionManager } from '../sessions/sessions.manager.js';
import type { UserSettings } from '../core/types.js';
import { replyTo, type AwaitingNick } from './live-bot.dialog.js';

export class TelegramInstance {
  private bot: Telegraf;
  private userId: number;
  private awaiting: AwaitingNick = new Set();
  private botInfo: { username?: string } | null = null;

  constructor(userId: number, settings: UserSettings) {
    this.userId = userId;
    this.bot = new Telegraf(settings.telegram_bot_token);
    this.setupHandlers();
  }

  /** The store whose broadcast this session sells from, if any (ЕФ2). */
  private storeId(): number | null {
    return sessionManager.getSession(this.userId)?.liveDesk?.storeId ?? null;
  }

  private setupHandlers(): void {
    this.bot.on('text', async (ctx) => {
      if (ctx.chat.type !== 'private') return;
      try {
        const answer = await replyTo(
          { storeId: this.storeId(), chatId: ctx.chat.id, text: ctx.message.text },
          this.awaiting
        );
        if (answer) await ctx.reply(answer, { link_preview_options: { is_disabled: true } });
      } catch (error) {
        logger.error('Live bot: could not answer a message', { error, userId: this.userId });
        await ctx.reply('Щось пішло не так — спробуйте ще раз за хвилину.').catch(() => undefined);
      }
    });

    this.bot.catch((error) => {
      logger.error(`Telegram bot error for user ${this.userId}`, { error });
    });
  }

  async start(): Promise<void> {
    try {
      this.botInfo = await this.bot.telegram.getMe();
      // Not awaited: `launch` resolves only when polling stops.
      this.bot.launch().catch((error) => {
        logger.error(`Telegram bot polling stopped for user ${this.userId}`, { error });
      });
      logger.info(`✅ Telegram bot started for user ${this.userId}`);
      await sessionManager.addLog(this.userId, 'info', `Telegram bot started (@${this.botInfo?.username ?? '?'})`);
    } catch (error) {
      logger.error(`Failed to start Telegram bot for user ${this.userId}`, { error });
      throw error;
    }
  }

  async stop(): Promise<void> {
    try {
      this.bot.stop();
      logger.info(`✅ Telegram bot stopped for user ${this.userId}`);
      await sessionManager.addLog(this.userId, 'info', 'Telegram bot stopped');
    } catch (error) {
      logger.error(`Error stopping Telegram bot for user ${this.userId}`, { error });
    }
  }
}
