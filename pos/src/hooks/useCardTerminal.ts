// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useState } from 'react';
import type { CardTerminal } from '../lib/cardTerminal';
import { loadPrivatSettings, privatCardTerminal, privatHostProblem } from '../lib/privatTerminal';

/**
 * The bank terminal this till sends card sums to, or null. Only the desktop
 * till reaches one (the network is in its Rust shell); the setting is read
 * each time the payment screen opens, so a change on «Обладнання» applies to
 * the next sale.
 */
export function useCardTerminal(desktop: boolean, open: boolean): CardTerminal | null {
  const [terminal, setTerminal] = useState<CardTerminal | null>(null);
  useEffect(() => {
    if (!desktop || !open) return;
    let cancelled = false;
    void loadPrivatSettings()
      .then((settings) => {
        if (cancelled) return;
        setTerminal(settings.enabled && !privatHostProblem(settings.host) ? privatCardTerminal(settings) : null);
      })
      .catch(() => {
        if (!cancelled) setTerminal(null);
      });
    return () => {
      cancelled = true;
    };
  }, [desktop, open]);
  return desktop ? terminal : null;
}
