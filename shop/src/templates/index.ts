// The registry of stores' own templates (track ПШ, decision ПШ-Д1: in code, by
// store code). A store missing here draws with the base pages (`../pages.ts`).
// «Evelin Kids» draws with its own template (ПШ-Д31: the variant the owner
// chose on 2026-12-12). The same template is also the store's one look — a
// service view for the owner, where every page can be shown as it is while a
// broadcast is on (ПШ-Д39).

import { EVELIN, EVELIN_NIGHT } from './evelin/template.js';
import type { StoreTemplate, TemplateRegistry } from './types.js';

/** The base pages, no files of their own. */
export const BASE_TEMPLATE: StoreTemplate = { id: 'base', styles: [], scripts: [], fonts: [], pages: {} };

export const REGISTRY: TemplateRegistry = {
  // What every buyer of the store sees.
  byStore: { evelin: EVELIN },
  // What only whoever opened `?look=<id>` sees, out of search and every cache. For «Evelin» it is the store's own
  // template once more: `?look=knyzhka&demo=live` shows its pages «as during a broadcast», which a buyer's page
  // shows only while one is really on. The next change of a store's look goes here first, under an id of its own:
  // `?look=nich` is the same template with the night theme, shown to the owner before any buyer sees it (ПШ-Д43).
  looks: { evelin: { knyzhka: EVELIN, nich: EVELIN_NIGHT } },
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
