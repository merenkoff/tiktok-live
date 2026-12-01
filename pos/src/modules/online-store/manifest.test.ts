// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Invariants of «Інтернет-магазин», which arrives over the wire and so is
// invisible to the registry tests.

import { describe, expect, it } from 'vitest';
import { onlineStoreModule } from './manifest';
import { CORE_MODULE_IDS, DEFAULT_ENABLED_MODULE_IDS } from '@host/modules/constants';
import { MODULES } from '@host/modules/registry';
import { NAV_ICONS } from '@host/platform/icons';
import { REQUIRED_HOST_API } from './lib/hostPlatform';

describe('online-store manifest', () => {
  it('is its own online-only module, not a vertical and not a bundled one', () => {
    expect(onlineStoreModule.id).toBe('online-store');
    expect(MODULES.some((m) => m.id === onlineStoreModule.id)).toBe(false);
    expect([...CORE_MODULE_IDS, ...DEFAULT_ENABLED_MODULE_IDS]).not.toContain(onlineStoreModule.id);
    expect(onlineStoreModule.alwaysEnabled).toBe(true);
  });

  it('owns the orders on the till and in the cabinet, and the settings for the owner only', () => {
    expect(onlineStoreModule.routes.map((r) => [r.path, r.mount ?? 'root'])).toEqual([
      ['/online-orders/*', 'root'],
      ['online-orders/*', 'admin'],
      ['online-store', 'admin'],
    ]);
    expect(onlineStoreModule.routes[2].roles).toEqual(['owner']);
    for (const item of onlineStoreModule.nav) {
      expect(Object.keys(NAV_ICONS)).toContain(item.icon);
    }
  });

  it('keeps no offline queue — an order is the server’s — and draws a strip over the till', () => {
    expect(onlineStoreModule.offline).toBeUndefined();
    expect(onlineStoreModule.till?.Banner).toBeDefined();
  });

  it('asks the host only for what every host with platform 25 has', () => {
    expect([...REQUIRED_HOST_API]).toEqual([
      'api.posRequest',
      'useAuthStore',
      'useOfflineStatus',
      'buildReceiptPayload',
      'printReceipt',
      'usePrintableReceipt',
      'getMeta',
    ]);
  });
});
