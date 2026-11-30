// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PageHeader } from '../components/ui/Page';
import { RefreshCw, ShieldCheck } from '../platform/glyphs';
import { AuditList } from './audit/AuditList';
import { useAuditNames } from './audit/useAuditNames';
import { AUDIT_GROUPS, failedLoginsText } from './lib/auditWords';
import { useModuleCatalog } from './shell/useModuleCatalog';
import { useSuperStores } from './shell/useSuperStores';
import { superApi, superErrorText, type SuperAuditPage } from './superApi';
import { Button } from './ui/Button';
import { chipClass, FIELD } from './ui/classes';

const PAGE = 50;

/** «з 3 адрес», «з 1 адреси». */
/**
 * «Журнал дій» (TechDocs/POS_SUPER_ADMIN_V2.md, СА5): everything the super
 * admin did, newest first — which store and module, what changed, why, and
 * from which address. The view lives in the address (`?group=&store=&module=`),
 * so a link to «what happened to this store» can be sent.
 *
 * Until it existed an act left a line in the server's log, gone with the next
 * deploy: who turned a module off for a client last week had no answer.
 */
export function AuditPage() {
  const [search, setSearch] = useSearchParams();
  const group = search.get('group') ?? '';
  const storeId = Number(search.get('store')) || null;
  const moduleId = search.get('module') || null;
  const names = useAuditNames();
  const stores = useSuperStores((s) => s.stores);
  const loadStores = useSuperStores((s) => s.load);
  const loadCatalog = useModuleCatalog((s) => s.load);

  const [page, setPage] = useState<SuperAuditPage | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);

  useEffect(() => {
    void loadStores();
    void loadCatalog();
  }, [loadStores, loadCatalog]);

  const query = useCallback(
    (offset: number) => ({
      ...(group ? { group } : {}),
      ...(storeId ? { store_id: storeId } : {}),
      ...(moduleId ? { module_id: moduleId } : {}),
      limit: PAGE,
      offset,
    }),
    [group, storeId, moduleId]
  );

  const load = useCallback(async () => {
    setState('loading');
    try {
      setPage(await superApi.audit(query(0)));
      setState('ready');
    } catch (err) {
      if ((err as { response?: { status?: number } })?.response?.status === 404) return setState('missing');
      setError(superErrorText(err));
      setState('error');
    }
  }, [query]);

  useEffect(() => {
    void load();
  }, [load]);

  async function loadMore() {
    if (!page) return;
    setMore(true);
    try {
      const next = await superApi.audit(query(page.items.length));
      setPage({ ...next, items: [...page.items, ...next.items] });
    } catch (err) {
      setError(superErrorText(err));
      setState('error');
    } finally {
      setMore(false);
    }
  }

  function patch(next: Record<string, string | null>) {
    const params = new URLSearchParams(search);
    for (const [key, value] of Object.entries(next)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    setSearch(params, { replace: true });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Журнал дій"
        glyph={ShieldCheck}
        subtitle="Що робили в супер-адміні: у якому магазині й модулі, що змінилося, чому і з якої адреси."
        actions={
          <Button onClick={() => void load()} disabled={state === 'loading'}>
            <RefreshCw size={20} />
            Оновити
          </Button>
        }
      />

      {state === 'missing' ? (
        <p className="text-[15px] text-sq-muted">Сервер ще не веде журналу — оновіть API.</p>
      ) : (
        <>
          {page && page.failed_logins.count > 0 && (
            <p className="rounded-sq bg-amber-50 px-3 py-2 text-[14px] text-amber-900" role="note">
              {failedLoginsText(page.failed_logins.count, page.failed_logins.addresses)}{' '}
              <button type="button" className="font-semibold underline" onClick={() => patch({ group: 'login' })}>
                Показати входи
              </button>
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Розділ журналу">
            {AUDIT_GROUPS.map((g) => (
              <button
                key={g.value}
                type="button"
                aria-pressed={group === g.value}
                className={chipClass(group === g.value)}
                onClick={() => patch({ group: g.value || null })}
              >
                {g.label}
              </button>
            ))}
            <select
              aria-label="Магазин"
              value={storeId ?? ''}
              onChange={(e) => patch({ store: e.target.value || null })}
              className={`${FIELD} max-w-[240px] py-1.5 text-[14px]`}
            >
              <option value="">Усі магазини</option>
              {(stores ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          {(storeId || moduleId) && (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px] text-sq-secondary">
              {storeId && (
                <span>
                  Магазин:{' '}
                  <Link to={`/super/stores/${storeId}`} className="text-sq-blue hover:underline">
                    {names.store(storeId) ?? `#${storeId}`}
                  </Link>
                </span>
              )}
              {moduleId && (
                <span>
                  Модуль:{' '}
                  <Link to={`/super/modules/${moduleId}`} className="text-sq-blue hover:underline">
                    {names.module(moduleId) ?? moduleId}
                  </Link>
                </span>
              )}
              <button type="button" className="font-semibold text-sq-blue hover:underline" onClick={() => patch({ store: null, module: null })}>
                Показати все
              </button>
            </p>
          )}

          {state === 'error' && (
            <p role="alert" className="text-[15px] text-sq-danger">
              {error}
            </p>
          )}
          {state === 'loading' && !page && <p className="text-[15px] text-sq-muted">Завантаження…</p>}
          {page && page.items.length === 0 && state !== 'loading' && (
            <p className="text-[15px] text-sq-muted">Тут ще нічого немає. Кожна збережена дія в супер-адміні з’явиться в журналі сама.</p>
          )}
          {page && page.items.length > 0 && (
            <>
              <AuditList rows={page.items} names={names} />
              <div className="flex flex-wrap items-center gap-3 text-[14px] text-sq-muted">
                <span>
                  Показано {page.items.length} з {page.total}
                </span>
                {page.items.length < page.total && (
                  <Button disabled={more} onClick={() => void loadMore()}>
                    {more ? 'Завантажую…' : 'Показати ще'}
                  </Button>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
