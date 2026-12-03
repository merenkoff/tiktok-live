// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/public-menu/pages.routes.ts — /m/<token>, /m/<token>/qr and
// /m/<token>/tables.
//
// Registered at the site's ROOT (from `registerPosPlugin`), not under
// `/api/pos`: this is the address printed on a table, and it must stay the
// address whatever answers behind it. Same-origin with `/pos-uploads/*` and
// `public/demo-*`, so the pictures need no CORS and no absolute URLs.
//
// All three answer an unusable token with the same 404 page, marked
// `no-store` so a rotated QR never lingers in a phone's cache.
//
// `?t=<table id>` (phase Q2) says which table's QR was scanned. It only ever
// changes a caption: a foreign, retired or junk id is ignored and the plain
// menu opens — a QR on a table that was deleted last month must not turn into
// an error page in front of a guest.
//
// `&k=<table key>` (phase Q5) is what lets that guest read the table's bill.
// A missing, wrong or foreign key is the same as no key: the menu opens with
// the caption and no bill bar. The key is written into a QR only by the print
// pages, and only when the request carries the owner's signed `?p=` link —
// the store token in the path is visible to every guest, so it cannot be what
// hands table keys out.

import { readFile } from 'fs/promises';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { corkageCardLine } from './format.js';
import { findMenuStore, findMenuTable, listMenuTables, loadPublicMenu, menuOgImageUrl } from './menu.service.js';
import { menuOgImage } from './og-image.js';
import { logger } from '../../logger.js';
import { recordMenuOpen } from '../menu-opens.service.js';
import { guestForMenuOpen } from '../people-share/guest-cookie.js';
import { hopForMenuOpen } from '../people-share/hop.js';
import { guestNoticeText } from '../license/notice.js';
import { getTableKeys, verifyPrintLink, verifyTableKey } from './table-keys.js';
import {
  MENU_PAGE_HEADERS,
  renderMenuPage,
  renderQrCard,
  renderTablesSheet,
  renderUnavailable,
} from './render.js';

function sendPage(reply: FastifyReply, status: number, html: string) {
  return reply.code(status).headers(MENU_PAGE_HEADERS).send(html);
}

const queryParam = (request: FastifyRequest, name: 't' | 'k' | 'p'): unknown =>
  (request.query as Record<string, unknown> | undefined)?.[name];

/**
 * Count this open for the office television (TechDocs/POS_MENU_WALL.md):
 * the HTML menu and dish pages only — never the JSON the page polls, never
 * the print pages. Fire-and-forget: the guest's page is already on its way.
 */
function countOpen(
  request: FastifyRequest,
  storeId: number,
  key: string,
  table: { id: number } | null,
  keyed: boolean,
  page: 'menu' | 'dish',
  guestId: string | null
): void {
  recordMenuOpen({
    storeId,
    tableId: table?.id ?? null,
    keyed,
    key,
    page,
    query: request.query,
    userAgent: request.headers['user-agent'],
    guestId,
  });
}

/**
 * The absolute address of the store's Open Graph picture (F15), made on the
 * first ask and read from disk after that — or null, and the page simply has
 * no `og:image`: the picture is never a reason for the menu to fail.
 */
async function ogImageFor(store: { id: number; logoUrl: string | null }, token: string): Promise<string | null> {
  try {
    const made = await menuOgImage(store);
    return made ? menuOgImageUrl(token, made.version) : null;
  } catch (error) {
    logger.warn('Menu OG picture not made', { storeId: store.id, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

export function registerPublicMenuPages(fastify: FastifyInstance): void {
  fastify.get('/m/:token', async (request, reply) => {
    const { token } = request.params as { token: string };
    const found = await loadPublicMenu(token);
    if (!found) return sendPage(reply, 404, renderUnavailable());
    const table = await findMenuTable(found.store.id, queryParam(request, 't'));
    const keyed = table !== null && (await verifyTableKey(found.store.id, table.id, queryParam(request, 'k')));
    // A store that shares its guests (migration 136) sets the guest's cookie —
    // nothing on the page changes for the guest.
    const guestId = await guestForMenuOpen(request, reply, found.store.id);
    // Its first open in this browser, and then one a month, goes through
    // malin.kiev.ua and back (hop.ts): a 302 now, the open is counted when the
    // page itself is sent.
    if (await hopForMenuOpen(request, reply, guestId)) return reply;
    countOpen(request, found.store.id, token, table, keyed, 'menu', guestId);
    return sendPage(
      reply,
      200,
      renderMenuPage(found.menu, token, table, {
        bill: keyed && found.store.billEnabled,
        ordering: keyed && found.store.orderingEnabled,
        call: keyed && found.store.callEnabled,
        phone: keyed && found.store.phoneEnabled,
        feedback: found.store.feedbackEnabled,
        feedbackDishes: keyed && found.store.feedbackEnabled,
        orderAuto:
          found.store.autoKitchen === 'off'
            ? null
            : { mode: found.store.autoKitchen, limitCents: found.store.autoLimitCents },
        ogImage: await ogImageFor(found.store, token),
        licenceNote: await guestNoticeText(),
        attribution: found.store.attribution,
      })
    );
  });

  // The menu's Open Graph picture (F15): the brand frame with the place's
  // logo, 1200×630 PNG, made once per logo. The same 404 as the menu for a
  // key nobody has; `?v=` is for the messenger's cache and is not read.
  fastify.get('/m/:token/og.png', async (request, reply) => {
    const { token } = request.params as { token: string };
    const store = await findMenuStore(token);
    if (!store) return reply.code(404).send();
    const made = await menuOgImage(store);
    if (!made) return reply.code(404).send();
    return reply
      .code(200)
      .headers({ 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400', 'X-Robots-Tag': 'noindex' })
      .send(await readFile(made.file));
  });

  // A dish's own address (phase F11): the same page, opened on that dish, with
  // the Open Graph head a messenger draws its card from. A dish the published
  // menu does not have — hidden, gone, another store's — gets the plain menu
  // (200), so a stale link still opens the place; a bad token the same 404.
  fastify.get('/m/:token/d/:id', async (request, reply) => {
    const { token, id } = request.params as { token: string; id: string };
    const found = await loadPublicMenu(token);
    if (!found) return sendPage(reply, 404, renderUnavailable());
    const productId = /^\d{1,12}$/.test(id) ? Number(id) : null;
    const dish =
      productId === null
        ? null
        : found.menu.categories.flatMap((c) => c.products).find((p) => p.id === productId) ?? null;
    const table = await findMenuTable(found.store.id, queryParam(request, 't'));
    const keyed = table !== null && (await verifyTableKey(found.store.id, table.id, queryParam(request, 'k')));
    // A store that shares its guests (migration 136) sets the guest's cookie —
    // nothing on the page changes for the guest.
    const guestId = await guestForMenuOpen(request, reply, found.store.id);
    // Its first open in this browser, and then one a month, goes through
    // malin.kiev.ua and back (hop.ts): a 302 now, the open is counted when the
    // page itself is sent.
    if (await hopForMenuOpen(request, reply, guestId)) return reply;
    countOpen(request, found.store.id, token, table, keyed, 'dish', guestId);
    return sendPage(
      reply,
      200,
      renderMenuPage(found.menu, token, table, {
        bill: keyed && found.store.billEnabled,
        ordering: keyed && found.store.orderingEnabled,
        call: keyed && found.store.callEnabled,
        phone: keyed && found.store.phoneEnabled,
        feedback: found.store.feedbackEnabled,
        feedbackDishes: keyed && found.store.feedbackEnabled,
        orderAuto:
          found.store.autoKitchen === 'off'
            ? null
            : { mode: found.store.autoKitchen, limitCents: found.store.autoLimitCents },
        openDish: dish,
        ogImage: await ogImageFor(found.store, token),
        licenceNote: await guestNoticeText(),
        attribution: found.store.attribution,
      })
    );
  });

  fastify.get('/m/:token/qr', async (request, reply) => {
    const { token } = request.params as { token: string };
    const found = await loadPublicMenu(token);
    if (!found) return sendPage(reply, 404, renderUnavailable());
    const table = await findMenuTable(found.store.id, queryParam(request, 't'));
    const keyed = table !== null && (await verifyPrintLink(found.store.id, queryParam(request, 'p')));
    const key = keyed && table ? (await getTableKeys(found.store.id)).get(table.id) : undefined;
    return sendPage(
      reply,
      200,
      renderQrCard(found.store.name, token, table, {
        key,
        missingKey: found.store.billEnabled && !keyed,
        corkage: corkageCardLine(found.store.corkage),
      })
    );
  });

  fastify.get('/m/:token/tables', async (request, reply) => {
    const { token } = request.params as { token: string };
    const found = await loadPublicMenu(token);
    if (!found) return sendPage(reply, 404, renderUnavailable());
    const tables = await listMenuTables(found.store.id);
    const keyed = tables.length > 0 && (await verifyPrintLink(found.store.id, queryParam(request, 'p')));
    const keys = keyed ? await getTableKeys(found.store.id) : undefined;
    return sendPage(
      reply,
      200,
      renderTablesSheet(found.store.name, token, tables, {
        keys,
        missingKey: found.store.billEnabled && !keyed,
        corkage: corkageCardLine(found.store.corkage),
      })
    );
  });
}
