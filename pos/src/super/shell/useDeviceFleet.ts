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
  load: (force?: boolean) => Promise<void>;
  reset: () => void;
}

let inFlight: Promise<void> | null = null;

const statusOf = (err: unknown): number | undefined => (err as { response?: { status?: number } })?.response?.status;

export const useDeviceFleet = create<DeviceFleetState>((set, get) => ({
  fleet: null,
  missing: false,
  error: null,
  loading: false,
  load: (force = false) => {
    if (inFlight) return inFlight;
    if (!force && (get().fleet || get().missing)) return Promise.resolve();
    set({ loading: true, error: null });
    inFlight = Promise.resolve()
      .then(() => superApi.devices())
      .then((fleet) => set({ fleet, missing: false, loading: false }))
      .catch((err) =>
        statusOf(err) === 404 ? set({ missing: true, loading: false }) : set({ error: superErrorText(err), loading: false })
      )
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  },
  reset: () => {
    inFlight = null;
    set({ fleet: null, missing: false, error: null, loading: false });
  },
}));
