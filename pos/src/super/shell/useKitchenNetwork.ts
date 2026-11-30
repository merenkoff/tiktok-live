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
  /**
   * Reads the network unless it is here; `force` always starts a NEW read —
   * the caller has just written, so a read already on its way may predate that.
   */
  load: (force?: boolean) => Promise<void>;
  /**
   * Something the network shows changed elsewhere — a store's modules, status or
   * type of business. Read it again if anyone has read it; otherwise the first
   * page that needs it reads it fresh anyway.
   */
  stale: () => void;
  reset: () => void;
}

let inFlight: Promise<void> | null = null;
// Every read takes a number, a reset bumps it too: only the newest read may
// write its answer, so neither an older read nor one from before a re-login
// puts an old network back.
let seq = 0;

const statusOf = (err: unknown): number | undefined => (err as { response?: { status?: number } })?.response?.status;

export const useKitchenNetwork = create<KitchenNetworkState>((set, get) => ({
  network: null,
  missing: false,
  error: null,
  loading: false,
  load: (force = false) => {
    if (!force && inFlight) return inFlight;
    if (!force && (get().network || get().missing)) return Promise.resolve();
    const mine = ++seq;
    set({ loading: true, error: null });
    const read: Promise<void> = Promise.resolve()
      .then(() => superApi.kitchenNetwork())
      .then(
        (network) => {
          if (mine === seq) set({ network, missing: false, loading: false });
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
  stale: () => {
    if (get().network || inFlight) void get().load(true);
  },
  reset: () => {
    seq += 1;
    inFlight = null;
    set({ network: null, missing: false, error: null, loading: false });
  },
}));
