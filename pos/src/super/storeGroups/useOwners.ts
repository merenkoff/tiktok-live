// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useState } from 'react';
import { superApi, type SuperStoreCard } from '../superApi';

type Owner = SuperStoreCard['staff'][number];

/**
 * The active owners of the stores named, read from each store's card as the
 * operator picks it — a store with two owners needs one chosen before it can
 * join a group (СК1). A store that is still being read is absent from the
 * answer (`ownersKnown` says when every one is in); a card that could not be
 * read is `null` — nothing to choose from, and the server then names the
 * problem itself.
 */
export function useOwners(storeIds: readonly number[]): Record<number, Owner[] | null> {
  const [owners, setOwners] = useState<Record<number, Owner[] | null>>({});
  const key = [...storeIds].sort((a, b) => a - b).join(',');

  useEffect(() => {
    let live = true;
    const wanted = key ? key.split(',').map(Number) : [];
    for (const id of wanted) {
      if (id in owners) continue;
      superApi.storeCard(id).then(
        (card) => {
          if (!live) return;
          const list = card.staff.filter((s) => s.role === 'owner' && s.is_active);
          setOwners((m) => ({ ...m, [id]: list }));
        },
        () => {
          if (live) setOwners((m) => ({ ...m, [id]: null }));
        }
      );
    }
    return () => {
      live = false;
    };
    // `owners` is read only to skip what is already known; a new read must not restart the effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return owners;
}

/** Has every store named been read — or failed to be? Until then a two-owner store may still look like a one-owner one. */
export function ownersKnown(owners: Record<number, Owner[] | null>, storeIds: readonly number[]): boolean {
  return storeIds.every((id) => id in owners);
}
