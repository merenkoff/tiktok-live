// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The kitchen network, read once for the whole super admin (СА4): the «Кухні»
// page draws it, the linking wizard picks from it, and a store's «Віддалена
// кухня» tab reads its own links out of it — each after what another saved.
//
// `missing` is a server older than the network (a 404): «Кухні» then asks for a
// newer API, and a store's tab keeps the form it always had.

import { create } from 'zustand';
import { superApi, superErrorText, type SuperKitchenNetwork } from '../superApi';

interface KitchenNetworkState {
  network: SuperKitchenNetwork | null;
  missing: boolean;
  error: string | null;
  loading: boolean;
  load: (force?: boolean) => Promise<void>;
  reset: () => void;
}

let inFlight: Promise<void> | null = null;

const statusOf = (err: unknown): number | undefined => (err as { response?: { status?: number } })?.response?.status;

export const useKitchenNetwork = create<KitchenNetworkState>((set, get) => ({
  network: null,
  missing: false,
  error: null,
  loading: false,
  load: (force = false) => {
    if (inFlight) return inFlight;
    if (!force && (get().network || get().missing)) return Promise.resolve();
    set({ loading: true, error: null });
    inFlight = Promise.resolve()
      .then(() => superApi.kitchenNetwork())
      .then((network) => set({ network, missing: false, loading: false }))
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
    set({ network: null, missing: false, error: null, loading: false });
  },
}));
