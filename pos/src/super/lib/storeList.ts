// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Магазини»: what the list shows and in what order, as pure functions over
// the rows the server already sends (TechDocs/POS_SUPER_ADMIN_V2.md, СА1).
//
// The view lives in the address — `?q=…&type=cafe&prro=on&sort=name` — so a
// reload, a bookmark and «← Магазини» from a store's page all land on the same
// list. Defaults are left out of the address, so the plain `/super` stays the
// plain `/super`.

import { parseVersionFromUrl, remoteUrlOf } from '../../lib/moduleRemoteForm';
import { VERTICAL_OPTIONS } from '../../lib/vertical';
import type { VerticalId } from '../../types';
import type { PillTone } from '../ui/Pill';
import type { SuperStoreRow, SuperStoreStatus } from '../superApi';

export type StoreSort = 'sale' | 'created' | 'name';
export type FiscalFilter = '' | 'on' | 'off';

/**
 * The saved views of the list (СА2): which stores, by where they stand.
 * «Потребують уваги» is the overview's list as rows.
 */
export type StoreView = '' | 'attention' | 'clients' | 'onboarding' | 'demo' | 'away';

export const STORE_VIEWS: ReadonlyArray<{ value: StoreView; label: string }> = [
  { value: '', label: 'Усі' },
  { value: 'attention', label: 'Потребують уваги' },
  { value: 'clients', label: 'Клієнти' },
  { value: 'onboarding', label: 'Підключаються' },
  { value: 'demo', label: 'Демо' },
  { value: 'away', label: 'Пауза й пішли' },
];

export interface StoreListParams {
  q: string;
  vertical: VerticalId | '';
  fiscal: FiscalFilter;
  sort: StoreSort;
  view: StoreView;
}

export const STORE_SORTS: ReadonlyArray<{ value: StoreSort; label: string }> = [
  { value: 'sale', label: 'Останній продаж' },
  { value: 'created', label: 'Нові' },
  { value: 'name', label: 'Назва' },
];

export const DEFAULT_STORE_PARAMS: StoreListParams = { q: '', vertical: '', fiscal: '', sort: 'sale', view: '' };

export function readStoreParams(search: URLSearchParams): StoreListParams {
  const type = search.get('type') ?? '';
  const prro = search.get('prro');
  const sort = search.get('sort');
  return {
    q: search.get('q') ?? '',
    vertical: VERTICAL_OPTIONS.some((v) => v.id === type) ? (type as VerticalId) : '',
    fiscal: prro === 'on' || prro === 'off' ? prro : '',
    sort: sort === 'created' || sort === 'name' ? sort : 'sale',
    view: STORE_VIEWS.some((v) => v.value !== '' && v.value === search.get('view')) ? (search.get('view') as StoreView) : '',
  };
}

/** The query string of a view, `''` for the default one. */
export function writeStoreParams(params: StoreListParams): string {
  const out = new URLSearchParams();
  if (params.view) out.set('view', params.view);
  if (params.q.trim()) out.set('q', params.q.trim());
  if (params.vertical) out.set('type', params.vertical);
  if (params.fiscal) out.set('prro', params.fiscal);
  if (params.sort !== 'sale') out.set('sort', params.sort);
  const text = out.toString();
  return text ? `?${text}` : '';
}

/** Lower case, no apostrophes of any kind — «П'ятниця» is found by «пятниця». */
export function fold(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’ʼ'`]/g, '')
    .trim();
}

/** Everything a store can be found by: name, code, `#id`, its TikTok account. */
export function storeHaystack(store: SuperStoreRow): string {
  return fold(`${store.name} ${store.slug} #${store.id} ${store.live_tiktok_username ?? ''}`);
}

export function filterStores(stores: readonly SuperStoreRow[], params: StoreListParams): SuperStoreRow[] {
  const words = fold(params.q).split(/\s+/).filter(Boolean);
  return stores.filter((store) => {
    if (!inView(store, params.view)) return false;
    if (params.vertical && store.vertical !== params.vertical) return false;
    if (params.fiscal === 'on' && !store.fiscal.enabled) return false;
    if (params.fiscal === 'off' && store.fiscal.enabled) return false;
    if (words.length === 0) return true;
    const hay = storeHaystack(store);
    // A bare number is an id: «12» finds store #12, not every code with «12» in it.
    return words.every((w) => (/^\d+$/.test(w) ? store.id === Number(w) || hay.includes(w) : hay.includes(w)));
  });
}

/** A server older than СА2 sends no status: every store is then a working client. */
export const statusOf = (store: SuperStoreRow): SuperStoreStatus => store.status ?? 'live';

const fiscalStuck = (store: SuperStoreRow): number => {
  const a = store.fiscal_attention;
  return a ? a.docs + a.sessions + a.shifts : 0;
};

/** Worth a look today: the store's own health says so, or its ПРРО has work stuck. */
export function needsAttention(store: SuperStoreRow): boolean {
  const status = statusOf(store);
  if (status !== 'live' && status !== 'onboarding') return false;
  return store.health?.attention === true || fiscalStuck(store) > 0;
}

export function inView(store: SuperStoreRow, view: StoreView): boolean {
  const status = statusOf(store);
  switch (view) {
    case 'attention':
      return needsAttention(store);
    case 'clients':
      return status === 'live';
    case 'onboarding':
      return status === 'onboarding';
    case 'demo':
      return status === 'demo';
    case 'away':
      return status === 'paused' || status === 'left';
    default:
      return true;
  }
}

/** How many stores each view holds — the number on its chip. */
export function countByView(stores: readonly SuperStoreRow[]): Record<StoreView, number> {
  const out: Record<StoreView, number> = { '': stores.length, attention: 0, clients: 0, onboarding: 0, demo: 0, away: 0 };
  for (const s of stores) {
    for (const view of ['attention', 'clients', 'onboarding', 'demo', 'away'] as const) if (inView(s, view)) out[view] += 1;
  }
  return out;
}

export const STATUS_LABEL: Record<SuperStoreStatus, string> = {
  demo: 'Демо',
  onboarding: 'Підключається',
  live: 'Працює',
  paused: 'На паузі',
  left: 'Пішов',
};

const BAND_LABEL: Record<NonNullable<SuperStoreRow['health']>['band'], string> = {
  ok: 'Продає',
  cooling: 'Слабшає',
  cliff: 'Замовк',
  cold: 'Мовчить',
  dormant: 'Давно мовчить',
  setup: 'Ще не продає',
  off: '',
};

/**
 * «Стан» of a store: the server's band as a word, its tone, and the sentence
 * that explains it. A store that is not measured shows its status instead; a
 * server older than СА2 falls back to the last sale.
 */
export function healthInfo(store: SuperStoreRow, now: Date = new Date()): { text: string; tone: PillTone; reason: string } {
  const health = store.health;
  if (!health) {
    const sale = lastSaleInfo(store.last_sale_at, now);
    return { text: sale.text, tone: sale.tone, reason: '' };
  }
  if (health.band === 'off') return { text: STATUS_LABEL[statusOf(store)], tone: 'neutral', reason: health.reason };
  return { text: BAND_LABEL[health.band], tone: health.tone, reason: health.reason };
}

const time = (iso: string | null): number => (iso ? new Date(iso).getTime() : 0);

export function sortStores(stores: readonly SuperStoreRow[], sort: StoreSort): SuperStoreRow[] {
  const rows = [...stores];
  if (sort === 'name') return rows.sort((a, b) => a.name.localeCompare(b.name, 'uk') || a.id - b.id);
  if (sort === 'created') return rows.sort((a, b) => time(b.created_at) - time(a.created_at) || b.id - a.id);
  // A store that has never sold goes last, not first.
  return rows.sort((a, b) => time(b.last_sale_at) - time(a.last_sale_at) || a.id - b.id);
}

/** How many stores a filter chip would leave — the number on the chip. */
export function countByVertical(stores: readonly SuperStoreRow[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of stores) out[s.vertical] = (out[s.vertical] ?? 0) + 1;
  return out;
}

const DAY = 86_400_000;

/**
 * «Останній продаж» in the operator's words. The tone is the cheapest health
 * signal there is before СА2: a store that sold today or yesterday is fine, a
 * week of silence is worth a look. Never red — a demo store that has not sold
 * in a month is not an incident, and the list cannot yet tell it from a client.
 */
export function lastSaleInfo(iso: string | null, now: Date = new Date()): { text: string; tone: PillTone } {
  if (!iso) return { text: 'ще не продавав', tone: 'neutral' };
  const at = new Date(iso);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const clock = at.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
  if (at.getTime() >= startOfToday) return { text: `сьогодні, ${clock}`, tone: 'ok' };
  if (at.getTime() >= startOfToday - DAY) return { text: `учора, ${clock}`, tone: 'ok' };
  const days = Math.ceil((startOfToday - at.getTime()) / DAY);
  if (days <= 7) return { text: `${days} дн. тому`, tone: 'neutral' };
  if (days <= 60) return { text: `${days} дн. тому`, tone: 'warn' };
  return { text: at.toLocaleDateString('uk-UA', { day: 'numeric', month: 'short', year: 'numeric' }), tone: 'warn' };
}

const PROVIDER_TITLE: Record<string, string> = { checkbox: 'Checkbox', cashalot: 'Cashalot', vchasno: 'Вчасно.Каса', echeck: 'єЧек' };

/** A ПРРО provider's own name: «Checkbox», not the id the settings store. */
export const providerTitle = (id: string | null): string => (id ? PROVIDER_TITLE[id] ?? id : 'ПРРО');

/** The ПРРО of a store in a word: which provider, and whether it is switched on. */
export function fiscalInfo(fiscal: SuperStoreRow['fiscal']): { text: string; tone: PillTone } | null {
  if (!fiscal.provider && !fiscal.enabled) return null;
  const name = fiscal.provider ? PROVIDER_TITLE[fiscal.provider] ?? fiscal.provider : 'ПРРО';
  return fiscal.enabled ? { text: name, tone: 'ok' } : { text: `${name} · вимкнено`, tone: 'neutral' };
}

export interface RemoteVersion {
  id: string;
  /** The module's name in the store's menu, when the entry declares one. */
  title: string | null;
  version: string | null;
  url: string;
  /** A bare URL: the store runs its own build of a module the app ships. */
  own: boolean;
}

/** A store's module sources, each with the version its release address pins. */
export function remoteVersions(store: SuperStoreRow): RemoteVersion[] {
  return Object.entries(store.module_remotes)
    .map(([id, value]) => {
      const url = remoteUrlOf(value);
      return {
        id,
        title: typeof value === 'string' ? null : value.title,
        version: parseVersionFromUrl(url),
        url,
        own: typeof value === 'string',
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}
