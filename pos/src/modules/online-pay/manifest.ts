// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Оплата карткою на сайті» — the owner's settings of card payment on the
// store's website (track ОП, phase ОП4-Б; TechDocs/POS_ONLINE_PAYMENT.md §17.3;
// the server is `/online-pay/settings`, phases ОП2-А and ОП4-А).
//
// The owner's and on the web only: one page in the cabinet beside
// «Інтернет-магазин» — the acquirer (LiqPay or plata by mono) and its keys, the switch, when the receipt is made,
// the test link and the state child payment cards. The till, the tablet and the
// desktop never draw it: what card payment changes in an order is the
// `online-store` module's (ОП4-В).
//
// Delivered like `online-store`, on top of which it works
// (`MODULE_REQUIRES['online-pay']`): the shell ships none of this code; a store
// gets it through a `module_remotes` entry the super admin ticks.

// Type-only import — erased at build time, so this does NOT pull the bundled
// registry (and every manifest alongside it) into the remote chunk.
import type { RemoteModuleDescriptor } from '@host/modules/registry';
import { lazyWithRetry } from '@host/modules/lazyWithRetry';

const SettingsPage = lazyWithRetry(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));

export const ONLINE_PAY_MODULE_ID = 'online-pay';
export const ONLINE_PAY_PATH = '/admin/online-pay';

export const onlinePayModule: RemoteModuleDescriptor = {
  id: ONLINE_PAY_MODULE_ID,
  title: 'Оплата карткою на сайті',
  shells: ['web'],
  ownerOnly: true,
  alwaysEnabled: true,
  routes: [{ path: 'online-pay', mount: 'admin', element: SettingsPage, roles: ['owner'] }],
  nav: [
    // `CreditCard` is in the host's `NAV_ICONS` allowlist. Right after
    // «Інтернет-магазин» (44). Keep in sync with `pos/module-presentation.json`.
    {
      to: ONLINE_PAY_PATH,
      label: 'Оплата карткою',
      icon: 'CreditCard',
      location: 'admin-sidebar',
      order: 45,
      roles: ['owner'],
    },
  ],
};
