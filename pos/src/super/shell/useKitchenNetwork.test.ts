// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The one copy of the kitchen network (СА4): a read forced after a write is a
// NEW read, an older answer never overwrites a newer one or survives a reset,
// and a save elsewhere re-reads it only where somebody has read it.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { superApi, type SuperKitchenNetwork } from '../superApi';
import { netLink, netStore } from '../testing/kitchens';
import { useKitchenNetwork } from './useKitchenNetwork';

const before: SuperKitchenNetwork = { stores: [netStore()], links: [netLink()] };
const after: SuperKitchenNetwork = { stores: [netStore()], links: [netLink({ status: 'revoked' })] };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

afterEach(() => {
  vi.restoreAllMocks();
  useKitchenNetwork.getState().reset();
});

describe('useKitchenNetwork', () => {
  it('a forced read after a write is its own read: the older answer cannot win', async () => {
    const first = deferred<SuperKitchenNetwork>();
    const second = deferred<SuperKitchenNetwork>();
    const read = vi.spyOn(superApi, 'kitchenNetwork').mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { load } = useKitchenNetwork.getState();

    const opening = load();
    // Two loads without force share one read.
    expect(load()).toBe(opening);
    const afterWrite = load(true);
    await Promise.resolve();
    expect(read).toHaveBeenCalledTimes(2);

    second.resolve(after);
    await afterWrite;
    first.resolve(before);
    await opening;
    expect(useKitchenNetwork.getState().network).toBe(after);
  });

  it('an answer that lands after a reset is dropped', async () => {
    const pending = deferred<SuperKitchenNetwork>();
    vi.spyOn(superApi, 'kitchenNetwork').mockReturnValueOnce(pending.promise);
    const read = useKitchenNetwork.getState().load();
    useKitchenNetwork.getState().reset();
    pending.resolve(before);
    await read;
    expect(useKitchenNetwork.getState().network).toBeNull();
  });

  it('a save elsewhere re-reads the network only once somebody has read it', async () => {
    const read = vi.spyOn(superApi, 'kitchenNetwork').mockResolvedValueOnce(before).mockResolvedValueOnce(after);
    useKitchenNetwork.getState().stale();
    expect(read).not.toHaveBeenCalled();

    await useKitchenNetwork.getState().load();
    useKitchenNetwork.getState().stale();
    await vi.waitFor(() => expect(useKitchenNetwork.getState().network).toBe(after));
    expect(read).toHaveBeenCalledTimes(2);
  });
});
