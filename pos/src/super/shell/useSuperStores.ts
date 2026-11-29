// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The stores, read once for the whole super admin.
//
// Four places asked `GET /super/stores` on their own — the list, the repoint
// panel, the kitchen-link form inside every open editor, the new-store dialog —
// and none saw what another had just saved. One store holds the rows now: the
// list, a store's page, the search in the sidebar and «Модулі та релізи» read
// the same ones, and a save replaces its row for all of them.

import { create } from 'zustand';
import { superApi, superErrorText, type SuperStoreRow } from '../superApi';

interface SuperStoresState {
  stores: SuperStoreRow[] | null;
  error: string | null;
  loading: boolean;
  /** Reads the list unless it is already here; `force` reads it again. */
  load: (force?: boolean) => Promise<void>;
  /** A row the server just answered with: replaces its old self, or joins the list. */
  upsert: (row: SuperStoreRow) => void;
  reset: () => void;
}

let inFlight: Promise<void> | null = null;

export const useSuperStores = create<SuperStoresState>((set, get) => ({
  stores: null,
  error: null,
  loading: false,
  load: (force = false) => {
    if (inFlight) return inFlight;
    if (!force && get().stores) return Promise.resolve();
    set({ loading: true, error: null });
    inFlight = superApi
      .listStores()
      .then((stores) => set({ stores, loading: false }))
      .catch((err) => set({ error: superErrorText(err), loading: false }))
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  },
  upsert: (row) =>
    set((s) => {
      if (!s.stores) return { stores: [row] };
      return s.stores.some((x) => x.id === row.id)
        ? { stores: s.stores.map((x) => (x.id === row.id ? row : x)) }
        : { stores: [...s.stores, row] };
    }),
  reset: () => {
    inFlight = null;
    set({ stores: null, error: null, loading: false });
  },
}));
