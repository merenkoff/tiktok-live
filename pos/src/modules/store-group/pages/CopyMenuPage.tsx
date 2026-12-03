// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Взяти меню з іншого закладу / магазину» — `/admin/stores/menu`
// (TechDocs/POS_STORE_GROUPS.md, СК4). Three steps on one page: the store and
// its cards; the preview — what each card becomes here, matched to which card
// of this store, with the changes in the menu journal's own words; the apply.
// Always INTO the store the owner is in (Д13), only from a store of the same
// type of business (Д20); prices on an update only with «Ціни теж» (Д12).
//
// The preview is the server's apply rolled back, so it is exactly what the
// button will do. A match the server found by itself can be undone
// («Створити нову натомість»), which previews again. A longer choice than 200
// cards goes in parts, one after another (`runCopy`).

import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { formatUah, isNetworkError } from '@pos/platform';
import { Layers, PageHeader, SectionHead, Segmented } from '@pos/platform/ui';
import { describeChange } from '@host/modules/products/lib/menuChangeWords';
import { myStoresWords } from '@host/lib/myStores';
import {
  fetchCopySources,
  fetchSourceProducts,
  runCopy,
  type CopyLinks,
  type CopyResult,
  type CopyRow,
  type CopySource,
  type SourceProduct,
} from '../lib/copyApi';
import {
  STATUS_WORDS,
  canMakeNew,
  cardsText,
  countsText,
  linkText,
  sizesText,
  visibleProducts,
  type ProductFilter,
} from '../lib/copyWords';

const statusOf = (err: unknown): number | undefined => (err as { response?: { status?: number } })?.response?.status;

function errorText(err: unknown): string {
  if (isNetworkError(err)) return 'Немає зв’язку з сервером — спробуйте ще раз.';
  const text = (err as { response?: { data?: { error?: unknown } } })?.response?.data?.error;
  if (typeof text === 'string' && text.trim() && statusOf(err) !== 404) return text;
  if (statusOf(err) === 404) return 'Брати меню з іншого магазину може лише власник кількох магазинів — і лише там, де це підключено.';
  return 'Не вдалося. Спробуйте ще раз.';
}

const STATUS_TONE: Record<CopyRow['status'], string> = {
  create: 'bg-sq-blue/10 text-sq-blue',
  update: 'bg-sq-success/10 text-sq-success',
  skip: 'bg-sq-empty text-sq-secondary',
  refuse: 'bg-sq-danger/10 text-sq-danger',
};

function priceRange(p: SourceProduct): string {
  if (p.price_min_cents == null) return '';
  if (p.price_max_cents == null || p.price_max_cents === p.price_min_cents) return formatUah(p.price_min_cents);
  return `${formatUah(p.price_min_cents)} – ${formatUah(p.price_max_cents)}`;
}

function ResultRow({
  row,
  mode,
  onMakeNew,
  onUndoNew,
  forcedNew,
  busy,
}: {
  row: CopyRow;
  mode: 'preview' | 'apply';
  onMakeNew: (id: number) => void;
  onUndoNew: (id: number) => void;
  forcedNew: boolean;
  busy: boolean;
}) {
  const link = linkText(row, mode);
  return (
    <li className="py-3 shadow-[0_1px_0_#E6E8EC]" data-testid={`copy-row-${row.source_id}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className={`h-[22px] px-2 rounded-md text-xs font-semibold inline-flex items-center ${STATUS_TONE[row.status]}`}>
          {STATUS_WORDS[row.status]}
        </span>
        <span className="min-w-0 flex-1 text-base font-semibold text-sq-text truncate">{row.name}</span>
        {mode === 'preview' && canMakeNew(row) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onMakeNew(row.source_id)}
            className="text-[14px] font-semibold text-sq-blue hover:underline disabled:opacity-50"
          >
            Створити нову натомість
          </button>
        )}
        {mode === 'preview' && forcedNew && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onUndoNew(row.source_id)}
            className="text-[14px] font-semibold text-sq-blue hover:underline disabled:opacity-50"
          >
            Зв’язати з наявною
          </button>
        )}
      </div>
      {link && <p className="mt-0.5 text-[14px] text-sq-secondary">{link}</p>}
      {row.reason && <p className="mt-0.5 text-[14px] text-sq-danger">{row.reason}</p>}
      {row.changes.length > 0 && (
        <ul className="mt-1 text-[13px] text-sq-secondary list-disc pl-5">
          {row.changes.slice(0, 8).map((change, index) => (
            <li key={index}>{describeChange(change)}</li>
          ))}
          {row.changes.length > 8 && <li>і ще {row.changes.length - 8}</li>}
        </ul>
      )}
      {row.notes.length > 0 && (
        <ul className="mt-1 text-[13px] text-sq-muted">
          {row.notes.map((note, index) => (
            <li key={index}>{note}</li>
          ))}
        </ul>
      )}
    </li>
  );
}

export function CopyMenuPage() {
  const [params, setParams] = useSearchParams();
  const [sources, setSources] = useState<CopySource[] | null>(null);
  const [products, setProducts] = useState<SourceProduct[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [filter, setFilter] = useState<ProductFilter>('dishes');
  const [query, setQuery] = useState('');
  const [prices, setPrices] = useState(false);
  const [links, setLinks] = useState<CopyLinks>({});
  const [result, setResult] = useState<CopyResult | null>(null);
  const [busy, setBusy] = useState(false);

  const sourceId = Number(params.get('from')) || null;
  const usable = (sources ?? []).filter((s) => s.same_vertical);
  const source = usable.find((s) => s.id === sourceId) ?? null;
  const words = myStoresWords(sources ?? []);

  useEffect(() => {
    fetchCopySources()
      .then(setSources)
      .catch((err) => setError(errorText(err)));
  }, []);

  // One store at a time: the only one there is, or the one in the address.
  useEffect(() => {
    if (!sources) return;
    if (!source && usable.length === 1) setParams({ from: String(usable[0].id) }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sources]);

  useEffect(() => {
    if (!source) return;
    let live = true;
    setError(null);
    setProducts(null);
    setChosen(new Set());
    setLinks({});
    setResult(null);
    fetchSourceProducts(source.id)
      .then((answer) => {
        if (live) setProducts(answer.products);
      })
      .catch((err) => {
        if (live) setError(errorText(err));
      });
    return () => {
      live = false;
    };
  }, [source?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => visibleProducts(products ?? [], filter, query), [products, filter, query]);
  const choosable = shown.filter((p) => !p.refused);

  function toggle(id: number) {
    setResult(null);
    setChosen((was) => {
      const next = new Set(was);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function chooseShown() {
    setResult(null);
    setChosen((was) => {
      const all = choosable.every((p) => was.has(p.id));
      const next = new Set(was);
      for (const p of choosable) {
        if (all) next.delete(p.id);
        else next.add(p.id);
      }
      return next;
    });
  }

  async function go(mode: 'preview' | 'apply', nextLinks: CopyLinks = links) {
    if (!source || chosen.size === 0 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const answer = await runCopy(source.id, mode, [...chosen], { prices, links: nextLinks });
      setResult(answer);
      if (mode === 'apply') {
        // The maps now link every applied card: a «створити нову» choice must
        // not outlive this apply, or running the same choice again would make
        // a second new card instead of updating the copy (the server's `'new'`
        // overrides the map).
        setLinks({});
      }
    } catch (err) {
      setError(errorText(err));
      // A longer apply goes in parts and the parts before a refused one stay
      // done: drop the stale preview so the list below says what was copied.
      if (mode === 'apply') {
        setResult(null);
        setLinks({});
      }
    } finally {
      if (mode === 'apply') {
        // What each card became is now on the list too.
        const fresh = await fetchSourceProducts(source.id).catch(() => null);
        if (fresh) setProducts(fresh.products);
      }
      setBusy(false);
    }
  }

  function makeNew(id: number) {
    const next = { ...links, [id]: 'new' as const };
    setLinks(next);
    void go('preview', next);
  }

  function undoNew(id: number) {
    const next = { ...links };
    delete next[id];
    setLinks(next);
    void go('preview', next);
  }

  const title = `Меню з іншого ${words.one === 'заклад' ? 'закладу' : 'магазину'}`;

  return (
    <div className="space-y-7 max-w-4xl text-sq-text" data-testid="copy-menu-page">
      <PageHeader
        title={title}
        glyph={Layers}
        subtitle="Картки з рецептами, розмірами, тегами й питаннями — у цей магазин. Повтор оновлює вже скопійоване, а не дублює; залишки не переносяться."
      />

      {error && (
        <p role="alert" className="text-[15px] text-sq-danger">
          {error}
        </p>
      )}

      {sources && usable.length === 0 && (
        <p className="text-[15px] text-sq-secondary" data-testid="copy-no-source">
          Немає іншого магазину того самого типу, з якого можна взяти меню.
        </p>
      )}

      {usable.length > 1 && (
        <Segmented
          value={source ? String(source.id) : ''}
          ariaLabel="З якого магазину"
          options={usable.map((s) => ({ value: String(s.id), label: s.name }))}
          onChange={(value) => setParams({ from: value })}
        />
      )}

      {source && result?.mode !== 'apply' && (
        <section aria-label="Картки" className="space-y-3">
          <SectionHead
            title={`Картки «${source.name}»`}
            count={products?.length}
            action={
              choosable.length > 0 && (
                <button type="button" className="hover:underline" onClick={chooseShown}>
                  {choosable.every((p) => chosen.has(p.id)) ? 'Зняти показані' : 'Обрати всі показані'}
                </button>
              )
            }
          />
          <div className="flex flex-wrap items-center gap-3">
            <Segmented
              value={filter}
              ariaLabel="Які картки"
              options={[
                { value: 'dishes', label: 'Що продається' },
                { value: 'ingredients', label: 'Складники й заготовки' },
                { value: 'all', label: 'Усі' },
              ]}
              onChange={(value) => setFilter(value as ProductFilter)}
            />
            <input
              type="search"
              aria-label="Пошук"
              placeholder="Пошук за назвою чи тегом"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="h-9 min-w-[14rem] flex-1 rounded-[10px] bg-sq-empty px-3 text-[15px] border-0"
            />
          </div>
          {!products ? (
            <p className="text-sm text-sq-secondary">Завантаження…</p>
          ) : (
            <ul data-testid="copy-products">
              {shown.length === 0 && <li className="py-3 text-[15px] text-sq-muted">Нічого не знайдено.</li>}
              {shown.map((p) => (
                <li key={p.id} className="shadow-[0_1px_0_#E6E8EC]">
                  <label className={`min-h-11 py-2 flex items-start gap-3 ${p.refused ? 'opacity-60' : 'cursor-pointer'}`}>
                    <input
                      type="checkbox"
                      className="mt-1"
                      disabled={!!p.refused}
                      checked={chosen.has(p.id)}
                      onChange={() => toggle(p.id)}
                      data-testid={`copy-pick-${p.id}`}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-semibold text-sq-text">{p.name}</span>
                      <span className="block text-[13px] text-sq-secondary">
                        {[sizesText(p.variants), priceRange(p), p.has_recipe ? 'з рецептом' : null, p.tags.join(', ') || null]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                      {p.copied_to && (
                        <span className="block text-[13px] text-sq-muted">
                          Уже скопійовано як «{p.copied_to.name}»{p.copied_to.is_active ? '' : ' (в архіві)'}
                        </span>
                      )}
                      {p.refused && <span className="block text-[13px] text-sq-danger">{p.refused}</span>}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-4 pt-1">
            <label className="inline-flex items-center gap-2 text-[15px]">
              <input
                type="checkbox"
                checked={prices}
                onChange={(e) => {
                  setPrices(e.target.checked);
                  setResult(null);
                }}
                data-testid="copy-prices"
              />
              Ціни теж
            </label>
            <span className="text-[13px] text-sq-muted">
              Нова картка бере ціни завжди; уже скопійована — лише з цією галочкою.
            </span>
            <button
              type="button"
              disabled={chosen.size === 0 || busy}
              onClick={() => void go('preview')}
              className="ml-auto pos-btn-primary h-10 px-4 rounded-[10px] text-[15px] disabled:opacity-50"
            >
              Переглянути {chosen.size > 0 ? cardsText(chosen.size) : ''}
            </button>
          </div>
        </section>
      )}

      {result && (
        <section aria-label={result.mode === 'preview' ? 'Перегляд' : 'Готово'} className="space-y-3" data-testid="copy-result">
          <SectionHead title={result.mode === 'preview' ? 'Що станеться' : 'Готово'} />
          <p className="text-[15px] font-semibold" data-testid="copy-counts">
            {countsText(result.counts, result.mode)}
          </p>
          {(result.ingredients.length > 0 || result.tags.length > 0 || result.groups.length > 0) && (
            <p className="text-[14px] text-sq-secondary">
              {[
                result.ingredients.length ? `складники: ${result.ingredients.join(', ')}` : null,
                result.tags.length ? `теги: ${result.tags.join(', ')}` : null,
                result.groups.length ? `питання: ${result.groups.join(', ')}` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
          <ul>
            {result.products.map((row) => (
              <ResultRow
                key={row.source_id}
                row={row}
                mode={result.mode}
                busy={busy}
                forcedNew={links[row.source_id] === 'new'}
                onMakeNew={makeNew}
                onUndoNew={undoNew}
              />
            ))}
          </ul>
          {result.mode === 'preview' ? (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={busy || result.counts.create + result.counts.update === 0}
                onClick={() => void go('apply')}
                className="pos-btn-primary h-10 px-4 rounded-[10px] text-[15px] disabled:opacity-50"
                data-testid="copy-apply"
              >
                {busy ? 'Копіюємо…' : 'Застосувати'}
              </button>
              <span className="text-[13px] text-sq-muted">Журнал змін меню запише кожну картку від вашого імені.</span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-4">
              <Link to="/admin/products" className="text-[15px] font-semibold text-sq-blue hover:underline">
                До товарів
              </Link>
              <button type="button" className="text-[15px] font-semibold text-sq-blue hover:underline" onClick={() => setResult(null)}>
                Взяти ще
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
