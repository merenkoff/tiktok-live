// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AuditList } from '../audit/AuditList';
import { useAuditNames } from '../audit/useAuditNames';
import { useModuleCatalog } from '../shell/useModuleCatalog';
import { superApi, type SuperAuditPage } from '../superApi';

const SHOWN = 8;

/**
 * «Історія дій» under a store's card (СА5): the last things the super admin
 * did to this store, with a way to the whole of it. `version` re-reads it after
 * an act made on this very page.
 *
 * Draws nothing on a server that keeps no journal, and nothing when the read
 * failed — the card above is the page, this is its footnote.
 */
export function StoreHistory({ storeId, version = 0 }: { storeId: number; version?: number }) {
  const names = useAuditNames();
  const loadCatalog = useModuleCatalog((s) => s.load);
  const [page, setPage] = useState<SuperAuditPage | null>(null);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  useEffect(() => {
    let alive = true;
    superApi
      .audit({ store_id: storeId, limit: SHOWN })
      .then((next) => {
        if (alive) setPage(next);
      })
      .catch(() => {
        if (alive) setPage(null);
      });
    return () => {
      alive = false;
    };
  }, [storeId, version]);

  if (!page) return null;
  return (
    <section aria-label="Історія дій" className="space-y-3 lg:col-span-2" data-testid="store-history">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h3 className="text-[15px] font-bold text-sq-blue">Історія дій</h3>
        {page.total > page.items.length && (
          <Link to={`/super/audit?store=${storeId}`} className="text-[14px] font-semibold text-sq-blue hover:underline">
            Уся історія магазину ({page.total})
          </Link>
        )}
      </div>
      {page.items.length === 0 ? (
        <p className="text-[14px] text-sq-muted">У супер-адміні з цим магазином ще нічого не робили.</p>
      ) : (
        <AuditList rows={page.items} names={names} hideStoreId={storeId} />
      )}
    </section>
  );
}
