// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// A store group as `GET /super/store-groups/:id` sends it (СК1), for the super admin's tests.

import type { SuperStoreGroup, SuperStoreGroupMember } from '../superApi';

export function groupMember(over: Partial<SuperStoreGroupMember> = {}): SuperStoreGroupMember {
  return {
    id: 1,
    name: 'Пульчинелла Парк',
    slug: 'pulcinella-park',
    currency: 'UAH',
    vertical: 'cafe',
    status: 'live',
    owner: { staff_id: 11, display_name: 'Олена', login: 'olena@pulcinella.test' },
    other_owners: 0,
    ...over,
  };
}

export function storeGroup(over: Partial<SuperStoreGroup> = {}): SuperStoreGroup {
  return {
    id: 5,
    name: 'Пульчинелла',
    plan: null,
    note: null,
    created_at: '2026-12-01T09:00:00Z',
    updated_at: '2026-12-01T09:00:00Z',
    person: { id: 9, display_name: 'Олена', login: 'olena@pulcinella.test', last_store_id: 1 },
    currency: 'UAH',
    stores: [groupMember(), groupMember({ id: 2, name: 'Пульчинелла Кухня', slug: 'pulcinella-kitchen', owner: { staff_id: 12, display_name: 'Олена', login: 'olena@pulcinella.test' } })],
    ...over,
  };
}
