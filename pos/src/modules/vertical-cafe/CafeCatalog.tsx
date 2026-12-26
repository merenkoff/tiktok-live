// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * The sell screen's catalog for a café — the menu (TechDocs/POS_CAFE.md §3).
 *
 * What is the café's here is the tap rule, and only that. The sheet the
 * questions are asked on is host UI (`ModifierSheet` in `@pos/platform/ui`),
 * the arithmetic is the host's (`@pos/platform`, pinned to the server's), the
 * cart, payment and receipt are the host frame's. This module decides when a
 * tap on a tile is the whole order and when it has to ask first:
 *
 *   - a tap adds the drink «як завжди»: every required question answered by
 *     its default, the optional ones left alone — one tap, the common case;
 *   - a tap asks first only when it has to: a size to pick, or a required
 *     question with no default;
 *   - the «⋯» in the tile's corner always asks, defaults pre-selected. Visible,
 *     rather than a long-press nobody finds and a wet thumb mistimes.
 *
 * The defaults are sent explicitly on the one-tap path: the server never
 * applies `is_default` on its own (POS_CAFE.md §4.4).
 */

import { Suspense, lazy, useEffect, useState } from 'react';
import { Camera, Search } from '@pos/platform/ui';
import {
  defaultModifierIds,
  groupsOf,
  needsModifierSheet,
  useCartStore,
  useSalesCatalog,
  useVertical,
} from '@pos/platform';
import type { CatalogItem, SalesCatalogProps } from '@pos/platform';
import {
  CatalogTagBar,
  ModifierSheet,
  ProductTile,
  ScanWedge,
  TagFolderTile,
  useDragScroll,
} from '@pos/platform/ui';

// The camera scanner drags in html5-qrcode (~500 kB); split out so a till
// that never presses the button never downloads it — see `FlowersCatalog`.
const BarcodeScanner = lazy(() =>
  import('@host/components/BarcodeScanner').then((m) => ({ default: m.BarcodeScanner }))
);
import { HostTooOldError, missingHostApi } from './lib/hostPlatform';
import { isStopListed } from './lib/stopList';
import { blockedVariantIds, tileMarkOf, type TileMarks } from './lib/tileMarks';
import { stationOf } from './lib/station';

export default function CafeCatalog({ active, stockEpoch }: SalesCatalogProps) {
  // Throws into the host's `CatalogBoundary`, which falls back to the bundled
  // catalog — a café on an old till keeps selling, plainly.
  const missing = missingHostApi();
  if (missing.length > 0) throw new HostTooOldError(missing);

  return <CafeCatalogBody active={active} stockEpoch={stockEpoch} />;
}

interface SheetState {
  variants: CatalogItem[];
  initialVariantId: number | null;
}

function CafeCatalogBody({ active, stockEpoch }: SalesCatalogProps) {
  const catalog = useSalesCatalog();
  const vertical = useVertical();
  const addItem = useCartStore((s) => s.addItem);
  const setBanner = useCartStore((s) => s.setBanner);
  // Other modules' words on the tiles (platform 25); undefined on an older host.
  const tileMarks = useCartStore((s) => (s as { tileMarks?: TileMarks }).tileMarks);
  const gridRef = useDragScroll<HTMLDivElement>();

  const [cameraOpen, setCameraOpen] = useState(false);
  const [sheet, setSheet] = useState<SheetState | null>(null);

  // What the size row on the sheet is called — the vertical's own word for it.
  const sizeLabel = vertical.attributes.find((a) => a.key === 'size')?.label ?? 'Розмір';

  useEffect(() => {
    if (stockEpoch > 0) void catalog.refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stockEpoch]);

  /** The tap rule. `ask` is the «⋯»: always the sheet, defaults pre-selected. */
  function ring(variants: CatalogItem[], { ask = false } = {}) {
    const groups = groupsOf(variants);
    if (ask || needsModifierSheet(variants, groups)) {
      setSheet({
        variants,
        initialVariantId: variants.length === 1 ? variants[0].variant_id : null,
      });
      return;
    }
    addItem(variants[0], 1, { modifiers: defaultModifierIds(groups), note: '' });
  }

  async function handleBarcode(code: string): Promise<void> {
    // The host's lookup says why it found nothing (2.11.3+, track ТП): an
    // article that several products share rings none of them. An older host
    // has only the rows.
    const { items, several } =
      typeof catalog.lookupCode === 'function'
        ? await catalog.lookupCode(code)
        : { items: await catalog.lookupBarcode(code), several: false };
    if (items.length === 0) {
      setBanner(several ? 'Знайдено кілька товарів — наберіть у пошуку' : 'Штрихкод не знайдено');
      return;
    }
    // What the tile would refuse, a scan refuses too: a dish on the stop
    // list, or one another module says cannot be sold now («пауза»).
    const blocked = blockedVariantIds(items, tileMarks);
    const sellable = items.filter((item) => !isStopListed(item) && !blocked.has(item.variant_id));
    if (sellable.length === 0) {
      const why = items.some((item) => isStopListed(item)) ? 'стоп' : (tileMarkOf(items, tileMarks)?.text ?? 'не продається');
      setBanner(`«${items[0].product_name}» — ${why}`);
      return;
    }
    // A scanned bottle is one variant and rings at once; a drink with sizes
    // asks, exactly as a tap on its tile would. The folder, the tiles and the
    // search stay as they were: a scan rings, it does not browse.
    ring(sellable);
  }

  return (
    // `relative`: the sheet is positioned inside this section, so on a wide
    // till the cart next to it stays visible while the question is asked.
    <section className="relative flex flex-col min-h-0 bg-white" data-testid="cafe-catalog">
      <ScanWedge
        active={active && !cameraOpen && !sheet}
        onScan={(code) => void handleBarcode(code)}
      />

      <div className="px-4 pt-3 pb-1 space-y-2 shrink-0">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search
              size={20}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sq-muted pointer-events-none"
            />
            <input
              className="pos-field text-[15px] !pl-11 !bg-sq-empty !border-transparent !rounded-xl"
              placeholder="Пошук або скан штрихкоду"
              value={catalog.query}
              onChange={(e) => catalog.setQuery(e.target.value)}
            />
          </div>
          <button
            type="button"
            onClick={() => setCameraOpen(true)}
            className="min-h-12 min-w-12 grid place-items-center rounded-xl text-sq-blue bg-sq-empty hover:bg-sq-selected transition-colors"
            aria-label="Камера"
          >
            <Camera size={20} />
          </button>
        </div>

        {!catalog.query.trim() && (
          <CatalogTagBar
            tags={catalog.catalogBarTags}
            activeId={catalog.catalogBarActiveId}
            showBack={catalog.showBack}
            backLabel={catalog.backLabel}
            onSelect={catalog.selectCatalogBarTag}
            onBack={catalog.goBackOne}
          />
        )}
      </div>

      <div ref={gridRef} className="flex-1 overflow-auto px-4 pt-2 pb-4 bg-white select-none">
        {catalog.loading && <p className="text-sm text-sq-muted">Завантаження…</p>}
        <div className="grid grid-cols-3 sm:grid-cols-4 xl:grid-cols-5 gap-3">
          {catalog.folderTiles.map((folder) => (
            <TagFolderTile
              key={folder.id}
              name={folder.name}
              color={folder.color}
              onClick={() => catalog.enterTag(folder)}
            />
          ))}

          {catalog.grouped.map(([productId, variants]) => {
            const first = variants[0];
            const groups = groupsOf(variants);
            const minPrice = Math.min(...variants.map((v) => v.price_cents));
            // For a derived drink this is what the beans and cups allow; for a
            // croissant, what is in the case. 0 greys the tile — «Сирника
            // немає» is an answer to the guest, an empty cell is a question to
            // the barista (§3).
            const stock = variants.reduce((s, v) => s + v.quantity, 0);
            // «Сьогодні не робимо» (К3): the barista pulled it for the day on
            // the kitchen board. Greyed with its own word, because the dish
            // may well be in the case — «немає» would be a lie.
            const stopped = isStopListed(first);
            // «≈30 хв» from the remote kitchen, or «пауза» / «немає на кухні»
            // while the dish cannot be sold — the module says which. A size
            // it blocks is left out of what a tap offers; the tile greys only
            // when no size is left.
            const mark = stopped ? null : tileMarkOf(variants, tileMarks);
            const blocked = stopped ? null : blockedVariantIds(variants, tileMarks);
            const sellable = blocked && blocked.size > 0 ? variants.filter((v) => !blocked.has(v.variant_id)) : variants;
            const subtitle =
              variants.length > 1
                ? variants.map((v) => v.label).filter(Boolean).join(' / ')
                : first.label;
            return (
              <ProductTile
                key={productId}
                name={first.product_name}
                subtitle={subtitle}
                priceCents={minPrice}
                imageUrl={first.image_url}
                stock={stock}
                disabled={stock <= 0 || stopped || sellable.length === 0}
                badge={stopped ? 'стоп' : mark?.blocked ? mark.text : undefined}
                note={mark && !mark.blocked ? mark.text : undefined}
                onClick={() => ring(sellable)}
                onMore={groups.length > 0 ? () => ring(sellable, { ask: true }) : undefined}
              />
            );
          })}
        </div>
        {!catalog.loading && catalog.folderTiles.length === 0 && catalog.grouped.length === 0 && (
          <div className="rounded-sq border border-dashed border-sq-divider p-8 text-center text-sq-muted text-sm mt-4">
            Порожньо
          </div>
        )}
      </div>

      {cameraOpen && (
        <Suspense fallback={null}>
          <BarcodeScanner
            onScan={(code) => {
              setCameraOpen(false);
              void handleBarcode(code);
            }}
            onClose={() => setCameraOpen(false)}
          />
        </Suspense>
      )}

      {sheet && (
        <ModifierSheet
          productName={sheet.variants[0]?.product_name ?? ''}
          variants={sheet.variants}
          variantLabel={sizeLabel}
          initialVariantId={sheet.initialVariantId}
          initialModifierIds={defaultModifierIds(groupsOf(sheet.variants))}
          notePlaceholder={
            stationOf(sheet.variants[0], catalog.catalogBarTags) === 'bar'
              ? 'Коментар для бару'
              : 'Коментар для кухні'
          }
          onAdd={({ item, modifiers, note, quantity }) => {
            addItem(item, quantity, { modifiers, note });
            setSheet(null);
          }}
          onClose={() => setSheet(null)}
        />
      )}
    </section>
  );
}
