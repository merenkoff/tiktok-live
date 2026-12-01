// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The registry of tills in words (TechDocs/POS_SUPER_ADMIN_V2.md, СА6): what
// «Пристрої», a store's card and the rollout dialog say about a till. One
// place, because all three must call a till that never reported the same
// thing — and a rollout must count the tills it would leave without a module
// exactly as the page lists them. Pure: the server sends facts and its own
// judgement (`state`, `blocked`), this turns them into sentences.

import type { SuperDevice, SuperDeviceFleet, SuperDeviceShell } from '../superApi';

const SHELL: Record<SuperDeviceShell, string> = { cashier: 'Комп’ютер', tablet: 'Планшет або телефон' };
const OS: Record<string, string> = {
  windows: 'Windows',
  macos: 'macOS',
  linux: 'Linux',
  android: 'Android',
  ios: 'iPhone / iPad',
};

/** «Комп’ютер · Windows», «Планшет або телефон · Android». */
export function deviceKind(device: Pick<SuperDevice, 'shell' | 'os'>): string {
  const os = device.os ? OS[device.os] : null;
  return os ? `${SHELL[device.shell]} · ${os}` : SHELL[device.shell];
}

/**
 * «2.11.0 · платформа 26», or what is known of a till that never said:
 * `silentMax` is the platform such a till can be on at most.
 */
export function versionText(device: Pick<SuperDevice, 'app_version' | 'platform_version'>, silentMax?: number): string {
  if (!device.app_version) {
    return silentMax ? `невідома — програма не новіша за платформу ${silentMax}` : 'невідома — стара програма, що не повідомляє версії';
  }
  return device.platform_version === null ? device.app_version : `${device.app_version} · платформа ${device.platform_version}`;
}

export const STATE_WORD: Record<SuperDevice['state'], string> = {
  current: 'остання версія',
  behind: 'старіша версія',
  silent: 'версія невідома',
};

const plural = (n: number, one: string, few: string, many: string): string => {
  const d = n % 10;
  const t = n % 100;
  if (d === 1 && t !== 11) return one;
  return d >= 2 && d <= 4 && (t < 12 || t > 14) ? few : many;
};

/** «1 каса», «3 каси», «12 кас». */
export const tillsWord = (n: number): string => `${n} ${plural(n, 'каса', 'каси', 'кас')}`;
const tabletsWord = (n: number): string => `${n} ${plural(n, 'планшет', 'планшети', 'планшетів')}`;
const storesWord = (n: number): string => `${n} ${plural(n, 'магазині', 'магазинах', 'магазинах')}`;

/**
 * «2 каси», «1 планшет», «1 каса і 2 планшети» — a desktop till and a tablet
 * are named apart, because what cures them differs: the desktop needs a newer
 * program installed, the tablet takes the new web build when restarted.
 */
export function devicesWord(cashiers: number, tablets: number): string {
  return [cashiers > 0 ? tillsWord(cashiers) : null, tablets > 0 ? tabletsWord(tablets) : null].filter(Boolean).join(' і ');
}

/** What the operator does about them, in the infinitive: «оновити програму на касах й перезапустити застосунок на планшеті». */
function cureWords(cashiers: number, tablets: number): string {
  return [
    cashiers > 0 ? `оновити програму на ${cashiers === 1 ? 'касі' : 'касах'}` : null,
    tablets > 0 ? `перезапустити застосунок на ${tablets === 1 ? 'планшеті' : 'планшетах'}` : null,
  ]
    .filter(Boolean)
    .join(' й ');
}

const isOne = (n: number) => n % 10 === 1 && n % 100 !== 11;

/** The stores «Огляд» measures — working and being connected; demos, paused and gone ones raise no alarm. */
const MEASURED: ReadonlySet<string> = new Set(['live', 'onboarding']);

/** «щойно», «40 хв тому», «5 год тому», «вчора», «3 дні тому», «2 міс. тому». */
export function seenText(iso: string, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  if (minutes < 5) return 'щойно';
  if (minutes < 60) return `${minutes} хв тому`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} год тому`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'вчора';
  if (days < 60) return `${days} ${plural(days, 'день', 'дні', 'днів')} тому`;
  return `${Math.floor(days / 30)} міс. тому`;
}

/** «Столи 3.0.0 — потрібна платформа 26». */
export function blockedText(device: Pick<SuperDevice, 'blocked'>): string[] {
  return device.blocked.map((m) => `«${m.title}» ${m.version} — потрібна платформа ${m.needs}`);
}

export type DeviceView = 'active' | 'blocked' | 'old' | 'away' | 'all';

export const DEVICE_VIEWS: ReadonlyArray<{ value: DeviceView; label: string }> = [
  { value: 'active', label: 'Працюють' },
  { value: 'blocked', label: 'Не завантажують модуль' },
  { value: 'old', label: 'Стара версія' },
  { value: 'away', label: 'Давно не видно' },
  { value: 'all', label: 'Усі' },
];

export function isDeviceView(value: string | null): value is DeviceView {
  return DEVICE_VIEWS.some((v) => v.value === value);
}

const inView = (device: SuperDevice, view: DeviceView): boolean => {
  switch (view) {
    case 'active':
      return device.active;
    case 'blocked':
      return device.active && device.blocked.length > 0;
    case 'old':
      return device.active && device.state !== 'current';
    case 'away':
      return !device.active;
    default:
      return true;
  }
};

export function viewCounts(devices: readonly SuperDevice[]): Record<DeviceView, number> {
  const out: Record<DeviceView, number> = { active: 0, blocked: 0, old: 0, away: 0, all: 0 };
  for (const d of devices) for (const v of DEVICE_VIEWS) if (inView(d, v.value)) out[v.value] += 1;
  return out;
}

export interface DeviceLine {
  device: SuperDevice;
  store: SuperDeviceFleet['stores'][number] | null;
}

/**
 * The rows of «Пристрої» for a view and a search by the store's name or code:
 * a till that misses a module first, then by store, the one seen last first.
 */
export function deviceLines(fleet: Pick<SuperDeviceFleet, 'devices' | 'stores'>, view: DeviceView, query = ''): DeviceLine[] {
  const storeOf = new Map(fleet.stores.map((s) => [s.id, s]));
  const q = query.trim().toLowerCase();
  return fleet.devices
    .filter((d) => inView(d, view))
    .map((device) => ({ device, store: storeOf.get(device.store_id) ?? null }))
    .filter(({ store }) => !q || (store !== null && (store.name.toLowerCase().includes(q) || store.slug.toLowerCase().includes(q))))
    .sort(
      (a, b) =>
        Number(b.device.blocked.length > 0 && b.device.active) - Number(a.device.blocked.length > 0 && a.device.active) ||
        (a.store?.name ?? '').localeCompare(b.store?.name ?? '', 'uk') ||
        a.device.store_id - b.device.store_id ||
        new Date(b.device.last_seen_at).getTime() - new Date(a.device.last_seen_at).getTime()
    );
}

export interface ShellSummary {
  shell: SuperDeviceShell;
  active: number;
  current: number;
  behind: number;
  silent: number;
  newest: { app_version: string; platform_version: number } | null;
}

/** What the tills of each kind run, counting only the ones the shops work on. */
export function shellSummaries(fleet: Pick<SuperDeviceFleet, 'devices' | 'newest'>): ShellSummary[] {
  return (['cashier', 'tablet'] as const).map((shell) => {
    const mine = fleet.devices.filter((d) => d.shell === shell && d.active);
    return {
      shell,
      active: mine.length,
      current: mine.filter((d) => d.state === 'current').length,
      behind: mine.filter((d) => d.state === 'behind').length,
      silent: mine.filter((d) => d.state === 'silent').length,
      newest: fleet.newest[shell] ?? null,
    };
  });
}

/**
 * «2 каси і 1 планшет у 2 магазинах не завантажують підключених модулів — …»,
 * or null. Counted as «Огляд» counts: only the stores it measures, so the two
 * pages never disagree; the tills of demo, paused and gone stores are named
 * apart, still listed below.
 */
export function blockedSummary(fleet: Pick<SuperDeviceFleet, 'devices' | 'stores'>): string | null {
  const statusOf = new Map(fleet.stores.map((s) => [s.id, s.status]));
  const measured = (d: SuperDevice) => MEASURED.has(statusOf.get(d.store_id) ?? 'live');
  const all = fleet.devices.filter((d) => d.active && d.blocked.length > 0);
  const hit = all.filter(measured);
  const rest = all.filter((d) => !measured(d));
  const words = (list: readonly SuperDevice[]) => {
    const tablets = list.filter((d) => d.shell === 'tablet').length;
    return { cashiers: list.length - tablets, tablets, text: devicesWord(list.length - tablets, tablets) };
  };
  const verb = (n: number) => (isOne(n) ? 'не завантажує' : 'не завантажують');
  const elsewhere = 'у демо, призупинених чи закритих магазинах';
  if (hit.length === 0) {
    return rest.length === 0 ? null : `${words(rest).text} ${elsewhere} ${verb(rest.length)} підключених модулів — «Огляд» про них не каже.`;
  }
  const mine = words(hit);
  const stores = new Set(hit.map((d) => d.store_id)).size;
  const line = `${mine.text} у ${storesWord(stores)} ${verb(hit.length)} підключених модулів — потрібно ${cureWords(mine.cashiers, mine.tablets)}.`;
  return rest.length === 0 ? line : `${line} Ще ${words(rest).text} — ${elsewhere}, «Огляд» про них не каже.`;
}

// ── A rollout against the tills the stores really have ─────────────────────

export interface TillsBelow {
  store_id: number;
  /** Tills the shop works on that would not load the release, tablets included. */
  tills: number;
  /** Of them, tablets. */
  tablets: number;
  /** What they run: «2.10.0», «версія невідома». */
  versions: string[];
}

/**
 * Of the stores a release would go to: which have tills that could not load
 * it. A till that said its platform is judged by it; a desktop that never did
 * is on `silentMax` at most, so it misses a release that needs more — and
 * about one that needs less nothing is claimed. Tills not seen for a month do
 * not count.
 *
 * The rollout is of a catalog module, and those are online modules the app
 * does not ship (a bare-URL override of a shipped one is never in the catalog),
 * each running in every shell — so a till below the release really loses the
 * section, with no copy of its own to fall back on.
 */
export function tillsBelow(
  fleet: Pick<SuperDeviceFleet, 'devices' | 'silent_max_platform'>,
  storeIds: readonly number[],
  needs: number | null
): TillsBelow[] {
  if (!needs) return [];
  const wanted = new Set(storeIds);
  const byStore = new Map<number, TillsBelow>();
  for (const d of fleet.devices) {
    if (!d.active || !wanted.has(d.store_id)) continue;
    const ceiling = d.platform_version ?? (d.shell === 'cashier' ? fleet.silent_max_platform : null);
    if (ceiling === null || ceiling >= needs) continue;
    const row = byStore.get(d.store_id) ?? { store_id: d.store_id, tills: 0, tablets: 0, versions: [] };
    row.tills += 1;
    if (d.shell === 'tablet') row.tablets += 1;
    const version = d.app_version ?? 'версія невідома';
    if (!row.versions.includes(version)) row.versions.push(version);
    byStore.set(d.store_id, row);
  }
  return [...byStore.values()];
}

/** The rollout dialog's note, naming the stores: what the tills really are, not a guess from versions. */
export function tillsBelowText(rows: readonly TillsBelow[], needs: number, nameOf: (storeId: number) => string): string | null {
  if (rows.length === 0) return null;
  const total = rows.reduce((sum, r) => sum + r.tills, 0);
  const tablets = rows.reduce((sum, r) => sum + r.tablets, 0);
  const cashiers = total - tablets;
  const list = rows
    .map((r) => `${nameOf(r.store_id)} — ${devicesWord(r.tills - r.tablets, r.tablets)} (${r.versions.join(', ')})`)
    .join('; ');
  const miss = isOne(total) ? 'її не має й модуль не завантажить' : 'її не мають і модуль не завантажать';
  const cure = [
    cashiers > 0 ? 'оновіть програму на цих касах' : null,
    tablets > 0 ? 'перезапустіть застосунок на цих планшетах' : null,
  ]
    .filter(Boolean)
    .join(' й ');
  return `Цьому релізу потрібна платформа ${needs}. ${devicesWord(cashiers, tablets)} ${miss} — розділ звідти зникне: ${list}. Спершу ${cure} або закріпіть такі магазини.`;
}
