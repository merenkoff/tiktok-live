// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Усі магазини» / «Усі заклади» — the day of a store group for its owner
// (TechDocs/POS_STORE_GROUPS.md, СК3; the server is `GET /store-group/summary`).
//
// All the owner's and all on the web only: a panel in the host's
// `analytics.Panels` slot on «Сьогодні» — the group's takings and a row per
// store — the page `/admin/stores` with the same periods as «Сьогодні», a row
// per store with «Перейти» (the switch of СК2), `/admin/stores/menu`, the
// menu taken from another store of the group into this one (СК4),
// `/admin/stores/people`, one employee in several stores with one PIN (СК5),
// and `/admin/stores/transfers`, stock sent from this store to another (СК6). The till, the tablet and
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
import { ALL_STORES_PATH, STORE_GROUP_MODULE_ID, TRANSFERS_PATH, canSwitchStore, myStoresWords } from '@host/lib/myStores';

/** «Меню з іншого магазину» — the menu from store to store (СК4). */
export const COPY_MENU_PATH = `${ALL_STORES_PATH}/menu`;

/** «Працівники всіх магазинів» — one employee in several stores (СК5). */
export const PEOPLE_PATH = `${ALL_STORES_PATH}/people`;

const StoresPage = lazyWithRetry(() => import('./pages/StoresPage').then((m) => ({ default: m.StoresPage })));
const CopyMenuPage = lazyWithRetry(() => import('./pages/CopyMenuPage').then((m) => ({ default: m.CopyMenuPage })));
const PeoplePage = lazyWithRetry(() => import('./pages/PeoplePage').then((m) => ({ default: m.PeoplePage })));
const TransfersPage = lazyWithRetry(() => import('./pages/TransfersPage').then((m) => ({ default: m.TransfersPage })));
const GroupPanel = lazyWithRetry(() => import('./components/GroupPanel'));

export { STORE_GROUP_MODULE_ID, TRANSFERS_PATH };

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

/**
 * «Меню з іншого закладу / магазину» (СК4): only when the group has another
 * store of THIS store's type of business — the server copies only between
 * those (Д20) — in the group's words (Д6).
 */
function copyWord(places: boolean): () => boolean {
  return () => {
    const auth = useAuthStore.getState().auth;
    const group = auth?.store_group;
    if (!auth || !canSwitchStore(group)) return false;
    const here = auth.store.vertical?.id;
    const sameKind = group.stores.some((s) => s.id !== auth.store.id && s.vertical === here);
    return sameKind && (myStoresWords(group.stores).one === 'заклад') === places;
  };
}

/** «Переміщення» (СК6): whenever the owner has another store to send to — of any type of business. */
function hasOtherStore(): boolean {
  return canSwitchStore(useAuthStore.getState().auth?.store_group);
}

export const storeGroupModule: RemoteModuleDescriptor = {
  id: STORE_GROUP_MODULE_ID,
  title: 'Усі магазини',
  shells: ['web'],
  ownerOnly: true,
  alwaysEnabled: true,
  routes: [
    { path: 'stores', mount: 'admin', element: StoresPage, roles: ['owner'] },
    // The menu from store to store (СК4): always into this store.
    { path: 'stores/menu', mount: 'admin', element: CopyMenuPage, roles: ['owner'] },
    // One employee in several stores with one PIN (СК5).
    { path: 'stores/people', mount: 'admin', element: PeoplePage, roles: ['owner'] },
    // Stock from this store to another of the group (СК6).
    { path: 'stores/transfers', mount: 'admin', element: TransfersPage, roles: ['owner'] },
  ],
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
    // Beside «Товари» (20), «Техкарти» (21) and «Модифікатори» (22).
    {
      to: COPY_MENU_PATH,
      label: 'Меню з іншого закладу',
      icon: 'Layers',
      location: 'admin-sidebar',
      order: 23,
      group: 'catalog',
      roles: ['owner'],
      visible: copyWord(true),
    },
    {
      to: COPY_MENU_PATH,
      label: 'Меню з іншого магазину',
      icon: 'Layers',
      location: 'admin-sidebar',
      order: 23,
      group: 'catalog',
      roles: ['owner'],
      visible: copyWord(false),
    },
    // Right after «Склад» (30).
    {
      to: TRANSFERS_PATH,
      label: 'Переміщення',
      icon: 'Repeat',
      location: 'admin-sidebar',
      order: 31,
      group: 'catalog',
      roles: ['owner'],
      visible: hasOtherStore,
    },
    // Right after «Співробітники» (60), in the group's words (Д6).
    {
      to: PEOPLE_PATH,
      label: 'Працівники всіх закладів',
      icon: 'Users',
      location: 'admin-sidebar',
      order: 61,
      group: 'system',
      roles: ['owner'],
      visible: menuWord('Усі заклади'),
    },
    {
      to: PEOPLE_PATH,
      label: 'Працівники всіх магазинів',
      icon: 'Users',
      location: 'admin-sidebar',
      order: 61,
      group: 'system',
      roles: ['owner'],
      visible: menuWord('Усі магазини'),
    },
  ],
  analytics: { Panels: GroupPanel },
};
