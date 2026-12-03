// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Усі магазини» / «Усі заклади» — the group's day in the owner's cabinet,
// `/admin/stores` (TechDocs/POS_STORE_GROUPS.md, СК3): the same periods as
// «Сьогодні», the sum of every store of the group, how it was paid, a row per
// store with its own figures and its best sellers (Д11 — never mixed), the days
// of a longer window, «Перейти» into a store (СК2's switch) and, for a store
// of the same type of business, «Взяти меню» (СК4).
//
// «Сьогодні» asks for no dates: each store answers for its own today. The sum
// is the server's (`totals`): the average check is Σ net / Σ receipts, and a
// group in two currencies gets its rows and no sum.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { isNetworkError, useAuthStore } from '@pos/platform';
import { PageHeader, SectionHead, Segmented, Store } from '@pos/platform/ui';
import { PRESETS, deviceDay, periodLabel, presetWindow, type Preset } from '../lib/period';
import { fetchGroupSummary, type SummaryWindow } from '../lib/summaryApi';
import type { GroupStore, GroupSummary } from '../lib/types';
import {
  isGroupDay,
  mixedCurrencyNote,
  money,
  myStoresWords,
  paymentWord,
  receiptsText,
  sharePercent,
} from '../lib/words';

const statusOf = (err: unknown): number | undefined => (err as { response?: { status?: number } })?.response?.status;

function loadError(err: unknown): string {
  if (isNetworkError(err)) return 'Немає зв’язку з сервером — спробуйте ще раз.';
  if (statusOf(err) === 404) return 'Зведений день бачить лише власник кількох магазинів — і лише там, де його підключено.';
  return 'Не вдалося завантажити. Спробуйте ще раз.';
}

function Metric({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="rounded-xl bg-sq-sidebar px-[18px] py-4 flex flex-col gap-1.5" data-testid={testId}>
      <span className="text-[13px] font-medium text-sq-secondary">{label}</span>
      <span className="text-[26px] font-bold text-sq-heading tabular-nums leading-tight">{value}</span>
    </div>
  );
}

function StoreRow({
  store,
  data,
  busy,
  onSwitch,
  canCopyMenu,
}: {
  store: GroupStore;
  data: GroupSummary;
  busy: boolean;
  onSwitch: (store: GroupStore) => void;
  /** The same type of business as this store: its menu can be taken here (СК4, Д20). */
  canCopyMenu: boolean;
}) {
  const s = store.summary;
  const top = s.top_items.slice(0, 3).map((item) => item.product_name);
  return (
    <li className="py-3 shadow-[0_1px_0_#E6E8EC]" data-testid={`group-store-${store.id}`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="min-w-0 flex-1 text-base font-semibold text-sq-text truncate">
          {store.name}
          {store.current && <span className="ml-2 text-xs font-medium text-sq-muted">ви тут</span>}
        </span>
        <span className="text-[15px] font-bold text-sq-heading tabular-nums">{money(s.gross_cents, store.currency)}</span>
        {canCopyMenu && (
          <Link
            to={`/admin/stores/menu?from=${store.id}`}
            className="text-[14px] font-semibold text-sq-blue hover:underline"
            data-testid={`group-copy-menu-${store.id}`}
          >
            Взяти меню
          </Link>
        )}
        {!store.current && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onSwitch(store)}
            className="h-8 px-3 rounded-[9px] bg-white ring-1 ring-sq-divider text-[14px] font-semibold text-sq-blue hover:bg-sq-sidebar disabled:opacity-50"
          >
            Перейти
          </button>
        )}
      </div>
      <p className="mt-0.5 text-[13px] text-sq-secondary tabular-nums">
        {receiptsText(s.sales_count)} · середній {money(s.avg_check_cents, store.currency)}
        {s.refunded_cents > 0 && ` · повернення ${money(s.refunded_cents, store.currency)}`}
        {!data.mixed_currency && ` · ${sharePercent(store, data)} % виторгу`}
      </p>
      {top.length > 0 && <p className="mt-0.5 text-[13px] text-sq-muted truncate">Найкраще: {top.join(', ')}</p>}
    </li>
  );
}

export function StoresPage() {
  const switchStore = useAuthStore((s) => s.switchStore);
  const [preset, setPreset] = useState<Preset>('today');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [data, setData] = useState<GroupSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [switching, setSwitching] = useState<GroupStore | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);

  // Only the newest read fills the page: a slow «Місяць» landing after a quick
  // «Сьогодні» must not put the month back under the «Сьогодні» button.
  const seq = useRef(0);
  const load = useCallback(async (window: SummaryWindow) => {
    const mine = ++seq.current;
    setError(null);
    try {
      const next = await fetchGroupSummary(window);
      if (mine !== seq.current) return;
      setData(next);
      const current = next.stores.find((s) => s.current) ?? next.stores[0];
      setFrom(next.from ?? current?.summary.from ?? '');
      setTo(next.to ?? current?.summary.to ?? '');
    } catch (err) {
      if (mine !== seq.current) return;
      setError(loadError(err));
    }
  }, []);

  useEffect(() => {
    void load({});
  }, [load]);

  function applyPreset(next: Preset) {
    setPreset(next);
    if (next === 'custom') return;
    void load(presetWindow(next, deviceDay()));
  }

  async function goTo(store: GroupStore) {
    if (typeof switchStore !== 'function') return;
    setSwitching(store);
    setSwitchError(null);
    try {
      await switchStore(store.id);
      // The page is reloading into the other store; «Переходимо…» stays until it goes.
    } catch (err) {
      setSwitching(null);
      const text = (err as { response?: { data?: { error?: unknown } } })?.response?.data?.error;
      setSwitchError(typeof text === 'string' && text ? text : 'Не вдалося перейти. Спробуйте ще раз.');
    }
  }

  const words = myStoresWords(data?.stores ?? []);
  const invalidRange = preset === 'custom' && from > to;
  const title = preset === 'today' ? words.all : `${words.all} · ${PRESETS.find((p) => p.id === preset)?.title ?? ''}`;

  if (error && !data) {
    return (
      <div className="max-w-4xl">
        <PageHeader title={words.all} glyph={Store} />
        <p role="alert" className="text-[15px] text-sq-danger">
          {error}
        </p>
        <button type="button" onClick={() => void load({})} className="mt-3 text-[15px] font-semibold text-sq-blue hover:underline">
          Спробувати ще раз
        </button>
      </div>
    );
  }
  if (!data) return <p className="text-sq-secondary text-sm">Завантаження…</p>;

  const totals = data.totals;
  const hereVertical = data.stores.find((s) => s.current)?.vertical;
  const payments = totals?.payments ?? [];
  const paidCents = payments.reduce((sum, p) => sum + p.amount_cents, 0);
  const maxDay = Math.max(...(totals?.daily ?? []).map((d) => d.gross_cents), 1);

  return (
    <div className="space-y-7 max-w-4xl text-sq-text" data-testid="store-group-page">
      <PageHeader
        title={title}
        glyph={Store}
        subtitle={
          <>
            {data.group.name}
            {from && to && (
              <span className="text-sq-muted" data-testid="group-period">
                {' · '}
                {data.from ? periodLabel(from, to) : `сьогодні в кожного — ${periodLabel(from, to)}`}
              </span>
            )}
          </>
        }
      />

      {!isGroupDay(data) && (
        <p className="text-[15px] text-sq-secondary">У вашій групі поки один {words.one} — зводити нічого.</p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          value={preset}
          ariaLabel="Період"
          options={PRESETS.map((p) => ({ value: p.id, label: p.label }))}
          onChange={applyPreset}
        />
        {preset === 'custom' && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              aria-label="Від"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="h-9 rounded-[10px] bg-sq-empty px-3 text-[15px] border-0"
            />
            <span className="text-sq-muted">—</span>
            <input
              type="date"
              aria-label="До"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="h-9 rounded-[10px] bg-sq-empty px-3 text-[15px] border-0"
            />
            <button
              type="button"
              disabled={invalidRange || !from || !to}
              onClick={() => void load({ from, to })}
              className="pos-btn-primary h-9 px-4 rounded-[10px] text-[15px] disabled:opacity-50"
            >
              Показати
            </button>
          </div>
        )}
      </div>
      {invalidRange && <p className="text-sm text-sq-danger">«Від» не може бути пізніше «До»</p>}
      {error && (
        <p role="alert" className="text-[15px] text-sq-danger">
          {error}
        </p>
      )}

      {totals ? (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5" data-testid="group-stats">
            <Metric label="Виторг" value={money(totals.gross_cents, totals.currency)} testId="group-gross" />
            <Metric label="Чеків" value={String(totals.sales_count)} testId="group-count" />
            <Metric label="Середній чек" value={money(totals.avg_check_cents, totals.currency)} testId="group-avg" />
            <Metric label="Повернення" value={money(totals.refunded_cents, totals.currency)} testId="group-refunds" />
          </div>
          {totals.net_cents !== totals.gross_cents && (
            <p className="-mt-4 text-[13px] text-sq-muted tabular-nums">Чистий дохід {money(totals.net_cents, totals.currency)}</p>
          )}
        </>
      ) : (
        <p className="text-[15px] text-sq-secondary" data-testid="group-mixed">
          {mixedCurrencyNote(data.stores)}
        </p>
      )}

      <section aria-label={words.list}>
        <SectionHead title={words.list} count={data.stores.length} />
        <ul>
          {data.stores.map((store) => (
            <StoreRow
              key={store.id}
              store={store}
              data={data}
              busy={switching !== null}
              onSwitch={(s) => void goTo(s)}
              canCopyMenu={!store.current && store.vertical === hereVertical}
            />
          ))}
        </ul>
        {switching && (
          <p role="status" className="mt-2 text-[14px] text-sq-secondary">
            Переходимо в «{switching.name}»…
          </p>
        )}
        {switchError && (
          <p role="alert" className="mt-2 text-[14px] text-sq-danger">
            {switchError}
          </p>
        )}
      </section>

      {totals && payments.length > 0 && (
        <section aria-label="Оплати">
          <SectionHead title="Оплати разом" />
          <ul>
            {payments.map((p) => (
              <li key={p.method} className="min-h-10 py-1.5 flex items-center gap-3 shadow-[0_1px_0_#E6E8EC]">
                <span className="flex-1 text-[15px]">{paymentWord(p.method)}</span>
                <span className="text-[13px] text-sq-muted tabular-nums">
                  {paidCents > 0 ? `${Math.round((p.amount_cents / paidCents) * 100)} %` : ''}
                </span>
                <span className="w-32 text-right text-[15px] font-semibold tabular-nums">{money(p.amount_cents, totals.currency)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {totals && totals.daily.length > 1 && (
        <section aria-label="По днях">
          <SectionHead title="По днях" />
          <ul>
            {totals.daily.map((d) => (
              <li key={d.date} className="py-1.5 flex items-center gap-3" data-testid={`group-day-${d.date}`}>
                <span className="w-28 text-[14px] text-sq-secondary tabular-nums">{d.date.split('-').reverse().join('.')}</span>
                <span className="flex-1 h-2 rounded-full bg-sq-empty overflow-hidden" aria-hidden="true">
                  <span className="block h-full rounded-full bg-sq-blue" style={{ width: `${Math.round((d.gross_cents / maxDay) * 100)}%` }} />
                </span>
                <span className="w-32 text-right text-[14px] font-semibold tabular-nums">{money(d.gross_cents, totals.currency)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
