// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import type { FastifyInstance } from 'fastify';
import { registerAuthRoutes } from './routes/auth.routes.js';
import { registerCatalogRoutes } from './routes/catalog.routes.js';
import { registerCheckoutRoutes } from './routes/checkout.routes.js';
import { registerParkedCartRoutes } from './routes/parked-carts.routes.js';
import { registerPreorderRoutes } from './routes/preorders.routes.js';
import { registerStoreRoutes } from './routes/store.routes.js';
import { registerReturnsRoutes } from './routes/returns.routes.js';
import { registerCustomersRoutes } from './routes/customers.routes.js';
import { registerProductsRoutes } from './routes/products.routes.js';
import { registerModifierRoutes } from './routes/modifiers.routes.js';
import { registerStockRoutes } from './routes/stock.routes.js';
import { registerAnalyticsRoutes } from './routes/analytics.routes.js';
import { registerStaffRoutes } from './routes/staff.routes.js';
import { registerGtinRoutes } from './routes/gtin.routes.js';
import { registerQrRoutes } from './routes/qr.routes.js';
import { registerTelemetryRoutes } from './routes/telemetry.routes.js';
import { registerLicenseRoutes } from './routes/license.routes.js';
import { registerLiveRoutes } from './routes/live.routes.js';
import { registerKitchenRoutes } from './routes/kitchen.routes.js';
import { registerBottleRoutes } from './routes/bottles.routes.js';
import { registerReceiptPrintRoutes } from './routes/receipt-print.routes.js';
import { registerRoundPrintRoutes } from './routes/round-print.routes.js';
import { registerDeviceRoutes } from './routes/devices.routes.js';
import { registerDeliveryRoutes } from './routes/delivery.routes.js';
import { registerLiveDeskRoutes } from './routes/live-desk.routes.js';
import { registerOnlineStoreRoutes } from './routes/online-store.routes.js';
import { registerOnlinePayRoutes } from './routes/online-pay.routes.js';
import { registerPrinterProfileRoutes } from './routes/printer-profiles.routes.js';
import { registerTablesRoutes } from './routes/tables.routes.js';
import { registerFiscalRoutes } from './routes/fiscal.routes.js';
import { registerSuperRoutes } from './routes/super.routes.js';
import { registerSuperBillingRoutes } from './routes/super-billing.routes.js';
import { registerStoreGroupRoutes } from './routes/store-groups.routes.js';
import { registerStoreGroupOwnerRoutes } from './routes/store-group.routes.js';
import { registerStoreDomainRoutes } from './routes/store-domains.routes.js';
import { registerPublicMenuRoutes } from './routes/public-menu.routes.js';
import { registerGuestFeedbackRoutes } from './routes/guest-feedback.routes.js';
import { registerGuestOrdersRoutes } from './routes/guest-orders.routes.js';
import { registerRemoteKitchenRoutes } from './routes/remote-kitchen.routes.js';
import { registerDebtsRoutes } from './routes/debts.routes.js';
import { registerServingRoutes } from './routes/serving.routes.js';

export interface PosRouteGroup {
  /** null = core: always registered, no per-request module gate. */
  moduleId: string | null;
  register: (fastify: FastifyInstance) => void | Promise<void>;
}

/**
 * Registration table for the POS route surface. Every group is always
 * registered; per-request module gating lives in each handler via
 * `ensureModule`. `moduleId` is metadata (docs / future registration-time skips).
 */
export const POS_ROUTE_GROUPS: PosRouteGroup[] = [
  { moduleId: null, register: registerAuthRoutes },
  { moduleId: null, register: registerCatalogRoutes },
  { moduleId: null, register: registerCheckoutRoutes },
  // Core, not a module: parking a cart is part of selling, and a store that
  // can ring one can put one down (TechDocs/POS_FLORIST_BENCH.md §9).
  { moduleId: null, register: registerParkedCartRoutes },
  // Core for the same reason: taking an order is part of selling
  // (TechDocs/POS_FLORIST_BENCH.md §14).
  { moduleId: null, register: registerPreorderRoutes },
  { moduleId: null, register: registerStoreRoutes },
  { moduleId: null, register: registerTelemetryRoutes },
  // Disclosed licence-compliance status (TechDocs/POS_LICENSING.md, phase 2).
  // Instance-global, owner-only read; the status is written by the boot/daily
  // heartbeat, never by this route. Never gates the POS — see license/service.ts.
  { moduleId: null, register: registerLicenseRoutes },
  // Core, not `moduleId: 'tiktok-live'`: that module opts in through
  // `pos_stores.module_remotes`, not `enabled_modules`, so `ensureModule`
  // has nothing to check. The per-request gate is `ensurePosAuth` plus the
  // 409 for a store with no TikTok account connected.
  { moduleId: null, register: registerLiveRoutes },
  // Core for the same reason as `registerLiveRoutes`: the `vertical-cafe`
  // module that draws the kitchen board opts in through `module_remotes`.
  // The gate is `ensurePosAuth` plus a 409 for a store with no kitchen.
  { moduleId: null, register: registerKitchenRoutes },
  // The bar's open bottles (ДК5-Б): core like the kitchen board — whether a
  // store has any is its catalogue's business (`bottle_ml`), not a module.
  { moduleId: null, register: registerBottleRoutes },
  // Core for the same reason again: the `tables` module that draws the hall
  // map opts in through `module_remotes` — its presence IS the «restaurant»
  // switch, which is why there is no `pos_stores.service_mode` column
  // (TechDocs/POS_TABLES.md §4.11). Reading the map is `ensurePosAuth`,
  // changing the furniture is `ensurePosOwner`.
  { moduleId: null, register: registerTablesRoutes },
  // «Роздача» (TechDocs/POS_PASS.md): what of the rounds the waiters carried.
  // Core for the same reason — the `pass` module opts in through `module_remotes`.
  { moduleId: null, register: registerServingRoutes },
  // Table receipts on the bar's printer (ДК3-Г, Д13): a core group, polled by
  // the desktop that holds the «Чеки столів» printer.
  { moduleId: null, register: registerReceiptPrintRoutes },
  // The kitchen and bar tickets of a table's rounds (TechDocs/POS_TABLES.md §11).
  { moduleId: null, register: registerRoundPrintRoutes },
  // A till says which program it runs (СА6) — whatever modules the store has.
  { moduleId: null, register: registerDeviceRoutes },
  // «Доставка» (track ДС): the Nova Poshta account of a store that ships —
  // core for the reason `registerLiveRoutes` gives; the gate is the store
  // running `tiktok-live` or `online-store`.
  { moduleId: null, register: registerDeliveryRoutes },
  { moduleId: null, register: registerLiveDeskRoutes },
  // The online store (track ІМ): its module arrives through `module_remotes`,
  // so it is core for the reason above; every route checks the store's key.
  { moduleId: null, register: registerOnlineStoreRoutes },
  // Card payment on the website (track ОП): the same reason, gated by the
  // `online-pay` key with the online store it pays for.
  { moduleId: null, register: registerOnlinePayRoutes },
  // Shared printer profiles (TechDocs/POS_PRINTER_PROFILES.md): every store
  // prints, so a core group — the till reports, and reads what was approved.
  { moduleId: null, register: registerPrinterProfileRoutes },
  // Core for the same reason as `registerLiveRoutes` above: the
  // `fiscal-<provider>` UI module opts in through `module_remotes`, not
  // `enabled_modules`. The gate is `ensurePosOwner`.
  { moduleId: null, register: registerFiscalRoutes },
  // Core for the same reason as `registerKitchenRoutes`: the guest menu is the
  // café's, and that store opts into its kitchen through `module_remotes`. Two
  // audiences in one group — an unauthenticated read by token, and the
  // owner's switch (`ensurePosOwner`); the HTML pages are at the site's root.
  { moduleId: null, register: registerPublicMenuRoutes },
  // The waiter's side of a guest's request for dishes (Q6); the guest's side is in the group above.
  { moduleId: null, register: registerGuestOrdersRoutes },
  // «Віддалена кухня» (117, TechDocs/POS_REMOTE_KITCHEN.md): a cafe till asks
  // another store's kitchen for a time. Core for the same reason as the group
  // above — the screens opt in through `module_remotes`; the gate is the link
  // between the two stores, written by the super-admin.
  { moduleId: null, register: registerRemoteKitchenRoutes },
  // The owner's side of what guests wrote from the QR menu (F4); the guest's side is in the menu group.
  { moduleId: null, register: registerGuestFeedbackRoutes },
  // Goods given «під запис» (073, TechDocs/grocery/G3_DEBTS.md). Core for the
  // same reason as `registerTablesRoutes`: the `debts` module opts in through
  // `module_remotes`. The gate is per customer — no limit from the owner, no
  // credit — plus `ensurePosOwner` on the owner's own tools.
  { moduleId: null, register: registerDebtsRoutes },
  // Core and store-less: the cross-store admin behind `POS_SUPER_PASSWORD`
  // (TechDocs/POS_SUPER_ADMIN.md). Its gate is `ensureSuper`, not a session.
  { moduleId: null, register: registerSuperRoutes },
  // The operator's ledger of tariffs and payments (СА8). After the group
  // above on purpose: its writes are journalled by the hooks that group hangs
  // on the plugin.
  { moduleId: null, register: registerSuperBillingRoutes },
  // Several stores of one owner (TechDocs/POS_STORE_GROUPS.md, СК1): the super
  // admin's side, behind `ensureSuper` like the group above.
  { moduleId: null, register: registerStoreGroupRoutes },
  // The group owner's consolidated «Сьогодні» (СК3): the `store-group` module
  // arrives through `module_remotes`, so the route gates itself on that key.
  { moduleId: null, register: registerStoreGroupOwnerRoutes },
  // A store's own storefront domains (TechDocs/POS_ONLINE_STORE.md, ІМ6): the
  // super admin's alone, journalled like the groups above.
  { moduleId: null, register: registerStoreDomainRoutes },
  { moduleId: 'returns', register: registerReturnsRoutes },
  { moduleId: 'customers', register: registerCustomersRoutes },
  { moduleId: 'products', register: registerProductsRoutes },
  { moduleId: 'products', register: registerModifierRoutes },
  { moduleId: 'stock', register: registerStockRoutes },
  { moduleId: 'analytics', register: registerAnalyticsRoutes },
  { moduleId: 'staff', register: registerStaffRoutes },
  { moduleId: 'gtin-enrichment', register: registerGtinRoutes },
  { moduleId: 'qr-payment', register: registerQrRoutes },
];
