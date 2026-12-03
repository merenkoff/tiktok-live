// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com


// The broadcast desk's claims (track ЕФ, ЕФ3): read once, then kept in step by
// the frames the logs socket carries, and read again whenever that socket
// opens — anything that changed while it was down is in the answer.
//
// A read that started before a frame or an action's answer arrived is
// dropped (`seqRef`), or a slow read would put back the claim the desk just
// changed — the same rule the `tables` module keeps for its bill.

import { useCallback, useEffect, useRef, useState } from 'react';
import { deskApi, deskError, deskStatus } from '../lib/deskApi';
import { hasDeskApi } from '../lib/hostPlatform';
import { mergeClaim, needsAction, sortClaims } from '../lib/deskWords';
import type { DeskFrame } from './useLiveLogs';
import type { LiveBuyerRef, LiveClaim, LiveDesk } from '../types';

/** Why there is no desk: an older shell, or a server without the desk's routes. */
export type DeskUnavailable = 'host' | 'server' | null;

/** A new claim arrived: `seq` grows by one per arrival, `urgent` when the desk must act on it. */
export interface DeskArrival {
  seq: number;
  urgent: boolean;
}

export function useLiveDesk(enabled: boolean) {
  const [desk, setDesk] = useState<LiveDesk | null>(null);
  const [unavailable, setUnavailable] = useState<DeskUnavailable>(hasDeskApi() ? null : 'host');
  const [loadError, setLoadError] = useState<string | null>(null);
  /** Claims with an action on its way — their buttons wait. */
  const [busy, setBusy] = useState<ReadonlySet<number>>(new Set());
  const seqRef = useRef(0);
  const mountedRef = useRef(true);
  /** The last claim a frame brought that the desk had not seen — for the chime. */
  const [arrival, setArrival] = useState<DeskArrival | null>(null);
  const knownRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    if (!hasDeskApi()) return;
    const seq = ++seqRef.current;
    try {
      const next = await deskApi.read();
      if (!mountedRef.current || seq !== seqRef.current) return;
      for (const c of next.claims) knownRef.current.add(c.id);
      setDesk({ ...next, claims: sortClaims(next.claims) });
      setLoadError(null);
      setUnavailable(null);
    } catch (error) {
      if (!mountedRef.current || seq !== seqRef.current) return;
      if (deskStatus(error) === 404) setUnavailable('server');
      else setLoadError(deskError(error, 'Не вдалося прочитати заявки.'));
    }
  }, []);

  useEffect(() => {
    if (enabled) void refresh();
  }, [enabled, refresh]);

  // The desk as last drawn — read by the socket's handlers, which outlive renders.
  const deskRef = useRef<LiveDesk | null>(null);
  useEffect(() => {
    deskRef.current = desk;
  }, [desk]);

  /** Put a claim the server answered with (or a frame announced) in its place. */
  const place = useCallback(
    (claim: LiveClaim, announced: boolean) => {
      const shown = deskRef.current?.broadcast ?? null;
      // A claim of a newer broadcast than the one shown: a broadcast began — read it whole.
      if (shown && claim.broadcast_id !== null && claim.broadcast_id !== shown.id) {
        if (claim.broadcast_id > shown.id) void refresh();
        return;
      }
      seqRef.current += 1; // a read already on its way started before this — drop it
      setDesk((d) => (d ? { ...d, claims: mergeClaim(d.claims, claim) } : d));
      if (announced && !knownRef.current.has(claim.id)) {
        setArrival((a) => ({ seq: (a?.seq ?? 0) + 1, urgent: needsAction(claim) }));
      }
      knownRef.current.add(claim.id);
    },
    [refresh]
  );

  const onDeskFrame = useCallback(
    (frame: DeskFrame) => {
      const current = deskRef.current;
      // A LIVE account may serve several stores; every frame names its own.
      if (current?.store_id !== undefined && frame.storeId !== current.store_id) return;
      if (frame.type === 'liveClaim') {
        place(frame.claim, true);
        return;
      }
      if (current?.broadcast && current.broadcast.id === frame.broadcast.id) {
        seqRef.current += 1;
        setDesk((d) => (d ? { ...d, broadcast: frame.broadcast } : d));
      } else {
        // The first broadcast, or a new one: its claims are not in hand.
        void refresh();
      }
    },
    [place, refresh]
  );

  const act = useCallback(
    async (claimId: number | null, run: () => Promise<LiveClaim>): Promise<string | null> => {
      if (claimId !== null) setBusy((b) => new Set(b).add(claimId));
      try {
        const claim = await run();
        if (mountedRef.current) place(claim, false);
        return null;
      } catch (error) {
        return deskError(error);
      } finally {
        if (claimId !== null && mountedRef.current) {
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
  const add = useCallback(
    (buyer: LiveBuyerRef, variantId: number, comment?: string) =>
      act(null, () => deskApi.add(buyer, variantId, comment)),
    [act]
  );

  return { desk, unavailable, loadError, busy, arrival, refresh, onDeskFrame, chooseVariant, cancel, add };
}
