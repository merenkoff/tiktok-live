// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/tiktok/tiktok.instance.ts

import { EventEmitter } from 'events';
import { parseOrder, validateOrder } from '../parser.js';
import { createReservation } from '../reservations.js';
import { logger } from '../logger.js';
import { endBroadcast, recordComment } from '../pos/live-desk.service.js';
import { goOffAir } from '../pos/live-air.js';
import { verifyCodeOf, verifyFromComment } from '../pos/live-verify.service.js';
import { kickLiveBot } from '../pos/live-bot.service.js';
import { sessionManager } from '../sessions/sessions.manager.js';
import type { UserSettings } from '../core/types.js';
import { TikTokLiveConnection, WebcastEvent } from 'tiktok-live-connector';

export class TikTokInstance extends EventEmitter {
  private connection: any = null;
  private userId: number;
  private sessionId: number;
  private settings: UserSettings;
  private isConnected = false;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 10;
  private reconnectDelay = 5000;
  private userComments: Map<string, number> = new Map();
  private commentRateLimit = 1000; // 1 second between same user
  /**
   * The store whose catalogue this broadcast sells from (track ЕФ, ЕФ2): set,
   * a comment becomes a claim on that store's desk instead of the old
   * free-text reservation.
   */
  private desk: { storeId: number; broadcastId: number } | null = null;

  constructor(userId: number, sessionId: number, settings: UserSettings) {
    super();
    this.userId = userId;
    this.sessionId = sessionId;
    this.settings = settings;
  }

  /** Send this broadcast's comments to a store's desk (or back to the old path). */
  setLiveDesk(desk: { storeId: number; broadcastId: number } | null): void {
    this.desk = desk;
  }

  /**
   * Connect to TikTok LIVE
   */
  async connect(): Promise<void> {
    try {
      logger.info(`🎬 Connecting to TikTok LIVE for user ${this.userId}... ${this.settings.tiktok_username!}...`);
      this.connection = new TikTokLiveConnection(this.settings.tiktok_username!, {
        // CRITICAL: Skip initial data to avoid 403 errors from TikTok
        processInitialData: false,
        enableExtendedGiftInfo: false,
      });

      // Chat events
      this.connection.on(WebcastEvent.CHAT, async (data: any) => {
        try {
          await this.handleComment(data);
        } catch (error) {
          logger.error(`Error handling comment for user ${this.userId}`, { error });
        }
      });

      /*
      
      // Member join event
      this.connection.on('member', async (data: any) => {
        try {
          await sessionManager.addLog(
            this.userId,
            'info',
            `New member joined: ${data.uniqueId}`,
            { memberName: data.uniqueId }
          );
        } catch (error) {
          logger.error('Error logging member join', { error });
        }
      });

      // Gift event
      this.connection.on('gift', async (data: any) => {
        try {
          await sessionManager.addLog(
            this.userId,
            'info',
            `Gift from ${data.uniqueId}: ${data.giftName}`,
            { from: data.uniqueId, gift: data.giftName }
          );
        } catch (error) {
          logger.error('Error logging gift', { error });
        }
      });
     
      */

      // TikTok says the broadcast is over: the site stops saying it is on, and
      // the desk's holds start their term.
      this.connection.on(WebcastEvent.STREAM_END, async () => {
        goOffAir(this.sessionId);
        if (!this.desk) return;
        try {
          await endBroadcast(this.desk.storeId, 'stream_end');
        } catch (error) {
          logger.error(`Live desk: could not end the broadcast for user ${this.userId}`, { error });
        }
      });

      // Disconnect event
      this.connection.on('disconnect', () => {
        logger.warn(`TikTok disconnected for user ${this.userId}`);
        this.isConnected = false;
        this.handleDisconnect();
      });

      // Error event
      this.connection.on('error', (error: any) => {
        logger.error(`TikTok error for user ${this.userId}`, { error });
        // Don't disconnect on error - try to continue
      });

      // Connect
      await this.connection.connect();
      this.isConnected = true;
      this.reconnectAttempts = 0;

      logger.info(`✅ Connected to TikTok LIVE for user ${this.userId}`);

      await sessionManager.addLog(
        this.userId,
        'info',
        `Connected to TikTok LIVE @${this.settings.tiktok_username}`
      );

      this.emit('connected');
    } catch (error) {
      logger.error(`Failed to connect to TikTok for user ${this.userId}`, { error });
      
      const errorMessage =
        error instanceof Error
          ? error.message
          : typeof error === 'object'
            ? JSON.stringify(error)
            : String(error);

      await sessionManager.addLog(
        this.userId,
        'error',
        `Failed to connect to TikTok LIVE: ${errorMessage}`
      );

      this.handleDisconnect();
    }
  }

  /**
   * Handle incoming comment
   */
  private async handleComment(data: any): Promise<void> {
    try {
      const uniqueId = data.user?.displayId || data.user?.nickname;
      const comment = data.content;
  
      logger.info(`🎬 Comment from ${uniqueId}: ${comment}`);
      // Who wrote it travels with the line, so the desk's «+» beside a comment
      // (ЕФ3) can name the buyer by the same permanent TikTok id a code would.
      const tiktokUserId = data.user?.userId ?? data.user?.id;
      await sessionManager.addLog(
        this.userId,
        'tiktok_comment',
        `🎬 Comment from ${uniqueId}: ${comment}`,
        {
          comment: typeof comment === 'string' ? comment : String(comment ?? ''),
          tiktok_user_id: tiktokUserId != null ? String(tiktokUserId) : null,
          handle: data.user?.displayId ?? data.user?.uniqueId ?? null,
          nickname: data.user?.nickname ?? null,
        }
      );

      if (!uniqueId || !comment) {
        return;
      }

      if (this.desk) {
        await this.claimFromComment(data, uniqueId, String(comment));
        return;
      }

      // Parse order from comment
      const parsed = parseOrder(comment);
      if (!parsed || !validateOrder(parsed)) {
        return;
      }

      // Rate limiting per user
      const now = Date.now();
      const lastCommentTime = this.userComments.get(uniqueId) || 0;
      if (now - lastCommentTime < this.commentRateLimit) {
        return;
      }
      this.userComments.set(uniqueId, now);

      logger.info(
        `📝 Order detected for user ${this.userId}: ${parsed.productCode} ${parsed.size}`,
        { tiktokUser: uniqueId }
      );

      try {
        // Hold the item. The hold time is this seller's own setting, snapshotted
        // with the rest of `settings` when the session started.
        const reservation = await createReservation({
          userId: this.userId,
          sessionId: this.sessionId,
          productCode: parsed.productCode,
          size: parsed.size,
          tiktokNickname: uniqueId,
          timeoutMinutes: this.settings.reservation_timeout_minutes,
        });

        if (reservation) {
          logger.info(`✅ Reservation created for user ${this.userId}`, {
            reservationId: reservation.id,
          });

          // Log to session
          await sessionManager.addLog(
            this.userId,
            'tiktok_comment',
            `Order: ${parsed.productCode} ${parsed.size} from @${uniqueId}`,
            {
              productCode: parsed.productCode,
              size: parsed.size,
              tiktokUser: uniqueId,
            }
          );

          this.emit('orderDetected', {
            userId: this.userId,
            order: parsed,
            nickname: uniqueId,
            reservation,
          });
        }
      } catch (error) {
        logger.error('Error creating reservation', { error, userId: this.userId });
        await sessionManager.addLog(
          this.userId,
          'error',
          `Failed to create reservation: ${error instanceof Error ? error.message : 'Unknown error'}`
        );
      }
    } catch (error) {
      logger.error('Error in handleComment', { error, userId: this.userId });
    }
  }

  /**
   * A comment on a store's desk: a claim when it names one of the store's
   * codes or looks like an order, nothing otherwise (live-desk.service.ts).
   */
  private async claimFromComment(data: any, uniqueId: string, comment: string): Promise<void> {
    if (!this.desk) return;
    const buyer = {
      tiktok_user_id: data.user?.userId != null || data.user?.id != null
        ? String(data.user?.userId ?? data.user?.id)
        : null,
      handle: data.user?.displayId ?? data.user?.uniqueId ?? null,
      nickname: data.user?.nickname ?? null,
    };
    // «Мої резерви» (ЕФ6): a comment that is only a four-digit code may tie a
    // browser to this buyer. Read before the per-user pause — a buyer who has
    // just written a claim must still be able to write the code — and, when it
    // was a code, it is not a claim.
    if (verifyCodeOf(comment)) {
      try {
        if (await verifyFromComment({ storeId: this.desk.storeId, buyer, comment })) {
          // ЕФ7: a chat tied by this code (or told it was another nick) hears soon.
          kickLiveBot(this.desk.storeId);
          return;
        }
      } catch (error) {
        logger.error('Live desk: could not check a «Мої резерви» code', { error, userId: this.userId });
      }
    }
    const userKey = String(data.user?.userId ?? data.user?.id ?? uniqueId);
    const now = Date.now();
    if (now - (this.userComments.get(userKey) || 0) < this.commentRateLimit) return;
    this.userComments.set(userKey, now);
    try {
      await recordComment({
        storeId: this.desk.storeId,
        broadcastId: this.desk.broadcastId,
        buyer,
        comment,
      });
    } catch (error) {
      logger.error('Live desk: could not record a claim', { error, userId: this.userId });
    }
  }

  /**
   * Handle disconnection with reconnect
   */
  private async handleDisconnect(): Promise<void> {
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      logger.error(`Max reconnection attempts for user ${this.userId} reached`);

      await sessionManager.addLog(
        this.userId,
        'error',
        `Max reconnection attempts (${this.maxReconnectAttempts}) reached`
      );

      this.emit('maxReconnectAttemptsReached');
      return;
    }

    this.reconnectAttempts++;
    const delay = this.reconnectDelay * Math.pow(2, this.reconnectAttempts - 1);
    const delaySeconds = Math.round(delay / 1000);

    logger.warn(
      `🔄 Reconnecting TikTok for user ${this.userId} in ${delaySeconds}s (attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts})`
    );

    await sessionManager.addLog(
      this.userId,
      'info',
      `Reconnecting in ${delaySeconds}s (attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts})`
    );

    setTimeout(() => {
      this.connect().catch((error) => {
        logger.error('Reconnect error', { error, userId: this.userId });
      });
    }, delay);
  }

  /**
   * Disconnect gracefully
   */
  async disconnect(): Promise<void> {
    if (this.connection) {
      try {
        await this.connection.disconnect();
        this.isConnected = false;

        logger.info(`✅ TikTok disconnected for user ${this.userId}`);

        await sessionManager.addLog(this.userId, 'info', 'Disconnected from TikTok LIVE');
      } catch (error) {
        logger.error(`Error disconnecting TikTok for user ${this.userId}`, { error });
      }
    }
  }

  /**
   * Get connection stats
   */
  getStats(): {
    connected: boolean;
    reconnectAttempts: number;
    username?: string;
  } {
    return {
      connected: this.isConnected,
      reconnectAttempts: this.reconnectAttempts,
      username: this.settings.tiktok_username,
    };
  }

  /**
   * Check if connected
   */
  isLive(): boolean {
    return this.isConnected;
  }
}
