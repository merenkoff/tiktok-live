// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The product list's view, kept in the address (C1e, PR3): the search words
// and the tag. The card is a page of its own now, so «← Товари» and the
// browser's Back must land on the same list the owner left — which they do
// when the list reads its view from the URL rather than from component state.
// Defaults are left out, so the plain `/admin/products` stays plain.

/**
 * What the left panel narrows the list to: everything, a tag, or one of the
 * named views — cards from a receipt to check, cards with no photo, the
 * archive (the one view that shows archived cards rather than hiding them),
 * and — for a kitchen — the cards labelled «Новинка» or «Хіт» on the guest
 * menu (F13), so the owner takes a stale label off in a minute a month.
 */
export type TagFilter =
  | 'all'
  | 'needs_review'
  | 'no_photo'
  | 'no_description'
  | 'no_composition'
  | 'archived'
  | 'till_home'
  | 'label_new'
  | 'label_hit'
  | 'label_recommended'
  | number;

export interface ListParams {
  q: string;
  tag: TagFilter;
}

const Q = 'q';
const TAG = 'tag';
const NEEDS_REVIEW = 'review';
const NO_PHOTO = 'no-photo';
// The marketer's to-do list (track МР, МР5): what a dish lacks on the guest's page.
const NO_DESCRIPTION = 'no-description';
const NO_COMPOSITION = 'no-composition';
const ARCHIVED = 'archived';
const TILL_HOME = 'home';
const LABEL_NEW = 'label:new';
const LABEL_HIT = 'label:hit';
const LABEL_RECOMMENDED = 'label:recommended';

export function readListParams(sp: URLSearchParams): ListParams {
  const q = sp.get(Q) ?? '';
  const raw = sp.get(TAG);
  let tag: TagFilter = 'all';
  if (raw === NEEDS_REVIEW) tag = 'needs_review';
  else if (raw === NO_PHOTO) tag = 'no_photo';
  else if (raw === NO_DESCRIPTION) tag = 'no_description';
  else if (raw === NO_COMPOSITION) tag = 'no_composition';
  else if (raw === ARCHIVED) tag = 'archived';
  else if (raw === TILL_HOME) tag = 'till_home';
  else if (raw === LABEL_NEW) tag = 'label_new';
  else if (raw === LABEL_HIT) tag = 'label_hit';
  else if (raw === LABEL_RECOMMENDED) tag = 'label_recommended';
  else if (raw && /^\d+$/.test(raw)) tag = Number(raw);
  return { q, tag };
}

/** The same params with the view written in — other keys (`edit`…) left as they are. */
export function writeListParams(prev: URLSearchParams, next: Partial<ListParams>): URLSearchParams {
  const out = new URLSearchParams(prev);
  if (next.q !== undefined) {
    if (next.q === '') out.delete(Q);
    else out.set(Q, next.q);
  }
  if (next.tag !== undefined) {
    if (next.tag === 'all') out.delete(TAG);
    else out.set(TAG, tagParam(next.tag));
  }
  return out;
}

function tagParam(tag: Exclude<TagFilter, 'all'>): string {
  if (tag === 'needs_review') return NEEDS_REVIEW;
  if (tag === 'no_photo') return NO_PHOTO;
  if (tag === 'no_description') return NO_DESCRIPTION;
  if (tag === 'no_composition') return NO_COMPOSITION;
  if (tag === 'archived') return ARCHIVED;
  if (tag === 'till_home') return TILL_HOME;
  if (tag === 'label_new') return LABEL_NEW;
  if (tag === 'label_hit') return LABEL_HIT;
  if (tag === 'label_recommended') return LABEL_RECOMMENDED;
  return String(tag);
}
