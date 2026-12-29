// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/pos.plugin.ts

import path from 'path';
import multipart from '@fastify/multipart';
import staticPlugin from '@fastify/static';
import type { FastifyInstance } from 'fastify';
import { registerPosRoutes } from './pos.controller.js';
import { registerPosVersioning } from './pos.versioning.js';
import { registerPublicMenuPages } from './public-menu/pages.routes.js';
import {
  backfillSizes,
  backfillThumbs,
  ensureUploadsDir,
  POS_UPLOADS_DIR,
  POS_UPLOADS_PREFIX,
  stripUploadsMetadata,
} from './uploads.service.js';
import { logger } from '../logger.js';
import { copyLiveNovaPoshtaKeys } from './delivery/settings.service.js';
import { copyLiveBotTokens } from './live-bot-token.js';

export async function registerPosPlugin(fastify: FastifyInstance): Promise<void> {
  await ensureUploadsDir();
  // In the background, one photo at a time: first the metadata out of every
  // photo already on the volume (GPS, phone, hour — ПШ1-В), then the cards'
  // thumbnails for photos uploaded before F10, then the photos' sizes. The API comes up at once, the
  // guest menu picks the thumbnails up within its 15 s cache. Not under
  // vitest, which builds this plugin for every test file.
  if (!process.env.VITEST) {
    void stripUploadsMetadata()
      .then((r) => logger.info('Upload metadata stripped', r))
      .catch((error) => logger.error('Upload metadata pass failed', { error }))
      .then(() => backfillThumbs())
      .then((r) => logger.info('Upload thumbnails ready', r))
      .catch((error) => logger.error('Upload thumbnails backfill failed', { error }))
      // Then the sizes a product page draws (ПШ1-В) — the longest of the three.
      .then(() => backfillSizes())
      .then((r) => logger.info('Upload sizes ready', r))
      .catch((error) => logger.error('Upload sizes backfill failed', { error }));
    // A broadcast's Nova Poshta key onto its store, once (track ДС, ДС1).
    void copyLiveNovaPoshtaKeys().catch((error) =>
      logger.error('Delivery: moving Nova Poshta keys onto stores failed', { error })
    );
    // …and its Telegram bot's token (ЕФ9-Б).
    void copyLiveBotTokens().catch((error) => logger.error('Live bot: moving bot tokens onto stores failed', { error }));
  }

  await fastify.register(multipart, {
    limits: {
      fileSize: 5 * 1024 * 1024,
      files: 1,
    },
  });

  await fastify.register(staticPlugin, {
    root: POS_UPLOADS_DIR,
    prefix: `${POS_UPLOADS_PREFIX}/`,
    decorateReply: false,
    // Every upload is a fresh `<uuid>.<ext>` and its thumbnail is derived from
    // that name, so a URL never changes what it points at: the till and the
    // guest's phone may keep a picture a year without asking again. (Before,
    // the default `max-age=0` had every tile re-validated on every draw.)
    maxAge: '365d',
    immutable: true,
    // Nothing under a dot directory leaves through here: the volume also holds
    // the closed store of module bundles (`.module-bundles`, POS_OPENCORE.md
    // §8), which only the licence-gated `/api/modules/…` may hand out.
    allowedPath: (pathName) => !pathName.split('/').some((segment) => segment.startsWith('.')),
  });

  // The guest's menu lives at the site's root (/m/<token>), not under /api/pos:
  // it is the address printed on a table (TechDocs/POS_QR_MENU.md).
  registerPublicMenuPages(fastify);

  await fastify.register(
    async (instance) => {
      registerPosVersioning(instance);
      await registerPosRoutes(instance);
    },
    { prefix: '/api/pos' }
  );

  logger.info(`POS routes at /api/pos; uploads at ${POS_UPLOADS_PREFIX} → ${path.basename(POS_UPLOADS_DIR)}`);
}
