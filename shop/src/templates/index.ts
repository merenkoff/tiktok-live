// The registry of stores' own templates (track ПШ, decision ПШ-Д1: in code, by
// store code). A store missing here draws with the base pages (`../pages.ts`).
// «Evelin Kids» has looks to preview (phase ПШ3); none is any store's yet.

import { EVELIN_LOOKS } from './evelin/looks.js';
import type { StoreTemplate, TemplateRegistry } from './types.js';

/** The base pages, no files of their own. */
export const BASE_TEMPLATE: StoreTemplate = { id: 'base', styles: [], scripts: [], fonts: [], pages: {} };

export const REGISTRY: TemplateRegistry = {
  byStore: {},
  // «Evelin Kids» (track ПШ3): the looks to choose from, by `?look=` only.
  looks: { evelin: EVELIN_LOOKS },
};

/** A preview look's id: what `?look=` may carry. */
export const LOOK_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;

/** The look `id` of a store, or null when the store has no such look. */
export function lookOf(registry: TemplateRegistry, code: string, id: string | null | undefined): StoreTemplate | null {
  if (!id || !LOOK_RE.test(id)) return null;
  const looks = registry.looks[code];
  return looks && Object.prototype.hasOwnProperty.call(looks, id) ? looks[id]! : null;
}

/** What a store draws with: the look being previewed, else its own template, else the base. */
export function templateFor(registry: TemplateRegistry, code: string, look?: string | null): StoreTemplate {
  return lookOf(registry, code, look) ?? (Object.prototype.hasOwnProperty.call(registry.byStore, code) ? registry.byStore[code]! : BASE_TEMPLATE);
}
