// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The preparation list (ЕФ4, §6.2) with what is free of each item: kept per
// store on this device, read again by «Перевірити залишки» — the till and the
// site sell between now and the broadcast.

import { useCallback, useEffect, useRef, useState } from 'react';
import { deskApi, deskError, deskStatus } from '../lib/deskApi';
import { addPrep, movePrep, parsePrep, prepKey, prepStorageKey, removePrep, type PrepItem } from '../lib/prepList';
import type { LiveFrame } from '../types';

/** A frame, `'gone'` when the product left the catalogue, or the sentence a read failed with. */
export type PrepRead = LiveFrame | 'gone' | { error: string };

function read(storeId: number | null): PrepItem[] {
  try {
    return parsePrep(localStorage.getItem(prepStorageKey(storeId)));
  } catch {
    return [];
  }
}

function write(storeId: number | null, list: PrepItem[]): void {
  try {
    if (list.length === 0) localStorage.removeItem(prepStorageKey(storeId));
    else localStorage.setItem(prepStorageKey(storeId), JSON.stringify(list));
  } catch {
    /* a private window: the list lives as long as the page */
  }
}

export function usePrepList(storeId: number | null, enabled: boolean) {
  const [list, setList] = useState<PrepItem[]>([]);
  const [reads, setReads] = useState<ReadonlyMap<string, PrepRead>>(new Map());
  const [checking, setChecking] = useState(false);
  const storeRef = useRef(storeId);

  // The store becomes known with the desk's first answer.
  useEffect(() => {
    if (!enabled) return;
    storeRef.current = storeId;
    setList(read(storeId));
  }, [storeId, enabled]);

  const update = useCallback((change: (l: PrepItem[]) => PrepItem[]) => {
    setList((l) => {
      const next = change(l);
      write(storeRef.current, next);
      return next;
    });
  }, []);

  const readOne = useCallback(async (item: PrepItem) => {
    let result: PrepRead;
    try {
      result = await deskApi.frame(item.productId, item.code);
    } catch (e) {
      result = deskStatus(e) === 404 ? 'gone' : { error: deskError(e, 'Не вдалося прочитати залишок.') };
    }
    setReads((m) => new Map(m).set(prepKey(item), result));
  }, []);

  const check = useCallback(
    async (items: readonly PrepItem[]) => {
      setChecking(true);
      try {
        await Promise.all(items.map((i) => readOne(i)));
      } finally {
        setChecking(false);
      }
    },
    [readOne]
  );

  // Every item read once when the list is first shown; a new one when it is added.
  const listKeys = list.map(prepKey).join('|');
  useEffect(() => {
    if (!enabled) return;
    const missing = list.filter((i) => !reads.has(prepKey(i)));
    if (missing.length > 0) void check(missing);
    // `list` is rebuilt per change; its keys are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, listKeys, check]);

  return {
    list,
    reads,
    checking,
    checkAll: () => check(list),
    add: (item: PrepItem) => update((l) => addPrep(l, item)),
    remove: (index: number) => update((l) => removePrep(l, index)),
    move: (index: number, delta: -1 | 1) => update((l) => movePrep(l, index, delta)),
    clear: () => update(() => []),
  };
}
