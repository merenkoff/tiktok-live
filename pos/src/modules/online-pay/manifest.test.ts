// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Invariants of «Оплата карткою на сайті», which arrives over the wire and so
// is invisible to the registry tests.

import { describe, expect, it } from 'vitest';
import { CORE_MODULE_IDS, DEFAULT_ENABLED_MODULE_IDS } from '@host/modules/constants';
import { MODULES } from '@host/modules/registry';
import { NAV_ICONS } from '@host/platform/icons';
import { onlinePayModule } from './manifest';

describe('online-pay manifest', () => {
  it('is its own online-only module, for the owner on the web only', () => {
    expect(onlinePayModule.id).toBe('online-pay');
    expect(MODULES.some((m) => m.id === onlinePayModule.id)).toBe(false);
    expect([...CORE_MODULE_IDS, ...DEFAULT_ENABLED_MODULE_IDS]).not.toContain(onlinePayModule.id);
    expect(onlinePayModule.alwaysEnabled).toBe(true);
    expect(onlinePayModule.shells).toEqual(['web']);
    expect(onlinePayModule.ownerOnly).toBe(true);
  });

  it('owns one page in the cabinet and nothing on a till', () => {
    expect(onlinePayModule.routes.map((r) => [r.path, r.mount ?? 'root', r.roles])).toEqual([
      ['online-pay', 'admin', ['owner']],
    ]);
    expect(onlinePayModule.till).toBeUndefined();
    expect(onlinePayModule.offline).toBeUndefined();
    expect(onlinePayModule.nav).toHaveLength(1);
    const [row] = onlinePayModule.nav;
    expect(row).toMatchObject({ to: '/admin/online-pay', location: 'admin-sidebar', roles: ['owner'] });
    expect(Object.keys(NAV_ICONS)).toContain(row.icon);
  });
});
