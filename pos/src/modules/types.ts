// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import type { ComponentType, LazyExoticComponent } from 'react';
import type { Glyph } from '../platform/glyphs';
import type { NavGroupId } from './navGroups';
// Direct import, not via '@pos/platform' — the barrel re-exports the module
// manifests, which import this file; `platform/icons.ts` is a leaf.
import type { NavIconName } from '../platform/icons';
import type { PosShell } from '../shell';
import type { PosCustomer, PosRole } from '../types';
import type { CartDiscount, CartLine } from '../hooks/useCart';
import type { ModuleOfflineHooks } from '../offline/moduleHooks';
import type { CardTerminal } from '../lib/cardTerminal';

export type { ModuleOfflineHooks };

/**
 * The POS UI is assembled from independently-toggleable modules. A store owner
 * enables/disables modules in Settings; the enabled set drives which routes are
 * mounted, which nav entries show, and which API groups the backend serves.
 *
 * `core` modules can never be turned off. Every other id is stored per-store in
 * `pos_stores.enabled_modules` (see backend `ensureModule`).
 */
export type ModuleId =
  | 'catalog-checkout'
  | 'vertical-clothing'
  | 'returns'
  | 'customers'
  | 'products'
  | 'stock'
  | 'analytics'
  | 'staff'
  | 'settings'
  | 'gtin-enrichment'
  | 'qr-payment'
  | 'hardware'
  | 'live-selling';

export type RouteMount = 'root' | 'admin';

export interface RouteDef {
  /** Path relative to the mount. Omit when `index` is true. */
  path?: string;
  /** Index route of its mount (only meaningful for `mount: 'admin'`). */
  index?: boolean;
  /** `root` = top-level route; `admin` = child of the `/admin` layout. Default `root`. */
  mount?: RouteMount;
  /**
   * An `admin` page the desktop app mounts too, for the owner — at the same
   * `/admin/...` path but inside the till's own frame, because the desktop has
   * no cabinet and has the printers. Only for a page that works online through
   * `api` and links to nothing but pages flagged the same way: any other
   * `/admin` link would land on the till.
   */
  desktop?: boolean;
  /** Skip the `<Suspense>` wrapper — for landing screens that must not flash. */
  eager?: boolean;
  /**
   * Who may open this page, when that is narrower than the module's rule — and
   * the ONLY way a page reaches the marketer, who sees nothing that does not
   * name it (track МР, `modules/roles.ts`). Absent = the module's rule.
   */
  roles?: readonly PosRole[];
  // Real props travel in `props`; the registry is not the place to re-type every page.
  element: ComponentType<any> | LazyExoticComponent<ComponentType<any>>;
  /** Static props passed to `element` (e.g. `{ cashierShell: true }`, `{ type: 'receipt' }`). */
  props?: Record<string, unknown>;
}

export type NavLocation = 'admin-sidebar' | 'cashier-primary';
export type NavVariant = 'rail' | 'bottom';

export interface NavCtx {
  shell: PosShell;
  role: PosRole | null;
  /** Set for `cashier-primary` — lets an item show only in the rail or only in the bottom bar. */
  variant?: NavVariant;
  /**
   * The till's sections the owner closed for this person — module ids
   * (TechDocs/POS_STAFF_SECTIONS.md); their entries are left out.
   */
  blocked?: ReadonlySet<string>;
}

export interface NavItem {
  to: string;
  label: string;
  /**
   * Preferred form is the **name** of a nav icon (`'PackageCheck'` — the keys
   * of `NAV_ICONS`, lucide's export names kept for stored settings); the host
   * resolves it to a colour glyph via `resolveNavIcon` (roadmap #13 Part D), so
   * a module neither bundles icon components nor has to exist as code to have
   * an icon (an online-only module's placeholder gets one from
   * `module_remotes`). A `Glyph` component is still accepted. The
   * `(string & {})` arm keeps autocomplete on `NavIconName` while allowing a
   * name from a newer catalogue.
   */
  icon?: NavIconName | (string & {}) | Glyph;
  location: NavLocation;
  /**
   * The owner's sidebar group. Usually left out — the host decides by module
   * id (`navGroups.ts`), so a bundle released before groups existed still
   * lands in the right one; `selectNavItems` fills it in either way.
   */
  group?: NavGroupId;
  /** Sort key within a location. */
  order: number;
  /** Active-state path prefix; defaults to `to`. */
  match?: string;
  /** NavLink `end` (exact match) — used by the admin sidebar index item. */
  end?: boolean;
  /**
   * Extra visual state:
   * - `'update'` — amber "update available" dot (rail only);
   * - `'pending'` — greyed "module not downloaded yet" (roadmap #13 Part C).
   */
  indicator?: 'update' | 'pending';
  visible?: (ctx: NavCtx) => boolean;
  /** Who sees this entry, like `RouteDef.roles` — the marketer only where it is named. */
  roles?: readonly PosRole[];
  /**
   * The entry's own name for a role — «Меню» rather than «Товари» for the
   * café's marketer, whose «Товари» is the menu. The owner's rename on «Вигляд
   * меню» still wins for everyone: `selectNavItems` applies this first.
   */
  roleLabels?: Partial<Record<PosRole, string>>;
}

export interface SalesCatalogProps {
  /**
   * False while the frame's payment modal, mobile cart or success screen owns
   * the screen. The catalog releases the scanner focus and stops reacting to
   * wedge input — a scan landing behind an opaque modal rings up an item
   * nobody can see.
   */
  active: boolean;
  /**
   * Bumped by the frame after every completed sale, every kept-but-unfiscalised
   * sale and every cancelled receipt. The catalog re-reads stock and keeps its
   * own tag and search state, so the cashier stays where they were.
   */
  stockEpoch: number;
}

/**
 * What a sales-vertical module contributes to the sell screen.
 *
 * The analogue of `offline` below: the module does not register itself, it is
 * data the host reads. The frame (cart, payment, ПРРО, receipt) stays in the
 * host — only the browsing half is the vertical's.
 */
export interface ModuleSalesSlot {
  Catalog: ComponentType<SalesCatalogProps> | LazyExoticComponent<ComponentType<SalesCatalogProps>>;
}

export interface AnalyticsPanelProps {
  /**
   * The window «Сьогодні» is showing right now — the `from`/`to` the server
   * resolved for the summary above, not the date inputs' local state. A panel
   * answering about a different period than the figures it sits under is worse
   * than no panel.
   */
  from: string;
  to: string;
}

/**
 * What a sales-vertical module adds to the owner's «Сьогодні» dashboard.
 *
 * Same shape as `sales` above — data the host reads, not self-registration —
 * with one deliberate difference: there is no fallback. A store whose module
 * is missing, `pending` or broken gets no panels at all, because the dashboard
 * is host surface and a failing CDN must not be able to take it down with it
 * (TechDocs/POS_FLORIST_BENCH.md §15).
 */
export interface ModuleAnalyticsSlot {
  Panels: ComponentType<AnalyticsPanelProps> | LazyExoticComponent<ComponentType<AnalyticsPanelProps>>;
}

/**
 * What a sales-vertical module adds to the owner's Settings page.
 *
 * Props-less on purpose: the card owns its fetch, its save button and its own
 * error line, exactly as the host's `FiscalSettingsCard` does. Settings is one
 * big form over `PATCH /store`, and threading a module's field through it would
 * mean the host knowing what that field is — which is the thing verticals exist
 * to avoid. No fallback either, for the same reason as `analytics` above.
 */
export interface ModuleSettingsSlot {
  Card: ComponentType | LazyExoticComponent<ComponentType>;
}

/**
 * What a feature module's action on the till sees of the cart (phase Г2,
 * TechDocs/grocery/PLAN.md §4). The cart is the host's `useCartStore`; an
 * action reads it from here and, when it has finished the cart its own way —
 * the debt journal writing the goods to a customer's tab — says so through
 * `onCompleted` instead of clearing it itself, so the host can also re-read
 * stock and close whatever covered the catalog.
 */
export interface CheckoutActionProps {
  lines: CartLine[];
  customer: PosCustomer | null;
  cartDiscount: CartDiscount | null;
  /** What «Оплатити» would charge right now: Σ lines − the cart discount. */
  totalCents: number;
  onCompleted: () => void;
}

/**
 * A way to finish the cart other than paying for it, drawn beside «Оплатити».
 *
 * The module draws its own button and its own sheet and makes its own server
 * call; the host's payment path (`CheckoutModal`, the three ПРРО outcomes) is
 * not touched. Several modules may each have one. Like `analytics` there is
 * no fallback: a module that is missing, `pending` or throwing simply draws no
 * button, and the till sells exactly as it did.
 */
export interface ModuleCheckoutSlot {
  Action?: ComponentType<CheckoutActionProps> | LazyExoticComponent<ComponentType<CheckoutActionProps>>;
  /**
   * A bank card terminal the payment screen sends the card sum to (platform
   * 27, TechDocs/POS_MODULE_SLOTS.md «Платіжний термінал»). Called each time
   * `CheckoutModal` opens on «Картка» or «Змішана»; answers the terminal set up
   * on THIS computer, or null when there is none (not set up, switched off).
   * The host takes the first module that answers one and draws the whole
   * exchange itself — the button, the wait, «Скасувати на терміналі», the lost
   * answer and its «Перевірити останню операцію» — so the rule that a payment
   * the bank approved is filed once and never charged twice lives in one place
   * for every bank. Data, not a component, like `hardware.stations`. No
   * fallback: no module, null, or a module that throws — the screen is the one
   * it always was, with the cashier confirming the card by hand.
   */
  cardTerminal?: CardTerminalProvider;
}

/** See `ModuleCheckoutSlot.cardTerminal`. */
export type CardTerminalProvider = () => Promise<CardTerminal | null>;

export interface CustomerPanelProps {
  customerId: number;
  /** Under the chosen customer in the till's cart, or on the customer's card. */
  place: 'cart' | 'card';
}

/**
 * A strip of the module's own about one customer — the debt journal's
 * «Борг 1 240 ₴ · ліміт 3 000». Fetches its own data; no fallback.
 */
export interface ModuleCustomerSlot {
  Panel: ComponentType<CustomerPanelProps> | LazyExoticComponent<ComponentType<CustomerPanelProps>>;
}

/**
 * A printer a module prints its own documents to, set per device on the
 * desktop till's «Обладнання» exactly like the kitchen's and the bar's
 * (`lib/kitchenPrinters.ts`). The host draws the picker; the module only
 * names the station and asks for the printer with
 * `resolveModuleStationPrinter(moduleId, id)`. No printer set — nothing is
 * printed, silently, as a kitchen without one gets no tickets.
 */
export interface ModuleStation {
  /** Stable within the module: the device setting is keyed by it. */
  id: string;
  title: string;
  /** The sentence under the title: what is printed there and when. */
  hint: string;
}

export interface HardwareCardProps {
  /** The host's card frame, so the module's card looks like the ones beside it. */
  className: string;
}

export interface ModuleHardwareSlot {
  stations?: ModuleStation[];
  /**
   * A card of the module's own on the desktop till's «Обладнання» (platform
   * 27): a device the host has no form for — a bank terminal's address and
   * «Перевірити зв'язок». The card keeps its own setting (per computer, in the
   * device's `meta`) and saves it itself, like `settings.Card`. No fallback.
   */
  Card?: ComponentType<HardwareCardProps> | LazyExoticComponent<ComponentType<HardwareCardProps>>;
}

/**
 * A strip of the module's own over every till screen (platform 25,
 * TechDocs/POS_MODULE_SLOTS.md «till.Banner»): the host's `CashierLayout`
 * draws it under the offline banner, above whatever page is open — the
 * kitchen's board, the sell screen, «Чеки». For a module whose news cannot
 * wait until somebody opens its page: a linked cafe asking the remote kitchen
 * for a time (`remote-kitchen`). Props-less and self-polling, like
 * `settings.Card`; it must draw NOTHING while it has nothing to say, because
 * it takes height from every screen. No fallback.
 */
export interface ModuleTillSlot {
  Banner: ComponentType | LazyExoticComponent<ComponentType>;
}

export interface ModuleDescriptor {
  id: ModuleId;
  /** Shown in the Settings "Модулі магазину" checklist. */
  title: string;
  /**
   * Build version of the code behind this descriptor. Stamped at registration
   * (`registry.ts`): bundled modules inherit `POS_APP_VERSION`; a runtime-loaded
   * remote carries its own build's version via `remote-entry.ts`. Surfaced in
   * the `session_manifest` telemetry event (roadmap #6).
   */
  version?: string;
  /** Cannot be disabled anywhere. */
  core?: boolean;
  /** Cannot be disabled when running in this shell (e.g. `hardware` on the cashier). */
  coreInShell?: PosShell;
  /** Part of the default-on set for a store that has never configured modules. */
  defaultEnabled?: boolean;
  requires?: ModuleId[];
  shells: PosShell[];
  /** All of this module's surface is owner-only (filters nav + route inclusion). */
  ownerOnly?: boolean;
  /**
   * The module keeps its own offline data (own IndexedDB, own queue) and wants
   * the shell's offline runtime to drive it — roadmap #12 track 3,
   * TechDocs/POS_MODULE_OFFLINE_DATA.md. The host registers these after boot;
   * the module never touches the registry itself.
   */
  offline?: ModuleOfflineHooks;
  /**
   * Set by a `vertical-*` module: the catalog half of `/register`. The host
   * renders the one matching `store.vertical`, falling back to the bundled
   * clothing catalog — see `modules/verticals.ts`.
   */
  sales?: ModuleSalesSlot;
  /**
   * Extra figures on the owner's «Сьогодні»: the store's `vertical-*` module
   * first, then any loaded feature module (phase Г2, `modules/featureSlots.ts`).
   * Unlike `sales`, an absent or broken module simply contributes nothing —
   * see `modules/verticals.ts`.
   */
  analytics?: ModuleAnalyticsSlot;
  /**
   * Its own card on `/admin/settings`: the vertical's first, then any loaded
   * feature module's. Absent or broken module → the page is simply the one it
   * always was.
   */
  settings?: ModuleSettingsSlot;
  /** A feature module's way to finish the cart on the till (Г2), or its bank terminal (27). */
  checkout?: ModuleCheckoutSlot;
  /** A feature module's strip about one customer, in the cart and on the card (Г2). */
  customer?: ModuleCustomerSlot;
  /** A feature module's station printers (Г2) and its own card (27) on the desktop till's «Обладнання». */
  hardware?: ModuleHardwareSlot;
  /** A feature module's strip over every till screen (platform 25). */
  till?: ModuleTillSlot;
  routes: RouteDef[];
  nav: NavItem[];
}
