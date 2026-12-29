// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Кошики» (ЕФ10, TechDocs/POS_LIVE_DESK.md §21.3): every buyer with something
// held or queued — from a broadcast and from the till — read while the view is
// open and again every half a minute (a buyer opens the link and orders long
// after it was sent). The same rule as the review: a read that started before a
// write is dropped (`seqRef`), or it would put back the price just changed.

import { useCallback, useEffect, useRef, useState } from 'react';
import { deskApi, deskError } from '../lib/deskApi';
import type { LiveCardOffer, TillCartSummary } from '../types';

export const CARTS_REFRESH_MS = 30_000;

export function useCarts(active: boolean) {
  const [carts, setCarts] = useState<TillCartSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** ЕФ10-Г: card payment the carts offer — the message says so. */
  const [card, setCard] = useState<LiveCardOffer | null>(null);
  const seqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    const seq = ++seqRef.current;
    try {
      const list = await deskApi.cartsView();
      if (!mountedRef.current || seq !== seqRef.current) return;
      setCarts(list.carts);
      setCard(list.card);
      setError(null);
    } catch (e) {
      if (!mountedRef.current || seq !== seqRef.current) return;
      setError(deskError(e, 'Не вдалося прочитати кошики.'));
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    void reload();
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void reload();
    }, CARTS_REFRESH_MS);
    return () => clearInterval(timer);
  }, [active, reload]);

  /** A write: whatever read is in flight is dropped, and the list is read again after it. */
  const act = useCallback(
    async (write: () => Promise<unknown>, fallback: string): Promise<string | null> => {
      seqRef.current += 1;
      try {
        await write();
        await reload();
        return null;
      } catch (e) {
        void reload();
        return deskError(e, fallback);
      }
    },
    [reload]
  );

  return { carts, card, error, reload, act };
}

export type Carts = ReturnType<typeof useCarts>;
