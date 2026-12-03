// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Розбір ефіру» (ЕФ4, TechDocs/POS_LIVE_DESK.md §6.3): the store's broadcasts
// and the claims of the one chosen — the newest by default. The review keeps
// its own copy of the claims rather than the desk's, because it may show a
// broadcast from yesterday; the logs socket's frames still reach it, so a
// broadcast reviewed while it runs stays in step.
//
// Same rule as the desk: a read that started before an answer or a frame is
// dropped (`seqRef`), or it would put back the claim just changed.

import { useCallback, useEffect, useRef, useState } from 'react';
import { deskApi, deskError, deskStatus } from '../lib/deskApi';
import { mergeClaim, sortClaims } from '../lib/deskWords';
import type { LiveBroadcastSummary, LiveClaim, LiveDesk } from '../types';

export function useReview(active: boolean) {
  /** `null` while reading; an empty list when the server keeps no list (an older one). */
  const [broadcasts, setBroadcasts] = useState<LiveBroadcastSummary[] | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [desk, setDesk] = useState<LiveDesk | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<number>>(new Set());
  const seqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const read = useCallback(async (id: number | null) => {
    const seq = ++seqRef.current;
    setLoading(true);
    try {
      const next = id === null ? await deskApi.read() : await deskApi.readBroadcast(id);
      if (!mountedRef.current || seq !== seqRef.current) return;
      setDesk({ ...next, claims: sortClaims(next.claims) });
      setError(null);
    } catch (e) {
      if (!mountedRef.current || seq !== seqRef.current) return;
      setError(deskError(e, 'Не вдалося прочитати ефір.'));
    } finally {
      if (mountedRef.current && seq === seqRef.current) setLoading(false);
    }
  }, []);

  // The list, every time the review is opened: its sums move after each broadcast.
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    deskApi
      .broadcasts()
      .then((list) => {
        if (cancelled) return;
        setBroadcasts(list);
        setChosen((c) => (c !== null && list.some((b) => b.id === c) ? c : (list[0]?.id ?? null)));
      })
      .catch((e) => {
        if (cancelled) return;
        // An older server: no list — review what the desk shows (the current or the last broadcast).
        if (deskStatus(e) === 404) {
          setBroadcasts([]);
          void read(null);
        } else setError(deskError(e, 'Не вдалося прочитати список ефірів.'));
      });
    return () => {
      cancelled = true;
    };
  }, [active, read]);

  useEffect(() => {
    if (active && chosen !== null) void read(chosen);
  }, [active, chosen, read]);

  const shownId = desk?.broadcast?.id ?? null;
  const shownRef = useRef<number | null>(null);
  useEffect(() => {
    shownRef.current = shownId;
  }, [shownId]);

  /** A claim the server answered with, or a frame announced — if it is of the broadcast shown. */
  const place = useCallback((claim: LiveClaim) => {
    if (claim.broadcast_id === null || claim.broadcast_id !== shownRef.current) return;
    seqRef.current += 1;
    setDesk((d) => (d ? { ...d, claims: mergeClaim(d.claims, claim) } : d));
  }, []);

  const act = useCallback(
    async (claimId: number, run: () => Promise<LiveClaim>): Promise<string | null> => {
      setBusy((b) => new Set(b).add(claimId));
      try {
        const claim = await run();
        if (mountedRef.current) place(claim);
        return null;
      } catch (e) {
        return deskError(e);
      } finally {
        if (mountedRef.current) {
          setBusy((b) => {
            const next = new Set(b);
            next.delete(claimId);
            return next;
          });
        }
      }
    },
    [place]
  );

  const chooseVariant = useCallback(
    (claimId: number, variantId: number) => act(claimId, () => deskApi.chooseVariant(claimId, variantId)),
    [act]
  );
  const cancel = useCallback((claimId: number) => act(claimId, () => deskApi.cancel(claimId)), [act]);

  /** «Зняти бронь» for a whole buyer: one claim after another, stopping at the first refusal. */
  const cancelMany = useCallback(
    async (ids: readonly number[]): Promise<string | null> => {
      for (const id of ids) {
        const failed = await cancel(id);
        if (failed) return failed;
      }
      return null;
    },
    [cancel]
  );

  return {
    broadcasts,
    chosen: chosen ?? shownId,
    choose: setChosen,
    desk,
    loading,
    error,
    busy,
    place,
    reload: () => read(chosen),
    chooseVariant,
    cancel,
    cancelMany,
  };
}
