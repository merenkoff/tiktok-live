// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The kitchen network in the operator's words (TechDocs/POS_SUPER_ADMIN_V2.md,
// СА4): who cooks for whom, what each end still lacks, who may be linked to
// whom and why not — pure functions over the facts the server sends.
//
// One place on purpose: the «Кухні» page says «модуль не підключено» about a
// link that exists and the linking wizard says it about a pair that does not
// yet, and the two must be the same sentence. The server checks everything
// again when a link is written.

import type { PillTone } from '../ui/Pill';
import type { SuperCatalogModule, SuperKitchenNetwork, SuperNetworkLink, SuperNetworkStore } from '../superApi';

export const REMOTE_KITCHEN_MODULE = 'remote-kitchen';
/** Every store that cooks is of the café vertical today; its sell screen is this module. */
export const KITCHEN_VERTICAL_MODULE = 'vertical-cafe';

export type KitchenRole = 'kitchen' | 'cafe';

export interface NetworkCafe {
  link: SuperNetworkLink;
  store: SuperNetworkStore | null;
}

export interface NetworkKitchen {
  store: SuperNetworkStore;
  cafes: NetworkCafe[];
}

export interface GroupedNetwork {
  /** A kitchen and the cafes it cooks for, the busiest kitchen first. */
  kitchens: NetworkKitchen[];
  /** Stores that cook and are in no live link — whom the wizard would link next. */
  free: SuperNetworkStore[];
  /** Links the operator took away; linking the pair again brings one back. */
  revoked: Array<{ link: SuperNetworkLink; cafe: SuperNetworkStore | null; kitchen: SuperNetworkStore | null }>;
}

const live = (link: SuperNetworkLink): boolean => link.status !== 'revoked';

/** Its type of business has a kitchen; a row from a server before `cooks` was listed only if it did. */
const cooks = (store: Pick<SuperNetworkStore, 'cooks'>): boolean => store.cooks !== false;

/**
 * An end of a link that is not in the network's stores — a server older than
 * `cooks` left out a store whose vertical moved off the café. It is drawn as
 * «#id» and reads as not cooking, so nothing offers to connect modules to it.
 */
function unlistedStore(id: number, title: string): SuperNetworkStore {
  return {
    id,
    name: `#${id} (${title})`,
    slug: '',
    status: 'live',
    public_phone: null,
    cooks: false,
    has_vertical_module: true,
    has_module: true,
    sellers: 0,
    sellers_closed: 0,
    accepting: true,
    paused_until: null,
    load_minutes: 0,
  };
}

export function groupNetwork(network: SuperKitchenNetwork): GroupedNetwork {
  const byId = new Map(network.stores.map((s) => [s.id, s]));
  const kitchens = new Map<number, NetworkKitchen>();
  const linked = new Set<number>();
  for (const link of network.links.filter(live)) {
    linked.add(link.kitchen_store_id).add(link.cafe_store_id);
    // A kitchen the server did not list still heads its section, under its id,
    // or its link would be on no list at all and could not be revoked.
    const kitchen = byId.get(link.kitchen_store_id) ?? unlistedStore(link.kitchen_store_id, link.kitchen_title);
    const entry = kitchens.get(kitchen.id) ?? { store: kitchen, cafes: [] };
    entry.cafes.push({ link, store: byId.get(link.cafe_store_id) ?? null });
    kitchens.set(kitchen.id, entry);
  }
  const weekOf = (k: NetworkKitchen) => k.cafes.reduce((sum, c) => sum + c.link.week.orders, 0);
  return {
    kitchens: [...kitchens.values()].sort((a, b) => weekOf(b) - weekOf(a) || a.store.name.localeCompare(b.store.name, 'uk')),
    free: network.stores.filter((s) => cooks(s) && !linked.has(s.id)),
    revoked: network.links
      .filter((l) => !live(l))
      .map((link) => ({ link, cafe: byId.get(link.cafe_store_id) ?? null, kitchen: byId.get(link.kitchen_store_id) ?? null })),
  };
}

/** The modules a store lacks to be either end of a link, in the order they are connected. */
export function missingModules(store: Pick<SuperNetworkStore, 'has_vertical_module' | 'has_module'>): string[] {
  return [
    ...(store.has_vertical_module ? [] : [KITCHEN_VERTICAL_MODULE]),
    ...(store.has_module ? [] : [REMOTE_KITCHEN_MODULE]),
  ];
}

export interface ReadyItem {
  code: 'vertical' | 'modules' | 'section' | 'menu' | 'accepting';
  tone: PillTone;
  text: string;
  /** Module ids one tap would connect. */
  connect?: string[];
}

const clock = (iso: string): string => new Date(iso).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });

const MODULE_NAME: Record<string, string> = { [KITCHEN_VERTICAL_MODULE]: '«Кафе»', [REMOTE_KITCHEN_MODULE]: '«Віддалена кухня»' };

/**
 * What an end of a link still lacks, most pressing first; nothing when it is
 * ready. `link` is the cafe's own link — the menu is counted only there.
 */
export function readiness(store: SuperNetworkStore, role: KitchenRole, link?: SuperNetworkLink): ReadyItem[] {
  // Its type of business has no kitchen: no module would fix that, so none is offered.
  if (!cooks(store)) return [{ code: 'vertical', tone: 'danger', text: 'вид бізнесу без кухні — зв’язка не працює' }];
  const out: ReadyItem[] = [];
  const missing = missingModules(store);
  if (missing.length > 0) {
    out.push({
      code: 'modules',
      tone: 'danger',
      text: `не підключено ${missing.length > 1 ? 'модулі' : 'модуль'} ${missing.map((id) => MODULE_NAME[id]).join(' і ')}`,
      connect: missing,
    });
  }
  if (role === 'kitchen' && !store.accepting) {
    out.push({
      code: 'accepting',
      tone: 'warn',
      text: store.paused_until ? `не приймає замовлень до ${clock(store.paused_until)}` : 'не приймає замовлень',
    });
  }
  if (role === 'cafe' && link && link.dishes === 0) {
    out.push({ code: 'menu', tone: 'warn', text: 'власник точки ще не імпортував меню кухні' });
  }
  if (store.sellers > 0 && store.sellers_closed >= store.sellers) {
    out.push({ code: 'section', tone: 'warn', text: 'розділ закрито всім продавцям' });
  } else if (store.sellers_closed > 0) {
    out.push({ code: 'section', tone: 'neutral', text: `розділ закрито ${store.sellers_closed} з ${store.sellers} продавців` });
  }
  return out;
}

/**
 * What a store lacks as every end it is of: a kitchen that is also some other
 * kitchen's cafe gets both roles' checks — its own menu import included — each once.
 */
export function ownReadiness(store: SuperNetworkStore, links: readonly SuperNetworkLink[]): ReadyItem[] {
  const mine = links.filter(live);
  const asCafe = mine.find((l) => l.cafe_store_id === store.id);
  const isKitchen = mine.some((l) => l.kitchen_store_id === store.id);
  const items = [...(isKitchen ? readiness(store, 'kitchen') : []), ...(asCafe ? readiness(store, 'cafe', asCafe) : [])];
  const seen = new Set<string>();
  return items.filter((item) => !seen.has(item.code) && Boolean(seen.add(item.code)));
}

const plural = (n: number, one: string, few: string, many: string): string => {
  const d = n % 10;
  const h = n % 100;
  if (d === 1 && h !== 11) return one;
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return few;
  return many;
};

export const dishesText = (n: number): string => `${n} ${plural(n, 'страва', 'страви', 'страв')} кухні`;

/** A link's week in a line: «12 замовлень · вчасно 83 % · скасовано 1». */
export function weekText(week: SuperNetworkLink['week']): string {
  if (week.orders === 0 && week.cancelled === 0) return 'за тиждень замовлень не було';
  const parts = [`${week.orders} ${plural(week.orders, 'замовлення', 'замовлення', 'замовлень')} за тиждень`];
  // «Вчасно» is of the orders somebody timed: one agreed by phone and filed late is neither.
  const timed = week.orders - week.untimed;
  if (timed > 0) parts.push(`вчасно ${Math.round((week.on_time / timed) * 100)} %`);
  if (week.cancelled > 0) parts.push(`скасовано ${week.cancelled}`);
  return parts.join(' · ');
}

/** How punctual a link was, as a tone: nothing to say under five timed orders. */
export function weekTone(week: SuperNetworkLink['week']): PillTone {
  const timed = week.orders - week.untimed;
  if (timed < 5) return 'neutral';
  const share = week.on_time / timed;
  return share >= 0.8 ? 'ok' : share >= 0.6 ? 'warn' : 'danger';
}

/**
 * What the cafe's cashier sees the kitchen as, before the operator types
 * anything: «Кухня <its name>» — or the name alone when it already says
 * «кухня» («Пульчинелла Кухня», not «Кухня Пульчинелла Кухня»).
 */
export const defaultKitchenTitle = (kitchen: Pick<SuperNetworkStore, 'name'> | null | undefined): string =>
  !kitchen ? '' : /кухн|kitchen/i.test(kitchen.name) ? kitchen.name : `Кухня ${kitchen.name}`;

export interface StoreChoice {
  store: SuperNetworkStore;
  /** Why the store cannot be picked; null — it can. */
  reason: string | null;
}

const byName = (a: StoreChoice, b: StoreChoice) =>
  Number(Boolean(a.reason)) - Number(Boolean(b.reason)) || a.store.name.localeCompare(b.store.name, 'uk');

/** Who may be the kitchen: any store that cooks — one kitchen may cook for many cafes. */
export function kitchenChoices(network: SuperKitchenNetwork, cafeId: number | null): StoreChoice[] {
  return network.stores
    .filter(cooks)
    .map((store) => ({ store, reason: store.id === cafeId ? 'це сама точка' : null }))
    .sort(byName);
}

/** Who may be the cafe of this kitchen: a store that cooks and asks no other kitchen. */
export function cafeChoices(network: SuperKitchenNetwork, kitchenId: number | null): StoreChoice[] {
  const byId = new Map(network.stores.map((s) => [s.id, s]));
  return network.stores
    .filter(cooks)
    .map((store) => {
      const own = network.links.find((l) => live(l) && l.cafe_store_id === store.id);
      let reason: string | null = null;
      if (store.id === kitchenId) reason = 'це сама кухня';
      else if (own && own.kitchen_store_id === kitchenId) reason = 'уже зв’язана з цією кухнею';
      else if (own) reason = `вже має кухню «${byId.get(own.kitchen_store_id)?.name ?? own.kitchen_title}»`;
      return { store, reason };
    })
    .sort(byName);
}

export interface ConnectStep {
  id: string;
  title: string;
  /** The release a link would connect; null with `blocked` set, or before the catalog is read. */
  version: string | null;
  /** Why the module cannot be connected — the link is then refused whole. */
  blocked: string | null;
}

/**
 * What linking would connect on one end, from the catalog: each module the
 * store lacks with its current release, or why it cannot be connected. Before
 * the catalog is read (`null`) a module is neither blocked nor versioned — the
 * wizard waits for it rather than call every module missing from the catalog.
 */
export function connectPlan(store: SuperNetworkStore, catalog: readonly SuperCatalogModule[] | null): ConnectStep[] {
  return missingModules(store).map((id) => {
    const module = catalog?.find((m) => m.id === id);
    const title = module?.title ?? MODULE_NAME[id].replace(/[«»]/g, '');
    if (!catalog) return { id, title, version: null, blocked: null };
    if (!module) return { id, title, version: null, blocked: 'модуля немає в каталозі' };
    if (!module.is_active) return { id, title, version: null, blocked: 'модуль вимкнено в каталозі' };
    if (!module.current) return { id, title, version: null, blocked: 'у модуля немає релізу' };
    return { id, title, version: module.current.version, blocked: null };
  });
}

/** The road as the operator typed it: whole minutes 0…240, or null. */
export function transitOf(text: string): number | null {
  const n = Number(text.trim());
  return text.trim() !== '' && Number.isInteger(n) && n >= 0 && n <= 240 ? n : null;
}

/**
 * Two stores of different groups of one owner (СК1): a link between them is
 * allowed — a kitchen may cook for another owner's cafe — so the wizard only
 * says it (Д22). Null when either is on its own or both are in one group.
 */
export function groupWarning(
  cafe: Pick<SuperNetworkStore, 'store_group'> | null | undefined,
  kitchen: Pick<SuperNetworkStore, 'store_group'> | null | undefined
): string | null {
  const a = cafe?.store_group;
  const b = kitchen?.store_group;
  if (!a || !b || a.id === b.id) return null;
  return `Точка в мережі «${a.name}», а кухня — у мережі «${b.name}»: це різні власники. Зв’язати можна, якщо вони про це домовилися.`;
}
