// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// A module of the catalog as `GET /super/modules` sends it, for the super
// admin's tests.

import type { SuperCatalogModule, SuperModuleRelease } from '../superApi';
import { releaseUrl } from './storeRow';

let nextReleaseId = 1;

export function release(moduleId: string, version: string, over: Partial<SuperModuleRelease> = {}): SuperModuleRelease {
  nextReleaseId += 1;
  return {
    id: nextReleaseId,
    module_id: moduleId,
    version,
    url: releaseUrl(moduleId, version),
    min_host_platform: 24,
    key_id: 'abcdef0123456789',
    built_at: '2026-11-20T10:00:00.000Z',
    source: 'upload',
    created_at: '2026-11-20T10:05:00.000Z',
    ...over,
  };
}

/**
 * A catalog card. `current` is the version of its current release (null — the
 * module has no release at all); `versions` lists every registered release,
 * newest first, and defaults to the current one alone.
 */
export function catalogModule(
  id: string,
  current: string | null,
  over: Partial<SuperCatalogModule> & { versions?: string[] } = {}
): SuperCatalogModule {
  const { versions, ...rest } = over;
  const releases = (versions ?? (current ? [current] : [])).map((v) => release(id, v));
  return {
    id,
    title: id,
    route_path: `/${id}`,
    nav: [{ label: id, location: 'cashier-primary', order: 90, match: `/${id}` }],
    icon: null,
    kind: 'feature',
    verticals: [],
    requires: [],
    description: null,
    sort_order: 100,
    is_active: true,
    current: releases.find((r) => r.version === current) ?? null,
    releases,
    stores: 0,
    behind: 0,
    ...rest,
  };
}
