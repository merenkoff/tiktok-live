// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Підготовка до ефіру» (ЕФ4, TechDocs/POS_LIVE_DESK.md §6.2): the goods for
// the next broadcast in the order she will show them, what is free of each,
// and their cards with big codes to hold up to the camera. «У кадр» puts an
// item into «Зараз у кадрі» and goes back to the desk; the desk then offers the
// list's codes under its search, so the next item is one tap away.

import { useState } from 'react';
import { ProductSearch } from './ProductSearch';
import { PrintSheet } from './PrintSheet';
import { ReserveLink } from './ReserveLink';
import type { usePrepList, PrepRead } from '../hooks/usePrepList';
import type { FramePick } from '../hooks/useFrame';
import { printSheet } from '../lib/hostPlatform';
import { cellLabel, framePrice, frameRows } from '../lib/deskWords';
import { PREP_LIMIT, prepKey, prepStock, prepSummary, type PrepItem, type PrepStock } from '../lib/prepList';
import type { LiveFrame } from '../types';

type Prep = ReturnType<typeof usePrepList>;

function frameOf(read: PrepRead | undefined): LiveFrame | null {
  return read && read !== 'gone' && !('error' in read) ? read : null;
}

const STOCK_WORDS: Record<PrepStock, { text: string; tone: string } | null> = {
  ok: null,
  some_gone: { text: 'Частини розмірів уже немає', tone: 'text-sq-warning' },
  empty: { text: 'Нічого вільного — на ефірі буде лише черга', tone: 'text-sq-danger' },
  no_sizes: { text: 'У товару немає розмірів у продажу', tone: 'text-sq-danger' },
};

export function PrepView({
  prep,
  pick,
  onShow,
  reserveUrl = null,
}: {
  prep: Prep;
  pick: FramePick | null;
  onShow: (pick: FramePick) => void;
  /** «Мої резерви з ефіру» (ЕФ6) — null while the storefront is off or on an older server. */
  reserveUrl?: string | null;
}) {
  const [clearing, setClearing] = useState(false);
  const stocks = prep.list.map((i) => {
    const f = frameOf(prep.reads.get(prepKey(i)));
    return f ? prepStock(f) : undefined;
  });
  const printable = prep.list
    .map((item) => ({ item, frame: frameOf(prep.reads.get(prepKey(item))) }))
    .filter((x): x is { item: PrepItem; frame: LiveFrame } => x.frame !== null);

  return (
    <div className="space-y-4" data-testid="live-prep">
      {reserveUrl && <ReserveLink url={reserveUrl} />}
      <section className="rounded-card bg-white p-4 shadow-card md:p-5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="sq-section-label">Підготовка до ефіру</h2>
          {prep.list.length > 0 && (
            <div className="ml-auto flex flex-wrap gap-2">
              <button
                type="button"
                disabled={prep.checking}
                onClick={() => void prep.checkAll()}
                className="min-h-11 rounded-sq px-4 text-[15px] font-medium text-sq-heading ring-1 ring-inset ring-sq-divider hover:bg-sq-sidebar disabled:opacity-50"
                data-testid="prep-check"
              >
                {prep.checking ? 'Перевіряю…' : 'Перевірити залишки'}
              </button>
              <button
                type="button"
                disabled={printable.length === 0}
                onClick={printSheet}
                className="min-h-11 rounded-sq px-4 text-[15px] font-medium text-sq-heading ring-1 ring-inset ring-sq-divider hover:bg-sq-sidebar disabled:opacity-50"
                data-testid="prep-print"
              >
                Друк карток
              </button>
            </div>
          )}
        </div>
        <p className="mt-2 text-[15px] text-sq-secondary">
          {prep.list.length === 0
            ? 'Складіть список товарів на ефір у тому порядку, в якому показуватимете: код, скан або назва. Список зберігається на цьому пристрої.'
            : prepSummary(stocks)}
        </p>
        <div className="mt-3">
          {prep.list.length < PREP_LIMIT ? (
            <ProductSearch
              action="Додати"
              testId="prep-search"
              onPick={(item, code) => prep.add({ productId: item.product_id, code, name: item.name })}
            />
          ) : (
            <p className="text-sm text-sq-secondary">У списку вже {PREP_LIMIT} товарів — більше на один ефір не додати.</p>
          )}
        </div>
      </section>

      {prep.list.length > 0 && (
        <section className="rounded-card bg-white px-4 pb-1 pt-2 shadow-card md:px-5" data-testid="prep-list">
          {prep.list.map((item, index) => (
            <PrepRow
              key={prepKey(item)}
              item={item}
              index={index}
              last={index === prep.list.length - 1}
              read={prep.reads.get(prepKey(item))}
              inFrame={pick?.productId === item.productId && (pick.code ?? null) === item.code}
              onMove={(d) => prep.move(index, d)}
              onRemove={() => prep.remove(index)}
              onShow={() => onShow({ productId: item.productId, code: item.code })}
            />
          ))}
        </section>
      )}

      {prep.list.length > 0 && (
        <div className="flex items-center gap-2">
          {clearing ? (
            <>
              <span className="text-sm text-sq-secondary">Очистити весь список?</span>
              <button
                type="button"
                onClick={() => {
                  prep.clear();
                  setClearing(false);
                }}
                className="min-h-9 rounded-sq bg-sq-danger px-3 text-sm font-semibold text-white"
              >
                Так, очистити
              </button>
              <button type="button" onClick={() => setClearing(false)} className="min-h-9 px-2 text-sm font-medium text-sq-secondary">
                Ні
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setClearing(true)} className="text-sm font-medium text-sq-secondary hover:text-sq-danger">
              Очистити список
            </button>
          )}
        </div>
      )}

      {printable.length > 0 && (
        <PrintSheet>
          {printable.map(({ item, frame }) => (
            <PrepCard key={prepKey(item)} item={item} frame={frame} />
          ))}
        </PrintSheet>
      )}
    </div>
  );
}

function PrepRow({
  item,
  index,
  last,
  read,
  inFrame,
  onMove,
  onRemove,
  onShow,
}: {
  item: PrepItem;
  index: number;
  last: boolean;
  read: PrepRead | undefined;
  inFrame: boolean;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
  onShow: () => void;
}) {
  const frame = frameOf(read);
  const stock = frame ? STOCK_WORDS[prepStock(frame)] : null;
  const price = frame ? framePrice(frame) : null;
  const small = 'inline-flex min-h-9 min-w-9 items-center justify-center rounded-sq text-sm font-medium ring-1 ring-inset ring-sq-divider hover:bg-sq-sidebar disabled:opacity-40';

  return (
    <div className="flex flex-wrap items-start gap-3 py-3 shadow-[0_1px_0_rgb(var(--sq-divider-rgb))] last:shadow-none" data-testid="prep-row">
      <span className="mt-1 w-6 shrink-0 text-right text-sm tabular-nums text-sq-muted">{index + 1}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          {item.code && <span className="text-[19px] font-bold text-sq-heading">{item.code}</span>}
          <span className="text-[15px] text-sq-text">{frame?.product.name ?? item.name}</span>
          {price && <span className="text-[15px] font-medium tabular-nums text-sq-heading">{price.now}</span>}
          {inFrame && <span className="text-sm font-medium text-sq-blue">у кадрі</span>}
        </div>
        {read === undefined && <p className="mt-1 text-sm text-sq-muted">Читаю залишок…</p>}
        {read === 'gone' && <p className="mt-1 text-sm text-sq-danger">Товар більше не продається — приберіть його зі списку.</p>}
        {read && read !== 'gone' && 'error' in read && <p className="mt-1 text-sm text-sq-danger">{read.error}</p>}
        {frame && (
          <div className="mt-1.5 space-y-1">
            {frameRows(frame).map((row) => (
              <div key={row.colour ?? '—'} className="flex flex-wrap items-center gap-1.5 text-sm">
                {row.colour && <span className="mr-1 text-xs font-medium text-sq-secondary">{row.colour}</span>}
                {row.variants.map((v) => (
                  <span
                    key={v.id}
                    className={`inline-flex items-center gap-1 rounded-[8px] px-2 py-0.5 ${
                      v.free > 0 ? 'bg-sq-sidebar text-sq-heading' : 'bg-sq-empty text-sq-muted line-through'
                    }`}
                  >
                    {cellLabel(v)}
                    <span className={v.free > 0 ? 'text-sq-success-ink' : 'text-sq-muted'}>{v.free}</span>
                  </span>
                ))}
              </div>
            ))}
            {stock && <p className={`text-sm ${stock.tone}`}>{stock.text}</p>}
          </div>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <button type="button" onClick={onShow} className="min-h-9 rounded-sq bg-sq-blue/10 px-3 text-sm font-semibold text-sq-blue hover:bg-sq-blue/15" data-testid="prep-show">
          У кадр
        </button>
        <button type="button" aria-label="Вище" disabled={index === 0} onClick={() => onMove(-1)} className={small}>
          ↑
        </button>
        <button type="button" aria-label="Нижче" disabled={last} onClick={() => onMove(1)} className={small}>
          ↓
        </button>
        <button type="button" aria-label="Прибрати зі списку" onClick={onRemove} className={`${small} text-sq-secondary hover:text-sq-danger`}>
          ✕
        </button>
      </div>
    </div>
  );
}

/** A card for the camera: the code as big as a sheet allows, the name, the price and the sizes. */
function PrepCard({ item, frame }: { item: PrepItem; frame: LiveFrame }) {
  const price = framePrice(frame);
  const sizes = frameRows(frame)
    .map((row) => `${row.colour ? `${row.colour}: ` : ''}${row.variants.map(cellLabel).join(' · ')}`)
    .join('   ');
  return (
    <div
      style={{
        border: '2pt solid #000',
        borderRadius: '6mm',
        padding: '10mm',
        marginBottom: '8mm',
        height: '118mm',
        boxSizing: 'border-box',
        breakInside: 'avoid',
        pageBreakInside: 'avoid',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        textAlign: 'center',
      }}
    >
      <div style={{ fontSize: item.code && item.code.length > 4 ? '80pt' : '110pt', fontWeight: 800, lineHeight: 1 }}>
        {item.code ?? '—'}
      </div>
      <div style={{ fontSize: '20pt', marginTop: '6mm' }}>{frame.product.name}</div>
      {price && (
        <div style={{ fontSize: '28pt', fontWeight: 700, marginTop: '3mm' }}>
          {price.now}
          {price.was && <span style={{ fontSize: '18pt', fontWeight: 400, textDecoration: 'line-through', marginLeft: '4mm' }}>{price.was}</span>}
        </div>
      )}
      {sizes && <div style={{ fontSize: '16pt', marginTop: '3mm' }}>{sizes}</div>}
    </div>
  );
}
