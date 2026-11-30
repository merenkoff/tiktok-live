// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useMemo } from 'react';
import type { AuditNames } from '../lib/auditWords';
import { useModuleCatalog } from '../shell/useModuleCatalog';
import { useSuperStores } from '../shell/useSuperStores';

/** Names for the codes of the journal, from what the super admin already holds. */
export function useAuditNames(): AuditNames {
  const stores = useSuperStores((s) => s.stores);
  const catalog = useModuleCatalog((s) => s.catalog);
  return useMemo(
    () => ({
      store: (id) => stores?.find((s) => s.id === id)?.name ?? null,
      module: (id) => catalog?.modules.find((m) => m.id === id)?.title ?? null,
    }),
    [stores, catalog]
  );
}
