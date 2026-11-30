// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Rolling a release out, in words (TechDocs/POS_SUPER_ADMIN_V2.md, СА3-Б).
//
// The dialog says what WILL happen — «оновляться 7, закріплені 2 лишаються» —
// and the report says what DID; the journal says it again a week later. One
// place for those sentences, so they are the same sentence. The server decides
// again when it writes (`src/pos/module-rollout.service.ts`): the rules below
// are its rules, read off the rows the page already holds.

import { remoteUrlOf } from '../../lib/moduleRemoteForm';
import type {
  SuperCatalogModule,
  SuperModuleRelease,
  SuperRollout,
  SuperRolloutReport,
  SuperStoreRow,
} from '../superApi';
import { compareVersions } from './moduleMatrix';
import { statusOf } from './storeList';

/**
 * The version a release address pins for THIS module — the server's
 * `versionFromUrl`. An address that names none is somebody's own build (a
 * developer's localhost, a bare override): a rollout for everyone passes it by.
 */
export function releaseVersionOf(moduleId: string, url: string): string | null {
  const id = moduleId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m =
    new RegExp(`@module-${id}-v(\\d+\\.\\d+\\.\\d+)/`).exec(url) ??
    new RegExp(`/api/modules/(?:t/[^/]+/)?${id}/(\\d+\\.\\d+\\.\\d+)/`).exec(url);
  return m ? m[1] : null;
}

export interface PlanRow {
  store: SuperStoreRow;
  /** The version the store runs now; null — an address of its own. */
  version: string | null;
  /** The operator's reason, for a pinned store. */
  reason?: string | null;
}

/** What «на всіх» would do, before it is asked. */
export interface RolloutPlan {
  move: PlanRow[];
  pinned: PlanRow[];
  own: PlanRow[];
  already: PlanRow[];
  /** On a newer version than both this release and the current one — a trial, or moved forward by hand: they stay. */
  ahead: PlanRow[];
}

/** A map's own entry — never `Object.prototype`'s (a module id like `constructor`). */
const own = <T>(map: Record<string, T> | undefined, id: string): T | undefined =>
  map && Object.prototype.hasOwnProperty.call(map, id) ? map[id] : undefined;

function rowsWith(stores: readonly SuperStoreRow[], moduleId: string): PlanRow[] {
  return stores
    .filter((s) => own(s.module_remotes, moduleId) !== undefined)
    .map((store) => ({ store, version: releaseVersionOf(moduleId, remoteUrlOf(store.module_remotes[moduleId])) }));
}

const onRelease = (row: PlanRow, moduleId: string, release: Pick<SuperModuleRelease, 'url' | 'version'>): boolean =>
  remoteUrlOf(row.store.module_remotes[moduleId]) === release.url || row.version === release.version;

/**
 * The server's rule for «на всіх» (`rollOut`, scope `all`): the pinned stay,
 * those already on the release stay, an address of its own stays, and so does a
 * store AHEAD of both this release and the current one — it is on a trial of a
 * newer release, which is undone by «Відкотити» on that trial, not by this.
 */
export function planForAll(
  stores: readonly SuperStoreRow[],
  moduleId: string,
  release: Pick<SuperModuleRelease, 'url' | 'version'>,
  current: Pick<SuperModuleRelease, 'version'> | null = null
): RolloutPlan {
  const ceiling = current && compareVersions(current.version, release.version) > 0 ? current.version : release.version;
  const plan: RolloutPlan = { move: [], pinned: [], own: [], already: [], ahead: [] };
  for (const row of rowsWith(stores, moduleId)) {
    const pin = own(row.store.module_pins, moduleId);
    if (pin) plan.pinned.push({ ...row, reason: pin.reason });
    else if (onRelease(row, moduleId, release)) plan.already.push(row);
    else if (row.version === null) plan.own.push(row);
    else if (compareVersions(row.version, ceiling) > 0) plan.ahead.push(row);
    else plan.move.push(row);
  }
  return plan;
}

export interface TrialChoice extends PlanRow {
  /** Why the store cannot take the trial; null — it can. */
  blocked: string | null;
  /** Ticked when the dialog opens: the shop's own demo stores. */
  preset: boolean;
}

/** The stores a trial may go to: every one that runs the module, demos first and ticked. */
export function trialChoices(
  stores: readonly SuperStoreRow[],
  moduleId: string,
  release: Pick<SuperModuleRelease, 'url' | 'version'>
): TrialChoice[] {
  return rowsWith(stores, moduleId)
    .map((row) => {
      const pin = own(row.store.module_pins, moduleId);
      const blocked = pin ? pinText(pin.reason) : onRelease(row, moduleId, release) ? 'уже на цій версії' : null;
      return { ...row, blocked, preset: blocked === null && statusOf(row.store) === 'demo' };
    })
    .sort((a, b) => Number(b.preset) - Number(a.preset) || a.store.name.localeCompare(b.store.name, 'uk'));
}

export const pinText = (reason: string | null | undefined): string => (reason ? `закріплено: ${reason}` : 'закріплено');

/** «1 магазин», «3 магазини», «7 магазинів». */
export function storesCount(n: number): string {
  const d = n % 10;
  const h = n % 100;
  const word = d === 1 && h !== 11 ? 'магазин' : d >= 2 && d <= 4 && (h < 12 || h > 14) ? 'магазини' : 'магазинів';
  return `${n} ${word}`;
}

/** «в 1 магазині», «у 3 магазинах». */
export function inStores(n: number): string {
  return n % 10 === 1 && n % 100 !== 11 ? `в ${n} магазині` : `у ${n} магазинах`;
}

/** The typed name the server compares: case and outer spaces do not count. */
export function nameMatches(typed: string, title: string): boolean {
  return typed.trim().toLowerCase() === title.trim().toLowerCase();
}

/**
 * A release that needs a newer till than the versions the moving stores run
 * now: a till below that platform does not load the module at all, so the
 * section would vanish from it. Said in words — which tills a store really has
 * is the device registry's to know (СА6).
 */
export function platformWarning(
  module: Pick<SuperCatalogModule, 'releases'>,
  release: Pick<SuperModuleRelease, 'min_host_platform'>,
  moving: readonly PlanRow[]
): string | null {
  const need = release.min_host_platform;
  if (!need) return null;
  const now = moving
    .map((row) => module.releases.find((r) => r.version === row.version)?.min_host_platform ?? null)
    .filter((p): p is number => p !== null);
  if (now.length === 0 || Math.min(...now) >= need) return null;
  return `Цьому релізу потрібна каса платформи ${need} або новіша, а магазини зараз на версіях, що працюють із платформи ${Math.min(...now)}. Каса, старша за платформу ${need}, модуль не завантажить — розділ із неї зникне. Спершу оновіть каси або закріпіть такі магазини.`;
}

export type ReleaseState =
  | { kind: 'current' }
  | { kind: 'trial'; stores: number; since: string }
  | { kind: 'reverted' }
  | { kind: 'idle' };

/** Where a release stands: what a tick connects, on trial, rolled back, or only registered. */
export function releaseState(
  module: Pick<SuperCatalogModule, 'current' | 'trial'>,
  release: Pick<SuperModuleRelease, 'id'>,
  rollouts: readonly SuperRollout[]
): ReleaseState {
  if (module.current?.id === release.id) return { kind: 'current' };
  if (module.trial && module.trial.release_id === release.id) {
    return { kind: 'trial', stores: module.trial.stores, since: module.trial.since };
  }
  // The journal is newest first: the release's latest act says where it stands.
  const last = rollouts.find((r) => r.release_id === release.id);
  return last?.kind === 'rollback' ? { kind: 'reverted' } : { kind: 'idle' };
}

const shortDay = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('uk-UA', { day: 'numeric', month: 'short' });
};

export function stateText(state: ReleaseState): string | null {
  if (state.kind === 'current') return 'поточний';
  if (state.kind === 'trial') {
    const since = shortDay(state.since);
    return `на пробі ${inStores(state.stores)}${since ? ` з ${since}` : ''}`;
  }
  if (state.kind === 'reverted') return 'відкочено';
  return null;
}

export interface Revertable {
  release_id: number;
  version: string;
  /** Stores its acts moved and nobody has put back yet. */
  stores: SuperRollout['stores'];
  /** An act of it made the release current; null — none did. */
  previous_version: string | null;
  made_current: boolean;
  /** Making it current replaced the module's card (СА3-В): the rollback gives the card back. */
  card_replaced: boolean;
}

/**
 * The releases a «Відкотити» has something to undo for — acts of theirs nobody
 * has rolled back. A store an earlier rollback already settled is not counted
 * again; one it could not put back (a pin, a refusal) is, and the next
 * «Відкотити» tries it again.
 */
export function revertable(rollouts: readonly SuperRollout[]): Revertable[] {
  const out = new Map<number, Revertable>();
  for (const act of rollouts) {
    if (act.kind === 'rollback' || act.reverted_at || act.release_id === null) continue;
    const entry =
      out.get(act.release_id) ??
      ({
        release_id: act.release_id,
        version: act.version,
        stores: [],
        previous_version: null,
        made_current: false,
        card_replaced: false,
      } satisfies Revertable);
    for (const store of act.stores) {
      // Newest first: a store two acts moved goes back once, by the later one.
      if (store.outcome === 'updated' && !store.reverted_at && !entry.stores.some((s) => s.store_id === store.store_id)) {
        entry.stores.push(store);
      }
    }
    if (act.made_current && !entry.made_current) {
      entry.made_current = true;
      entry.previous_version = act.previous_version;
      entry.card_replaced = act.card_replaced === true;
    }
    out.set(act.release_id, entry);
  }
  return [...out.values()];
}

/** What a rollback will do, for the question before it: «3 магазини повернуться … (2 → 2.9.3, 1 → 2.9.1)». */
export function revertSummary(target: Revertable, module: Pick<SuperCatalogModule, 'current'>): string {
  const parts: string[] = [];
  if (target.stores.length > 0) {
    const byVersion = new Map<string, number>();
    for (const s of target.stores) {
      const to = s.from_version ?? 'свою адресу';
      byVersion.set(to, (byVersion.get(to) ?? 0) + 1);
    }
    const detail = [...byVersion.entries()].map(([version, n]) => `${n} → ${version}`).join(', ');
    const verb = target.stores.length % 10 === 1 && target.stores.length % 100 !== 11 ? 'повернеться' : 'повернуться';
    parts.push(`${storesCount(target.stores.length)} ${verb} на те, що було до розкочування (${detail}).`);
  } else {
    parts.push('Жоден магазин це розкочування не рухало.');
  }
  if (target.made_current && module.current?.version === target.version) {
    parts.push(
      target.previous_version
        ? `Поточним релізом знову стане ${target.previous_version}.`
        : 'Поточного релізу до розкочування не було (або його вже не зареєстровано) — не буде й тепер: галочка не підключатиме модуль, доки ви не зробите поточним інший реліз.'
    );
    if (target.card_replaced) {
      parts.push('Картка модуля повернеться такою, якою була до розкочування, — якщо її відтоді не змінювали вручну.');
    }
  }
  parts.push(
    'Магазин, якому адресу відтоді змінили вручну, лишається як є. Закріплений теж — доки закріплення не знімуть; тоді «Відкотити» поверне і його.'
  );
  return parts.join(' ');
}

export const KIND_TEXT: Record<SuperRollout['kind'], string> = {
  trial: 'На пробу',
  all: 'На всіх',
  rollback: 'Відкат',
};

/** What a rollback did to the module's card, in a sentence; null — nothing. */
export function revertCardText(card: 'restored' | 'kept' | null | undefined): string | null {
  if (card === 'restored') return 'Картка модуля знову така, як до розкочування.';
  if (card === 'kept') return 'Картку модуля відтоді змінили, тож вона лишилася як є — перевірте її нижче.';
  return null;
}

/** One act of the journal in a line: «оновлено 7 · не вдалося 1». */
export function actCounts(act: Pick<SuperRollout, 'stores'>): string {
  const updated = act.stores.filter((s) => s.outcome === 'updated').length;
  const failed = act.stores.length - updated;
  if (act.stores.length === 0) return 'магазини не рухалися';
  return [updated ? `оновлено ${updated}` : null, failed ? `не вдалося ${failed}` : null].filter(Boolean).join(' · ');
}

/** The report of an act as the lines a person reads, most important first. */
export function reportLines(report: SuperRolloutReport): Array<{ tone: 'ok' | 'warn' | 'danger'; text: string }> {
  const lines: Array<{ tone: 'ok' | 'warn' | 'danger'; text: string }> = [];
  if (report.failed.length > 0) {
    lines.push({ tone: 'danger', text: `Не вдалося: ${report.failed.map((f) => `${f.name} — ${f.error}`).join('; ')}` });
  }
  lines.push({
    tone: 'ok',
    text: report.updated.length
      ? `Оновлено ${storesCount(report.updated.length)}: ${report.updated.map((s) => s.name).join(', ')}`
      : 'Жоден магазин не оновлено.',
  });
  const byText = new Map<string, string[]>();
  for (const s of report.skipped) byText.set(s.text, [...(byText.get(s.text) ?? []), s.name]);
  for (const [text, names] of byText) lines.push({ tone: 'warn', text: `Пропущено (${text}): ${names.join(', ')}` });
  return lines;
}

/** Is `candidate` older than the module's current release — a rollout of it moves stores back. */
export function isOlderThanCurrent(module: Pick<SuperCatalogModule, 'current'>, release: Pick<SuperModuleRelease, 'version'>): boolean {
  return Boolean(module.current && compareVersions(release.version, module.current.version) < 0);
}
