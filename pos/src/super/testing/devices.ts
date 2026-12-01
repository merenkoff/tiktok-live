// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// A till as `GET /super/devices` sends it, for the super admin's tests.

import type { SuperDevice, SuperDeviceFleet } from '../superApi';

export function device(over: Partial<SuperDevice> = {}): SuperDevice {
  return {
    id: 1,
    store_id: 3,
    shell: 'cashier',
    os: 'windows',
    app_version: '2.11.0',
    platform_version: 26,
    api_version: 2,
    reported_at: '2026-12-01T08:00:00Z',
    first_seen_at: '2026-11-01T08:00:00Z',
    last_seen_at: '2026-12-01T08:00:00Z',
    last_staff: 'Оля',
    active: true,
    state: 'current',
    blocked: [],
    ...over,
  };
}

export function fleet(devices: SuperDevice[], over: Partial<SuperDeviceFleet> = {}): SuperDeviceFleet {
  return {
    devices,
    stores: [
      { id: 3, name: 'Шабля', slug: 'shablya', status: 'live' },
      { id: 4, name: 'Sun City', slug: 'demo-suncity', status: 'demo' },
    ],
    newest: { cashier: { app_version: '2.11.0', platform_version: 26 } },
    silent_max_platform: 25,
    active_days: 30,
    ...over,
  };
}
