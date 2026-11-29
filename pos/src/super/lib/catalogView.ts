// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The module catalog as a store's «Модулі» tab shows it (СА3-А): which modules
// this store can have, which it has, which a tick is about to add — and, for
// one it cannot have, why, in a few words beside the greyed tick.
//
// Pure functions over the catalog and the draft. The server checks all of this
// again when the draft is saved (`entriesForConnect`); these exist so the
// operator does not have to save to find out.

import { parseVersionFromUrl, remoteUrlOf } from '../../lib/moduleRemoteForm';
import { verticalTitle } from '../../lib/vertical';
import type { VerticalId } from '../../types';
import type { SuperCatalogModule } from '../superApi';
import { compareVersions } from './moduleMatrix';
import { providerTitle } from './storeList';
import type { StoreDraft } from './storeDraft';

const VERTICAL_PREFIX = 'vertical-';
const FISCAL_PREFIX = 'fiscal-';

export interface CatalogRow {
  module: SuperCatalogModule;
  /** `on` — the store runs it; `ticked` — it will after the save; `off` — a tick away; `blocked` — not for this store. */
  state: 'on' | 'ticked' | 'off' | 'blocked';
  /** Why the tick cannot be set (`blocked`), or cannot be taken off (`on` / `ticked`). */
  reason: string | null;
  /** The tick may not be taken off: another module works on this one. */
  locked: boolean;
  /** The version the store runs, read off its address; null — not connected or an address that names none. */
  version: string | null;
  /** The store runs a release older than the catalog's current one. */
  behind: boolean;
  /** Something is wrong with a module the store already runs — said in `reason`. */
  warn: boolean;
}

export interface CatalogGroups {
  /** The store's own type of business: its sell screen and what is built for it. */
  forType: CatalogRow[];
  /** For any type of business. */
  extra: CatalogRow[];
  fiscal: CatalogRow[];
}

const forThisType = (module: SuperCatalogModule, vertical: string): boolean =>
  module.verticals.length === 0 || module.verticals.includes(vertical);

/** Ids the store has or is about to have. */
function present(draft: StoreDraft): Set<string> {
  return new Set([...Object.keys(draft.remotes), ...draft.connect]);
}

export function catalogGroups(
  modules: readonly SuperCatalogModule[],
  draft: StoreDraft,
  fiscalProvider: string | null
): CatalogGroups {
  const have = present(draft);
  const titleOf = (id: string) => modules.find((m) => m.id === id)?.title ?? id;
  const groups: CatalogGroups = { forType: [], extra: [], fiscal: [] };

  for (const module of modules) {
    const connected = module.id in draft.remotes;
    const ticked = draft.connect.includes(module.id);
    const fits = forThisType(module, draft.vertical);
    // A module retired from the catalog, or one for another type of business,
    // is shown only where a store still runs it.
    if (!connected && !ticked && (!module.is_active || !fits)) continue;

    const dependant = modules.find((m) => m.id !== module.id && have.has(m.id) && m.requires.includes(module.id));
    const value = draft.remotes[module.id];
    const version = value === undefined ? null : parseVersionFromUrl(remoteUrlOf(value));
    const behind = Boolean(version && module.current && compareVersions(version, module.current.version) < 0);

    let state: CatalogRow['state'] = connected ? 'on' : ticked ? 'ticked' : 'off';
    let reason: string | null = null;
    let warn = false;

    if (connected || ticked) {
      if (!fits) {
        reason = `не для типу «${verticalTitle(draft.vertical)}»`;
        warn = true;
      } else if (dependant) {
        reason = `потрібен модулю «${dependant.title}»`;
      }
    } else {
      const sameRole =
        module.kind === 'feature'
          ? undefined
          : [...have].find((id) => id !== module.id && id.startsWith(module.kind === 'fiscal' ? FISCAL_PREFIX : VERTICAL_PREFIX));
      if (!module.current) reason = 'немає релізу';
      else if (sameRole) reason = `уже є «${titleOf(sameRole)}»`;
      else if (module.kind === 'fiscal' && fiscalProvider && module.id !== `${FISCAL_PREFIX}${fiscalProvider}`) {
        reason = `у магазині ПРРО ${providerTitle(fiscalProvider)}`;
      }
      if (reason) state = 'blocked';
    }

    const row: CatalogRow = { module, state, reason, locked: Boolean(dependant) && (connected || ticked) && fits, version, behind, warn };
    if (module.kind === 'fiscal') groups.fiscal.push(row);
    else if (module.verticals.length > 0) groups.forType.push(row);
    else groups.extra.push(row);
  }
  return groups;
}

/** Tick a module: it, and whatever it works on that the store does not have yet. */
export function tickModule(draft: StoreDraft, id: string, modules: readonly SuperCatalogModule[]): StoreDraft {
  const connect = [...draft.connect];
  const add = (moduleId: string, depth: number) => {
    if (moduleId in draft.remotes || connect.includes(moduleId) || depth > 4) return;
    for (const need of modules.find((m) => m.id === moduleId)?.requires ?? []) add(need, depth + 1);
    connect.push(moduleId);
  };
  add(id, 0);
  return { ...draft, connect };
}

/** Take a tick off: a module not saved yet leaves the list, a connected one is disconnected. */
export function untickModule(draft: StoreDraft, id: string): StoreDraft {
  if (draft.connect.includes(id)) return { ...draft, connect: draft.connect.filter((x) => x !== id) };
  if (!(id in draft.remotes)) return draft;
  const remotes = { ...draft.remotes };
  delete remotes[id];
  return { ...draft, remotes };
}

/**
 * Another type of business: the sell screen's module follows it. The old
 * `vertical-*` module is disconnected (the server refuses the type while it is
 * there) and the new type's one is ticked when the catalog can connect it;
 * ticks that were for the old type are taken off.
 */
export function withVertical(draft: StoreDraft, vertical: VerticalId, modules: readonly SuperCatalogModule[]): StoreDraft {
  const wanted = `${VERTICAL_PREFIX}${vertical}`;
  const remotes = Object.fromEntries(
    Object.entries(draft.remotes).filter(([id]) => !id.startsWith(VERTICAL_PREFIX) || id === wanted)
  );
  const byId = new Map(modules.map((m) => [m.id, m]));
  let connect = draft.connect.filter((id) => {
    const module = byId.get(id);
    return module ? forThisType(module, vertical) : true;
  });
  const own = byId.get(wanted);
  if (own?.is_active && own.current && !(wanted in remotes) && !connect.includes(wanted)) connect = [...connect, wanted];
  return { ...draft, vertical, remotes, connect };
}

/** Online modules the store runs that the catalog has no card for — typed in by hand. */
export function outsideCatalog(draft: StoreDraft, modules: readonly SuperCatalogModule[]): string[] {
  const known = new Set(modules.map((m) => m.id));
  return Object.entries(draft.remotes)
    .filter(([id, value]) => typeof value !== 'string' && !known.has(id))
    .map(([id]) => id);
}
