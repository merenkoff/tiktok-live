// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The super admin's one field and its one table, as class strings — so a
// <select>, an <input> and a <textarea> are the same height and colour on
// every page (TechDocs/POS_SUPER_ADMIN_V2.md, СА1). Tokens only: the grey well
// that lifts to white under the accent ring is the owner cabinet's field.

/**
 * The field without a width — for one that is as wide as its content or a
 * fixed `w-28`. Tailwind emits `w-full` after `w-auto` and the numbered
 * widths, so a width added to `INPUT` would lose to the `w-full` inside it.
 */
export const FIELD =
  'min-h-[38px] rounded-sq border border-transparent bg-sq-empty px-3 py-1.5 text-[15px] text-sq-text ' +
  'placeholder:text-sq-muted focus:outline-none focus:bg-white focus:ring-2 focus:ring-sq-blue disabled:opacity-60';

/** The field at the full width of its place — the usual one. */
export const INPUT = `w-full ${FIELD}`;

/** A filter chip: grey when idle, dark when chosen. */
export function chipClass(active: boolean): string {
  return `inline-flex items-center gap-1.5 min-h-[32px] rounded-full px-3 text-[14px] font-medium transition-colors ${
    active ? 'bg-sq-heading text-white' : 'bg-sq-empty text-sq-secondary hover:text-sq-text'
  }`;
}

/** The class of a table's body row: a hairline above, the hover of the cabinet's lists. */
export const ROW = 'border-t border-sq-divider/70 align-top hover:bg-sq-sidebar/60';
export const CELL = 'px-3.5 py-2.5';
