// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useCallback, useEffect, useRef } from 'react';

/** One page or dialog with unsaved edits, waiting to be asked. */
interface Guard {
  attempt: { current: (href: string) => void };
}

/**
 * Every guard holding edits right now, in the order they started to — so the
 * last one is the innermost: a question's dialog opened over an unsaved card
 * becomes dirty after the card did. Only that one answers a click.
 */
const active: Guard[] = [];

function onBeforeUnload(e: BeforeUnloadEvent) {
  e.preventDefault();
  // Chrome still wants the legacy property set to show its prompt.
  e.returnValue = '';
}

function onClick(e: MouseEvent) {
  const top = active[active.length - 1];
  if (!top) return;
  if (e.defaultPrevented || e.button !== 0) return;
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const target = e.target as Element | null;
  const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
  if (!anchor) return;
  if (anchor.target && anchor.target !== '_self') return;
  if (anchor.hasAttribute('download')) return;
  const href = anchor.getAttribute('href') ?? '';
  if (href === '') return;
  const hashRoute = href.startsWith('#/');
  if (href.startsWith('#') && !hashRoute) return;
  if (anchor.origin !== window.location.origin) return;
  e.preventDefault();
  e.stopPropagation();
  top.attempt.current(hashRoute ? href.slice(1) : `${anchor.pathname}${anchor.search}${anchor.hash}`);
}

function listen(on: boolean) {
  if (on) {
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
  } else {
    window.removeEventListener('beforeunload', onBeforeUnload);
    document.removeEventListener('click', onClick, true);
  }
}

/**
 * Stops an unsaved card from being left by accident.
 *
 * Two doors: the browser's (`beforeunload` — a reload, a closed tab, a typed
 * address) and the app's own links («← Товари», the sidebar). The app runs on
 * `<BrowserRouter>`, which has no `useBlocker`, so in-app links are caught at
 * the document in the CAPTURE phase — before React's root listener, so the
 * `<Link>` never navigates — and handed to the page, which asks. A link with a
 * modifier key (new tab), a download, an external link or a page's own anchor
 * is left alone. The browser's own Back button is not caught; that is
 * documented.
 *
 * The desktop till runs on `<HashRouter>`, where every in-app link IS a hash
 * link — `#/admin/products/7`. Those are caught too and handed over as the
 * route inside the hash; a page's own anchor (`#recipe`) still passes.
 *
 * Guards nest: a modifier's or a recipe's dialog over an unsaved card. Only
 * the INNERMOST one is asked about a click — the one that became dirty last —
 * and once its owner agrees to leave it, it passes the route on with the
 * function this hook returns: the next guard out asks about its own edits, and
 * `false` means there is none, so the caller navigates itself. Every unsaved
 * thing on screen is asked about, in turn, and none is lost unasked.
 */
export function useLeaveGuard(dirty: boolean, onAttempt: (href: string) => void): (href: string) => boolean {
  const attempt = useRef(onAttempt);
  attempt.current = onAttempt;
  const guard = useRef<Guard>({ attempt });

  useEffect(() => {
    if (!dirty) return;
    const self = guard.current;
    active.push(self);
    if (active.length === 1) listen(true);
    return () => {
      const at = active.lastIndexOf(self);
      if (at >= 0) active.splice(at, 1);
      if (active.length === 0) listen(false);
    };
  }, [dirty]);

  return useCallback((href: string) => {
    const at = active.lastIndexOf(guard.current);
    // Below this guard; or, if its own edits were undone meanwhile, the innermost left.
    const next = at >= 0 ? active[at - 1] : active[active.length - 1];
    if (!next) return false;
    next.attempt.current(href);
    return true;
  }, []);
}
