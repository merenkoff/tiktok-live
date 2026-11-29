// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The sections of the super admin, grouped by what the operator came to do
// (TechDocs/POS_SUPER_ADMIN_V2.md, СА1): the clients, the product they run,
// their guests. A new section is one line here — the sidebar, the search and
// the page title all read this list.

import { KeyRound, Megaphone, PrinterColor, Puzzle, QrCode, Store, type Glyph } from '../../platform/glyphs';

export interface SuperNavItem {
  to: string;
  label: string;
  glyph: Glyph;
  /** Other addresses that belong to this section (a store's own page). */
  also?: string;
}

export interface SuperNavGroup {
  label: string;
  items: SuperNavItem[];
}

export const SUPER_NAV: readonly SuperNavGroup[] = [
  {
    label: 'Клієнти',
    items: [
      { to: '/super', label: 'Магазини', glyph: Store, also: '/super/stores' },
      { to: '/super/leads', label: 'Ліди', glyph: Megaphone },
    ],
  },
  {
    label: 'Продукт',
    items: [
      { to: '/super/modules', label: 'Модулі та релізи', glyph: Puzzle },
      { to: '/super/printers', label: 'Принтери', glyph: PrinterColor },
      { to: '/super/licenses', label: 'Ліцензії', glyph: KeyRound },
    ],
  },
  {
    label: 'Гості',
    items: [{ to: '/super/menu-scans', label: 'QR-меню', glyph: QrCode }],
  },
];

export const SUPER_PAGES = SUPER_NAV.flatMap((g) => g.items);

/** Which section an address belongs to; «Магазини» for anything unknown. */
export function activeSection(pathname: string): string {
  const path = pathname.replace(/\/+$/, '') || '/super';
  const hit = SUPER_PAGES.find(
    (item) => item.to !== '/super' && (path === item.to || path.startsWith(`${item.to}/`))
  );
  return hit?.to ?? '/super';
}
