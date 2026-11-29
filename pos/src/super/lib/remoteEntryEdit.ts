// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Editing an online module that is already connected.
//
// The old editor could change only the URL of such an entry: a typo in the
// title or the route meant removing the module and typing all six fields
// again. Editing must not flatten what the entry carries, though — a template
// store's entry may have two menu lines, or one in the owner's sidebar — so
// only the fields the form shows are written, and the rest is left as it was.

import { validateRemoteEntryInput } from '../../lib/moduleRemoteForm';
import type { ModuleRemoteEntry } from '../../types';

export interface RemoteEntryFields {
  title: string;
  url: string;
  routePath: string;
  order: string;
  icon: string;
}

export function fieldsOf(entry: ModuleRemoteEntry): RemoteEntryFields {
  return {
    title: entry.title,
    url: entry.url,
    routePath: entry.routePath,
    order: String(entry.nav[0]?.order ?? 90),
    icon: entry.icon ?? entry.nav[0]?.icon ?? '',
  };
}

export type EntryEditResult = { ok: true; entry: ModuleRemoteEntry } | { ok: false; error: string };

/**
 * `entry` with the form's fields applied. The first menu line follows the
 * title and the route only where it was following them already (its label
 * equal to the old title, its `match` equal to the old route); further lines
 * and their places are kept.
 */
export function applyEntryEdit(id: string, entry: ModuleRemoteEntry, fields: RemoteEntryFields): EntryEditResult {
  // The same rules as for a new module; the id is this entry's own, so «taken» does not apply.
  const checked = validateRemoteEntryInput({ id, ...fields, takenIds: new Set() });
  if (!checked.ok) return checked;
  const next = checked.entry;

  const nav = entry.nav.length
    ? entry.nav.map((line, index) => {
        if (index > 0) return line;
        const { icon: _oldIcon, ...rest } = line;
        return {
          ...rest,
          label: line.label === entry.title ? next.title : line.label,
          order: next.nav[0].order,
          ...(line.match !== undefined ? { match: line.match === entry.routePath ? next.routePath : line.match } : {}),
          ...(next.icon ? { icon: next.icon } : {}),
        };
      })
    : next.nav;

  const { icon: _icon, ...base } = entry;
  return {
    ok: true,
    entry: { ...base, url: next.url, title: next.title, routePath: next.routePath, nav, ...(next.icon ? { icon: next.icon } : {}) },
  };
}
