// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/module-presentation.ts — a module's catalog card as its own build
// declares it (TechDocs/POS_SUPER_ADMIN_V2.md, СА3-В; migration 125).
//
// `pos/scripts/sign-remote.mjs` puts `presentation` into the signed manifest of
// a module's release, from `pos/module-presentation.json`. When the release is
// registered, the catalog keeps it beside the release; a module the catalog did
// not know gets its card from it, and a card that exists takes it when the
// operator makes that release current.
//
// Pure, and strict on purpose: a presentation is either wholly usable or not
// used at all. One bad field must not leave a card that says half of what the
// build meant — a dropped «only for cafés» would offer the module to every
// kind of shop. A release whose presentation is refused still registers; its
// card is then the operator's to type, as before.

import {
  MODULE_REQUIRES,
  sanitizeModuleRemoteEntry,
  VERTICAL_MODULE_PREFIX,
  type ModuleRemoteNavEntry,
} from './core/modules.js';
import { hasVertical } from './verticals/index.js';

export interface ModulePresentation {
  title: string;
  /** The page the desktop's placeholder stands on while the bundle downloads. */
  routePath: string;
  nav: ModuleRemoteNavEntry[];
  icon: string | null;
  /** Types of business the module is for; empty — any. */
  verticals: string[];
  /** Modules it works on top of — shown to the operator; MODULE_REQUIRES is what the server enforces. */
  requires: string[];
  description: string | null;
}

const MODULE_ID_RE = /^[a-z][a-z0-9-]{1,40}$/;
const DESCRIPTION_MAX = 500;
const REQUIRES_MAX = 8;

/**
 * What a build said about its module, checked — or null when any of it cannot
 * be used. The presentation of a `module_remotes` entry (name, page, menu,
 * icon) goes through the very function that checks such an entry, so whatever
 * a card composes from it, a store's map accepts.
 */
export function sanitizePresentation(moduleId: string, input: unknown): ModulePresentation | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;

  const entry = sanitizeModuleRemoteEntry({
    url: 'https://catalog.invalid/remote-entry.js',
    title: raw.title,
    routePath: raw.routePath,
    nav: raw.nav,
    ...(raw.icon === undefined || raw.icon === null ? {} : { icon: raw.icon }),
  });
  if (!entry) return null;
  // An icon that was named and did not survive the check is a typo, not «none».
  if (raw.icon !== undefined && raw.icon !== null && !entry.icon) return null;

  let verticals: string[];
  if (moduleId.startsWith(VERTICAL_MODULE_PREFIX)) {
    // A sell screen's module is for its own type of business and no other.
    verticals = [moduleId.slice(VERTICAL_MODULE_PREFIX.length)];
  } else {
    if (raw.verticals !== undefined && !Array.isArray(raw.verticals)) return null;
    verticals = [];
    for (const v of (raw.verticals as unknown[] | undefined) ?? []) {
      // A type of business this server does not know: the build is from a
      // newer checkout. Dropping it would widen who the module is offered to.
      if (!hasVertical(v)) return null;
      if (!verticals.includes(v)) verticals.push(v);
    }
  }

  if (raw.requires !== undefined && !Array.isArray(raw.requires)) return null;
  const requires: string[] = [];
  for (const r of (raw.requires as unknown[] | undefined) ?? []) {
    if (typeof r !== 'string' || !MODULE_ID_RE.test(r) || r === moduleId) return null;
    if (!requires.includes(r)) requires.push(r);
  }
  if (requires.length > REQUIRES_MAX) return null;

  if (raw.description !== undefined && raw.description !== null && typeof raw.description !== 'string') return null;
  const description = typeof raw.description === 'string' ? raw.description.trim().slice(0, DESCRIPTION_MAX) || null : null;

  return {
    title: entry.title,
    routePath: entry.routePath,
    nav: entry.nav,
    icon: entry.icon ?? null,
    verticals,
    requires,
    description,
  };
}

/**
 * What a card shows as the module's dependencies: the rule the server enforces
 * where it has one, else what the build declared (a module the server's code
 * does not know yet).
 */
export function requiresForCard(moduleId: string, presentation: ModulePresentation): string[] {
  const enforced = MODULE_REQUIRES[moduleId];
  return enforced ? [...enforced] : [...presentation.requires];
}

/** The card's own facts — what `sameCard` compares and a release replaces. */
export interface CardFacts {
  title: string;
  route_path: string;
  nav: ModuleRemoteNavEntry[];
  icon: string | null;
  verticals: string[];
  requires: string[];
}

export function cardFactsOf(moduleId: string, presentation: ModulePresentation): CardFacts {
  return {
    title: presentation.title,
    route_path: presentation.routePath,
    nav: presentation.nav,
    icon: presentation.icon,
    verticals: presentation.verticals,
    requires: requiresForCard(moduleId, presentation),
  };
}

const navKey = (nav: readonly ModuleRemoteNavEntry[]): string =>
  JSON.stringify(nav.map((n) => [n.label, n.location, n.order, n.icon ?? null, n.match ?? null]));

/** Whether two cards say the same about a module — key order and list order of the sets aside. */
export function sameCard(a: CardFacts, b: CardFacts): boolean {
  const set = (list: readonly string[]) => [...list].sort().join('\n');
  return (
    a.title === b.title &&
    a.route_path === b.route_path &&
    (a.icon ?? null) === (b.icon ?? null) &&
    navKey(a.nav) === navKey(b.nav) &&
    set(a.verticals) === set(b.verticals) &&
    set(a.requires) === set(b.requires)
  );
}
