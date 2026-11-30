// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The kitchen network as `GET /super/remote-kitchen/network` sends it, for the
// super admin's tests.

import type { SuperNetworkLink, SuperNetworkStore } from '../superApi';

export function netStore(over: Partial<SuperNetworkStore> = {}): SuperNetworkStore {
  return {
    id: 1,
    name: 'Пульчинелла Кухня',
    slug: 'pulcinella-kitchen',
    status: 'live',
    public_phone: null,
    cooks: true,
    has_vertical_module: true,
    has_module: true,
    sellers: 2,
    sellers_closed: 0,
    accepting: true,
    paused_until: null,
    load_minutes: 0,
    ...over,
  };
}

export function netLink(over: Partial<SuperNetworkLink> = {}): SuperNetworkLink {
  return {
    id: 7,
    cafe_store_id: 2,
    kitchen_store_id: 1,
    status: 'active',
    kitchen_title: 'Кухня Пульчинелли',
    kitchen_phone: '+380 44 111 22 33',
    transit_minutes: 10,
    answer_seconds: 60,
    quote_ttl_seconds: 180,
    auto_confirm_max_min: 40,
    dishes: 12,
    week: { orders: 0, on_time: 0, untimed: 0, cancelled: 0, last_order_at: null },
    ...over,
  };
}
