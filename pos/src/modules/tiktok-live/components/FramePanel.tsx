// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com


// «Зараз у кадрі» (ЕФ3, TechDocs/POS_LIVE_DESK.md §6.1): the product the host
// is showing — found by its code, a scan or words — with every size and what
// is free right now, the queue beside it, and one sentence she can say.

import { useState, type FormEvent, type ReactNode } from 'react';
import { deskApi, deskError } from '../lib/deskApi';
import { cellLabel, frameHint, framePrice, frameRows } from '../lib/deskWords';
import type { FramePick } from '../hooks/useFrame';
import type { PrepItem } from '../lib/prepList';
import type { LiveFindItem, LiveFrame } from '../types';
import { Search, X } from '@pos/platform/ui';

interface FramePanelProps {
  frame: LiveFrame | null;
  pick: FramePick | null;
  error: string | null;
  onShow: (pick: FramePick | null) => void;
  /** The phone (ЕФ3-Б): a whole size ladder on one row, so the claims stay in sight. */
  dense?: boolean;
  /** «Підготовка до ефіру» (ЕФ4): the list's goods, one tap each into the frame. */
  prepared?: PrepItem[];
}

export function FramePanel({ frame, pick, error, onShow, dense = false, prepared = [] }: FramePanelProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<LiveFindItem[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  async function find(event: FormEvent) {
    event.preventDefault();
    const q = query.trim();
    if (q === '') return;
    setSearching(true);
    setSearchError(null);
    try {
      const items = await deskApi.find(q);
      // A code or a scan names one product: straight into the frame.
      if (items.length === 1 || (items[0] && items[0].match !== 'name' && items[1]?.match === 'name')) {
        onShow({ productId: items[0]!.product_id, code: items[0]!.code });
        setResults(null);
        setQuery('');
      } else {
        setResults(items);
      }
    } catch (e) {
      setSearchError(deskError(e, 'Не вдалося знайти товар.'));
    } finally {
      setSearching(false);
    }
  }

  const price = frame ? framePrice(frame) : null;
  const hint = frame ? frameHint(frame) : null;
  const rows = frame ? frameRows(frame) : [];

  return (
    <section className="flex min-h-0 flex-col rounded-card bg-white p-4 shadow-card md:p-5" data-testid="desk-frame">
      <div className="flex items-center justify-between gap-3">
        <h2 className="sq-section-label">Зараз у кадрі</h2>
        {frame && (
          <button
            type="button"
            onClick={() => onShow(null)}
            className="inline-flex items-center gap-1 text-sm font-medium text-sq-secondary hover:text-sq-heading"
          >
            <X size={16} /> Прибрати з кадру
          </button>
        )}
      </div>

      <form onSubmit={find} className="mt-3 flex gap-2">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Код, штрихкод або назва товару</span>
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sq-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Код, скан або назва — A12"
            className="h-11 w-full rounded-sq bg-sq-sidebar pl-9 pr-3 text-[15px] outline-none ring-1 ring-inset ring-transparent focus:bg-white focus:ring-sq-blue"
            data-testid="frame-search"
          />
        </label>
        <button
          type="submit"
          disabled={searching || query.trim() === ''}
          className="pos-btn-primary min-h-11 rounded-sq px-4 text-[15px] disabled:opacity-50"
        >
          {searching ? 'Шукаю…' : 'У кадр'}
        </button>
      </form>
      {searchError && <p className="mt-2 text-sm text-sq-danger">{searchError}</p>}

      {results && (
        <div className="mt-2 rounded-sq ring-1 ring-sq-divider" data-testid="frame-results">
          {results.length === 0 ? (
            <p className="px-3 py-2.5 text-sm text-sq-secondary">Нічого не знайшлося. Спробуйте код з картки товару.</p>
          ) : (
            results.map((item) => (
              <button
                key={item.product_id}
                type="button"
                onClick={() => {
                  onShow({ productId: item.product_id, code: item.code });
                  setResults(null);
                  setQuery('');
                }}
                className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-[15px] shadow-[0_1px_0_rgb(var(--sq-divider-rgb))] last:shadow-none hover:bg-sq-sidebar"
              >
                <span className="min-w-0 truncate font-medium text-sq-heading">{item.name}</span>
                <span className="shrink-0 text-sm text-sq-secondary">{item.codes.join(' · ') || 'без коду'}</span>
              </button>
            ))
          )}
        </div>
      )}

      {prepared.length > 0 && !results && (
        <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1" data-testid="frame-prepared">
          <span className="shrink-0 self-center text-xs font-medium text-sq-secondary">Зі списку:</span>
          {prepared.map((item) => {
            const current = pick?.productId === item.productId && (pick.code ?? null) === item.code;
            return (
              <button
                key={`${item.productId}:${item.code ?? ''}`}
                type="button"
                aria-pressed={current}
                onClick={() => onShow({ productId: item.productId, code: item.code })}
                title={item.name}
                className={`min-h-9 shrink-0 rounded-sq px-3 text-sm font-semibold ring-1 ring-inset ${
                  current ? 'bg-sq-blue text-white ring-sq-blue' : 'bg-white text-sq-heading ring-sq-divider hover:bg-sq-sidebar'
                }`}
              >
                {item.code ?? item.name}
              </button>
            );
          })}
        </div>
      )}

      {error && <p className="mt-3 text-sm text-sq-danger">{error}</p>}

      {!frame && !results && (
        <p className="mt-4 text-[15px] leading-relaxed text-sq-secondary">
          {pick ? 'Читаю залишок…' : 'Покажіть товар у кадрі: введіть його код, відскануйте штрихкод або знайдіть за назвою. Тут буде видно, які розміри ще є.'}
        </p>
      )}

      {frame && (
        <div className="mt-4 min-h-0 flex-1 overflow-auto">
          <div className="flex gap-4">
            {(frame.product.thumb_url || frame.product.image_url) && (
              <img
                src={frame.product.thumb_url ?? frame.product.image_url ?? undefined}
                alt=""
                className={`shrink-0 rounded-sq object-cover ${dense ? 'h-16 w-16' : 'h-24 w-24'}`}
              />
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap gap-1.5">
                {frame.codes.length > 1 && (
                  <CodeChip active={frame.code === null} onClick={() => onShow({ productId: frame.product.id, code: null })}>
                    Уся модель
                  </CodeChip>
                )}
                {frame.codes.map((c) => (
                  <CodeChip
                    key={c.code}
                    active={frame.code === c.code || (frame.codes.length === 1 && frame.code === null)}
                    onClick={() => onShow({ productId: frame.product.id, code: c.code })}
                  >
                    {c.code}
                    {Object.keys(c.filter).length > 0 && (
                      <span className="font-normal opacity-80"> · {Object.values(c.filter).join(' · ')}</span>
                    )}
                  </CodeChip>
                ))}
              </div>
              <h3 className="mt-1.5 text-[19px] font-bold leading-snug text-sq-heading" data-testid="frame-name">
                {frame.product.name}
              </h3>
              {price && (
                <p className="mt-0.5 text-[17px] font-semibold text-sq-heading">
                  {price.now}
                  {price.was && <s className="ml-2 text-[15px] font-normal text-sq-muted">{price.was}</s>}
                </p>
              )}
            </div>
          </div>

          <div className={`space-y-3 ${dense ? 'mt-3' : 'mt-4'}`} data-testid="frame-grid">
            {rows.map((row) => (
              <div key={row.colour ?? '—'}>
                {row.colour && <div className="mb-1.5 text-sm font-medium text-sq-secondary">{row.colour}</div>}
                <div
                  className={`grid ${
                    dense ? 'grid-cols-[repeat(auto-fill,minmax(56px,1fr))] gap-1.5' : 'grid-cols-[repeat(auto-fill,minmax(76px,1fr))] gap-2'
                  }`}
                >
                  {row.variants.map((v) => (
                    <div
                      key={v.id}
                      className={`rounded-sq text-center ring-1 ring-inset ${dense ? 'px-1 py-1.5' : 'px-2 py-2'} ${
                        v.free > 0 ? 'bg-white ring-sq-divider' : 'bg-sq-empty ring-transparent'
                      }`}
                      data-testid="frame-cell"
                    >
                      <div className={`font-semibold text-sq-heading ${dense ? 'text-sm' : 'text-[15px]'}`}>{cellLabel(v)}</div>
                      <div
                        className={`font-bold leading-tight tabular-nums ${dense ? 'text-[22px]' : 'text-[26px]'} ${
                          v.free > 0 ? 'text-sq-success-ink' : 'text-sq-muted'
                        }`}
                      >
                        {v.free}
                      </div>
                      <div className={`min-h-4 text-sq-secondary ${dense ? 'text-[11px] leading-tight' : 'text-xs'}`}>
                        {v.held > 0 && <span>взято {v.held}</span>}
                        {v.held > 0 && v.waitlist > 0 && ' · '}
                        {v.waitlist > 0 && <span className="text-sq-warning">черга {v.waitlist}</span>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {hint && (
            <p
              className={`rounded-sq bg-sq-sidebar px-3 py-2.5 text-[15px] font-medium text-sq-heading ${dense ? 'mt-3' : 'mt-4'}`}
              data-testid="frame-hint"
            >
              «{hint}»
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function CodeChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex h-7 items-center rounded-md px-2 text-sm font-semibold ${
        active ? 'bg-sq-blue text-white' : 'bg-sq-sidebar text-sq-secondary hover:bg-sq-selected'
      }`}
    >
      {children}
    </button>
  );
}
