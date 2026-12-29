// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/index.ts

import 'dotenv/config';
import cron from 'node-cron';
import { logger } from './logger.js';
import { initializeDatabase } from './db.js';
import { createServer, startServer } from './api.js';
import { setupWebSocket } from './api/websocket.js';
import { registerUserRoutes } from './users/users.controller.js';
import { registerSettingsRoutes } from './users/settings.controller.js';
import { registerSessionRoutes } from './sessions/sessions.controller.js';
import { registerPosPlugin } from './pos/pos.plugin.js';
import { reconcileQrPayments } from './pos/qr.service.js';
import { runGtinEventsRetention } from './pos/gtin/events-retention.js';
import { endExpiredMarkdowns } from './pos/markdowns.service.js';
import { wipeGuestFeedbackPhones } from './pos/guest-feedback.service.js';
import { wipeGuestPhones } from './pos/guest-phones.service.js';
import { closeDueShifts } from './pos/fiscal/shifts.service.js';
import { retryPendingFiscalDocs } from './pos/fiscal/fiscal.service.js';
import { refillAllStores } from './pos/fiscal/offline/pool.js';
import { runBootHeartbeat, runLicenseHeartbeat } from './pos/license/service.js';
import { sendSilentStoresDigest } from './pos/super-digest.js';
import { pruneDevices } from './pos/devices.service.js';
import { refreshModuleToken, refreshModuleTokenOnBoot } from './pos/license/moduleToken.js';
import { expireParkedCarts } from './pos/parked-carts.service.js';
import { expireOnlineOrders } from './pos/online-store/orders.service.js';
import { fiscalizeOnlineSale, fiscalizePaidSales, reconcilePayments } from './pos/acquiring/payments.service.js';
import { expireLiveClaims } from './pos/live-desk.service.js';
import { pruneLiveVerifications } from './pos/live-verify.service.js';
import { pruneLiveBotNotices, startLiveBotKicks, sweepLiveBot } from './pos/live-bot.service.js';
import { startLiveBots, stopLiveBots } from './telegram/live-bots.js';
import { autoCancelEmptyBills } from './pos/bills.service.js';
import { cleanupExpiredReservations } from './reservations.js';
import { runPeopleExport } from './pos/people-share/export.js';
import { sessionManager } from './sessions/sessions.manager.js';

/**
 * Graceful shutdown
 */
process.on('SIGINT', async () => {
  logger.info('🛑 Shutting down gracefully...');

  try {
    // Stop all active sessions
    const stats = sessionManager.getStats();
    logger.info(`Stopping ${stats.activeSessionsCount} active sessions...`);

    for (const userId of stats.userIds) {
      try {
        await sessionManager.stopSession(userId);
        logger.info(`✅ Session stopped for user ${userId}`);
      } catch (error) {
        logger.error(`Error stopping session for user ${userId}`, { error });
      }
    }

    logger.info('✅ All sessions stopped');
    await stopLiveBots().catch((error) => logger.error('Error stopping the shops\' bots', { error }));
    process.exit(0);
  } catch (error) {
    logger.error('Error during shutdown', { error });
    process.exit(1);
  }
});

process.on('SIGTERM', () => {
  logger.info('🛑 SIGTERM received');
  process.emit('SIGINT' as any);
});

/**
 * Unhandled rejection handler
 */
process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled rejection at:', { promise, reason });
});

/**
 * Main application
 */
async function main(): Promise<void> {
  try {
    logger.info('');
    logger.info('╔════════════════════════════════════════════════════════╗');
    logger.info('║   🚀 TikTok LIVE Automation Platform - Starting...     ║');
    logger.info('╚════════════════════════════════════════════════════════╝');
    logger.info('');

    // 1. Initialize database
    logger.info('📊 Step 1: Initializing database...');
    await initializeDatabase();
    logger.info('✅ Database initialized');

    // 2. Create Fastify server
    logger.info('🔧 Step 2: Creating API server...');
    const fastify = await createServer();
    logger.info('✅ API server created');

    // 3. Setup WebSocket
    logger.info('🔌 Step 3: Setting up WebSocket...');
    await setupWebSocket(fastify);
    logger.info('✅ WebSocket configured');

    // 4. Register API routes
    logger.info('📍 Step 4: Registering API routes...');
    await registerUserRoutes(fastify);
    await registerSettingsRoutes(fastify);
    await registerSessionRoutes(fastify);
    await registerPosPlugin(fastify);
    logger.info('✅ All routes registered');

    // 5. Setup cron jobs
    logger.info('⏰ Step 5: Setting up cron jobs...');

    // Cleanup expired reservations every minute
    cron.schedule('* * * * *', async () => {
      try {
        const cleaned = await cleanupExpiredReservations();
        if (cleaned > 0) {
          logger.info(`🧹 Cleaned up ${cleaned} expired reservations`);
        }
      } catch (error) {
        logger.error('Reservation cleanup error', { error });
      }
    });

    // Guests of the stores that share them, to the transport project's people
    // base (TechDocs/POS_PEOPLE_SHARE.md). Does nothing without
    // PEOPLE_INGEST_URL and PEOPLE_INGEST_SECRET.
    cron.schedule('* * * * *', async () => {
      try {
        const done = await runPeopleExport();
        if (done && done.sent > 0) logger.info(`👥 Sent ${done.sent} guest events to the people base`);
      } catch (error) {
        logger.error('People export cron error', { error });
      }
    });

    // Move lapsed parked carts out of `open` every five minutes.
    //
    // Housekeeping, not correctness: the till's list and the reserve view both
    // read `expires_at > NOW()`, so a lapsed cart has already stopped holding
    // its stems whether or not this has run (TechDocs/POS_FLORIST_BENCH.md §9).
    cron.schedule('*/5 * * * *', async () => {
      try {
        const expired = await expireParkedCarts();
        if (expired > 0) logger.info(`🧹 Expired ${expired} parked carts`);
      } catch (error) {
        logger.error('Parked cart expiry cron error', { error });
      }
    });

    // Website orders left unpaid past their hold become `expired` (ІМ2).
    // Housekeeping again: the reserve view reads `reserved_until`, so the
    // goods went back on sale the minute the hold lapsed.
    cron.schedule('*/5 * * * *', async () => {
      try {
        const expired = await expireOnlineOrders();
        if (expired > 0) logger.info(`🧹 Expired ${expired} online order(s)`);
      } catch (error) {
        logger.error('Online order expiry cron error', { error });
      }
    });

    // The broadcast desk (track ЕФ, ЕФ2): end broadcasts nobody ended within
    // 12 hours, close lapsed claims and hand their goods to the queue.
    cron.schedule('*/5 * * * *', async () => {
      try {
        const done = await expireLiveClaims();
        if (done.ended + done.expired + done.promoted > 0) logger.info('🧹 Live desk', done);
        // ЕФ6: «Мої резерви» codes past their quarter of an hour, and a week later gone.
        await pruneLiveVerifications();
        // ЕФ7: the bot's sent messages, a month later gone.
        await pruneLiveBotNotices();
      } catch (error) {
        logger.error('Live desk expiry cron error', { error });
      }
    });

    // ЕФ7: the broadcast's Telegram bot writes to the buyers tied to it — the
    // cart, «тримаємо», «річ звільнилась», the end of the broadcast, the
    // reminder. A claim or a code read from the chat kicks one store sooner.
    startLiveBotKicks();
    // ЕФ9-Б: the bot answers between broadcasts too — one per shop's token.
    startLiveBots();
    cron.schedule('* * * * *', async () => {
      try {
        const done = await sweepLiveBot();
        if (done.sent + done.failed > 0) logger.info('🤖 Live bot', done);
      } catch (error) {
        logger.error('Live bot cron error', { error });
      }
    });

    // Free tables whose bill holds nothing and has sat untouched for hours —
    // opened by mistake, or every round taken back (TechDocs/POS_TABLES.md
    // §4.1). Without it such a bill keeps the table «occupied» for days.
    cron.schedule('*/10 * * * *', async () => {
      try {
        const closed = await autoCancelEmptyBills();
        if (closed > 0) logger.info(`🧹 Closed ${closed} empty table bill(s)`);
      } catch (error) {
        logger.error('Empty bill cleanup cron error', { error });
      }
    });

    // Check and log active sessions every 5 minutes
    cron.schedule('*/5 * * * *', async () => {
      try {
        const stats = sessionManager.getStats();
        if (stats.activeSessionsCount > 0) {
          logger.info(`📊 Active sessions: ${stats.activeSessionsCount}`, {
            userIds: stats.userIds,
          });
        }
      } catch (error) {
        logger.error('Session stats error', { error });
      }
    });

    // Cleanup old sessions every day at midnight
    cron.schedule('0 0 * * *', async () => {
      try {
        logger.info('🧹 Running daily cleanup...');
        // Could implement cleanup of old sessions here
        logger.info('✅ Daily cleanup completed');
      } catch (error) {
        logger.error('Daily cleanup error', { error });
      }
    });

    // A guest's call-back phone from the QR menu is kept 90 days, then
    // cleared; the feedback itself stays (guest-feedback.service.ts).
    cron.schedule('45 3 * * *', async () => {
      try {
        const wiped = await wipeGuestFeedbackPhones();
        if (wiped > 0) logger.info('Guest feedback phones wiped', { wiped });
      } catch (error) {
        logger.error('Guest feedback phone wipe error', { error });
      }
    });

    // A phone a guest left for the waiter (QR menu Q11) is for that visit
    // only: the offers go after two days (guest-phones.service.ts).
    cron.schedule('50 3 * * *', async () => {
      try {
        const wiped = await wipeGuestPhones();
        if (wiped > 0) logger.info('Guest phone offers wiped', { wiped });
      } catch (error) {
        logger.error('Guest phone offer wipe error', { error });
      }
    });

    // Reconcile QR payments against the provider's transaction feed daily
    cron.schedule('15 3 * * *', async () => {
      try {
        await reconcileQrPayments();
      } catch (error) {
        logger.error('QR reconcile cron error', { error });
      }
    });

    // End mass markdowns whose date has passed (clothing D2). Hourly, because
    // the date is a store-local calendar day and stores sit in different
    // zones; ending restores the prices the campaign recorded, so a run that
    // finds nothing is free.
    cron.schedule('7 * * * *', async () => {
      try {
        const ended = await endExpiredMarkdowns();
        if (ended > 0) logger.info(`Ended ${ended} expired markdown(s)`);
      } catch (error) {
        logger.error('Markdown expiry cron error', { error });
      }
    });

    // Trim GTIN lookup history — a row per source per scan, read only for the
    // last 24 hours. Owner corrections and evictions are kept.
    cron.schedule('30 3 * * *', async () => {
      try {
        await runGtinEventsRetention();
      } catch (error) {
        logger.error('GTIN events retention cron error', { error });
      }
    });

    // Close ПРРО shifts before they hit the 24h legal limit. Every 5 minutes,
    // because the deadline is real: a shift that overruns is a compliance
    // problem, not a cosmetic one. A no-op for stores without fiscalisation.
    cron.schedule('*/5 * * * *', async () => {
      try {
        const { closed, failed } = await closeDueShifts();
        if (closed > 0 || failed > 0) {
          logger.info(`🧾 Fiscal shifts auto-closed: ${closed}, failed: ${failed}`);
        }
      } catch (error) {
        logger.error('Fiscal shift auto-close cron error', { error });
      }
    });

    // Retry fiscal documents that did not go through, and run the housekeeping
    // sweeps (voided sales, orphans, stale rows). Self-guarded against
    // overlapping ticks. A no-op for stores without fiscalisation.
    cron.schedule('*/2 * * * *', async () => {
      try {
        const result = await retryPendingFiscalDocs();
        if (
          result.done > 0 ||
          result.failed > 0 ||
          result.abandoned > 0 ||
          result.replayed > 0 ||
          result.closed > 0 ||
          result.stuck > 0
        ) {
          logger.info(
            `🧾 Fiscal retry: ${result.done} done, ${result.failed} failed, ` +
              `${result.abandoned} abandoned, ${result.adopted} adopted; ` +
              `offline: ${result.replayed} replayed, ${result.closed} sessions closed, ${result.stuck} stuck`
          );
        }
      } catch (error) {
        logger.error('Fiscal retry cron error', { error });
      }
    });

    // The website's card payments (track ОП). First what LiqPay did not tell
    // us — `try_again` sends no notification, one can be lost — and the close
    // of attempts whose time ran out (ОП2-В), which is what lets the order
    // expiry above close their orders; a sale an answer made registers its
    // receipt right here. Then the receipts the moment of payment could not
    // register — the ПРРО was down, no shift could open (ОП2-Б). Never voids a
    // sale: the money is taken.
    cron.schedule('*/5 * * * *', async () => {
      try {
        const reconciled = await reconcilePayments();
        if (reconciled.applied + reconciled.expired > 0) {
          logger.info('💳 Online pay reconciled', {
            checked: reconciled.checked,
            applied: reconciled.applied,
            expired: reconciled.expired,
          });
        }
        for (const sale of reconciled.sales) await fiscalizeOnlineSale(sale.storeId, sale.saleId);
      } catch (error) {
        logger.error('Online pay reconcile cron error', { error });
      }
      try {
        const done = await fiscalizePaidSales();
        if (done > 0) logger.info(`🧾 Online pay receipts registered: ${done}`);
      } catch (error) {
        logger.error('Online pay receipts cron error', { error });
      }
    });

    // Keep the pool of tax-office offline codes topped up for stores that run
    // ПРРО in offline mode (TechDocs/prro/POS_FISCAL_OFFLINE.md §3). Only works
    // while the provider is online, which is exactly when nobody needs the
    // codes — hence a cron, not a checkout-time call. A no-op otherwise.
    cron.schedule('*/10 * * * *', async () => {
      try {
        const result = await refillAllStores();
        if (result.fetched > 0 || result.burned > 0 || result.failed > 0) {
          logger.info(
            `🧾 Fiscal offline codes: ${result.fetched} fetched, ${result.burned} burned, ` +
              `${result.failed} failed across ${result.stores} stores`
          );
        }
      } catch (error) {
        logger.error('Fiscal offline codes refill cron error', { error });
      }
    });

    // Disclosed licence-compliance heartbeat (TechDocs/POS_LICENSING.md, phase
    // 2): verify the local LICENSE_KEY, ping the activation server so a running
    // copy can be counted, and cache the status the owner reads. Best-effort —
    // it NEVER disables the POS and never throws past this wrapper. Daily, plus
    // a fire-and-forget run on boot below.
    cron.schedule('20 4 * * *', async () => {
      try {
        const { status } = await runLicenseHeartbeat();
        logger.info(`🔑 Licence heartbeat: ${status}`);
        // The delivery token that goes into the tills' module URLs
        // (POS_OPENCORE.md §8). The same token comes back for a whole 30-day
        // window, so a daily refresh changes no URL most days.
        logger.info(`🔑 Module delivery token: ${await refreshModuleToken()}`);
      } catch (error) {
        logger.error('Licence heartbeat cron error', { error });
      }
    });

    // The operator's morning list (TechDocs/POS_SUPER_ADMIN_V2.md, СА7): shops
    // that sold nearly every day and have gone quiet, to the operator's Telegram
    // — 07:30 UTC, the start of a working day in Kyiv. Nothing is sent when no
    // shop is in the red, or when Telegram is not set up.
    cron.schedule('30 7 * * *', async () => {
      try {
        const sent = await sendSilentStoresDigest();
        if (sent > 0) logger.info(`📣 Silent stores digest: ${sent}`);
      } catch (error) {
        logger.error('Silent stores digest cron error', { error });
      }
    });

    // The registry of tills (СА6): a till nobody has seen for half a year is a
    // replaced computer or a cleared tablet — its row goes.
    cron.schedule('50 3 * * *', async () => {
      try {
        const gone = await pruneDevices();
        if (gone > 0) logger.info(`🖥️ Pruned ${gone} tills not seen for half a year`);
      } catch (error) {
        logger.error('Device prune cron error', { error });
      }
    });

    logger.info('✅ Cron jobs configured');

    // 6. Start API server
    logger.info('🚀 Step 6: Starting API server...');
    const port = parseInt(process.env.API_PORT || '3000');
    await startServer(fastify, port);

    // Licence heartbeat on boot, AFTER the server listens: the author's own
    // deployment pings itself through its public domain, which during a deploy
    // still points at the container being replaced. Fire-and-forget with a few
    // retries (`runBootHeartbeat`): a slow or unreachable activation server
    // must never delay or fail startup.
    void runBootHeartbeat()
      .then(({ status }) => logger.info(`🔑 Licence heartbeat (boot): ${status}`))
      .catch((error) => {
        logger.warn('Licence heartbeat (boot) error', {
          error: error instanceof Error ? error.message : 'unknown',
        });
      });
    void refreshModuleTokenOnBoot()
      .then((outcome) => logger.info(`🔑 Module delivery token (boot): ${outcome}`))
      .catch(() => undefined);

    logger.info('');
    logger.info('╔═════════════════════════════════════════════════════════════════╗');
    logger.info('║   ✅ Platform Started Successfully!                             ║');
    logger.info('╠═════════════════════════════════════════════════════════════════╣');
    logger.info(`║   🌐 API: http://localhost:${port}                              ║`);
    logger.info('║   💻 LIVE Admin: http://localhost:3001                          ║');
    logger.info('║   🛍️  POS: http://localhost:3002                               ║');
    logger.info(`║   🔌 WebSocket: ws://localhost:${port}/api/sessions/logs/stream ║`);
    logger.info('╠═════════════════════════════════════════════════════════════════╣');
    logger.info('║   📊 LIVE + POS API ready                                       ║');
    logger.info('║   🎬 LIVE sessions: admin panel | POS: /api/pos                 ║');
    logger.info('╚═════════════════════════════════════════════════════════════════╝');
    logger.info('');

    // Log startup completion
    logger.info('✨ All systems operational');
  } catch (error) {
    logger.error('💥 Fatal error during startup', { error });
    process.exit(1);
  }
}

// Run main
main();
