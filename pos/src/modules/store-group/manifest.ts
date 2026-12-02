// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Усі магазини» / «Усі заклади» — the day of a store group for its owner
// (TechDocs/POS_STORE_GROUPS.md, СК3; the server is `GET /store-group/summary`).
//
// Two things, both the owner's and both on the web only: a panel in the host's
// `analytics.Panels` slot on «Сьогодні» — the group's takings and a row per
// store — and the page `/admin/stores` with the same periods as «Сьогодні», a
// row per store with «Перейти» (the switch of СК2). The till, the tablet and
// the desktop never draw it: a till is one store's.
//
// Delivered like `online-store`: the shell ships none of this code; a store
// gets it through a `module_remotes` entry — and the super admin's
// «Підключити на всіх» puts it into every store of the group at once.

// Type-only import — erased at build time, so this does NOT pull the bundled
// registry (and every manifest alongside it) into the remote chunk.
import type { RemoteModuleDescriptor } from '@host/modules/registry';
import { lazyWithRetry } from '@host/modules/lazyWithRetry';
import { useAuthStore } from '@pos/platform';
import { ALL_STORES_PATH, STORE_GROUP_MODULE_ID, canSwitchStore, myStoresWords } from '@host/lib/myStores';

const StoresPage = lazyWithRetry(() => import('./pages/StoresPage').then((m) => ({ default: m.StoresPage })));
const GroupPanel = lazyWithRetry(() => import('./components/GroupPanel'));

export { STORE_GROUP_MODULE_ID };

/**
 * Which of the two menu rows draws: «Усі заклади» for a group of cafés and
 * restaurants, «Усі магазини» for any other (Д6) — and neither for an owner
 * with no other store to sum.
 */
function menuWord(word: string): () => boolean {
  return () => {
    const group = useAuthStore.getState().auth?.store_group;
    return canSwitchStore(group) && myStoresWords(group.stores).all === word;
  };
}

export const storeGroupModule: RemoteModuleDescriptor = {
  id: STORE_GROUP_MODULE_ID,
  title: 'Усі магазини',
  shells: ['web'],
  ownerOnly: true,
  alwaysEnabled: true,
  routes: [{ path: 'stores', mount: 'admin', element: StoresPage, roles: ['owner'] }],
  nav: [
    // `Store` is in the host's `NAV_ICONS` allowlist. Right under «Сьогодні» (10).
    {
      to: ALL_STORES_PATH,
      label: 'Усі заклади',
      icon: 'Store',
      location: 'admin-sidebar',
      order: 11,
      group: 'top',
      roles: ['owner'],
      visible: menuWord('Усі заклади'),
    },
    {
      to: ALL_STORES_PATH,
      label: 'Усі магазини',
      icon: 'Store',
      location: 'admin-sidebar',
      order: 11,
      group: 'top',
      roles: ['owner'],
      visible: menuWord('Усі магазини'),
    },
  ],
  analytics: { Panels: GroupPanel },
};
