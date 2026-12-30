// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// `module-presentation.json` is the catalog card every online module's release
// carries in its signed manifest (TechDocs/POS_SUPER_ADMIN_V2.md, СА3-В). It
// repeats, by hand, what each module's own `manifest.ts` says about its till
// row — the page, the label, the order, the icon — because the desktop draws
// that row from the card while the bundle downloads, and the module's own row
// replaces it once it has. This file is what keeps the two from drifting: the
// card the server seeded once called the florist's row «Квіти» long after the
// module renamed it «Вітрина».
//
// The server's half — that it accepts every card as written and that the
// dependencies are the ones it enforces — is `pos.module-presentation.test.ts`.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error — plain ESM script, no declaration
import { presentationOf } from '../../scripts/sign-remote.mjs';
import type { NavItem, RouteDef } from './types';

interface Card {
  title: string;
  routePath: string;
  nav: Array<{ label: string; location: string; order: number; icon?: string; match?: string }>;
  icon?: string;
  verticals: string[];
  requires: string[];
  description?: string;
}

const ROOT = path.resolve(__dirname, '../..');
const FILE = path.join(ROOT, 'module-presentation.json');
const file = JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, Card>;
const ids = Object.keys(file).filter((k) => !k.startsWith('$'));

/**
 * The public mirror carries this test but not the private modules' sources
 * (TechDocs/POS_OPENCORE.md §11): a module whose directory is not here is
 * compared where its source is — in the private repository — and is only
 * allowed to be missing when `private-modules.json` names it.
 */
const privateIds = new Set(
  (JSON.parse(readFileSync(path.join(ROOT, 'private-modules.json'), 'utf8')) as { remotes: string[] }).remotes
);
const hasSource = (id: string): boolean => existsSync(path.join(ROOT, 'src/modules', id));
const withSource = ids.filter(hasSource);

/** Every module's descriptor, by id — whatever its manifest calls the export. */
const manifests = import.meta.glob('./*/manifest.ts', { eager: true }) as Record<string, Record<string, unknown>>;
const descriptors = new Map<string, { id: string; title: string; nav?: NavItem[]; routes?: RouteDef[] }>();
for (const mod of Object.values(manifests)) {
  for (const value of Object.values(mod)) {
    if (value && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'string' && 'title' in value) {
      const d = value as { id: string; title: string };
      descriptors.set(d.id, d);
    }
  }
}

/**
 * Modules built as remotes that are NOT online modules: they are bundled into
 * the host, and their remote build only overrides that code (a bare-URL
 * `module_remotes` value). The catalog does not list them.
 */
const BUNDLED_OVERRIDES = new Set(['returns', 'stock', 'products', 'platform']);

/**
 * Modules with no till row: a sell screen with no page of its own yet
 * (`vertical-grocery`), the owner's web-only group day (`store-group`,
 * СК3 — its pages are in the cabinet), the bank terminals that live only in
 * host slots (`privat-terminal`, platform 27; `ukrsib-terminal`, 29), and the
 * owner's settings of card payment on the website (`online-pay`, ОП4-Б, a page
 * in the cabinet). The card's row is only what the desktop draws while the
 * bundle downloads.
 */
const NO_TILL_ROW = new Set(['vertical-grocery', 'store-group', 'privat-terminal', 'ukrsib-terminal', 'online-pay']);

/**
 * Where the card's label differs from the module's own row ON PURPOSE.
 * `remote-kitchen`: the module's till row is «Прийом запитів» and is shown only
 * in a store that cooks for others; the placeholder is drawn in the cafes that
 * ask too, where the module's own name is the honest label.
 */
const LABEL_DIFFERS: Record<string, string> = { 'remote-kitchen': 'Прийом запитів' };

describe('module-presentation.json', () => {
  it('has a card for every online module the repository builds', () => {
    const scripts = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts as Record<string, string>;
    const built = Object.keys(scripts)
      .map((name) => /^build:(.+)-remote$/.exec(name)?.[1])
      .filter((id): id is string => Boolean(id) && !BUNDLED_OVERRIDES.has(id as string));
    expect(built.length).toBeGreaterThanOrEqual(11);
    for (const id of built) expect(ids, id).toContain(id);
    // …and no card for a module nobody builds.
    for (const id of ids) expect(built, id).toContain(id);
  });

  it('a card whose module has no source here is a private module’s (the public mirror)', () => {
    for (const id of ids.filter((i) => !hasSource(i))) expect(privateIds.has(id), id).toBe(true);
  });

  it.each(withSource)('%s: the card says what the module’s own manifest says', (id) => {
    const card = file[id];
    const descriptor = descriptors.get(id);
    expect(descriptor, `no manifest.ts exports a descriptor with id «${id}»`).toBeDefined();
    expect(card.title).toBe(descriptor!.title);
    expect(card.nav.length).toBeGreaterThan(0);

    const own = (descriptor!.nav ?? []).find((n) => n.to === card.routePath);
    if (NO_TILL_ROW.has(id)) {
      expect(own, 'the module grew a till row — take it out of NO_TILL_ROW and copy the row into the card').toBeUndefined();
      return;
    }
    expect(own, `the manifest has no till row at ${card.routePath}`).toBeDefined();
    // The page exists: the placeholder stands where the module will.
    const paths = (descriptor!.routes ?? []).filter((r) => r.mount !== 'admin').map((r) => r.path.replace(/\/\*$/, ''));
    expect(paths).toContain(card.routePath);

    const row = card.nav[0];
    expect(row.location).toBe(own!.location);
    expect(row.order).toBe(own!.order);
    expect(row.match).toBe(own!.match);
    if (typeof own!.icon === 'string') expect(row.icon).toBe(own!.icon);
    if (LABEL_DIFFERS[id]) {
      // Different on purpose — and the reason holds only while the module's row is the one it names.
      expect(own!.label).toBe(LABEL_DIFFERS[id]);
      expect(row.label).not.toBe(own!.label);
    } else {
      expect(row.label).toBe(own!.label);
    }
  });

  it('a sell screen’s card is for its own type of business', () => {
    for (const id of ids.filter((i) => i.startsWith('vertical-'))) {
      expect(file[id].verticals, id).toEqual([id.slice('vertical-'.length)]);
    }
  });
});

describe('sign-remote puts the card into the manifest', () => {
  it('copies a module’s entry in one fixed shape', () => {
    const card = presentationOf('pass', FILE);
    expect(Object.keys(card)).toEqual(['title', 'routePath', 'nav', 'icon', 'verticals', 'requires', 'description']);
    expect(card).toMatchObject({ title: 'Роздача', routePath: '/pass', verticals: ['cafe'], requires: ['tables'] });
    // Signed byte for byte: the same card must always be the same bytes.
    expect(JSON.stringify(presentationOf('pass', FILE))).toBe(JSON.stringify(card));
  });

  it('signs a module the file does not list without a card', () => {
    expect(presentationOf('returns', FILE)).toBeNull();
    expect(presentationOf('$comment', FILE)).toBeNull();
    expect(presentationOf('pass', path.join(ROOT, 'no-such-file.json'))).toBeNull();
  });
});
