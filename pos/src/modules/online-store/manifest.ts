// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Інтернет-магазин» — the store's website orders on the till and in the
// cabinet (track ІМ, phase ІМ3; the server half is ІМ2, migration 131).
//
// The orders a buyer placed on the storefront: the list, one order's card
// with its reserve in words and «Зняти / Повернути резерв» (Д16), the steps
// «Підтвердити → Зібрано → Відправлено / Видано», «Продати» — an ordinary sale
// the server prices from the order, printed as the host's own receipt — and
// «Скасувати». Online only: an order is shared state the server owns, so the
// module keeps no mirror and no queue. Over every till screen a strip says
// how many new orders wait (`till.Banner`, platform 25).
//
// Delivered like `debts`: the shell ships none of this code, and a store gets
// it through a `module_remotes` entry the super admin ticks.

// Type-only import — erased at build time, so this does NOT pull the bundled
// registry (and every manifest alongside it) into the remote chunk.
import type { RemoteModuleDescriptor } from '@host/modules/registry';
import { lazyWithRetry } from '@host/modules/lazyWithRetry';

const OrdersRoutes = lazyWithRetry(() =>
  import('./pages/OrdersRoutes').then((m) => ({ default: m.OrdersRoutes }))
);
const SettingsPage = lazyWithRetry(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const NewOrdersBanner = lazyWithRetry(() => import('./till/NewOrdersBanner'));

export const ONLINE_STORE_MODULE_ID = 'online-store';

export const onlineStoreModule: RemoteModuleDescriptor = {
  id: ONLINE_STORE_MODULE_ID,
  title: 'Інтернет-магазин',
  shells: ['web', 'cashier', 'tablet'],
  alwaysEnabled: true,
  routes: [
    // The till's list and card. A splat, matching the shape
    // `placeholderDescriptor` uses for the not-yet-downloaded state.
    { path: '/online-orders/*', element: OrdersRoutes, props: { frame: 'till' } },
    // The same orders in the owner's cabinet, where an owner on a phone works.
    { path: 'online-orders/*', mount: 'admin', element: OrdersRoutes, props: { frame: 'admin' } },
    // The storefront's switch and words: the owner's alone (the server agrees).
    { path: 'online-store', mount: 'admin', element: SettingsPage, roles: ['owner'] },
  ],
  nav: [
    // `ShoppingBag` is in the host's `NAV_ICONS` allowlist. Keep in sync with
    // `pos/module-presentation.json` (the card the catalog draws from).
    {
      to: '/online-orders',
      label: 'З сайту',
      icon: 'ShoppingBag',
      location: 'cashier-primary',
      order: 57,
      match: '/online-orders',
    },
    { to: '/admin/online-orders', label: 'Замовлення з сайту', icon: 'ShoppingBag', location: 'admin-sidebar', order: 43 },
    {
      to: '/admin/online-store',
      label: 'Інтернет-магазин',
      icon: 'Store',
      location: 'admin-sidebar',
      order: 44,
      roles: ['owner'],
    },
  ],
  till: { Banner: NewOrdersBanner },
};
