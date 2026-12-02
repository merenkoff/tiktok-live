// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useState, type FormEvent } from 'react';
import { uahInputToCents } from '@pos/platform';
import type { VerticalPublicConfig } from '@pos/platform';
import { AttributeFields } from '@pos/platform/ui';
import { SkuField } from './SkuField';
import { SaleCodeField } from './SaleCodeField';
import { Dialog } from './Dialog';
import { GenerateBarcodeButton } from './GenerateBarcodeButton';
import { BottleField } from './BottleField';
import { PackFields } from './PackFields';
import { VariantDiscountEditor } from './VariantDiscountEditor';
import { useMenuOnly } from '../lib/menuOnly';
import { captionClass } from './formStyles';
import { canonicalColour, type ColourUse } from '../lib/variantMatrix';
import { centsToInput, rowName, type VariantDraft } from '../lib/productDraft';
import type { ProductShape } from '../lib/productShape';
import { isWeighedUnit, priceCaption, stockText, unitLabels } from '../lib/weighedUnit';
import { pricingUnit } from '../lib/recipeCost';

/**
 * One variant, every field, in a sheet: the table on the card keeps the daily
 * ones in place and this holds the rest — the markdown, the purchase price,
 * the pack and the attributes (a composite's recipe is on the card itself). It edits a LOCAL
 * copy: «Готово» hands it to the card's draft (saved with the card's own
 * «Зберегти»), the X throws it away. Nothing here touches the server.
 */
export function VariantSheet({
  variant,
  shape,
  vertical,
  colours,
  bottle,
  tagIds,
  saleCodes = false,
  onApply,
  onArchive,
  onClose,
}: {
  variant: VariantDraft;
  shape: ProductShape;
  vertical: VerticalPublicConfig;
  /** The store's colours, most used first — a typed colour folds into their spelling. */
  colours: ColourUse[];
  /** The card's tags, so «Наступний» can lead with this category's series. */
  tagIds: number[];
  /**
   * Ask the broadcast's «код продажу» (ІМ1) — where the store runs `tiktok-live`
   * or `online-store`.
   */
  saleCodes?: boolean;
  /**
   * Ask «Пляшка за маркою, мл» (ДК5) — every store's owner, with ПРРО or
   * without (Д17), with the product's excise fields as the card's draft
   * holds them. Offered on a variant counted in мл only once the product is
   * marked «Підакцизний»: milk, syrup or a florist's Hi-Float is counted in
   * мл too and is never poured by a stamp.
   */
  bottle?: { excise: { on: boolean; perUnit: boolean; uktzed: string } };
  onApply: (next: VariantDraft) => void;
  /** Called with the edited copy, so a cancelled confirmation loses nothing typed here. */
  onArchive: (next: VariantDraft) => void;
  onClose: () => void;
}) {
  const menuOnly = useMenuOnly();
  const [local, setLocal] = useState<VariantDraft>(variant);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<VariantDraft>) => setLocal((prev) => ({ ...prev, ...patch }));
  // Sold by weight here (G4_WEIGHED.md): the selling price is per kilogram.
  const weighed = isWeighedUnit(vertical, local.unit);
  // What the purchase price is typed per — a kilogram of grams, a litre of
  // millilitres, a piece — whether or not the variant is sold by weight.
  const costPer = pricingUnit(local.unit);

  const composite = shape !== '';
  const colourSpec = vertical.attributes.find((a) => a.key === 'color' && a.type === 'text');
  const otherSchema = colourSpec ? vertical.attributes.filter((a) => a.key !== 'color') : vertical.attributes;
  const colourValue = local.attributes.color == null ? '' : String(local.attributes.color);

  function setColour(raw: string) {
    const next = { ...local.attributes };
    if (raw === '') delete next.color;
    else next.color = raw;
    set({ attributes: next });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (uahInputToCents(local.price) <= 0) {
      setError('Вкажіть ціну');
      return;
    }
    onApply(local);
  }

  return (
    <Dialog
      title={rowName(variant)}
      description="Зміни потраплять у картку після «Готово» і збережуться кнопкою «Зберегти»."
      onClose={onClose}
      onSubmit={submit}
      testId="variant-sheet"
      footer={
        <>
          <button
            type="button"
            onClick={() => onArchive(local)}
            className="mr-auto min-h-11 px-2 text-[15px] font-semibold text-red-600 hover:bg-red-50 rounded-lg"
          >
            Архівувати варіант
          </button>
          <button type="button" onClick={onClose} className="sq-btn-quiet">
            Скасувати
          </button>
          <button type="submit" className="pos-btn-primary min-h-11 px-5 rounded-sq text-[15px]">
            Готово
          </button>
        </>
      }
    >
      <div className="space-y-5 py-1">
        {composite && !menuOnly && (
          <p className="text-[13px] text-sq-muted" data-testid="variant-sheet-recipe-note">
            Склад цього варіанта — у розділі «Рецепт» на картці, з цінами складників і собівартістю.
          </p>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          {colourSpec && (
            <label className="flex flex-col gap-1.5">
              <span className={captionClass}>{colourSpec.label}</span>
              <input
                className="sq-input"
                list="variant-sheet-colours"
                placeholder={colourSpec.placeholder ?? colourSpec.label}
                value={colourValue}
                onChange={(e) => setColour(e.target.value)}
                onBlur={(e) => {
                  const typed = e.target.value.trim();
                  if (typed) setColour(canonicalColour(typed, colours));
                }}
              />
              <datalist id="variant-sheet-colours">
                {colours.map((c) => (
                  <option key={c.name} value={c.name} />
                ))}
              </datalist>
            </label>
          )}
          <AttributeFields
            className="contents"
            schema={otherSchema}
            value={local.attributes}
            onChange={(attributes) => set({ attributes })}
            // What the stock counts it in is the kitchen's (МР5): the marketer
            // names the size and prices it.
            unit={
              menuOnly
                ? undefined
                : {
                    value: local.unit,
                    options: vertical.units,
                    onChange: (unit) => set({ unit }),
                    labels: unitLabels(vertical),
                  }
            }
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5">
            <span className={captionClass}>{priceCaption(weighed, local.unit)}</span>
            <input
              className="sq-input tabular-nums"
              inputMode="decimal"
              placeholder={priceCaption(weighed, local.unit)}
              value={local.price}
              onChange={(e) => {
                setError(null);
                set({ price: e.target.value });
              }}
            />
            {error && <span className="text-sm text-red-600">{error}</span>}
          </label>
          {menuOnly ? null : (
            <label className="flex flex-col gap-1.5">
              {/* Grams are bought by the kilogram and millilitres by the litre,
                  whether or not the variant is SOLD by weight: the box takes the
                  figure on the delivery note, kept to the kopeck (costUnits.ts). */}
              <span className={captionClass} data-testid="variant-cost-caption">
                {costPer.per > 1 ? `Закупівельна ціна за 1 ${costPer.label}, грн` : 'Закупівельна ціна, грн'}
              </span>
              <input
                className="sq-input tabular-nums"
                inputMode="decimal"
                placeholder="Не вказано"
                value={local.cost}
                onChange={(e) => set({ cost: e.target.value })}
              />
            </label>
          )}
        </div>

        <VariantDiscountEditor
          priceCents={uahInputToCents(local.price)}
          compareAtCents={local.compareAtCents}
          onChange={(priceCents, compareAtCents) => set({ price: centsToInput(priceCents), compareAtCents })}
        />

        {/* The till's and the storeroom's codes (МР5) — not the menu's. */}
        {!menuOnly && (
          <div className="grid gap-3 sm:grid-cols-2">
            <SkuField
              value={local.sku}
              onChange={(sku) => set({ sku })}
              tagIds={tagIds}
              caption="Артикул (SKU)"
              captionClass={captionClass}
            />
            <label className="flex flex-col gap-1.5">
              <span className={captionClass}>Штрихкод</span>
              <div className="flex gap-2">
                <input
                  className="sq-input tabular-nums min-w-0"
                  inputMode="numeric"
                  value={local.barcode}
                  onChange={(e) => set({ barcode: e.target.value })}
                />
                <GenerateBarcodeButton onGenerated={(barcode) => set({ barcode })} />
              </div>
            </label>
          </div>
        )}

        {!menuOnly && saleCodes && (
          <div className="grid gap-3 sm:grid-cols-2">
            <SaleCodeField
              value={local.saleCode ?? ''}
              onChange={(saleCode) => set({ saleCode })}
              tagIds={tagIds}
              captionClass={captionClass}
            />
          </div>
        )}

        {!menuOnly && (
          <PackFields qty={local.pack.qty} label={local.pack.label} unit={local.unit} onChange={(pack) => set({ pack })} />
        )}

        {/* A variant that already has one keeps the field, whatever else changed. */}
        {!menuOnly && ((bottle?.excise.on && local.unit === 'мл') || (local.bottleMl ?? '').trim() !== '') && (
          <BottleField
            value={local.bottleMl ?? ''}
            unit={local.unit}
            pack={local.pack}
            excise={bottle?.excise ?? { on: true, perUnit: false, uktzed: '-' }}
            onChange={(bottleMl) => set({ bottleMl })}
          />
        )}

        {!menuOnly && (
        <p className="text-[13px] text-sq-muted">
          {shape === 'derived' ? 'Можна зібрати' : 'Залишок'}:{' '}
          <span className="tabular-nums text-sq-secondary">{stockText(local.quantity, local.unit, weighed)}</span>
          {shape === 'derived' ? ' — рахується зі складників' : ' — змінюється документами складу'}
        </p>
        )}
      </div>
    </Dialog>
  );
}
