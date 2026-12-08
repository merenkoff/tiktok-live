// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com


// «Зараз у кадрі» (ЕФ3, TechDocs/POS_LIVE_DESK.md §6.1): the product the host
// is showing, kept per store on this device — a reload in the middle of a
// broadcast must not lose it. Re-read when the desk says a claim of that
// product changed and every 15 s besides, for what the till and the site sell
// meanwhile.

import { useCallback, useEffect, useRef, useState } from 'react';
import { deskApi, deskError, deskStatus } from '../lib/deskApi';
import type { LiveFrame } from '../types';

const POLL_MS = 15_000;

export interface FramePick {
  productId: number;
  code: string | null;
}

function storageKey(storeId: number | null): string {
  return `tiktok-live:frame:${storeId ?? 'store'}`;
}

function readPick(storeId: number | null): FramePick | null {
  try {
    const raw = localStorage.getItem(storageKey(storeId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FramePick>;
    return typeof parsed.productId === 'number'
      ? { productId: parsed.productId, code: typeof parsed.code === 'string' ? parsed.code : null }
      : null;
  } catch {
    return null;
  }
}

function writePick(storeId: number | null, pick: FramePick | null): void {
  try {
    if (pick) localStorage.setItem(storageKey(storeId), JSON.stringify(pick));
    else localStorage.removeItem(storageKey(storeId));
  } catch {
    /* a private window: the frame lives as long as the page */
  }
}

export function useFrame(storeId: number | null, enabled: boolean) {
  const [pick, setPick] = useState<FramePick | null>(null);
  const [frame, setFrame] = useState<LiveFrame | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seqRef = useRef(0);

  // The store becomes known with the desk's first answer.
  useEffect(() => {
    if (!enabled) return;
    setPick(readPick(storeId));
  }, [storeId, enabled]);

  const load = useCallback(async (p: FramePick | null) => {
    const seq = ++seqRef.current;
    if (!p) {
      setFrame(null);
      setError(null);
      return;
    }
    try {
      const next = await deskApi.frame(p.productId, p.code);
      if (seq !== seqRef.current) return;
      setFrame(next);
      setError(null);
    } catch (e) {
      if (seq !== seqRef.current) return;
      if (deskStatus(e) === 404) {
        // The product left the catalogue: the frame is empty again.
        setFrame(null);
        setPick(null);
        writePick(storeId, null);
        setError('Товар із кадру більше не продається — оберіть інший.');
      } else {
        setError(deskError(e, 'Не вдалося прочитати залишок.'));
      }
    }
  }, [storeId]);

  useEffect(() => {
    if (!enabled) return;
    void load(pick);
    if (!pick) return;
    const timer = setInterval(() => void load(pick), POLL_MS);
    return () => clearInterval(timer);
  }, [enabled, pick, load]);

  const show = useCallback(
    (next: FramePick | null) => {
      setFrame((f) => (next && f && f.product.id === next.productId && f.code === next.code ? f : null));
      setPick(next);
      writePick(storeId, next);
    },
    [storeId]
  );

  const reload = useCallback(() => void load(pick), [load, pick]);

  return { pick, frame, error, show, reload };
}

/**
 * ЕФ8: tell the server what is in the frame while a «беру» without a code may
 * go to it (the setting on, a broadcast live). Best effort — a failed write
 * only means such a comment stays chat; the next change or broadcast tries again.
 */
export function useFrameSync(pick: FramePick | null, active: boolean, broadcastId: number | null): void {
  const productId = pick?.productId ?? null;
  const code = pick?.code ?? null;
  useEffect(() => {
    if (!active) return;
    deskApi.setFrame(productId, code).catch(() => undefined);
  }, [active, productId, code, broadcastId]);
}
