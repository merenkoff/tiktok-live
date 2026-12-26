// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useId, type ReactNode } from 'react';
import { ProductPhotoField } from '@pos/platform/ui';
import { DishFactsFields } from './DishFactsFields';
import { captionClass } from './formStyles';
import { compositionHint, SHAPE_OPTIONS, type ProductShape } from '../lib/productShape';
import type { ProductDraft } from '../lib/productDraft';
import type { AllergenHint } from '../lib/allergenHints';

type Fields = Pick<
  ProductDraft,
  | 'name'
  | 'onlineName'
  | 'description'
  | 'composition'
  | 'allergens'
  | 'menuLabels'
  | 'kcal'
  | 'strength'
  | 'prepMinutes'
  | 'imageUrl'
  | 'shape'
>;

/**
 * The card's main column: what the product IS — photo, name, description, its
 * shape, and for a kitchen the words the guest reads. The same fields in the
 * same order whether the card is new or old.
 */
export function ProductFields({
  photoField,
  value,
  onPatch,
  showShape,
  showDishFacts,
  recipeWords,
  allergenHints,
  online = false,
}: {
  photoField?: ReactNode;
  /**
   * The store sells online (the `online-store` module): «Назва» is the till's,
   * the website may show a name of its own, and «Опис» is what its buyers read
   * — a few lines, so a box rather than one line. Absent elsewhere.
   */
  online?: boolean;
  /** The recipe's words for the hint under «Склад для гостя»; absent draws none. */
  recipeWords?: string[];
  allergenHints?: readonly AllergenHint[];
  value: Fields;
  onPatch: (patch: Partial<Fields>) => void;
  /** Offer «Що це за товар» — a florist or a café, or a card that already is composite. */
  showShape: boolean;
  /** Ask for a dish's composition, allergens, labels and the facts line's numbers — a café, or a card that already holds them. */
  showDishFacts: boolean;
}) {
  const hintId = useId();
  const hintClass = 'text-[13px] text-sq-muted';
  return (
    <div className="grid sm:grid-cols-2 gap-x-4 gap-y-4">
      {photoField ?? <ProductPhotoField value={value.imageUrl} onChange={(imageUrl) => onPatch({ imageUrl })} />}
      <div className="flex flex-col gap-4">
        {/* The hints sit outside the labels, so a field's name stays its
            caption alone; `aria-describedby` reads them after it. */}
        <div className="flex flex-col gap-1.5">
          <label className="flex flex-col gap-1.5">
            <span className={captionClass}>{online ? 'Назва на касі' : 'Назва'}</span>
            <input
              className="sq-input"
              placeholder="Назва"
              value={value.name}
              onChange={(e) => onPatch({ name: e.target.value })}
              aria-describedby={online ? `${hintId}-till` : undefined}
              required
            />
          </label>
          {online && (
            <p id={`${hintId}-till`} className={hintClass}>
              Її бачать касир, чек, цінник і пульт ефіру.
            </p>
          )}
        </div>
        {online && (
          <div className="flex flex-col gap-1.5">
            <label className="flex flex-col gap-1.5">
              <span className={captionClass}>Назва на сайті</span>
              <input
                className="sq-input"
                placeholder={value.name.trim() || 'Як на касі'}
                value={value.onlineName}
                onChange={(e) => onPatch({ onlineName: e.target.value })}
                aria-describedby={`${hintId}-site`}
                maxLength={160}
              />
            </label>
            <p id={`${hintId}-site`} className={hintClass}>
              Її бачать покупці на сайті. Порожньо — на сайті буде назва з каси.
            </p>
          </div>
        )}
        {/* Directly under the name on purpose: this choice decides what the
            rest of the card means (a derived composite has no opening stock, a
            composite needs a composition). Below the fold it was never found. */}
        {showShape && (
          <div className="flex flex-col gap-1.5">
            <label className="flex flex-col gap-1.5">
              <span className={captionClass}>Що це за товар</span>
              <select
                className="sq-input"
                value={value.shape}
                onChange={(e) => onPatch({ shape: e.target.value as ProductShape })}
              >
                {SHAPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            {value.shape !== '' && (
              <p className="text-[13px] text-sq-muted">{compositionHint(value.shape)}</p>
            )}
          </div>
        )}
      </div>
      <div className="flex flex-col gap-1.5 sm:col-span-2">
        <label className="flex flex-col gap-1.5">
          <span className={captionClass}>Опис</span>
          {online ? (
            <textarea
              className="sq-input min-h-[96px] py-2 leading-snug"
              placeholder="Опис"
              rows={4}
              value={value.description}
              onChange={(e) => onPatch({ description: e.target.value })}
              aria-describedby={`${hintId}-about`}
            />
          ) : (
            <input
              className="sq-input"
              placeholder="Опис"
              value={value.description}
              onChange={(e) => onPatch({ description: e.target.value })}
            />
          )}
        </label>
        {online && (
          <p id={`${hintId}-about`} className={hintClass}>
            {showDishFacts
              ? 'Його бачать гості в QR-меню і покупці на сайті.'
              : 'Його бачать покупці на сторінці товару на сайті.'}
          </p>
        )}
      </div>
      {showDishFacts && (
        <DishFactsFields
          composition={value.composition}
          onComposition={(composition) => onPatch({ composition })}
          allergens={value.allergens}
          onAllergens={(allergens) => onPatch({ allergens })}
          menuLabels={value.menuLabels}
          onMenuLabels={(menuLabels) => onPatch({ menuLabels })}
          kcal={value.kcal}
          onKcal={(kcal) => onPatch({ kcal })}
          strength={value.strength}
          onStrength={(strength) => onPatch({ strength })}
          prepMinutes={value.prepMinutes}
          onPrepMinutes={(prepMinutes) => onPatch({ prepMinutes })}
          recipeWords={recipeWords}
          allergenHints={allergenHints}
        />
      )}
    </div>
  );
}
