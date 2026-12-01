// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The tills of every store, read once for the super admin (СА6): «Пристрої»
// lists them and the rollout dialog counts the ones a release would leave
// without the module.
//
// `missing` is a server older than the registry (its `GET /super/devices` is a
// 404): the page says so, and the dialog keeps its warning in words.

import { create } from 'zustand';
import { superApi, superErrorText, type SuperDeviceFleet } from '../superApi';

interface DeviceFleetState {
  fleet: SuperDeviceFleet | null;
  missing: boolean;
  error: string | null;
  loading: boolean;
  /** Reads the fleet unless it is here; `force` always starts a NEW read. */
  load: (force?: boolean) => Promise<void>;
  reset: () => void;
}

let inFlight: Promise<void> | null = null;
// Every read takes a number, a reset bumps it too: only the newest read may
// write its answer, so a read from before a re-login neither puts an old fleet
// back nor clears the flight of the read that replaced it.
let seq = 0;

const statusOf = (err: unknown): number | undefined => (err as { response?: { status?: number } })?.response?.status;

export const useDeviceFleet = create<DeviceFleetState>((set, get) => ({
  fleet: null,
  missing: false,
  error: null,
  loading: false,
  load: (force = false) => {
    if (!force && inFlight) return inFlight;
    if (!force && (get().fleet || get().missing)) return Promise.resolve();
    const mine = ++seq;
    set({ loading: true, error: null });
    const read: Promise<void> = Promise.resolve()
      .then(() => superApi.devices())
      .then(
        (fleet) => {
          if (mine === seq) set({ fleet, missing: false, loading: false });
        },
        (err) => {
          if (mine !== seq) return;
          if (statusOf(err) === 404) set({ missing: true, loading: false });
          else set({ error: superErrorText(err), loading: false });
        }
      )
      .finally(() => {
        if (inFlight === read) inFlight = null;
      });
    inFlight = read;
    return read;
  },
  reset: () => {
    seq += 1;
    inFlight = null;
    set({ fleet: null, missing: false, error: null, loading: false });
  },
}));
