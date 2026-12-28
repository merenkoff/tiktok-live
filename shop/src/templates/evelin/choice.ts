// How the product page asks «which one»: the variants in groups, what a chip
// says, and where a colour has its own photo. Pure, over the API's product.
//
// The till's cards are not all filled in, and the page must not make up what
// they leave out: a variant with no size beside «86» and «92» is «Розмір не
// вказано», never «Один розмір» or its colour among the sizes, and a card with
// one colour written on half of its variants has no second colour to choose.

import type { ShopVariant } from '../../types.js';
import { colourGroups } from '../../pages.js';

export interface ChoiceGroup {
  /** The colour the group is for; null — the group is every size of the product. */
  colour: string | null;
  variants: ShopVariant[];
}

export interface Choice {
  groups: ChoiceGroup[];
  /** The one colour every variant has: said above the sizes, there is nothing to choose. */
  colour: string | null;
}

/** The two spellings of one colour: a card and its photo may differ in case and edge spaces. */
export function sameColour(a: string | null | undefined, b: string | null | undefined): boolean {
  const key = (s: string | null | undefined) => (typeof s === 'string' ? s.trim().toLowerCase() : '');
  return key(a) !== '' && key(a) === key(b);
}

/**
 * The height a size reaches, for the till's order: «98-104» stands after «104»,
 * «3–6 міс» by the height its hint names. null — the size names no height.
 */
export function reach(variant: ShopVariant): number | null {
  const size = variant.size ?? '';
  const heights = /^\d{2,3}([-–]\d{2,3})?$/.test(size) ? size : /см$/.test(variant.size_hint ?? '') ? variant.size_hint! : '';
  const last = heights.match(/\d+/g)?.pop();
  return last ? Number(last) + (/^\d+[-–]\d+$/.test(size) ? 0.5 : 0) : null;
}

/** The sizes first, as the API orders them; a variant with no size is the last thing to offer. */
const sizedFirst = (variants: ShopVariant[]): ShopVariant[] => [...variants.filter((v) => v.size), ...variants.filter((v) => !v.size)];

/** One list out of several colour groups, in the order of the sizes. */
function bySize(variants: ShopVariant[]): ShopVariant[] {
  const sized = variants.filter((v) => v.size);
  // One size that names no height, and the API's order is the better one.
  return sized.some((v) => reach(v) === null) ? variants : sized.sort((a, b) => reach(a)! - reach(b)!).concat(variants.filter((v) => !v.size));
}

export function choiceOf(variants: ShopVariant[]): Choice {
  const groups = colourGroups(variants).map((g) => ({ ...g, variants: sizedFirst(g.variants) }));
  const colours = groups.filter((g) => g.colour);
  const sizes = new Set(variants.map((v) => v.size ?? ''));
  // Two colours to choose from — or one size twice, which only the colour tells apart.
  if (groups.length > 1 && (colours.length > 1 || sizes.size < variants.length)) return { groups, colour: null };
  return {
    groups: [{ colour: null, variants: groups.length > 1 ? bySize(variants) : groups.flatMap((g) => g.variants) }],
    colour: groups.length === 1 ? groups[0]!.colour : null,
  };
}

/** What a chip says of a variant with no size; null — the size speaks for itself. */
export function unsized(variant: ShopVariant, group: ChoiceGroup): string | null {
  if (variant.size) return null;
  return group.variants.length > 1 ? 'Розмір не вказано' : 'Єдиний варіант';
}
