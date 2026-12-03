// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com


// The sizes a «який розмір?» row offers (ЕФ3): the frame of the claim's own
// product, narrowed to its code — read once per product and code, and again
// whenever a new claim arrives, since its free counts are what the buttons say.

import { useCallback, useEffect, useRef, useState } from 'react';
import { deskApi } from '../lib/deskApi';
import type { LiveClaim, LiveFrame } from '../types';

function keyOf(claim: LiveClaim): string | null {
  return claim.product ? `${claim.product.id}:${claim.code ?? ''}` : null;
}

/** `undefined` while reading, `null` when it could not be read. */
export function useClaimChoices(claims: readonly LiveClaim[], epoch: number) {
  const [frames, setFrames] = useState<ReadonlyMap<string, LiveFrame | null>>(new Map());
  const loadingRef = useRef<Set<string>>(new Set());

  const wanted = claims
    .filter((c) => c.status === 'needs_size')
    .map((c) => ({ key: keyOf(c), claim: c }))
    .filter((x): x is { key: string; claim: LiveClaim } => x.key !== null);
  const wantedKeys = [...new Set(wanted.map((w) => w.key))].sort().join('|');

  const load = useCallback((key: string, claim: LiveClaim) => {
    if (loadingRef.current.has(key) || !claim.product) return;
    loadingRef.current.add(key);
    deskApi
      .frame(claim.product.id, claim.code)
      .then((frame) => setFrames((m) => new Map(m).set(key, frame)))
      .catch(() => setFrames((m) => new Map(m).set(key, null)))
      .finally(() => loadingRef.current.delete(key));
  }, []);

  // Read what is missing; and every key again when a claim arrives.
  const epochRef = useRef(epoch);
  useEffect(() => {
    const fresh = epochRef.current !== epoch;
    epochRef.current = epoch;
    const seen = new Set<string>();
    for (const w of wanted) {
      if (seen.has(w.key)) continue;
      seen.add(w.key);
      if (fresh || !frames.has(w.key)) load(w.key, w.claim);
    }
    // `wanted` is rebuilt every render; its keys are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedKeys, epoch, load]);

  return useCallback(
    (claim: LiveClaim): LiveFrame | null | undefined => {
      const key = keyOf(claim);
      if (!key) return null;
      return frames.has(key) ? (frames.get(key) ?? null) : undefined;
    },
    [frames]
  );
}
