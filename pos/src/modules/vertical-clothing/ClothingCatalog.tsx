// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * The catalog half of the sell screen for a shop that sells goods off a rail:
 * tag folders, a product grid, one tile per product, a picker when a product
 * has several variants.
 *
 * This is also the fallback every other vertical falls back to — if a store's
 * own catalog module is missing, not downloaded yet or throws, the frame
 * renders this one and the till keeps selling. That is why it is bundled and
 * statically imported, never lazy — and why it knows weighed goods too
 * (TechDocs/grocery/G4_WEIGHED.md): a grocery store whose own catalog failed
 * still sells cheese by the kilogram through the weight pad, rather than not
 * at all.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Search, X } from '@pos/platform/ui';
import { displayUnit, isWeighed, useCartStore, useSalesCatalog } from '@pos/platform';
import type { CatalogItem, SalesCatalogProps } from '@pos/platform';
import {
  BarcodeScanner,
  CatalogTagBar,
  ProductTile,
  ScanWedge,
  TagFolderTile,
  VariantPicker,
  WeightPad,
  useDragScroll,
} from '@pos/platform/ui';
import { tileCompareAt } from './lib/tilePrice';
import { CodeStrip } from './CodeStrip';
import { useProgressiveList } from '../../hooks/useProgressiveList';
import {
  addedLine,
  cardAction,
  enterAction,
  freshCards,
  isAmbiguous,
  isCodeWord,
  tileArticleNote,
  type CodeCard,
  type EnterAction,
} from '../../lib/codeStrip';
import { ukPlural } from '../../lib/plural';

/** How long «Додано: …» stays under the box. */
const ADDED_MS = 2000;
/** How long Enter waits for the code reading of the word in the box. */
const ENTER_WAIT_MS = 1500;

export function ClothingCatalog({ active, stockEpoch }: SalesCatalogProps) {
  // The home screen (migration 112): folders and the owner's cards first,
  // «Усі товари» one chip away. One word in the box is read as a code too —
  // «Точний збіг» (track ТП, TechDocs/POS_TILL_SEARCH.md).
  const catalog = useSalesCatalog({ home: true, code: true });
  const addItem = useCartStore((s) => s.addItem);
  const addWeighed = useCartStore((s) => s.addWeighed);
  const setBanner = useCartStore((s) => s.setBanner);
  const gridRef = useDragScroll<HTMLDivElement>();
  // A screenful of tiles at a time: a shop's whole catalog in one grid was
  // what made a till with a few hundred photographed products crawl.
  const tiles = useProgressiveList(
    catalog.grouped,
    `${catalog.query}|${String(catalog.catalogBarActiveId)}|${catalog.backLabel ?? ''}|${catalog.folderTiles.length}`,
    { root: gridRef }
  );

  const [cameraOpen, setCameraOpen] = useState(false);
  const [picker, setPicker] = useState<CatalogItem[] | null>(null);
  /** The weighed variant whose weight is being typed (Г4). */
  const [weighing, setWeighing] = useState<CatalogItem | null>(null);
  /** The picker came from the strip: what is picked is rung the strip's way. */
  const [pickerFromStrip, setPickerFromStrip] = useState(false);

  // ── «Точний збіг» ─────────────────────────────────────────
  const searchRef = useRef<HTMLInputElement>(null);
  const query = catalog.query;
  const cards = useMemo(() => freshCards(query, catalog.codeHits), [query, catalog.codeHits]);
  /** The strip's row the arrows are on; any new word or answer starts afresh. */
  const [selected, setSelected] = useState<number | null>(null);
  useEffect(() => setSelected(null), [cards]);
  /** The grid on screen and the search it answered — maybe the last word's, while this one's is read. */
  const grid = useMemo(
    () => ({ cards: catalog.grouped.length, query: catalog.gridQuery }),
    [catalog.grouped.length, catalog.gridQuery]
  );
  const ambiguous = !!cards && cards.length > 0 && isAmbiguous(query, grid);
  /** Enter came before the word's code reading: it is done when the reading lands. */
  const [pendingEnter, setPendingEnter] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  useEffect(() => {
    if (!added) return undefined;
    const timer = setTimeout(() => setAdded(null), ADDED_MS);
    return () => clearTimeout(timer);
  }, [added]);

  // A sale (or a cancelled one) moved stock: re-read what is on screen so the
  // tiles stop offering the last item of something that just left the shop.
  useEffect(() => {
    if (stockEpoch > 0) void catalog.refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stockEpoch]);

  /** A piece goes straight into the cart; a weighed variant asks its weight first. */
  function ring(item: CatalogItem): void {
    if (isWeighed(item.price_per)) setWeighing(item);
    else addItem(item);
  }

  // A scan only rings: the folder, the tiles and the search stay as they were.
  // No such barcode, the code is read the scanner's way — a tag printed with
  // the article, or an article typed with no box in focus (track ТП).
  async function handleBarcode(code: string): Promise<void> {
    const { items, several } = await catalog.lookupCode(code);
    if (items.length === 1) {
      ring(items[0]);
      return;
    }
    if (items.length === 0) {
      setBanner(
        several
          ? 'Знайдено кілька товарів — наберіть у пошуку'
          : `Не знайдено ні штрихкоду, ні артикулу «${code.trim()}»`
      );
      return;
    }
    setPickerFromStrip(false);
    setPicker(items);
  }

  function onProductTap(variants: CatalogItem[]): void {
    setPickerFromStrip(false);
    if (variants.length === 1) ring(variants[0]);
    else setPicker(variants);
  }

  /**
   * A product rung from «Точний збіг»: in the receipt, the box empties and
   * keeps the focus for the next article, and a line says what went in. A
   * refusal (sold out) leaves the box as it was, the banner saying why.
   */
  function ringFromStrip(item: CatalogItem): void {
    if (isWeighed(item.price_per)) {
      setWeighing(item);
      catalog.setQuery('');
      return;
    }
    addItem(item);
    if (useCartStore.getState().banner !== null) return;
    setAdded(addedLine(item));
    catalog.setQuery('');
    searchRef.current?.focus();
  }

  function doAction(action: EnterAction): void {
    if (action.kind === 'ring') ringFromStrip(action.item);
    else if (action.kind === 'pick') {
      setPickerFromStrip(true);
      setPicker(action.variants);
    }
  }

  function pickCard(card: CodeCard): void {
    doAction(cardAction(card));
  }

  function onSearchEnter(): void {
    const action = enterAction({ query, hits: catalog.codeHits, grid, selected });
    if (action.kind === 'wait') setPendingEnter(true);
    else doAction(action);
  }

  // Enter pressed before the word was read: done as soon as the reading lands
  // for that same word — and dropped if it does not land soon, or the word
  // changes, rather than ringing something the cashier did not wait for.
  useEffect(() => {
    if (!pendingEnter) return undefined;
    const action = enterAction({ query, hits: catalog.codeHits, grid, selected });
    if (action.kind !== 'wait') {
      setPendingEnter(false);
      doAction(action);
      return undefined;
    }
    const timer = setTimeout(() => setPendingEnter(false), ENTER_WAIT_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingEnter, catalog.codeHits, grid]);
  useEffect(() => setPendingEnter(false), [query]);

  function onSearchKey(e: React.KeyboardEvent<HTMLInputElement>): void {
    const count = cards?.length ?? 0;
    if (e.key === 'ArrowDown' && count > 0) {
      e.preventDefault();
      setSelected((s) => (s == null ? 0 : Math.min(s + 1, count - 1)));
    } else if (e.key === 'ArrowUp' && count > 0) {
      e.preventDefault();
      setSelected((s) => (s == null || s === 0 ? null : s - 1));
    } else if (e.key === 'Escape') {
      // The first Esc empties the box; the second lets go of it, and the
      // scanner then takes what is typed with no box in focus.
      e.preventDefault();
      if (query) catalog.setQuery('');
      else searchRef.current?.blur();
    }
  }

  const strip = !!cards && cards.length > 0;
  const codeWordTyped = isCodeWord(query);
  /** One word whose code reading is still out: «nothing found» would be said too soon. */
  const codePending = codeWordTyped && cards === null;
  const stripId = 'till-code-strip';
  const activeOption = strip && selected != null ? `${stripId}-${selected}` : undefined;

  return (
    <section className="flex flex-col min-h-0 bg-white">
      <ScanWedge active={active && !picker && !cameraOpen && !weighing} onScan={(code) => void handleBarcode(code)} />

      <div className="px-4 pt-3 pb-1 space-y-2 shrink-0">
        <div className="flex items-center gap-2">
          {/* A form, so «Перейти» on a tablet's keyboard is Enter too. A
              scanner's Enter never reaches it: the wedge stops that one. */}
          <form
            role="search"
            className="relative flex-1"
            onSubmit={(e) => {
              e.preventDefault();
              onSearchEnter();
            }}
          >
            <Search
              size={20}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sq-muted pointer-events-none"
            />
            <input
              ref={searchRef}
              className="pos-field text-[15px] !pl-11 !pr-11 !bg-sq-empty !border-transparent !rounded-xl"
              placeholder="Назва, розмір, артикул або штрихкод"
              aria-label="Пошук"
              enterKeyHint="go"
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(e) => catalog.setQuery(e.target.value)}
              onKeyDown={onSearchKey}
              aria-controls={strip ? stripId : undefined}
              aria-activedescendant={activeOption}
            />
            {query && (
              <button
                type="button"
                aria-label="Очистити пошук"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-10 min-w-10 grid place-items-center rounded-lg text-sq-muted hover:text-sq-text"
                onClick={() => {
                  catalog.setQuery('');
                  searchRef.current?.focus();
                }}
              >
                <X size={18} />
              </button>
            )}
          </form>
          <button
            type="button"
            onClick={() => setCameraOpen(true)}
            className="min-h-12 min-w-12 grid place-items-center rounded-xl text-sq-blue bg-sq-empty hover:bg-sq-selected transition-colors"
            aria-label="Камера"
          >
            <Camera size={20} />
          </button>
        </div>

        {/* Always mounted, so a screen reader hears what is said in it. */}
        <p role="status" className="px-1 text-[13px] text-sq-secondary empty:hidden" data-testid="search-status">
          {pendingEnter ? 'Ще шукаю…' : (added ?? '')}
        </p>

        {strip && (
          <CodeStrip
            id={stripId}
            cards={cards!}
            query={query}
            selected={selected}
            ambiguous={ambiguous}
            onPick={pickCard}
          />
        )}

        {!catalog.query.trim() && (
          <CatalogTagBar
            tags={catalog.catalogBarTags}
            activeId={catalog.catalogBarActiveId}
            showBack={catalog.showBack}
            backLabel={catalog.backLabel}
            onSelect={catalog.selectCatalogBarTag}
            onBack={catalog.goBackOne}
            onAll={catalog.showAll}
          />
        )}
      </div>

      <div ref={gridRef} className="flex-1 overflow-auto px-4 pt-2 pb-4 bg-white select-none">
        {/* Only on an empty grid: a re-read after a sale keeps the tiles on screen. */}
        {catalog.loading && catalog.grouped.length === 0 && <p className="text-sm text-sq-muted">Завантаження…</p>}
        <div className="grid grid-cols-3 sm:grid-cols-4 xl:grid-cols-5 gap-3">
          {catalog.folderTiles.map((folder) => (
            <TagFolderTile
              key={folder.id}
              name={folder.name}
              color={folder.color}
              onClick={() => catalog.enterTag(folder)}
            />
          ))}

          {catalog.home && catalog.grouped.length > 0 && (
            <h2 className="col-span-full pt-1 text-[13px] font-semibold text-sq-secondary" data-testid="catalog-home-title">
              {catalog.home.title}
            </h2>
          )}

          {/* Under «Точний збіг» the grid is what the words found besides. */}
          {strip && catalog.grouped.length > 0 && (
            <h2 className="col-span-full pt-1 text-[13px] font-semibold text-sq-secondary" data-testid="search-grid-title">
              {ambiguous
                ? `Розмір ${query.trim()} · ${catalog.grouped.length} ${ukPlural(catalog.grouped.length, 'товар', 'товари', 'товарів')}`
                : `Ще схоже · ${catalog.grouped.length}`}
            </h2>
          )}

          {tiles.visible.map(([productId, variants]) => {
            const first = variants[0];
            // A weighed product is priced per kilogram and never sold out by
            // the books (G4_WEIGHED.md, decision 6); a card that mixes it with
            // pieces names no price, since the cheapest of a price per kg and
            // a price per pack means nothing.
            const weighed = variants.filter((v) => isWeighed(v.price_per));
            const allWeighed = weighed.length === variants.length;
            const minPrice = Math.min(...variants.map((v) => v.price_cents));
            const stock = variants.reduce((s, v) => s + v.quantity, 0);
            return (
              <ProductTile
                key={productId}
                name={first.product_name}
                subtitle={first.label}
                priceCents={weighed.length > 0 && !allWeighed ? undefined : minPrice}
                priceUnit={allWeighed ? displayUnit(first.unit, first.price_per) : undefined}
                compareAtCents={weighed.length > 0 ? null : tileCompareAt(variants)}
                imageUrl={first.image_url}
                thumbUrl={first.thumb_url}
                stock={weighed.length > 0 ? undefined : stock}
                disabled={weighed.length === 0 && stock <= 0}
                note={tileArticleNote(variants, query)}
                onClick={() => onProductTap(variants)}
              />
            );
          })}
        </div>
        {tiles.hasMore && <div ref={tiles.sentinelRef} className="h-px" aria-hidden data-testid="catalog-more" />}
        {/* Every tile drawn and the server has more cards: the next page on a tap. */}
        {!tiles.hasMore && catalog.hasMore && (
          <div className="pt-4 flex justify-center">
            <button
              type="button"
              className="sq-btn-quiet"
              disabled={catalog.loading}
              onClick={() => void catalog.loadMore()}
            >
              {catalog.loading ? 'Завантаження…' : 'Показати ще'}
            </button>
          </div>
        )}
        {!catalog.loading && !codePending && catalog.folderTiles.length === 0 && catalog.grouped.length === 0 && !strip && (
          <div className="rounded-sq border border-dashed border-sq-divider p-8 text-center text-sq-muted text-sm mt-4">
            {query.trim() ? `Нічого не знайдено за «${query.trim()}»` : 'Порожньо'}
            {codeWordTyped && /\d/.test(query) && (
              <p className="mt-1">Артикул пишіть повністю або хвостом з літерою серії (т52).</p>
            )}
          </div>
        )}
      </div>

      {cameraOpen && (
        <BarcodeScanner
          onScan={(code) => {
            setCameraOpen(false);
            void handleBarcode(code);
          }}
          onClose={() => setCameraOpen(false)}
        />
      )}

      {picker && (
        <VariantPicker
          productName={picker[0]?.product_name ?? ''}
          variants={picker}
          onPick={(item) => {
            setPicker(null);
            if (pickerFromStrip) ringFromStrip(item);
            else ring(item);
          }}
          onClose={() => {
            setPicker(null);
            if (pickerFromStrip) searchRef.current?.focus();
          }}
        />
      )}

      {weighing && (
        <WeightPad
          productName={weighing.product_name}
          variantLabel={weighing.label}
          unit={weighing.unit}
          pricePer={weighing.price_per ?? 1}
          priceCents={weighing.price_cents}
          stock={weighing.quantity}
          onConfirm={(quantity, source) => {
            if (addWeighed(weighing, quantity, source) === null) setWeighing(null);
          }}
          onClose={() => setWeighing(null)}
        />
      )}
    </section>
  );
}
