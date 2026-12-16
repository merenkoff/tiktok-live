// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/core/support.ts — what a support session may do in a store
// (TechDocs/POS_SUPER_ADMIN_V2.md, СА9; the owner's decisions of 2026-11-30).
//
// «Увійти як власник» gives the super admin a thirty-minute session of the
// store's owner. It READS what the owner reads (all but three printer queues,
// below). It WRITES only what is named
// here — a route that is not on this list answers 403 `support_forbidden`, so a
// route added tomorrow is closed to support until somebody decides otherwise
// (`pos.support-session.test.ts` walks every route of the plugin and holds the
// open set to this list, the way the marketer's sweep does).
//
// What the owner of the platform allowed: goods and the menu, stock, the
// store's settings, halls and tables, the QR menu, the staff (a new person, a
// PIN, a role) and the ПРРО's keys. What stays closed: everything that takes
// money or speaks to the tax office in the client's name — sales, refunds,
// exchanges, paying a bill or a debt, the ПРРО's shifts and service receipts —
// and the work of the floor that rides on it (bills, rounds, the kitchen, the
// bar, guest requests, pre-orders). Two things are closed by FIELD rather than
// by route, in the routes themselves: the QR-payment requisites inside
// `PATCH /store` (where the customers' money goes), and the switches inside
// `PATCH /fiscal/settings` that decide WHETHER and HOW the store fiscalises —
// on/off, the provider, offline mode, Cashalot's test mode
// (`supportFiscalSwitch`). The ПРРО's keys, its tax table and the receipt's
// look stay open: that is the setting-up the owner asked support to do.
//
// One gap that is accepted, not closed: a visit may give a seller a PIN (the
// owner allowed it — a new cashier is the commonest call), and that PIN opens
// an ordinary till session that sells. The PIN itself is a `support.write`
// row, and every login with it in the next `SUPPORT_PIN_WATCH_HOURS` is a
// `support.pin_login` row with its address — so using it is never silent. The
// super admin can already set the owner's password, which is more.
//
// One list, no patterns: a pattern opens what nobody read.

/** How long a support session lives. It is never extended — a new one needs a new reason. */
export const SUPPORT_SESSION_MINUTES = 30;

/** Who the store's own records say did it (the menu journal keeps the author's name as it was). */
export const SUPPORT_DISPLAY_NAME = 'Підтримка The Live Shop';

export const SUPPORT_FORBIDDEN =
  'У сесії підтримки це недоступно: продажі, оплати, зміни й чеки ПРРО, робота залу й кухні — лише власник і його працівники.';

export const SUPPORT_QR_FORBIDDEN = 'Реквізити QR-оплати змінює лише власник: у сесії підтримки їх можна тільки переглянути.';

export const SUPPORT_FISCAL_FORBIDDEN =
  'Увімкнути чи вимкнути ПРРО, змінити провайдера, офлайн-режим або тестовий режим може лише власник: у сесії підтримки — ключі, ставки й вигляд чека.';

/** A write of a visit the journal could not take is not made. */
export const SUPPORT_JOURNAL_DOWN = 'Журнал дій не записав цю зміну, тож її не збережено. Спробуйте ще раз за хвилину.';

/** How long logins with a PIN a visit gave are journalled (`support.pin_login`). */
export const SUPPORT_PIN_WATCH_HOURS = 24;

/** `METHOD /path` as the plugin registers it, without the `/api/pos` prefix. */
export const SUPPORT_WRITES: ReadonlySet<string> = new Set([
  // The session itself: «Завершити».
  'POST /auth/logout',
  // The app's own dormant telemetry — refusing it would only log noise.
  'POST /client-telemetry',

  // Goods and the menu.
  'POST /products',
  'PATCH /products/:id',
  'POST /products/:id/archive',
  'POST /products/:id/restore',
  'POST /products/:id/variants',
  'POST /products/:id/variants/batch',
  'PUT /products/:id/tags',
  'PUT /products/:id/modifier-groups',
  'PUT /products/:id/sale-codes',
  'POST /products/components/replace',
  'POST /products/tech-cards/import',
  'POST /products/till-home',
  'PATCH /variants/:id',
  'POST /variants/:id/archive',
  'POST /variants/internal-barcode',
  'POST /tags',
  'PATCH /tags/:id',
  'DELETE /tags/:id',
  'POST /tags/:id/assign',
  'POST /modifier-groups',
  'PATCH /modifier-groups/:id',
  'PUT /modifier-groups/:id',
  'DELETE /modifier-groups/:id',
  'POST /modifier-groups/:id/modifiers',
  'PUT /modifier-groups/:id/products',
  'PATCH /modifiers/:id',
  'DELETE /modifiers/:id',
  'POST /markdowns',
  'POST /markdowns/preview',
  'POST /markdowns/:id/end',
  'POST /uploads',
  // What the product card asks about a barcode while it is being typed.
  'POST /gtin/ingest',
  'POST /gtin/lookup/quota-providers',

  // Stock.
  'POST /stock/adjust',
  'POST /stock/counts',
  'POST /stock/documents',
  'PATCH /stock/documents/:id',
  'DELETE /stock/documents/:id',
  'POST /stock/documents/:id/lines',
  'POST /stock/documents/:id/lines/bulk',
  'POST /stock/documents/:id/lines/placeholder',
  'PATCH /stock/documents/:id/lines/:lineId',
  'DELETE /stock/documents/:id/lines/:lineId',
  'POST /stock/documents/:id/post',
  'POST /stock/documents/:id/refresh-system-qty',
  'POST /stock/documents/:id/reverse',
  'POST /suppliers',
  'PATCH /suppliers/:id',

  // The store's settings (the QR-payment requisites are refused inside the route).
  'PATCH /store',
  'PATCH /store/profile',
  'POST /store/logo',
  'PUT /live/settings',
  // The store's delivery account (track ДС) — a key, like the ПРРО's, is a support visit's to fix.
  'PUT /delivery/novaposhta',
  'POST /delivery/novaposhta/check',
  // The storefront's words and switch (track ІМ). Its orders are money — closed.
  'PATCH /online-store/settings',
  'PATCH /remote-kitchen/link',
  'POST /remote-kitchen/link/import',
  'PUT /remote-kitchen/link/items/:variantId',
  'DELETE /remote-kitchen/link/items/:variantId',

  // Halls and tables.
  'POST /halls',
  'PATCH /halls/:id',
  'DELETE /halls/:id',
  'POST /tables',
  'PATCH /tables/:id',
  'DELETE /tables/:id',
  'PATCH /tables/positions',

  // The QR menu's switches — never `rotate`, which voids every printed sticker.
  'PATCH /store/public-menu',

  // The staff: a new person, a PIN, a role, the till's sections, a locked PIN login.
  'POST /staff',
  'PATCH /staff/:id',
  'POST /staff/:id/pin',
  'POST /staff/pin-lock/reset',

  // The ПРРО's keys and settings — and the probe that says whether they work.
  'PATCH /fiscal/settings',
  'POST /fiscal/test-connection',
]);

/** Allowed, and not worth a row of the journal: they write nothing. */
export const SUPPORT_UNJOURNALLED: ReadonlySet<string> = new Set([
  'POST /client-telemetry',
  'POST /markdowns/preview',
  'POST /gtin/lookup/quota-providers',
]);

/**
 * The reads a visit may not make. Three are not reads at all: a till's printer
 * queue LEASES the jobs it hands out, so a caller that is no printer would hold
 * a shop's receipts and kitchen tickets back for the length of the lease. And
 * some are not this store's: a store group's day (СК3) and the cards of the
 * owner's other stores to copy (СК4) and the group's people (СК5) read the
 * owner's OTHER stores, while a visit is one store's.
 */
export const SUPPORT_CLOSED_READS: ReadonlySet<string> = new Set([
  'GET /sales/print-queue',
  'GET /kitchen/print-queue',
  'GET /remote-kitchen/print-queue',
  'GET /store-group/summary',
  'GET /store-group/menu/sources',
  'GET /store-group/menu/sources/:storeId/products',
  'GET /store-group/people',
  'GET /store-group/transfers',
  'GET /store-group/transfers/goods',
  'GET /store-group/transfers/stores/:storeId/goods',
  'GET /store-group/transfers/:id',
  // The acquirer's settings are money (track ОП, §15.4): not a visit's to read either.
  'GET /online-pay/settings',
]);

/** `METHOD /path` of the route a request matched — `routeUrl` as Fastify registered it. */
export function supportRouteKey(method: string, routeUrl: string | undefined): string | null {
  if (!routeUrl) return null;
  const path = routeUrl.startsWith('/api/pos/') ? routeUrl.slice('/api/pos'.length) : routeUrl;
  return `${method.toUpperCase()} ${path}`;
}

/** Whether a support session may make this request. Reading is always the owner's. */
export function supportMay(method: string, routeUrl: string | undefined): boolean {
  const verb = method.toUpperCase();
  const key = supportRouteKey(verb, routeUrl);
  if (verb === 'GET' || verb === 'HEAD' || verb === 'OPTIONS') return key === null || !SUPPORT_CLOSED_READS.has(key);
  return key !== null && SUPPORT_WRITES.has(key);
}

type FiscalSwitches = { enabled?: unknown; provider?: unknown; offline_mode?: unknown; config?: unknown };

const testingOf = (config: unknown): boolean =>
  !!config && typeof config === 'object' && (config as { testing?: unknown }).testing === true;

/**
 * Which of a `PATCH /fiscal/settings` body's switches a visit would change —
 * the field's name, or null when it changes none (СА9). Compared with what is
 * stored, the way the QR requisites are: a screen that sends a value back
 * unchanged is not a change. An absent row is ПРРО off with no provider.
 * Cashalot's `testing` counts only when the body carries `config`, read as
 * the adapter reads it — absent is false.
 */
export function supportFiscalSwitch(patch: FiscalSwitches, stored: FiscalSwitches | null): string | null {
  const was = stored ?? {};
  if (patch.enabled !== undefined && (patch.enabled === true) !== (was.enabled === true)) return 'enabled';
  if (patch.provider !== undefined && (patch.provider ?? null) !== (was.provider ?? null)) return 'provider';
  if (patch.offline_mode !== undefined && (patch.offline_mode === true) !== (was.offline_mode === true)) return 'offline_mode';
  if (patch.config !== undefined && testingOf(patch.config) !== testingOf(was.config)) return 'testing';
  return null;
}
