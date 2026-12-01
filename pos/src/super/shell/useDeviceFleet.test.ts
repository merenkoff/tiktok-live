// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The one copy of the tills registry (СА6): «Оновити» is a NEW read, an older
// answer never overwrites a newer one or survives a reset (a re-login), and a
// stale read never clears the flight of the read that replaced it.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { superApi, type SuperDeviceFleet } from '../superApi';
import { device, fleet } from '../testing/devices';
import { useDeviceFleet } from './useDeviceFleet';

const before: SuperDeviceFleet = fleet([device({ id: 1 })]);
const after: SuperDeviceFleet = fleet([device({ id: 1 }), device({ id: 2 })]);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

afterEach(() => {
  vi.restoreAllMocks();
  useDeviceFleet.getState().reset();
});

describe('useDeviceFleet', () => {
  it('a forced read is its own read: the older answer cannot win', async () => {
    const first = deferred<SuperDeviceFleet>();
    const second = deferred<SuperDeviceFleet>();
    const read = vi.spyOn(superApi, 'devices').mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { load } = useDeviceFleet.getState();

    const opening = load();
    // Two loads without force share one read.
    expect(load()).toBe(opening);
    const refreshed = load(true);
    await Promise.resolve();
    expect(read).toHaveBeenCalledTimes(2);

    second.resolve(after);
    await refreshed;
    first.resolve(before);
    await opening;
    expect(useDeviceFleet.getState().fleet).toBe(after);
    expect(useDeviceFleet.getState().loading).toBe(false);
  });

  it('an answer that lands after a reset is dropped, and does not end the next read’s flight', async () => {
    const stale = deferred<SuperDeviceFleet>();
    const fresh = deferred<SuperDeviceFleet>();
    const read = vi.spyOn(superApi, 'devices').mockReturnValueOnce(stale.promise).mockReturnValueOnce(fresh.promise);

    const old = useDeviceFleet.getState().load();
    useDeviceFleet.getState().reset();
    const next = useDeviceFleet.getState().load();

    stale.resolve(before);
    await old;
    expect(useDeviceFleet.getState().fleet).toBeNull();
    // The read after the reset is still the one in flight: a second load shares it.
    expect(useDeviceFleet.getState().load()).toBe(next);
    expect(read).toHaveBeenCalledTimes(2);

    fresh.resolve(after);
    await next;
    expect(useDeviceFleet.getState().fleet).toBe(after);
  });
});
