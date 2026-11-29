// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// A store's configuration while the operator is editing it, and what differs
// from what is saved — in words (TechDocs/POS_SUPER_ADMIN_V2.md, СА1).
//
// The old editor kept fifteen `useState`s and could not say whether anything
// had changed, so nothing guarded an unsaved edit and «Зберегти» was a leap of
// faith. Here the draft is one value, «is it dirty» is one comparison, and the
// bar at the foot of the page lists exactly what the save will write.

import { parseVersionFromUrl, remoteUrlOf } from '../../lib/moduleRemoteForm';
import { verticalTitle } from '../../lib/vertical';
import type { ModuleRemoteEntry, VerticalId } from '../../types';
import type { SuperCatalogModule, SuperStoreRow } from '../superApi';

export type Remotes = Record<string, string | ModuleRemoteEntry>;

export interface StoreDraft {
  vertical: VerticalId;
  attribution: boolean;
  /** Module ids switched on, in no particular order. */
  enabled: string[];
  remotes: Remotes;
  /**
   * Modules ticked in the catalog and not saved yet (СА3-А). Only ids: the
   * server composes each entry from the module's card and its current release,
   * so what is connected is what the catalog says at the moment of the save.
   */
  connect: string[];
}

export function draftOf(store: SuperStoreRow): StoreDraft {
  return {
    vertical: store.vertical,
    attribution: store.attribution === true,
    enabled: [...store.enabled_modules],
    remotes: { ...store.module_remotes },
    connect: [],
  };
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');

/** Key order must not make two equal entries differ. */
const stable = (value: unknown): string =>
  JSON.stringify(value, (_k, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([x], [y]) => x.localeCompare(y)))
      : v
  );

export interface DraftChange {
  /** One sentence for the save bar. */
  text: string;
  /** A change the operator should be asked about before it is written. */
  risky?: boolean;
}

/**
 * What saving this draft would change, one line per change. `titleOf` names a
 * bundled module («Склад») so the lines read as the page does.
 */
export function describeChanges(
  store: SuperStoreRow,
  draft: StoreDraft,
  titleOf: (id: string) => string = (id) => id,
  catalog: readonly SuperCatalogModule[] = []
): DraftChange[] {
  const out: DraftChange[] = [];

  if (draft.vertical !== store.vertical) {
    out.push({
      text: `Тип бізнесу: ${verticalTitle(store.vertical)} → ${verticalTitle(draft.vertical)}`,
      risky: true,
    });
  }
  if (draft.attribution !== (store.attribution === true)) {
    out.push({ text: `Атрибуція The Live Shop: ${draft.attribution ? 'увімкнути' : 'вимкнути'}` });
  }

  if (!sameSet(draft.enabled, store.enabled_modules)) {
    const was = new Set(store.enabled_modules);
    const now = new Set(draft.enabled);
    const on = draft.enabled.filter((id) => !was.has(id));
    const off = store.enabled_modules.filter((id) => !now.has(id));
    if (on.length) out.push({ text: `Увімкнути: ${on.map(titleOf).join(', ')}` });
    if (off.length) out.push({ text: `Вимкнути: ${off.map(titleOf).join(', ')}` });
  }

  for (const id of draft.connect) {
    const module = catalog.find((m) => m.id === id);
    const version = module?.current?.version;
    out.push({ text: `Підключити «${module?.title ?? id}»${version ? ` · версія ${version}` : ''}` });
  }

  const before = store.module_remotes;
  for (const [id, value] of Object.entries(draft.remotes)) {
    const old = before[id];
    const name = typeof value === 'string' ? titleOf(id) : value.title;
    if (old === undefined) {
      out.push({ text: `Підключити «${name}» (${id})` });
      continue;
    }
    if (stable(old) === stable(value)) continue;
    const oldUrl = remoteUrlOf(old);
    const newUrl = remoteUrlOf(value);
    if (oldUrl !== newUrl) {
      const from = parseVersionFromUrl(oldUrl);
      const to = parseVersionFromUrl(newUrl);
      out.push({ text: from && to && from !== to ? `«${name}»: версія ${from} → ${to}` : `«${name}»: нове джерело` });
    } else {
      out.push({ text: `«${name}»: назва, адреса чи місце в меню` });
    }
  }
  for (const [id, old] of Object.entries(before)) {
    if (id in draft.remotes) continue;
    const name = typeof old === 'string' ? titleOf(id) : old.title;
    out.push({ text: `Відключити «${name}» (${id})`, risky: true });
  }

  return out;
}

export function isDirty(store: SuperStoreRow, draft: StoreDraft): boolean {
  return describeChanges(store, draft).length > 0;
}
