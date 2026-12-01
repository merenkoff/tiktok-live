// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The sections of the super admin, grouped by what the operator came to do
// (TechDocs/POS_SUPER_ADMIN_V2.md, СА1): the clients, the product they run,
// their guests. A new section is one line here — the sidebar, the search and
// the page title all read this list.

import {
  ChefHat,
  Home,
  KeyRound,
  Layers,
  Megaphone,
  Monitor,
  PrinterColor,
  Puzzle,
  QrCode,
  ShieldCheck,
  Store,
  Wallet,
  type Glyph,
} from '../../platform/glyphs';

export interface SuperNavItem {
  to: string;
  label: string;
  glyph: Glyph;
}

export interface SuperNavGroup {
  /** `null` — the row stands alone above the groups («Огляд»). */
  label: string | null;
  items: SuperNavItem[];
}

/** «Огляд» is where the super admin opens (СА2); a store's own page lives under «Магазини». */
export const SUPER_HOME = '/super';
export const SUPER_STORES = '/super/stores';

export const SUPER_NAV: readonly SuperNavGroup[] = [
  { label: null, items: [{ to: SUPER_HOME, label: 'Огляд', glyph: Home }] },
  {
    label: 'Клієнти',
    items: [
      { to: SUPER_STORES, label: 'Магазини', glyph: Store },
      { to: '/super/store-groups', label: 'Мережі магазинів', glyph: Layers },
      { to: '/super/kitchens', label: 'Кухні', glyph: ChefHat },
      { to: '/super/leads', label: 'Ліди', glyph: Megaphone },
      { to: '/super/billing', label: 'Білінг', glyph: Wallet },
    ],
  },
  {
    label: 'Продукт',
    items: [
      { to: '/super/modules', label: 'Модулі та релізи', glyph: Puzzle },
      { to: '/super/devices', label: 'Пристрої', glyph: Monitor },
      { to: '/super/printers', label: 'Принтери', glyph: PrinterColor },
      { to: '/super/licenses', label: 'Ліцензії', glyph: KeyRound },
    ],
  },
  {
    label: 'Гості',
    items: [{ to: '/super/menu-scans', label: 'QR-меню', glyph: QrCode }],
  },
  {
    label: 'Безпека',
    items: [{ to: '/super/audit', label: 'Журнал дій', glyph: ShieldCheck }],
  },
];

export const SUPER_PAGES = SUPER_NAV.flatMap((g) => g.items);

/** Which section an address belongs to; «Огляд» for anything unknown. */
export function activeSection(pathname: string): string {
  const path = pathname.replace(/\/+$/, '') || SUPER_HOME;
  const hit = SUPER_PAGES.find(
    (item) => item.to !== SUPER_HOME && (path === item.to || path.startsWith(`${item.to}/`))
  );
  return hit?.to ?? SUPER_HOME;
}
