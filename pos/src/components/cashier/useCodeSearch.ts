// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * The search box that reads a code (track ТП, TechDocs/POS_TILL_SEARCH.md §12,
 * phase ТП4-А): everything a sell screen needs around «Точний збіг» — the
 * strip's cards, the row the arrows are on, what Enter does and when it waits,
 * the line under the box («Додано: …», «Ще шукаю…»), Esc and the grid without
 * the strip's own products — in one hook, so every vertical's catalog keeps the
 * same rule instead of a copy of it (the clothing till had it inline in ТП2).
 *
 * What differs between verticals is how a product is rung: the clothing till
 * puts a piece in the cart or opens the weight pad, the café asks a dish's
 * questions, the florist's bouquet opens the bench. So the hook never touches
 * the cart: the catalog passes `ring`, which says whether the product went in
 * (`'added'`), is waiting for a sheet the catalog opened (`'deferred'` — the
 * catalog then calls `done(item)` on its confirm and `cancelled()` on its
 * close, and the box keeps the word until then, ТП-Д12), or was refused
 * (`'refused'` — the catalog has said why). Several variants of one card go to
 * `pick`, the catalog's own picker, whose choice comes back through
 * `ringFromStrip`.
 *
 * It takes the catalog as an argument and imports no hook, store or API of the
 * host's: `@pos/platform/ui` is bundled into every module, and a relative import
 * of a stateful file here would ship a second, empty copy of it
 * (`check:platform-boundary`). A host older than the code reading (2.11.1 and
 * 2.11.2, platform 27 too) gives a catalog with no `codeHits`: the hook is then
 * `available: false`, draws no strip and Enter does nothing — as before ТП2.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, KeyboardEvent, RefObject } from 'react';
import type { CatalogItem } from '../../types';
import {
  addedLine,
  cardAction,
  enterAction,
  enterRow,
  freshCards,
  isAmbiguous,
  isCodeWord,
  tileArticleNote,
  type CodeCard,
  type CodeHits,
  type EnterAction,
} from '../../lib/codeStrip';
import { ukPlural } from '../../lib/plural';
import { DEFAULT_AMBIGUOUS, CLOTHING_AMBIGUOUS, type CodeRowState } from './CodeStrip';

/** How long «Додано: …» stays under the box. */
export const ADDED_MS = 2000;
/** How long Enter waits for the code reading of the word in the box. */
export const ENTER_WAIT_MS = 3000;
/** How long «Відповідь не прийшла…» stays under the box. */
export const NO_ANSWER_MS = 4000;
export const NO_ANSWER = 'Відповідь не прийшла — натисніть Enter ще раз';

/** What became of a product rung from the strip. */
export type StripRing = 'added' | 'deferred' | 'refused';

/** The part of `useSalesCatalog`'s answer the box reads (the ТП2 fields are absent on an older host). */
export interface CodeSearchCatalog {
  query: string;
  setQuery: (query: string) => void;
  grouped: Array<[number, CatalogItem[]]>;
  hasMore?: boolean;
  codeHits?: CodeHits | null;
  gridQuery?: string | null;
  gridFailedFor?: string | null;
}

/** The words a vertical says a short number in (ТП-Д11). */
export interface CodeSearchWords {
  /** The strip's heading when a short number is something else too. */
  ambiguous: string;
  /** The grid's title then: `count` is «12» or «60+». */
  ambiguousGrid: (word: string, count: string, n: number) => string;
}

/** Clothing: a short number is a size. */
export const CLOTHING_WORDS: CodeSearchWords = {
  ambiguous: CLOTHING_AMBIGUOUS,
  ambiguousGrid: (word, count, n) => `Розмір ${word} · ${count} ${ukPlural(n, 'товар', 'товари', 'товарів')}`,
};

/** Every other vertical: «30» is a pizza's 30 см, «200» a pack's 200 г, «60» a stem. */
export const DEFAULT_WORDS: CodeSearchWords = {
  ambiguous: DEFAULT_AMBIGUOUS,
  ambiguousGrid: (word, count) => `Знайдено за «${word}» · ${count}`,
};

export interface CodeSearchOptions {
  /** Ring one variant the vertical's way and say what became of it. */
  ring: (item: CatalogItem) => StripRing;
  /** One card, several variants: open the vertical's picker; its choice goes to `ringFromStrip`. */
  pick: (variants: CatalogItem[]) => void;
  words?: CodeSearchWords;
  /** A row the vertical holds back (the café's stop list): Enter and a tap say its badge instead. */
  rowState?: (card: CodeCard) => CodeRowState | undefined;
}

export interface CodeSearch {
  /** The host reads codes (2.11.3+): without it there is no strip and Enter does nothing. */
  available: boolean;
  inputRef: RefObject<HTMLInputElement>;
  /** The strip's cards for the word in the box; null while its reading is out. */
  cards: CodeCard[] | null;
  /** There is a strip to draw. */
  strip: boolean;
  ambiguous: boolean;
  /** The grid without the strip's own products: each product is on screen once. */
  shownGrouped: Array<[number, CatalogItem[]]>;
  /** One word whose code reading is still out: «nothing found» would be said too soon. */
  codePending: boolean;
  /** The box holds one word the till reads as a code. */
  codeWordTyped: boolean;
  /** The line under the box: «Ще шукаю…», «Додано: …», «Відповідь не прийшла…» — or ''. */
  status: string;
  /** «Ще схоже · N» / the short number's title over the grid, or null. */
  gridTitle: string | null;
  /** «арт. …» on a tile whose article holds the word (ТП-Д8). */
  tileNote: (variants: readonly CatalogItem[]) => string | undefined;
  formProps: { role: 'search'; onSubmit: (e: FormEvent) => void };
  inputProps: {
    ref: RefObject<HTMLInputElement>;
    value: string;
    onChange: (e: ChangeEvent<HTMLInputElement>) => void;
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
    'aria-label': string;
    'aria-controls': string | undefined;
    'aria-activedescendant': string | undefined;
    enterKeyHint: 'go';
    autoComplete: 'off';
    spellCheck: false;
  };
  /** Spread into `CodeStrip`. */
  stripProps: {
    id: string;
    cards: CodeCard[];
    query: string;
    selected: number | null;
    enterRow: number | null;
    ambiguous: boolean;
    ambiguousHeading: string;
    rowState?: (card: CodeCard) => CodeRowState | undefined;
    onPick: (card: CodeCard) => void;
  };
  /** Empty the box and keep the focus in it (the × button). */
  clear: () => void;
  /** A variant chosen in the picker the strip opened. */
  ringFromStrip: (item: CatalogItem) => void;
  /** The sheet the strip's product opened went through: say it, empty the box. */
  done: (item: CatalogItem) => void;
  /** That sheet, or the picker, was closed: the word stays, the focus comes back. */
  cancelled: () => void;
}

export function useCodeSearch(catalog: CodeSearchCatalog, options: CodeSearchOptions): CodeSearch {
  const words = options.words ?? DEFAULT_WORDS;
  const available = catalog.codeHits !== undefined;
  const hits = catalog.codeHits ?? null;
  const query = catalog.query;
  const inputRef = useRef<HTMLInputElement>(null);
  const stripId = `code-strip-${useId().replace(/:/g, '')}`;

  const cards = useMemo(() => (available ? freshCards(query, hits) : []), [available, query, hits]);
  const strip = !!cards && cards.length > 0;
  const shownGrouped = useMemo(() => {
    if (!cards || cards.length === 0) return catalog.grouped;
    const inStrip = new Set(cards.map((card) => card.productId));
    return catalog.grouped.filter(([productId]) => !inStrip.has(productId));
  }, [catalog.grouped, cards]);

  /** The strip's row the arrows are on; any new word or answer starts afresh. */
  const [selected, setSelected] = useState<number | null>(null);
  useEffect(() => setSelected(null), [cards]);
  /** The grid on screen and the search it answered — maybe the last word's, while this one's is read. */
  const grid = useMemo(
    () => ({
      productIds: catalog.grouped.map(([productId]) => productId),
      query: catalog.gridQuery ?? null,
      failedFor: catalog.gridFailedFor ?? null,
    }),
    [catalog.grouped, catalog.gridQuery, catalog.gridFailedFor]
  );
  const ambiguous = strip && isAmbiguous(query, grid, cards!);

  /** Enter came before the word's code reading: it is done when the reading lands. */
  const [pendingEnter, setPendingEnter] = useState(false);
  /** The line under the box: what went in, or that the answer never came. */
  const [statusLine, setStatusLine] = useState<{ text: string; ms: number } | null>(null);
  useEffect(() => {
    if (!statusLine) return undefined;
    const timer = setTimeout(() => setStatusLine(null), statusLine.ms);
    return () => clearTimeout(timer);
  }, [statusLine]);

  /**
   * The strip opened a picker or a sheet of the vertical's: its outcome is the
   * strip's to announce (`done`) or to give the focus back for (`cancelled`).
   * A tile's sheet is no business of the box's.
   */
  const awaiting = useRef(false);

  const clear = useCallback(() => {
    catalog.setQuery('');
    inputRef.current?.focus();
  }, [catalog]);

  /** In the receipt: the box empties and keeps the focus for the next code, and a line says what went in. */
  function announce(item: CatalogItem): void {
    setStatusLine({ text: addedLine(item), ms: ADDED_MS });
    clear();
  }

  function ringFromStrip(item: CatalogItem): void {
    awaiting.current = false;
    const result = options.ring(item);
    if (result === 'added') announce(item);
    else if (result === 'deferred') awaiting.current = true;
  }

  function done(item: CatalogItem): void {
    if (!awaiting.current) return;
    awaiting.current = false;
    announce(item);
  }

  function cancelled(): void {
    if (!awaiting.current) return;
    awaiting.current = false;
    inputRef.current?.focus();
  }

  /** A card the cashier took — unless the vertical holds it back, which is then said under the box. */
  function takeCard(card: CodeCard, action: EnterAction = cardAction(card)): void {
    const state = options.rowState?.(card);
    if (state?.disabled) {
      setStatusLine({ text: `${card.variants[0]?.product_name ?? ''}: ${state.badge ?? 'зараз не продається'}`, ms: NO_ANSWER_MS });
      return;
    }
    if (action.kind === 'ring') ringFromStrip(action.item);
    else if (action.kind === 'pick') {
      awaiting.current = true;
      options.pick(action.variants);
    }
  }

  function doAction(action: EnterAction): void {
    if (action.kind !== 'ring' && action.kind !== 'pick') return;
    const row = enterRow(action, selected);
    const card = row != null ? cards?.[row] : undefined;
    if (card) takeCard(card, action);
  }

  function currentAction(): EnterAction {
    if (!available) return { kind: 'none' };
    return enterAction({ query, hits, grid, selected });
  }

  function onSubmit(e: FormEvent): void {
    e.preventDefault();
    const action = currentAction();
    if (action.kind === 'wait') setPendingEnter(true);
    else doAction(action);
  }

  // Enter pressed before the word was read: done as soon as the reading lands
  // for that same word — and dropped, said so, if it does not land soon, or
  // silently if the word changes, rather than ringing something the cashier
  // did not wait for.
  useEffect(() => {
    if (!pendingEnter) return undefined;
    const action = currentAction();
    if (action.kind !== 'wait') {
      setPendingEnter(false);
      doAction(action);
      return undefined;
    }
    const timer = setTimeout(() => {
      setPendingEnter(false);
      setStatusLine({ text: NO_ANSWER, ms: NO_ANSWER_MS });
    }, ENTER_WAIT_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingEnter, hits, grid]);
  useEffect(() => setPendingEnter(false), [query]);

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>): void {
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
      else inputRef.current?.blur();
    }
  }

  const codeWordTyped = available && isCodeWord(query);
  const codePending = codeWordTyped && cards === null;
  const activeOption = strip && selected != null ? `${stripId}-${selected}` : undefined;
  const enterIndex = strip ? enterRow(currentAction(), selected) : null;
  const status = pendingEnter ? 'Ще шукаю…' : (statusLine?.text ?? '');
  const count = `${shownGrouped.length}${catalog.hasMore ? '+' : ''}`;
  const gridTitle =
    strip && shownGrouped.length > 0
      ? ambiguous
        ? words.ambiguousGrid(query.trim(), count, shownGrouped.length)
        : `Ще схоже · ${count}`
      : null;

  return {
    available,
    inputRef,
    cards,
    strip,
    ambiguous,
    shownGrouped,
    codePending,
    codeWordTyped,
    status,
    gridTitle,
    tileNote: (variants) => (available ? tileArticleNote(variants, query) : undefined),
    formProps: { role: 'search', onSubmit },
    inputProps: {
      ref: inputRef,
      value: query,
      onChange: (e) => catalog.setQuery(e.target.value),
      onKeyDown,
      'aria-label': 'Пошук',
      'aria-controls': strip ? stripId : undefined,
      'aria-activedescendant': activeOption,
      enterKeyHint: 'go',
      autoComplete: 'off',
      spellCheck: false,
    },
    stripProps: {
      id: stripId,
      cards: cards ?? [],
      query,
      selected,
      enterRow: enterIndex,
      ambiguous,
      ambiguousHeading: words.ambiguous,
      rowState: options.rowState,
      onPick: (card) => takeCard(card),
    },
    clear,
    ringFromStrip,
    done,
    cancelled,
  };
}
