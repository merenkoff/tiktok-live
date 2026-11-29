// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, type ReactNode } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { PageHeader, Segmented } from '../components/ui/Page';
import { verticalTitle } from '../lib/vertical';
import { Store } from '../platform/glyphs';
import { ChoiceQrImport } from './ChoiceQrImport';
import { RemoteKitchenLinks } from './RemoteKitchenLinks';
import { fiscalInfo, lastSaleInfo } from './lib/storeList';
import { useSuperStores } from './shell/useSuperStores';
import { ModulesForm } from './store/ModulesForm';
import type { SuperStoreRow } from './superApi';
import { Pill } from './ui/Pill';

type Tab = 'modules' | 'kitchen' | 'import';

/**
 * One store's own page, `/super/stores/:id` (TechDocs/POS_SUPER_ADMIN_V2.md,
 * СА1) — in place of an editor unfolded inside a table row, where nine
 * sections and four separate save buttons shared one cell and a store could
 * not be linked to.
 *
 * The header says what the list says about the store; the tabs — in the
 * address, `?tab=…` — are «Модулі», and for a place that cooks «Віддалена
 * кухня» and «Імпорт меню». Every tab stays mounted while another is shown,
 * so switching never throws away a half-typed draft or a menu preview.
 * СА2 adds the tabs that need new data: sales, ПРРО, staff, guests.
 */
export function StorePage() {
  const { id } = useParams();
  const storeId = Number(id);
  const { stores, error, load, upsert } = useSuperStores();
  const location = useLocation();
  const [search, setSearch] = useSearchParams();

  useEffect(() => {
    void load();
  }, [load]);

  // «← Магазини» returns to the list as it was: its search, chips and order.
  const list = (location.state as { list?: string } | null)?.list ?? '';
  const back = { to: `/super${list}`, label: 'Магазини' };

  if (!stores) {
    return (
      <div className="space-y-4">
        <PageHeader title="Магазин" glyph={Store} back={back} />
        {error ? (
          <p role="alert" className="text-[15px] text-sq-danger">
            {error}
          </p>
        ) : (
          <p className="text-[15px] text-sq-muted">Завантаження…</p>
        )}
      </div>
    );
  }

  const store = stores.find((s) => s.id === storeId);
  if (!store) {
    return (
      <div className="space-y-4">
        <PageHeader title="Магазин не знайдено" glyph={Store} back={back} />
        <p className="text-[15px] text-sq-secondary">
          Магазину з номером «{id}» у цій інсталяції немає.{' '}
          <Link to="/super" className="font-semibold text-sq-blue hover:underline">
            До списку магазинів
          </Link>
        </p>
      </div>
    );
  }

  const cooks = store.vertical === 'cafe';
  const tabs: Array<{ value: Tab; label: string }> = [
    { value: 'modules', label: 'Модулі' },
    ...(cooks
      ? [
          { value: 'kitchen' as const, label: 'Віддалена кухня' },
          { value: 'import' as const, label: 'Імпорт меню' },
        ]
      : []),
  ];
  const asked = search.get('tab');
  const tab: Tab = tabs.some((t) => t.value === asked) ? (asked as Tab) : 'modules';

  return (
    <div>
      <PageHeader title={store.name} glyph={Store} back={back} subtitle={<StoreFacts store={store} />} />

      {tabs.length > 1 && (
        <div className="mb-6">
          <Segmented
            ariaLabel="Розділ магазину"
            value={tab}
            options={tabs}
            onChange={(next) => setSearch(next === 'modules' ? '' : `tab=${next}`, { replace: true, state: location.state })}
          />
        </div>
      )}

      {/* `key`: another store's page is another draft, never this one carried over. */}
      <Panel shown={tab === 'modules'}>
        <ModulesForm key={store.id} store={store} onSaved={upsert} />
      </Panel>
      {cooks && (
        <>
          <Panel shown={tab === 'kitchen'}>
            <RemoteKitchenLinks
              key={store.id}
              store={store}
              stores={stores}
              storeLink={(otherId, name) => (
                <Link to={`/super/stores/${otherId}?tab=kitchen`} className="text-sq-blue hover:underline">
                  {name}
                </Link>
              )}
            />
          </Panel>
          <Panel shown={tab === 'import'}>
            <ChoiceQrImport key={store.id} store={store} />
          </Panel>
        </>
      )}
    </div>
  );
}

function Panel({ shown, children }: { shown: boolean; children: ReactNode }) {
  return <div hidden={!shown}>{children}</div>;
}

/** The store in one line of facts — what the list's row says, plus when it was opened. */
function StoreFacts({ store }: { store: SuperStoreRow }) {
  const sale = lastSaleInfo(store.last_sale_at);
  const fiscal = fiscalInfo(store.fiscal);
  const created = new Date(store.created_at).toLocaleDateString('uk-UA', { day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-0.5">
      <span className="font-mono text-[14px] text-sq-secondary" data-testid="store-code">
        {store.slug} · #{store.id}
      </span>
      <Pill tone="info">{verticalTitle(store.vertical)}</Pill>
      {fiscal ? <Pill tone={fiscal.tone}>ПРРО: {fiscal.text}</Pill> : <Pill>без ПРРО</Pill>}
      <Pill tone={sale.tone}>продаж: {sale.text}</Pill>
      <Pill>персонал: {store.staff_count}</Pill>
      {store.live_tiktok_username && <Pill>TikTok: @{store.live_tiktok_username}</Pill>}
      <span className="text-[14px] text-sq-muted">відкрито {created}</span>
    </div>
  );
}
