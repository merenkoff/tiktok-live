// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// ЕФ8, П3: the desk tells the server what is in the frame. Opening or
// reloading a desk must not overwrite another device's frame; an empty server
// frame is filled once; the presenter's own change is sent.

import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FramePick } from './useFrame';

const setFrame = vi.fn(async (_productId: number | null, _code: string | null) => ({ live: true }));

vi.mock('../lib/deskApi', async () => {
  const real = await vi.importActual<typeof import('../lib/deskApi')>('../lib/deskApi');
  return {
    ...real,
    deskApi: { ...real.deskApi, setFrame: (p: number | null, c: string | null) => setFrame(p, c) },
  };
});

const { useFrameSync } = await import('./useFrame');

type Server = { product_id: number; code: string | null } | null | undefined;
interface Props {
  pick: FramePick | null;
  restored: boolean;
  active: boolean;
  broadcastId: number | null;
  server: Server;
}

function sync(initial: Props) {
  return renderHook((p: Props) => useFrameSync(p.pick, p.restored, p.active, p.broadcastId, p.server), {
    initialProps: initial,
  });
}

const DRESS: FramePick = { productId: 5, code: 'A12' };
const HAT: FramePick = { productId: 9, code: null };

beforeEach(() => setFrame.mockClear());

describe('useFrameSync (ЕФ8)', () => {
  it('leaves another device’s frame alone when a desk opens or reloads', async () => {
    const base: Props = { pick: null, restored: false, active: true, broadcastId: 1, server: { product_id: 9, code: null } };
    const hook = sync(base);
    // The stored pick arrives after the first render: that is no change of the frame.
    hook.rerender({ ...base, pick: DRESS, restored: true });
    hook.rerender({ ...base, pick: DRESS, restored: true });
    await Promise.resolve();
    expect(setFrame).not.toHaveBeenCalled();
  });

  it('fills an empty server frame once per broadcast', async () => {
    const base: Props = { pick: DRESS, restored: true, active: true, broadcastId: 1, server: null };
    const hook = sync(base);
    await waitFor(() => expect(setFrame).toHaveBeenCalledWith(5, 'A12'));
    hook.rerender({ ...base });
    await Promise.resolve();
    expect(setFrame).toHaveBeenCalledTimes(1);
    // A new broadcast starts with nothing in the frame: filled again.
    hook.rerender({ ...base, broadcastId: 2 });
    await waitFor(() => expect(setFrame).toHaveBeenCalledTimes(2));
  });

  it('sends the presenter’s change, and nothing while the setting is off or no broadcast is live', async () => {
    const base: Props = { pick: DRESS, restored: true, active: false, broadcastId: 1, server: { product_id: 5, code: 'A12' } };
    const hook = sync(base);
    hook.rerender({ ...base, pick: HAT });
    hook.rerender({ ...base, pick: HAT, broadcastId: null, active: true });
    await Promise.resolve();
    expect(setFrame).not.toHaveBeenCalled();

    // The setting on, the broadcast live: the frame this device shows is the change it sends.
    hook.rerender({ ...base, pick: HAT, active: true });
    await waitFor(() => expect(setFrame).toHaveBeenCalledWith(9, null));
    hook.rerender({ ...base, pick: null, active: true, server: { product_id: 9, code: null } });
    await waitFor(() => expect(setFrame).toHaveBeenLastCalledWith(null, null));
    expect(setFrame).toHaveBeenCalledTimes(2);
  });

  it('never fills from an older server that says nothing of the frame', async () => {
    sync({ pick: DRESS, restored: true, active: true, broadcastId: 1, server: undefined });
    await Promise.resolve();
    expect(setFrame).not.toHaveBeenCalled();
  });
});
