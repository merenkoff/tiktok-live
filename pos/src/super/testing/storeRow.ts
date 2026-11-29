// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// A store row as `GET /super/stores` sends it, for the super admin's tests.

import type { ModuleRemoteEntry } from '../../types';
import type { SuperStoreRow } from '../superApi';

export function storeRow(over: Partial<SuperStoreRow> = {}): SuperStoreRow {
  return {
    id: 1,
    name: 'Шабля',
    slug: 'shablya',
    currency: 'UAH',
    created_at: '2026-10-26T09:00:00Z',
    vertical: 'cafe',
    enabled_modules: ['returns', 'customers'],
    module_remotes: {},
    live_tiktok_username: null,
    attribution: false,
    fiscal: { enabled: false, provider: null },
    staff_count: 3,
    last_sale_at: null,
    ...over,
  };
}

/** A release address as `module-release.yml` publishes it on jsdelivr. */
export const releaseUrl = (id: string, version: string) =>
  `https://cdn.jsdelivr.net/gh/o/r@module-${id}-v${version}/${id}/remote-entry.js`;

export function onlineModule(id: string, version: string, over: Partial<ModuleRemoteEntry> = {}): ModuleRemoteEntry {
  return {
    url: releaseUrl(id, version),
    title: id,
    routePath: `/${id}`,
    nav: [{ label: id, location: 'cashier-primary', order: 90, match: `/${id}` }],
    ...over,
  };
}
