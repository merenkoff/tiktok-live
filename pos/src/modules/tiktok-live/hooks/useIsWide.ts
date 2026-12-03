// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// A copy of the `tables` module's hook: one remote never imports another
// (`check:private-imports` rule 3).

import { useEffect, useState } from 'react';

/** Tailwind's `lg` — a laptop: the frame and the claims side by side. */
const WIDE = '(min-width: 1024px)';

/**
 * Whether the screen is wide enough for two panes.
 *
 * A hook rather than `hidden lg:flex` on both, because the panels carry
 * test ids and their own state: rendered twice — once hidden — every row
 * would be two elements and two polls. One place decides, one layout renders.
 */
export function useIsWide(): boolean {
  const [wide, setWide] = useState(() =>
    typeof window === 'undefined' || typeof window.matchMedia !== 'function'
      ? true
      : window.matchMedia(WIDE).matches
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(WIDE);
    const onChange = () => setWide(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return wide;
}
