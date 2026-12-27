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
//
// ЕФ5: the buyers' personal links. The address of a link is known only once the
// server has made it (`POST /live/buyers/links`), so it is kept here by buyer;
// whether it was sent or opened, and the orders the claims became, come with
// every read — which runs again every half a minute while the review is open,
// because a buyer opens the link and orders long after the host sent it. A
// «надіслано» the server has just stamped drops every read still in flight
// (`seqRef`), or a read begun a moment before would put «не надіслано» back.

import { useCallback, useEffect, useRef, useState } from 'react';
import { deskApi, deskError, deskStatus } from '../lib/deskApi';
import { mergeClaim, sortClaims } from '../lib/deskWords';
import type { LiveBroadcastSummary, LiveBuyerLink, LiveClaim, LiveDesk } from '../types';

/** How often an open review reads its broadcast again: links opened, orders placed. */
export const REVIEW_REFRESH_MS = 30_000;

export function useReview(active: boolean) {
  /** `null` while reading; an empty list when the server keeps no list (an older one). */
  const [broadcasts, setBroadcasts] = useState<LiveBroadcastSummary[] | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [desk, setDesk] = useState<LiveDesk | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<number>>(new Set());
  const [links, setLinks] = useState<ReadonlyMap<number, LiveBuyerLink>>(new Map());
  const seqRef = useRef(0);
  /** The newest read: it alone ends «loading», even when an answer or a frame dropped it. */
  const lastReadRef = useRef(0);
  /** An older server with no list of broadcasts: the review shows the desk's own (`read(null)`). */
  const legacyRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const read = useCallback(async (id: number | null) => {
    const seq = ++seqRef.current;
    lastReadRef.current = seq;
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
      if (mountedRef.current && seq === lastReadRef.current) setLoading(false);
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
          legacyRef.current = true;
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

  // A buyer opens the link and orders on their own time: read again now and then
  // — the broadcast chosen, or on an older server the desk's own; with no
  // broadcast at all there is nothing to follow.
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (chosen !== null) void read(chosen);
      else if (legacyRef.current) void read(null);
    }, REVIEW_REFRESH_MS);
    return () => clearInterval(timer);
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

  // A claim became an order the review has not read yet (the buyer ordered from
  // their link): read the broadcast again for the order's number and state.
  const missingOrder =
    desk?.orders !== undefined &&
    desk.claims.some((c) => c.online_order_id != null && !desk.orders!.some((o) => o.id === c.online_order_id));
  useEffect(() => {
    if (active && missingOrder) void read(shownRef.current);
  }, [active, missingOrder, read]);

  /**
   * The buyers' links, made where missing. `given` — the host is copying or
   * sharing them now, which the server stamps («надіслано»). The answer is the
   * links, or the server's sentence (a store whose storefront is off).
   */
  const giveLinks = useCallback(
    async (buyerIds: readonly number[], given: boolean): Promise<{ links: LiveBuyerLink[] } | { error: string }> => {
      try {
        const answer = await deskApi.links(buyerIds, given);
        if (mountedRef.current) {
          // A read begun before this stamp would bring «не надіслано» back.
          if (given) seqRef.current += 1;
          setLinks((m) => {
            const next = new Map(m);
            for (const l of answer) next.set(l.buyer_id, l);
            return next;
          });
          setDesk((d) => {
            if (!d?.buyers) return d;
            const byId = new Map(answer.map((l) => [l.buyer_id, l]));
            const known = new Set(d.buyers.map((b) => b.id));
            return {
              ...d,
              buyers: [
                ...d.buyers.map((b) => {
                  const l = byId.get(b.id);
                  return l ? { ...b, link: { made: true, given_at: l.given_at, opened_at: l.opened_at } } : b;
                }),
                ...answer
                  .filter((l) => !known.has(l.buyer_id))
                  .map((l) => ({ id: l.buyer_id, link: { made: true, given_at: l.given_at, opened_at: l.opened_at } })),
              ],
            };
          });
        }
        return { links: answer };
      } catch (e) {
        return { error: deskError(e, 'Не вдалося зробити посилання.') };
      }
    },
    []
  );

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

  /** ЕФ9, Е8: «Віддати черзі» — then read the broadcast again: several claims moved. */
  const promote = useCallback(
    async (variantId: number): Promise<string | null> => {
      try {
        await deskApi.promoteWaitlist(variantId);
        if (mountedRef.current) await read(chosen);
        return null;
      } catch (e) {
        return deskError(e, 'Не вдалося віддати черзі — спробуйте ще раз.');
      }
    },
    [read, chosen]
  );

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
    promote,
    links,
    giveLinks,
  };
}
