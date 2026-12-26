// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * «Точний збіг» above the grid (track ТП, TechDocs/POS_TILL_SEARCH.md): what
 * the one word in the search box found as a code, a row per product, each
 * saying what it was found by. A listbox, never a dialog — the scanner must
 * keep listening while it is on screen. Enter's rule lives in
 * `lib/codeStrip.ts` and the box's state in `useCodeSearch`; this only draws.
 *
 * Every catalog that reads codes draws it (phase ТП4-А moved it out of the
 * clothing catalog into `@pos/platform/ui`): what differs between verticals —
 * the words of a short number, whether a row says the stock, a row a dish's
 * stop list holds back — comes in through optional props, and without them it
 * draws exactly what the clothing till drew.
 */

import { displayUnit, isWeighed } from '@pos/platform';
import { formatUah } from '../../lib/money';
import { ukPlural } from '../../lib/plural';
import { matchParts, type CodeCard } from '../../lib/codeStrip';

/** What a vertical says about one row: held back (stop list, a paused kitchen) and why. */
export interface CodeRowState {
  /** The row cannot be rung now: no «Додати», and Enter or a tap says `badge`. */
  disabled?: boolean;
  /** A word in place of the stock — «стоп», «пауза». */
  badge?: string;
  /** A quiet word after the code — «кухня ≈30 хв». */
  note?: string;
}

/** The heading of a short number that is something else too (ТП-Д4, ТП-Д11). */
export const CLOTHING_AMBIGUOUS = 'Розмір чи артикул? Торкніться потрібного.';
export const DEFAULT_AMBIGUOUS = 'Назва чи артикул? Торкніться потрібного.';

export function CodeStrip({
  id,
  cards,
  query,
  selected,
  enterRow,
  ambiguous,
  ambiguousHeading = CLOTHING_AMBIGUOUS,
  showStock = true,
  rowState,
  onPick,
}: {
  /** The listbox's id; option `i` is `<id>-<i>`, which the search box points at. */
  id: string;
  cards: CodeCard[];
  query: string;
  /** The row the arrows are on, or null. */
  selected: number | null;
  /** The row Enter takes now (`enterRow` in lib/codeStrip), or null: only it says «↵ Додати». */
  enterRow: number | null;
  /** A short number that is something else too: say so instead of «Точний збіг». */
  ambiguous: boolean;
  /** What that short number is asked as («Розмір чи артикул?» in clothing, else «Назва чи артикул?»). */
  ambiguousHeading?: string;
  /** «є N» on a row — the tiles' own «немає» is said either way. */
  showStock?: boolean;
  /** A vertical's word about a row (the café's stop list and kitchen marks). */
  rowState?: (card: CodeCard) => CodeRowState | undefined;
  onPick: (card: CodeCard) => void;
}) {
  const heading = ambiguous
    ? ambiguousHeading
    : cards.length > 1
      ? `Точний збіг · ${cards.length} — оберіть (↑↓, Enter)`
      : 'Точний збіг';

  return (
    <div className="rounded-xl border border-sq-blue/30 bg-sq-selected/60 p-2 space-y-1.5" data-testid="code-strip">
      <p className="px-1 text-[13px] font-semibold text-sq-secondary">{ambiguous ? 'Або артикул' : heading}</p>
      {ambiguous && <p className="px-1 text-[13px] text-sq-secondary">{heading}</p>}
      <div id={id} role="listbox" aria-label="Точний збіг" className="space-y-1.5">
        {cards.map((card, i) => {
          const first = card.variants[0]!;
          const several = card.variants.length > 1;
          // Weighed goods (the grocery's fallback catalog draws this strip too):
          // priced per kilogram, never sold out by the books — as the grid says.
          const weighed = card.variants.every((v) => isWeighed(v.price_per));
          const stock = card.variants.reduce((s, v) => s + v.quantity, 0);
          const price = Math.min(...card.variants.map((v) => v.price_cents));
          const isEnterRow = enterRow === i;
          const { label, code } = matchParts(card, query);
          const state = rowState?.(card);
          const held = !!state?.disabled;
          const note = [card.note, state?.note].filter(Boolean).join(' · ');
          return (
            <button
              key={card.productId}
              id={`${id}-${i}`}
              type="button"
              role="option"
              // One stop for Tab: the arrows in the search box move between rows.
              tabIndex={-1}
              aria-selected={selected === i}
              aria-disabled={held || undefined}
              data-testid="code-strip-row"
              onClick={() => onPick(card)}
              className={`w-full flex items-center gap-3 rounded-lg px-3 py-2 text-left bg-sq-surface transition-shadow ${
                selected === i ? 'ring-2 ring-sq-blue' : 'hover:ring-1 hover:ring-sq-divider'
              } ${held ? 'opacity-60' : ''}`}
            >
              {/* Two lines, so the name is whole on a phone too. */}
              <span className="min-w-0 flex-1">
                <span className="block text-[12px] font-semibold text-sq-blue truncate">
                  {/* Only the word in capitals: the code as stored, or «т00052» and «t00052» read alike. */}
                  <span className="uppercase tracking-wide">{label}</span> {code}
                  {note && <span className="ml-2 font-normal text-sq-muted">{note}</span>}
                </span>
                <span className="block text-[15px] text-sq-text truncate">
                  {first.product_name}
                  {several
                    ? ` · ${card.variants.length} ${ukPlural(card.variants.length, 'варіант', 'варіанти', 'варіантів')}`
                    : first.label
                      ? ` · ${first.label}`
                      : ''}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block text-[15px] font-semibold tabular-nums text-sq-text">
                  {several ? 'від ' : ''}
                  {formatUah(price)}
                  {weighed ? `/${displayUnit(first.unit, first.price_per)}` : ''}
                </span>
                <span className="block text-[13px]">
                  {state?.badge ? (
                    <span className="text-red-600">{state.badge}</span>
                  ) : (
                    !weighed &&
                    (stock > 0 ? (
                      showStock && <span className="text-sq-secondary">є {stock}</span>
                    ) : (
                      <span className="text-red-600">немає</span>
                    ))
                  )}
                  {!held && (
                    <span className="ml-2 font-semibold text-sq-blue">{isEnterRow ? '↵ Додати' : 'Додати'}</span>
                  )}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
