// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The group's day on the owner's «Сьогодні» — the host's `analytics.Panels`
// slot (TechDocs/POS_STORE_GROUPS.md, СК3): the takings of every store of the
// group together, and a row per store with its share.
//
// The window is the dashboard's. Its «Сьогодні» is the device's day, while the
// group's today is each store's own — a kitchen across a time zone may already
// be on tomorrow — so that one window asks the server for no dates at all. Any
// failure, and a group of one store, draws nothing: the dashboard is the
// host's screen, and «Усі магазини» is where a problem gets explained.

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { AnalyticsPanelProps } from '@pos/platform';
import { Store } from '@pos/platform/ui';
import { ALL_STORES_PATH } from '@host/lib/myStores';
import { deviceDay } from '../lib/period';
import { fetchGroupSummary } from '../lib/summaryApi';
import type { GroupSummary } from '../lib/types';
import { isGroupDay, mixedCurrencyNote, money, myStoresWords, receiptsText, sharePercent } from '../lib/words';

// The dashboard's own tile (grey, no shadow), as «Квіти» and «Під запис» draw it.
function Tile({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="rounded-xl bg-sq-sidebar px-4 py-3.5" data-testid={testId}>
      <p className="text-[13px] font-medium text-sq-secondary">{label}</p>
      <p className="mt-1 text-[22px] leading-tight font-bold text-sq-heading tabular-nums">{value}</p>
    </div>
  );
}

export default function GroupPanel({ from, to }: AnalyticsPanelProps) {
  const [data, setData] = useState<GroupSummary | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    setFailed(false);
    const today = from === to && from === deviceDay();
    fetchGroupSummary(today ? {} : { from, to })
      .then((next) => {
        if (live) setData(next);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [from, to]);

  if (failed || !isGroupDay(data)) return null;

  const words = myStoresWords(data.stores);
  const totals = data.totals;

  return (
    <section data-testid="store-group-panel">
      <div className="flex items-center justify-between gap-3 pb-1.5 mb-3 shadow-[0_1px_0_rgb(var(--sq-divider-rgb))]">
        <h3 className="flex items-center gap-2 text-[15px] font-bold text-sq-blue">
          <Store size={24} />
          {words.all}
        </h3>
        <Link to={ALL_STORES_PATH} className="text-[15px] font-semibold text-sq-blue hover:underline">
          Докладно
        </Link>
      </div>
      {totals ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Tile label="Виторг разом" value={money(totals.gross_cents, totals.currency)} testId="group-panel-gross" />
          <Tile label="Чеків" value={String(totals.sales_count)} testId="group-panel-count" />
          <Tile label="Середній чек" value={money(totals.avg_check_cents, totals.currency)} testId="group-panel-avg" />
        </div>
      ) : (
        <p className="text-[15px] text-sq-secondary" data-testid="group-panel-mixed">
          {mixedCurrencyNote(data.stores)}
        </p>
      )}
      <ul className="mt-3">
        {data.stores.map((store) => {
          const share = sharePercent(store, data);
          return (
            <li key={store.id} className="py-2 shadow-[0_1px_0_#E6E8EC]" data-testid={`group-panel-store-${store.id}`}>
              <div className="flex items-baseline gap-3">
                <span className={`min-w-0 flex-1 truncate text-[15px] ${store.current ? 'font-semibold' : ''} text-sq-text`}>
                  {store.name}
                  {store.current && <span className="ml-2 text-xs font-medium text-sq-muted">ви тут</span>}
                </span>
                <span className="text-[13px] text-sq-muted tabular-nums">{receiptsText(store.summary.sales_count)}</span>
                <span className="w-28 text-right text-[15px] font-semibold text-sq-text tabular-nums">
                  {money(store.summary.gross_cents, store.currency)}
                </span>
              </div>
              {totals && (
                <div className="mt-1.5 h-1.5 rounded-full bg-sq-empty overflow-hidden" aria-hidden="true">
                  <div className="h-full rounded-full bg-sq-blue" style={{ width: `${share}%` }} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
