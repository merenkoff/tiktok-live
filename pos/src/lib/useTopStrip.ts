// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useLayoutEffect, type RefObject } from 'react';

/**
 * A strip that takes its own row at the top of every screen — the licence
 * notice, or a support visit's — and costs nothing: the frames below subtract
 * `--lic-h` (`CashierLayout` / `AdminLayout`) and the page is padded by the
 * same height, so the strip covers no button.
 *
 * Only one such strip is drawn at a time (a support visit's session carries no
 * licence notice), which is why one variable is enough.
 *
 * `content` is whatever the strip's height depends on: when it changes, the
 * strip is measured again.
 */
export function useTopStrip(ref: RefObject<HTMLElement>, content: unknown): void {
  // The strip's height is whatever its text needs (a long one wraps on a
  // phone), and the frames below must start exactly under it.
  useLayoutEffect(() => {
    const strip = ref.current;
    if (!strip) return;
    const root = document.documentElement;
    const apply = () => {
      const height = `${strip.offsetHeight}px`;
      root.style.setProperty('--lic-h', height);
      document.body.style.paddingTop = height;
    };
    apply();
    // Both: the observer catches the text re-wrapping, and the window's own
    // event is the one that still fires where observers are not delivered
    // (a page that is not being painted) — a stale height would leave the
    // frames starting in the wrong place.
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(apply) : null;
    observer?.observe(strip);
    window.addEventListener('resize', apply);
    return () => {
      window.removeEventListener('resize', apply);
      observer?.disconnect();
      root.style.removeProperty('--lic-h');
      document.body.style.paddingTop = '';
    };
  }, [ref, content]);
}
