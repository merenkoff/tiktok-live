// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader, SectionHead } from '../components/ui/Page';
import { ChefHat, Plus, RefreshCw } from '../platform/glyphs';
import { LinkRow, ReadyPills } from './kitchens/LinkRow';
import { LinkWizard } from './kitchens/LinkWizard';
import { useLinkActions } from './kitchens/useLinkActions';
import { groupNetwork, readiness } from './lib/kitchenLink';
import { storeGroupPath } from './lib/storeGroups';
import { SUPER_STORES } from './shell/nav';
import { useKitchenNetwork } from './shell/useKitchenNetwork';
import { useSuperStores } from './shell/useSuperStores';
import type { SuperNetworkStore } from './superApi';
import { Button } from './ui/Button';
import { Pill } from './ui/Pill';

const storeLink = (store: SuperNetworkStore | null, fallback: string) =>
  store ? (
    <Link to={`${SUPER_STORES}/${store.id}?tab=kitchen`} className="text-sq-text hover:text-sq-blue hover:underline">
      {store.name}
    </Link>
  ) : (
    fallback
  );

/**
 * «Кухні» (TechDocs/POS_SUPER_ADMIN_V2.md, СА4): the dark-kitchen network as it
 * is — each kitchen with the cafes it cooks for, what either end still lacks
 * and whether orders actually go — and the wizard that links two stores.
 *
 * Before it the network existed only as rows inside the tab of each store, one
 * end at a time, and a link said nothing about the module both stores need.
 */
export function KitchensPage() {
  const { network, missing, error, loading, load } = useKitchenNetwork();
  const loadStores = useSuperStores((s) => s.load);
  const [wizard, setWizard] = useState<{ kitchenId?: number; cafeId?: number } | null>(null);
  const actions = useLinkActions(network?.stores ?? []);

  useEffect(() => {
    void load();
  }, [load]);

  const grouped = useMemo(() => (network ? groupNetwork(network) : null), [network]);

  return (
    <div className="space-y-8">
      <PageHeader
        title="Кухні"
        glyph={ChefHat}
        subtitle="Віддалені кухні й точки, що продають їхні страви: хто для кого готує, чого бракує і чи йдуть замовлення."
        actions={
          <span className="flex flex-wrap gap-2">
            <Button onClick={() => void load(true)} disabled={loading}>
              <RefreshCw size={20} />
              Оновити
            </Button>
            {network && (
              <Button variant="primary" onClick={() => setWizard({})}>
                <Plus size={20} />
                Зв’язати кухню й точку
              </Button>
            )}
          </span>
        }
      />

      {missing && <p className="text-[15px] text-sq-muted">Сервер ще не вміє показувати мережу кухонь — оновіть API.</p>}
      {(error || actions.error) && (
        <p role="alert" className="text-[15px] text-sq-danger">
          {error ?? actions.error}
        </p>
      )}
      {!network && !missing && !error && <p className="text-[15px] text-sq-muted">Завантаження…</p>}

      {grouped && grouped.kitchens.length === 0 && (
        <p className="max-w-2xl text-[15px] text-sq-secondary">
          Зв’язок ще немає. Кухня — заклад, що готує; точка продає її страви своїм чеком і питає кухню, коли буде готово.
          {grouped.free.length >= 2 ? ' Оберіть двох і зв’яжіть їх.' : ' Для цього потрібні два заклади з кухнею (кафе, ресторан).'}
        </p>
      )}

      {grouped?.kitchens.map(({ store, cafes }) => (
        <section key={store.id} className="space-y-3" aria-label={`Кухня ${store.name}`} data-testid={`kitchen-${store.id}`}>
          <SectionHead
            title={store.name}
            count={cafes.length}
            action={
              <button type="button" className="inline-flex items-center gap-1 hover:underline" onClick={() => setWizard({ kitchenId: store.id })}>
                <Plus size={20} />
                Додати точку
              </button>
            }
          />
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[14px] text-sq-secondary">
            <Link to={`${SUPER_STORES}/${store.id}?tab=kitchen`} className="font-mono text-[13px] text-sq-muted hover:text-sq-blue hover:underline">
              {store.slug}
            </Link>
            {store.accepting ? (
              <Pill tone="ok">приймає замовлення{store.load_minutes > 0 ? ` · черга +${store.load_minutes} хв` : ''}</Pill>
            ) : null}
            {store.store_group && (
              <Link to={storeGroupPath(store.store_group.id)} className="hover:underline">
                <Pill tone="info">мережа «{store.store_group.name}»</Pill>
              </Link>
            )}
            <ReadyPills items={readiness(store, 'kitchen')} busy={actions.busy} onConnect={(modules) => actions.connect(store.id, modules)} />
          </p>
          <ul className="space-y-2">
            {cafes.map(({ link, store: cafe }) => (
              <LinkRow
                key={link.id}
                link={link}
                store={cafe}
                role="cafe"
                name={storeLink(cafe, `#${link.cafe_store_id}`)}
                busy={actions.busy}
                onConnect={actions.connect}
                onStatus={actions.setStatus}
                onRevoke={(l) => void actions.revoke(l)}
                onSettings={actions.openSettings}
              />
            ))}
          </ul>
        </section>
      ))}

      {grouped && grouped.free.length > 0 && (
        <section className="space-y-3" aria-label="Без зв’язки">
          <SectionHead title="Без зв’язки" count={grouped.free.length} />
          <p className="text-[14px] text-sq-muted">Заклади з кухнею, які ні для кого не готують і нікого не питають.</p>
          <ul className="flex flex-wrap gap-2">
            {grouped.free.map((store) => (
              <li key={store.id}>
                <Link
                  to={`${SUPER_STORES}/${store.id}?tab=kitchen`}
                  className="inline-flex items-center gap-2 rounded-sq bg-sq-empty/70 px-3 py-1.5 text-[14px] text-sq-text hover:bg-sq-empty"
                >
                  {store.name}
                  <span className="font-mono text-[12px] text-sq-muted">{store.slug}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {grouped && grouped.revoked.length > 0 && (
        <section className="space-y-3" aria-label="Відкликані зв’язки">
          <SectionHead title="Відкликані" count={grouped.revoked.length} />
          <ul className="space-y-1.5">
            {grouped.revoked.map(({ link, cafe, kitchen }) => (
              <li key={link.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[15px] text-sq-secondary" data-testid={`revoked-${link.id}`}>
                <span>
                  {storeLink(cafe, `#${link.cafe_store_id}`)} → {storeLink(kitchen, `#${link.kitchen_store_id}`)}
                </span>
                <Button
                  variant="link"
                  size="sm"
                  onClick={() => setWizard({ kitchenId: link.kitchen_store_id, cafeId: link.cafe_store_id })}
                >
                  Зв’язати знову
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {wizard && network && (
        <LinkWizard
          network={network}
          preset={wizard}
          onClose={() => setWizard(null)}
          onLinked={() => {
            void load(true);
            void loadStores(true);
          }}
        />
      )}
      {actions.overlays}
    </div>
  );
}
