// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Вийти без збереження?» for the ways out that are not a link.
//
// `useLeaveGuard` catches a click on an `<a>` and the browser's own unload.
// The sidebar search leaves with `navigate()`, which is neither — so a page
// holding an unsaved draft registers its question here, and anything that
// navigates in code goes through `leaveVia`.

type Ask = (proceed: () => void) => void;

let ask: Ask | null = null;

/** The page with an unsaved draft says how to ask; `null` when it is clean again. */
export function setLeaveAsk(next: Ask | null): void {
  ask = next;
}

/** Go — after the page with unsaved work, if there is one, has agreed. */
export function leaveVia(proceed: () => void): void {
  if (ask) ask(proceed);
  else proceed();
}
