// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The «Відбір» panel under the product list's search box: a row per article
// series the shop numbers its goods in («від 200», «від 52»), and the days the
// goods were entered. The owner types bare numbers — the series is the row, so
// neither the zeros nor the letter in front have to be typed. Above them,
// «Точний артикул»: articles matched whole, which the search box cannot do.

import {
  dayBefore,
  onlyDigits,
  withRange,
  type ArticleSeries,
  type Narrow,
} from '../lib/listNarrow';
import { captionClass } from './formStyles';
import { ukPlural } from '../../../lib/plural';

const QUICK_DAYS = [
  { label: 'Сьогодні', back: 0 },
  { label: '7 днів', back: 6 },
  { label: '30 днів', back: 29 },
] as const;

export function ListNarrowPanel({
  series,
  narrow,
  onChange,
}: {
  series: ArticleSeries[];
  narrow: Narrow;
  onChange: (next: Narrow) => void;
}) {
  // A range that came with the address for a series the list no longer has
  // still narrows, so it still gets a row to be seen and cleared in.
  const rows: ArticleSeries[] = [
    ...series,
    ...narrow.ranges
      .filter((range) => !series.some((s) => s.prefix === range.prefix))
      .map((range) => ({ prefix: range.prefix, count: 0, first: '', last: '' })),
  ];
  const today = new Date();

  return (
    <div className="rounded-xl bg-sq-sidebar px-3 py-3 space-y-3" data-testid="list-narrow">
      <div className="space-y-2">
        <p className={captionClass}>Точний артикул</p>
        <input
          type="search"
          className="sq-input !bg-sq-surface w-full max-w-md"
          aria-label="Точний артикул"
          placeholder="Напр. 0000164 або 0000164, т00052"
          autoComplete="off"
          spellCheck={false}
          value={narrow.exact ?? ''}
          onChange={(e) => onChange({ ...narrow, exact: e.target.value })}
        />
        <p className="text-[13px] text-sq-muted leading-snug">
          Лише товари з таким самим артикулом, не з частиною його. Кілька — через кому або пробіл.
        </p>
      </div>

      {rows.length > 0 && (
        <div className="space-y-2">
          <p className={captionClass}>Артикул</p>
          {rows.map((row) => {
            const range = narrow.ranges.find((r) => r.prefix === row.prefix);
            const name = row.prefix === '' ? 'лише цифри' : `«${row.prefix}…»`;
            return (
              <div key={row.prefix} className="flex flex-wrap items-center gap-2" data-testid={`narrow-series-${row.prefix}`}>
                <span className="w-44 max-w-full text-[14px] leading-snug">
                  {row.count > 0 ? (
                    <>
                      <span className="tabular-nums">
                        {row.first} … {row.last}
                      </span>
                      <span className="block text-[13px] text-sq-muted">
                        {row.count} {ukPlural(row.count, 'артикул', 'артикули', 'артикулів')}
                      </span>
                    </>
                  ) : (
                    <span className="text-sq-muted">Серія {name}</span>
                  )}
                </span>
                <label className="flex items-center gap-1.5 text-[14px] text-sq-secondary">
                  від
                  <input
                    className="sq-input !bg-sq-surface w-28 tabular-nums"
                    inputMode="numeric"
                    aria-label={`Артикул від, серія ${name}`}
                    placeholder="номер"
                    value={range?.from ?? ''}
                    onChange={(e) =>
                      onChange(withRange(narrow, { prefix: row.prefix, from: onlyDigits(e.target.value), to: range?.to ?? '' }))
                    }
                  />
                </label>
                <label className="flex items-center gap-1.5 text-[14px] text-sq-secondary">
                  до
                  <input
                    className="sq-input !bg-sq-surface w-28 tabular-nums"
                    inputMode="numeric"
                    aria-label={`Артикул до, серія ${name}`}
                    placeholder="останній"
                    value={range?.to ?? ''}
                    onChange={(e) =>
                      onChange(withRange(narrow, { prefix: row.prefix, from: range?.from ?? '', to: onlyDigits(e.target.value) }))
                    }
                  />
                </label>
              </div>
            );
          })}
        </div>
      )}

      <div className="space-y-2">
        <p className={captionClass}>Коли завели в програму</p>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-[14px] text-sq-secondary">
            від
            <input
              type="date"
              className="sq-input !bg-sq-surface w-44"
              aria-label="Заведено від"
              value={narrow.madeFrom}
              onChange={(e) => onChange({ ...narrow, madeFrom: e.target.value })}
            />
          </label>
          <label className="flex items-center gap-1.5 text-[14px] text-sq-secondary">
            до
            <input
              type="date"
              className="sq-input !bg-sq-surface w-44"
              aria-label="Заведено до"
              value={narrow.madeTo}
              onChange={(e) => onChange({ ...narrow, madeTo: e.target.value })}
            />
          </label>
          {QUICK_DAYS.map((quick) => (
            <button
              key={quick.label}
              type="button"
              className="sq-btn-quiet"
              onClick={() => onChange({ ...narrow, madeFrom: dayBefore(today, quick.back), madeTo: '' })}
            >
              {quick.label}
            </button>
          ))}
        </div>
        <p className="text-[13px] text-sq-muted leading-snug">
          Рахується і нова картка, і розмір чи колір, доданий у стару.
        </p>
      </div>
    </div>
  );
}
