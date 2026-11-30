// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// A module of the catalog as `GET /super/modules` sends it, for the super
// admin's tests.

import type { SuperCatalogModule, SuperModuleRelease, SuperRollout } from '../superApi';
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

let nextRolloutId = 100;

/** A row of a module's rollout journal, as `GET /super/modules/:id/rollouts` sends it. */
export function rollout(over: Partial<SuperRollout> & Pick<SuperRollout, 'release_id' | 'version'>): SuperRollout {
  nextRolloutId += 1;
  return {
    id: nextRolloutId,
    module_id: 'tables',
    kind: 'trial',
    made_current: false,
    previous_version: null,
    reverted_at: null,
    created_at: '2026-11-28T09:00:00.000Z',
    stores: [],
    ...over,
  };
}

/** A store a rollout moved. */
export function moved(
  store_id: number,
  name: string,
  from_version: string | null,
  to_version: string | null,
  over: Partial<SuperRollout['stores'][number]> = {}
): SuperRollout['stores'][number] {
  return { store_id, name, slug: `s${store_id}`, from_version, to_version, outcome: 'updated', error: null, ...over };
}
