// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The module catalog, read once for the whole super admin (СА3-А): a store's
// «Модулі» tab ticks modules off it, «Модулі та релізи» lists it and a module's
// page edits it — and each must see what another has just saved.
//
// `missing` is a server older than the catalog (its `GET /super/modules` is a
// 404): the pages then work as they did before it, typing an address by hand.

import { create } from 'zustand';
import { superApi, superErrorText, type SuperCatalogModule, type SuperModuleCatalog } from '../superApi';

interface ModuleCatalogState {
  catalog: SuperModuleCatalog | null;
  /** The server has no catalog at all. */
  missing: boolean;
  error: string | null;
  loading: boolean;
  load: (force?: boolean) => Promise<void>;
  /** A card the server just answered with: replaces its old self, or joins the list. */
  upsert: (module: SuperCatalogModule) => void;
  reset: () => void;
}

let inFlight: Promise<void> | null = null;

const statusOf = (err: unknown): number | undefined => (err as { response?: { status?: number } })?.response?.status;

export const useModuleCatalog = create<ModuleCatalogState>((set, get) => ({
  catalog: null,
  missing: false,
  error: null,
  loading: false,
  load: (force = false) => {
    if (inFlight) return inFlight;
    if (!force && (get().catalog || get().missing)) return Promise.resolve();
    set({ loading: true, error: null });
    inFlight = Promise.resolve()
      .then(() => superApi.modules())
      .then((catalog) => set({ catalog, missing: false, loading: false }))
      .catch((err) =>
        statusOf(err) === 404 ? set({ missing: true, loading: false }) : set({ error: superErrorText(err), loading: false })
      )
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  },
  upsert: (module) =>
    set((s) => {
      const catalog = s.catalog ?? { modules: [], unlisted: [] };
      const modules = catalog.modules.some((m) => m.id === module.id)
        ? catalog.modules.map((m) => (m.id === module.id ? module : m))
        : [...catalog.modules, module].sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id));
      return { catalog: { modules, unlisted: catalog.unlisted.filter((u) => u.module_id !== module.id) } };
    }),
  reset: () => {
    inFlight = null;
    set({ catalog: null, missing: false, error: null, loading: false });
  },
}));
