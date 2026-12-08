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
import { liveStoreIdsOfUser } from '../pos/live-desk.service.js';
import { dropSessionBot, useSessionBot } from '../pos/live-bot.service.js';
import { replyTo, type AwaitingNick } from './live-bot.dialog.js';

/** How long «Стоп» waits for a launch that is still connecting… */
const STOP_WAIT_MS = 5_000;
/** …and how long it keeps trying in the background after that. */
const STOP_GIVE_UP_MS = 120_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class TelegramInstance {
  private bot: Telegraf;
  private userId: number;
  private token: string;
  private awaiting: AwaitingNick = new Set();
  private botInfo: { username?: string } | null = null;
  /** `launch`, which settles only when polling ends (or never starts). */
  private launching: Promise<void> | null = null;
  private launchDone = false;
  /** The store whose sweep sends with this bot while it runs (live-bot.service.ts). */
  private deskStoreId: number | null = null;

  constructor(userId: number, settings: UserSettings) {
    this.userId = userId;
    this.token = (settings.telegram_bot_token ?? '').trim();
    this.bot = new Telegraf(this.token);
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
          {
            storeId: this.storeId(),
            chatId: ctx.chat.id,
            text: ctx.message.text,
            // «/stop» reaches every store this bot writes for, desk or not.
            stores: () => liveStoreIdsOfUser(this.userId),
          },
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
      const me = await this.bot.telegram.getMe();
      this.botInfo = me;
      // Telegraf's own copy: without it `launch` asks Telegram again.
      this.bot.botInfo = me;
      // Not awaited: `launch` resolves only when polling stops. A launch that
      // fails later (another poller on this token — 409, a revoked token) is
      // said in the session's log, not only the server's.
      this.launching = this.bot
        .launch()
        .then(
          () => undefined,
          async (error: unknown) => {
            logger.error(`Telegram bot polling stopped for user ${this.userId}`, { error });
            await sessionManager.addLog(
              this.userId,
              'error',
              `Telegram bot stopped: ${error instanceof Error ? error.message : 'Unknown error'}`
            );
          }
        )
        .catch(() => undefined)
        .finally(() => {
          this.launchDone = true;
        });
      // While this session runs, the sweep writes to its chats with this bot.
      this.deskStoreId = this.storeId();
      if (this.deskStoreId !== null) useSessionBot(this.deskStoreId, this.token);
      logger.info(`✅ Telegram bot started for user ${this.userId}`);
      await sessionManager.addLog(this.userId, 'info', `Telegram bot started (@${this.botInfo?.username ?? '?'})`);
    } catch (error) {
      logger.error(`Failed to start Telegram bot for user ${this.userId}`, { error });
      throw error;
    }
  }

  async stop(): Promise<void> {
    if (this.deskStoreId !== null) dropSessionBot(this.deskStoreId, this.token);
    if (!this.launching) return; // never launched: nothing polls
    try {
      // `launch` starts polling only after `deleteWebhook` answers; a «Стоп» in
      // that window finds nothing to stop, and polling would then start and
      // outlive the session. So stop it as soon as it polls.
      if (!(await this.stopWhenPolling(STOP_WAIT_MS))) {
        logger.warn(`Telegram bot for user ${this.userId} is still connecting; stopping it when it does`);
        void this.stopWhenPolling(STOP_GIVE_UP_MS).then((stopped) => {
          if (!stopped) logger.error(`Telegram bot for user ${this.userId} could not be stopped`);
        });
      }
      logger.info(`✅ Telegram bot stopped for user ${this.userId}`);
      await sessionManager.addLog(this.userId, 'info', 'Telegram bot stopped');
    } catch (error) {
      logger.error(`Error stopping Telegram bot for user ${this.userId}`, { error });
    }
  }

  /** True once nothing polls: stopped here, or the launch ended by itself. */
  private async stopWhenPolling(ms: number): Promise<boolean> {
    const until = Date.now() + ms;
    for (;;) {
      if (this.launchDone) return true;
      try {
        this.bot.stop();
        return true;
      } catch {
        // «Bot is not running!»: still between getMe/deleteWebhook and polling.
      }
      if (Date.now() >= until) return false;
      await sleep(100);
    }
  }

  /** Settles when polling has ended (tests). */
  whenStopped(): Promise<void> {
    return this.launching ?? Promise.resolve();
  }
}
