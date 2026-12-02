// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { PageHeader, Segmented } from '../components/ui/Page';
import { verticalTitle } from '../lib/vertical';
import { Store } from '../platform/glyphs';
import { ChoiceQrImport } from './ChoiceQrImport';
import { RemoteKitchenLinks } from './RemoteKitchenLinks';
import { fiscalInfo, healthInfo } from './lib/storeList';
import { storeGroupPath } from './lib/storeGroups';
import { SUPER_STORES } from './shell/nav';
import { useKitchenNetwork } from './shell/useKitchenNetwork';
import { useSuperStores } from './shell/useSuperStores';
import { ModulesForm } from './store/ModulesForm';
import { PeopleShareForm } from './store/PeopleShareForm';
import { StoreBilling } from './store/StoreBilling';
import { StoreDomains } from './store/StoreDomains';
import { StoreOverview } from './store/StoreOverview';
import { superApi, type SuperStoreCard, type SuperStoreRow } from './superApi';
import { Pill } from './ui/Pill';

type Tab = 'overview' | 'modules' | 'billing' | 'shop' | 'kitchen' | 'import';

/**
 * One store's own page, `/super/stores/:id` (TechDocs/POS_SUPER_ADMIN_V2.md) —
 * in place of an editor unfolded inside a table row, where nine sections and
 * four separate save buttons shared one cell and a store could not be linked to.
 *
 * The header says what the list says about the store; the tabs — in the
 * address, `?tab=…` — are «Огляд» (the store's 360 card, СА2), «Модулі»,
 * «Білінг» (the operator's ledger of this store, СА8), «Інтернет-магазин»
 * where the store sells online (its storefront's domains, ІМ6), and for a place that
 * cooks «Віддалена кухня» and «Імпорт меню». Every tab stays
 * mounted while another is shown, so switching never throws away a half-typed
 * draft or a menu preview.
 *
 * The card is read beside the list's row and is the page's only extra request.
 * A server older than СА2 answers it with a 404: the page then has no «Огляд»
 * and opens on «Модулі», as it did before.
 */
export function StorePage() {
  const { id } = useParams();
  const storeId = Number(id);
  const { stores, error, load, upsert } = useSuperStores();
  const location = useLocation();
  const [search, setSearch] = useSearchParams();
  // `undefined` — still reading; `null` — the server has no card to give.
  const [card, setCard] = useState<SuperStoreCard | null | undefined>(undefined);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!Number.isInteger(storeId) || storeId <= 0) return undefined;
    let live = true;
    setCard(undefined);
    superApi
      .storeCard(storeId)
      .then((next) => {
        if (!live) return;
        setCard(next);
        // The card's row is the freshest: the list, the search and the header follow it.
        upsert(next.store);
      })
      .catch(() => live && setCard(null));
    return () => {
      live = false;
    };
  }, [storeId, upsert]);

  // A save anywhere on the page gives a new row: the list and the card both take
  // it, and the kitchen network is read again — its «не підключено модуль» and
  // its list of places that cook follow the modules, the status and the type of
  // business this page writes.
  const onSaved = useCallback(
    (row: SuperStoreRow) => {
      upsert(row);
      setCard((prev) => (prev ? { ...prev, store: row } : prev));
      useKitchenNetwork.getState().stale();
    },
    [upsert]
  );

  // «← Магазини» returns to the list as it was: its view, search and order.
  const list = (location.state as { list?: string } | null)?.list ?? '';
  const back = { to: `${SUPER_STORES}${list}`, label: 'Магазини' };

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
          <Link to={SUPER_STORES} className="font-semibold text-sq-blue hover:underline">
            До списку магазинів
          </Link>
        </p>
      </div>
    );
  }

  const cooks = store.vertical === 'cafe';
  // «Інтернет-магазин» (ІМ6): the storefront's domains, where the store sells online.
  const sellsOnline = Object.prototype.hasOwnProperty.call(store.module_remotes ?? {}, 'online-store');
  const hasOverview = card !== null;
  const tabs: Array<{ value: Tab; label: string }> = [
    ...(hasOverview ? [{ value: 'overview' as const, label: 'Огляд' }] : []),
    { value: 'modules', label: 'Модулі' },
    { value: 'billing', label: 'Білінг' },
    ...(sellsOnline ? [{ value: 'shop' as const, label: 'Інтернет-магазин' }] : []),
    ...(cooks
      ? [
          { value: 'kitchen' as const, label: 'Віддалена кухня' },
          { value: 'import' as const, label: 'Імпорт меню' },
        ]
      : []),
  ];
  const first = tabs[0].value;
  const asked = search.get('tab');
  const tab: Tab = tabs.some((t) => t.value === asked) ? (asked as Tab) : first;

  return (
    <div>
      <PageHeader title={store.name} glyph={Store} back={back} subtitle={<StoreFacts store={store} />} />

      {tabs.length > 1 && (
        <div className="mb-6">
          <Segmented
            ariaLabel="Розділ магазину"
            value={tab}
            options={tabs}
            onChange={(next) => setSearch(next === first ? '' : `tab=${next}`, { replace: true, state: location.state })}
          />
        </div>
      )}

      {hasOverview && (
        <Panel shown={tab === 'overview'}>
          {card ? (
            // `key`: the card's own fields (contact, note) start from this store's, never another's.
            <StoreOverview key={store.id} card={card} onSaved={onSaved} />
          ) : (
            <p className="text-[15px] text-sq-muted">Завантаження…</p>
          )}
        </Panel>
      )}
      {/* `key`: another store's page is another draft, never this one carried over. */}
      <Panel shown={tab === 'modules'}>
        <ModulesForm key={store.id} store={store} onSaved={onSaved} />
        <PeopleShareForm key={`people-${store.id}`} storeId={store.id} />
      </Panel>
      {/* Read when first opened, then kept: the ledger is one request the other tabs do not need. */}
      <LazyPanel shown={tab === 'billing'}>
        <StoreBilling key={store.id} store={store} />
      </LazyPanel>
      {sellsOnline && (
        <LazyPanel shown={tab === 'shop'}>
          <StoreDomains key={store.id} store={store} />
        </LazyPanel>
      )}
      {cooks && (
        <>
          <Panel shown={tab === 'kitchen'}>
            <RemoteKitchenLinks
              key={store.id}
              store={store}
              stores={stores}
              storeLink={(otherId, name) => (
                <Link to={`${SUPER_STORES}/${otherId}?tab=kitchen`} className="text-sq-blue hover:underline">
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

/** A panel that is not mounted until it is first shown, and stays mounted after. */
function LazyPanel({ shown, children }: { shown: boolean; children: ReactNode }) {
  const [opened, setOpened] = useState(shown);
  useEffect(() => {
    if (shown) setOpened(true);
  }, [shown]);
  return <div hidden={!shown}>{opened || shown ? children : null}</div>;
}

/** The store in one line of facts — what the list's row says, plus when it was opened. */
function StoreFacts({ store }: { store: SuperStoreRow }) {
  const health = healthInfo(store);
  const fiscal = fiscalInfo(store.fiscal);
  const created = new Date(store.created_at).toLocaleDateString('uk-UA', { day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-0.5">
      <span className="font-mono text-[14px] text-sq-secondary" data-testid="store-code">
        {store.slug} · #{store.id}
      </span>
      <Pill tone={health.tone}>{health.text}</Pill>
      <Pill tone="info">{verticalTitle(store.vertical)}</Pill>
      {fiscal ? <Pill tone={fiscal.tone}>ПРРО: {fiscal.text}</Pill> : <Pill>без ПРРО</Pill>}
      <Pill>персонал: {store.staff_count}</Pill>
      {store.live_tiktok_username && <TiktokPill store={store} />}
      {store.store_group && (
        <Link to={storeGroupPath(store.store_group.id)} className="hover:underline" data-testid="store-group">
          <Pill tone="info">мережа «{store.store_group.name}»</Pill>
        </Link>
      )}
      <span className="text-[14px] text-sq-muted">відкрито {created}</span>
    </div>
  );
}

/**
 * The store's TikTok account — and, when another store names it too, who:
 * one broadcast and one Nova Poshta key between them (track ДС). A store of
 * the same group is the same owner; any other may be using an account that
 * is not theirs, and is said in red.
 */
function TiktokPill({ store }: { store: SuperStoreRow }) {
  const account = (store.live_tiktok_username ?? '').trim().replace(/^@/, '');
  const shared = store.tiktok_shared_with ?? [];
  const foreign = shared.filter((o) => !o.same_group);
  if (shared.length === 0) return <Pill>TikTok: @{account}</Pill>;
  const names = shared.map((o) => `«${o.name}»`).join(', ');
  return (
    <span data-testid="tiktok-shared">
      {foreign.length > 0 ? (
        <Pill
          tone="danger"
          wrap
          title="Той самий акаунт указано в магазині іншого власника: один ефір і один ключ Нової Пошти на обох"
        >
          TikTok @{account} — також у {names}: чий акаунт?
        </Pill>
      ) : (
        <Pill tone="info" wrap title="Магазини однієї мережі: той самий власник">
          TikTok @{account} — також у {names} (та сама мережа)
        </Pill>
      )}
    </span>
  );
}
