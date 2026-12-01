// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PageHeader } from '../components/ui/Page';
import { VERTICAL_OPTIONS, verticalTitle } from '../lib/vertical';
import { ChevronRight, Plus, RefreshCw, Search, Store } from '../platform/glyphs';
import type { SuperStoreRow } from './superApi';
import { NewStoreDialog } from './NewStoreDialog';
import {
  STORE_SORTS,
  STORE_VIEWS,
  countByVertical,
  countByView,
  fiscalInfo,
  filterStores,
  healthInfo,
  inView,
  readStoreParams,
  remoteVersions,
  sortStores,
  writeStoreParams,
  type StoreListParams,
} from './lib/storeList';
import { handoverPasswordText } from './lib/storeGroups';
import { SUPER_STORES } from './shell/nav';
import { useKitchenNetwork } from './shell/useKitchenNetwork';
import { useSuperStores } from './shell/useSuperStores';
import { Button } from './ui/Button';
import { CELL, FIELD, INPUT, ROW, chipClass } from './ui/classes';
import { Pill } from './ui/Pill';
import { NoteRow, TableFrame, Th } from './ui/Table';

/**
 * «Магазини» — every store of this deployment, found in a second.
 *
 * One row per store, with what tells the operator whether to worry: how it is
 * doing — the server's word and the sentence behind it (СА2) — its receipts
 * of the week, what it sells, whether it fiscalises, which module versions it
 * runs. The views on top («Потребують уваги», «Клієнти», «Підключаються»,
 * «Демо»…), the search, the type and ПРРО filters and the order live in the
 * address, so a reload or «← Магазини» from a store's page lands on the same
 * list. A row opens the store's own page (`/super/stores/:id`).
 */
export function StoresPage() {
  const { stores, error, loading, load, upsert } = useSuperStores();
  const [search, setSearch] = useSearchParams();
  const params = useMemo(() => readStoreParams(search), [search]);
  const [creating, setCreating] = useState(false);
  // What to hand the new owner: never the password, which only the super admin typed.
  const [handover, setHandover] = useState<{ store: SuperStoreRow; login: string } | null>(null);

  useEffect(() => {
    void load();
  }, [load]);

  function patch(next: Partial<StoreListParams>) {
    setSearch(writeStoreParams({ ...params, ...next }).replace(/^\?/, ''), { replace: true });
  }

  const shown = useMemo(() => (stores ? sortStores(filterStores(stores, params), params.sort) : []), [stores, params]);
  const byView = useMemo(() => countByView(stores ?? []), [stores]);
  // The type chips count the stores of the chosen view, so a chip never promises rows the view hides.
  const byVertical = useMemo(() => countByVertical((stores ?? []).filter((s) => inView(s, params.view))), [stores, params.view]);
  const filtered = params.q.trim() !== '' || params.vertical !== '' || params.fiscal !== '' || params.view !== '';
  const back = writeStoreParams(params);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Магазини"
        glyph={Store}
        subtitle={
          stores
            ? `${stores.length} у цій інсталяції. Зміни модулів каси підхоплюють після наступного входу — на вебі з’явиться «Перезавантажити».`
            : 'Завантаження…'
        }
        actions={
          <>
            <Button onClick={() => void load(true)} disabled={loading}>
              <RefreshCw size={20} />
              Оновити
            </Button>
            <Button variant="primary" disabled={!stores} onClick={() => setCreating(true)}>
              <Plus size={20} />
              Новий магазин
            </Button>
          </>
        }
      />

      {handover && (
        <div role="status" className="flex items-start gap-3 rounded-card bg-sq-success/10 px-4 py-3.5 text-[15px] text-sq-text">
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-semibold">Магазин «{handover.store.name}» відкрито.</p>
            <p className="text-sq-secondary">
              Передайте власнику: адреса <span className="font-mono text-sq-text">{window.location.host}</span>, код магазину{' '}
              <span className="font-mono text-sq-text">{handover.store.slug}</span>, логін{' '}
              <span className="font-mono text-sq-text">{handover.login}</span>. {handoverPasswordText(handover.store)}
            </p>
            <Link to={`${SUPER_STORES}/${handover.store.id}`} className="inline-block font-semibold text-sq-blue hover:underline">
              Відкрити магазин
            </Link>
          </div>
          <Button variant="link" onClick={() => setHandover(null)}>
            Закрити
          </Button>
        </div>
      )}

      {error && (
        <p role="alert" className="text-[15px] text-sq-danger">
          {error}
        </p>
      )}

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Вигляд">
        {STORE_VIEWS.map((v) => (
          <button
            key={v.value || 'all'}
            type="button"
            aria-pressed={params.view === v.value}
            className={chipClass(params.view === v.value)}
            onClick={() => patch({ view: v.value })}
          >
            {v.label} <span className="tabular-nums opacity-70">{byView[v.value]}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <Search size={16} className="pointer-events-none absolute left-3 top-[11px] text-sq-muted" />
          <input
            type="search"
            aria-label="Пошук магазину"
            placeholder="Назва, код або номер"
            value={params.q}
            onChange={(e) => patch({ q: e.target.value })}
            className={`${INPUT} pl-9`}
          />
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Тип бізнесу">
          <button type="button" aria-pressed={params.vertical === ''} className={chipClass(params.vertical === '')} onClick={() => patch({ vertical: '' })}>
            Усі типи
          </button>
          {VERTICAL_OPTIONS.filter((v) => byVertical[v.id]).map((v) => (
            <button
              key={v.id}
              type="button"
              aria-pressed={params.vertical === v.id}
              className={chipClass(params.vertical === v.id)}
              onClick={() => patch({ vertical: params.vertical === v.id ? '' : v.id })}
            >
              {v.title} <span className="tabular-nums opacity-70">{byVertical[v.id]}</span>
            </button>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          <select
            aria-label="ПРРО"
            value={params.fiscal}
            onChange={(e) => patch({ fiscal: e.target.value as StoreListParams['fiscal'] })}
            className={`${FIELD} w-auto`}
          >
            <option value="">ПРРО: усі</option>
            <option value="on">З ПРРО</option>
            <option value="off">Без ПРРО</option>
          </select>
          <select
            aria-label="Порядок"
            value={params.sort}
            onChange={(e) => patch({ sort: e.target.value as StoreListParams['sort'] })}
            className={`${FIELD} w-auto`}
          >
            {STORE_SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                Спочатку: {s.label.toLowerCase()}
              </option>
            ))}
          </select>
        </div>
      </div>

      <TableFrame minWidth={980}>
        <thead>
          <tr>
            <Th>Магазин</Th>
            <Th>Стан</Th>
            <Th right>Чеків за тиждень</Th>
            <Th>Тип</Th>
            <Th>ПРРО</Th>
            <Th>Онлайн-модулі</Th>
            <Th />
          </tr>
        </thead>
        <tbody>
          {shown.map((s) => {
            const health = healthInfo(s);
            const fiscal = fiscalInfo(s.fiscal);
            const stuck = s.fiscal_attention ? s.fiscal_attention.docs + s.fiscal_attention.sessions + s.fiscal_attention.shifts : 0;
            const remotes = remoteVersions(s);
            return (
              <tr key={s.id} className={ROW} data-testid={`store-row-${s.id}`}>
                <td className={CELL}>
                  <Link
                    to={`${SUPER_STORES}/${s.id}`}
                    state={{ list: back }}
                    className="font-semibold text-sq-text hover:text-sq-blue hover:underline"
                  >
                    {s.name}
                  </Link>
                  <div className="text-[13px] text-sq-muted">
                    {s.slug} · #{s.id}
                    {s.live_tiktok_username ? ` · @${s.live_tiktok_username}` : ''}
                  </div>
                </td>
                <td className={CELL}>
                  <Pill tone={health.tone}>{health.text}</Pill>
                  {health.reason && <div className="mt-1 max-w-[16rem] text-[13px] leading-snug text-sq-muted">{health.reason}</div>}
                </td>
                <td className={`${CELL} text-right tabular-nums`}>{s.activity ? s.activity.receipts_7d : '—'}</td>
                <td className={`${CELL} whitespace-nowrap`}>{verticalTitle(s.vertical)}</td>
                <td className={CELL}>
                  {fiscal ? <Pill tone={stuck > 0 ? 'danger' : fiscal.tone}>{fiscal.text}{stuck > 0 ? ` · зависло ${stuck}` : ''}</Pill> : <span className="text-sq-muted">—</span>}
                </td>
                <td className={CELL}>
                  {remotes.length === 0 ? (
                    <span className="text-sq-muted">—</span>
                  ) : (
                    <div className="flex flex-wrap gap-1">
                      {remotes.map((r) => (
                        <Pill key={r.id} title={r.own ? `${r.url} — власне джерело вбудованого модуля` : r.url}>
                          {r.version ? `${r.id} ${r.version}` : r.id}
                        </Pill>
                      ))}
                    </div>
                  )}
                </td>
                <td className={`${CELL} text-right`}>
                  <Link
                    to={`${SUPER_STORES}/${s.id}`}
                    state={{ list: back }}
                    aria-label={`Відкрити ${s.name}`}
                    className="inline-grid h-8 w-8 place-items-center rounded-full text-sq-muted hover:bg-sq-empty hover:text-sq-text"
                  >
                    <ChevronRight size={20} />
                  </Link>
                </td>
              </tr>
            );
          })}
          {!stores && !error && <NoteRow colSpan={7}>Завантаження…</NoteRow>}
          {stores && shown.length === 0 && (
            <NoteRow colSpan={7}>
              {filtered ? (
                <>
                  За цими умовами магазинів немає.{' '}
                  <button type="button" className="font-semibold text-sq-blue hover:underline" onClick={() => setSearch('', { replace: true })}>
                    Скинути фільтри
                  </button>
                </>
              ) : (
                'Магазинів ще немає — відкрийте перший кнопкою «Новий магазин».'
              )}
            </NoteRow>
          )}
        </tbody>
      </TableFrame>

      {creating && stores && (
        <NewStoreDialog
          stores={stores}
          onClose={() => setCreating(false)}
          onCreated={(store, login) => {
            upsert(store);
            // A new place that cooks is one the linking wizard may offer.
            useKitchenNetwork.getState().stale();
            setCreating(false);
            setHandover({ store, login });
          }}
        />
      )}
    </div>
  );
}
