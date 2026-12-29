// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/telegram/telegram.instance.ts — the shop's Telegram bot (track ЕФ,
// phases ЕФ7 and ЕФ9-Б, TechDocs/POS_LIVE_DESK.md §17, §20).
//
// One instance per bot TOKEN, run by the always-online manager
// (src/telegram/live-bots.ts) — no longer by a LIVE session, so the bot
// answers between broadcasts too (Е9). It only talks: a buyer sends their
// TikTok nick, gets a code for the broadcast's chat, and once that code is
// read the chat is tied to the buyer. What the bot then SENDS — the cart link,
// «тримаємо», «річ звільнилась», reminders, the order's steps — goes out from
// `sweepLiveBot` through the Bot API with the same token.
//
// The old order flow (name → phone → Nova Poshta city → branch) is gone (П5):
// delivery and payment are the site's, on the buyer's cart page.

import { Telegraf } from 'telegraf';
import { logger } from '../logger.js';
import { replyTo, type AwaitingNick } from './live-bot.dialog.js';

/** How long a stop waits for a launch that is still connecting… */
const STOP_WAIT_MS = 5_000;
/** …and how long it keeps trying in the background after that. */
const STOP_GIVE_UP_MS = 120_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Which stores a bot serves, asked on every message (a store may join or leave). */
export interface BotStores {
  /** The store a conversation is about: the one broadcasting now, else the first. */
  current(): Promise<number | null>;
  /** Every store this bot writes for — «/stop» unties the chat in all of them. */
  all(): Promise<number[]>;
}

export class TelegramInstance {
  private bot: Telegraf;
  private awaiting: AwaitingNick = new Set();
  private botInfo: { username?: string } | null = null;
  /** `launch`, which settles only when polling ends (or never starts). */
  private launching: Promise<void> | null = null;
  private launchDone = false;
  /** Called once polling stopped by itself (a 409, a revoked token). */
  onStopped: ((error: unknown) => void) | null = null;

  constructor(
    readonly token: string,
    private readonly stores: BotStores
  ) {
    this.bot = new Telegraf(token.trim());
    this.setupHandlers();
  }

  get username(): string | null {
    return this.botInfo?.username ?? null;
  }

  private setupHandlers(): void {
    this.bot.on('text', async (ctx) => {
      if (ctx.chat.type !== 'private') return;
      try {
        const answer = await replyTo(
          {
            storeId: await this.stores.current(),
            chatId: ctx.chat.id,
            text: ctx.message.text,
            stores: () => this.stores.all(),
          },
          this.awaiting
        );
        if (answer) await ctx.reply(answer, { link_preview_options: { is_disabled: true } });
      } catch (error) {
        logger.error('Live bot: could not answer a message', { error, bot: this.username });
        await ctx.reply('Щось пішло не так — спробуйте ще раз за хвилину.').catch(() => undefined);
      }
    });

    this.bot.catch((error) => {
      logger.error('Live bot: Telegram error', { error, bot: this.username });
    });
  }

  /** Ask Telegram who the bot is and start polling; throws when the token is refused. */
  async start(): Promise<void> {
    const me = await this.bot.telegram.getMe();
    this.botInfo = me;
    // Telegraf's own copy: without it `launch` asks Telegram again.
    this.bot.botInfo = me;
    // Not awaited: `launch` resolves only when polling stops.
    this.launching = this.bot
      .launch()
      .then(
        () => undefined,
        (error: unknown) => {
          logger.error('Live bot: polling stopped', { bot: this.username, error });
          this.onStopped?.(error);
        }
      )
      .catch(() => undefined)
      .finally(() => {
        this.launchDone = true;
      });
    logger.info(`✅ Live bot @${me.username ?? '?'} is polling`);
  }

  async stop(): Promise<void> {
    if (!this.launching) return; // never launched: nothing polls
    try {
      // `launch` starts polling only after `deleteWebhook` answers; a «Стоп» in
      // that window finds nothing to stop, and polling would then start and
      // outlive the session. So stop it as soon as it polls.
      if (!(await this.stopWhenPolling(STOP_WAIT_MS))) {
        logger.warn(`Live bot @${this.username ?? '?'} is still connecting; stopping it when it does`);
        void this.stopWhenPolling(STOP_GIVE_UP_MS).then((stopped) => {
          if (!stopped) logger.error(`Live bot @${this.username ?? '?'} could not be stopped`);
        });
      }
      logger.info(`Live bot @${this.username ?? '?'} stopped`);
    } catch (error) {
      logger.error('Live bot: error while stopping', { error, bot: this.username });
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
