// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Keeps a page with unsaved edits from being left by accident — the module's
// own copy of the products card's guard (a remote may not import another
// module), without its nesting: this module has one such page.
//
// Two doors: the browser's (`beforeunload` — a reload, a closed tab, a typed
// address) and the app's own links (the sidebar, «Інтернет-магазин»). The admin runs
// on `<BrowserRouter>`, which has no `useBlocker`, so a click on an in-app link
// is caught at the document in the CAPTURE phase — before React's root
// listener, so the `<Link>` never navigates — and handed to the page, which
// asks. A link with a modifier key (a new tab), a download, an external link
// or a page's own anchor is left alone; a `#/…` link of a hash router is an
// in-app route. The browser's own Back button is not caught.

import { useEffect, useRef } from 'react';

function onBeforeUnload(e: BeforeUnloadEvent) {
  e.preventDefault();
  // Chrome still wants the legacy property set to show its prompt.
  e.returnValue = '';
}

/** The in-app route a click on this element would open, or null when the click is none of ours. */
export function inAppRoute(e: MouseEvent): string | null {
  if (e.defaultPrevented || e.button !== 0) return null;
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const target = e.target as Element | null;
  const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
  if (!anchor) return null;
  if (anchor.target && anchor.target !== '_self') return null;
  if (anchor.hasAttribute('download')) return null;
  const href = anchor.getAttribute('href') ?? '';
  if (href === '') return null;
  const hashRoute = href.startsWith('#/');
  if (href.startsWith('#') && !hashRoute) return null;
  if (anchor.origin !== window.location.origin) return null;
  return hashRoute ? href.slice(1) : `${anchor.pathname}${anchor.search}${anchor.hash}`;
}

/** While `dirty`, a reload asks the browser's question and an in-app link calls `onAttempt` instead of navigating. */
export function useLeaveGuard(dirty: boolean, onAttempt: (href: string) => void): void {
  const attempt = useRef(onAttempt);
  attempt.current = onAttempt;

  useEffect(() => {
    if (!dirty) return;
    const onClick = (e: MouseEvent) => {
      const route = inAppRoute(e);
      if (route === null) return;
      e.preventDefault();
      e.stopPropagation();
      attempt.current(route);
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty]);
}
