// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// A catalog card while the operator edits it (СА3-А). The card's `nav` is a
// list the server keeps whole; the form edits its FIRST entry — the one row a
// till's menu gets for the module — and leaves any further ones as they are.
// Pure, so the rules are tested without React; the server checks them again.

import type { NavLocation } from '../../modules/types';
import { MODULE_ID_RE } from '../../lib/moduleRemoteForm';
import type { SuperCatalogModule, SuperCatalogModuleInput } from '../superApi';

export interface CardDraft {
  id: string;
  title: string;
  description: string;
  routePath: string;
  /** The label of the module's row in the till's menu. */
  label: string;
  order: string;
  icon: string;
  verticals: string[];
  sortOrder: string;
  active: boolean;
}

export const emptyCardDraft = (id = ''): CardDraft => ({
  id,
  title: '',
  description: '',
  routePath: id ? `/${id}` : '',
  label: '',
  order: '90',
  icon: '',
  verticals: [],
  sortOrder: '100',
  active: true,
});

export function cardDraftOf(module: SuperCatalogModule): CardDraft {
  const first = module.nav[0];
  return {
    id: module.id,
    title: module.title,
    description: module.description ?? '',
    routePath: module.route_path,
    label: first?.label ?? module.title,
    order: String(first?.order ?? 90),
    icon: first?.icon ?? module.icon ?? '',
    verticals: [...module.verticals],
    sortOrder: String(module.sort_order),
    active: module.is_active,
  };
}

export const kindOfId = (id: string): SuperCatalogModule['kind'] =>
  id.startsWith('vertical-') ? 'vertical' : id.startsWith('fiscal-') ? 'fiscal' : 'feature';

export const KIND_LABEL: Record<SuperCatalogModule['kind'], string> = {
  vertical: 'Екран продажу',
  feature: 'Можливість',
  fiscal: 'ПРРО',
};

export const SOURCE_LABEL: Record<SuperCatalogModule['releases'][number]['source'], string> = {
  upload: 'завантажено релізом',
  manual: 'зареєстровано вручну',
  stores: 'знайдено в магазинах',
};

export type CardResult = { ok: true; input: SuperCatalogModuleInput } | { ok: false; error: string };

/**
 * The request a draft makes. `module` is the card being edited (its id is not
 * sent and its further menu entries are kept); absent — a new card.
 */
export function cardInputOf(draft: CardDraft, module?: SuperCatalogModule): CardResult {
  const id = draft.id.trim();
  const title = draft.title.trim();
  const routePath = draft.routePath.trim();
  const label = draft.label.trim() || title;
  const icon = draft.icon.trim();
  const order = Number(draft.order);
  const sortOrder = Number(draft.sortOrder);

  if (!module && !MODULE_ID_RE.test(id)) return { ok: false, error: 'Ідентифікатор: малі латинські літери, цифри, дефіс, з літери.' };
  if (!title || title.length > 80) return { ok: false, error: 'Назва: від 1 до 80 символів.' };
  if (!routePath || routePath.length > 120 || !/^\/[a-z0-9][a-z0-9/-]*$/.test(routePath)) {
    return { ok: false, error: 'Сторінка: з «/», малі латинські літери, цифри, «-», «/».' };
  }
  if (label.length > 40) return { ok: false, error: 'Підпис у меню: до 40 символів.' };
  if (draft.order.trim() === '' || !Number.isInteger(order)) return { ok: false, error: 'Порядок у меню: ціле число.' };
  if (icon && !/^[A-Za-z0-9]+$/.test(icon)) return { ok: false, error: 'Іконка: назва без пробілів (напр. Video).' };
  if (draft.sortOrder.trim() === '' || !Number.isInteger(sortOrder)) return { ok: false, error: 'Порядок у каталозі: ціле число.' };
  if (draft.description.trim().length > 500) return { ok: false, error: 'Опис: до 500 символів.' };

  const first = module?.nav[0];
  const entry = {
    label,
    location: (first?.location ?? 'cashier-primary') as NavLocation,
    order,
    // A row that matched its own page keeps matching the page it now names.
    ...(first ? (first.match ? { match: first.match === module?.route_path ? routePath : first.match } : {}) : { match: routePath }),
    ...(icon ? { icon } : {}),
  };
  // The module's own icon follows the menu row's unless it was set apart from it.
  const moduleIcon = !module || module.icon === null || module.icon === (first?.icon ?? null) ? icon || null : module.icon;

  return {
    ok: true,
    input: {
      ...(module ? {} : { id }),
      title,
      description: draft.description.trim() || null,
      route_path: routePath,
      nav: [entry, ...(module?.nav.slice(1) ?? [])],
      icon: moduleIcon,
      // A sell screen's module is for its own type of business — the server sets it.
      ...(kindOfId(module?.id ?? id) === 'vertical' ? {} : { verticals: draft.verticals }),
      sort_order: sortOrder,
      is_active: draft.active,
    },
  };
}
