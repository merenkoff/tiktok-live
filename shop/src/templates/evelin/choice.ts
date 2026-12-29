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
  const last = heightsOf(variant).pop();
  return last ? last + (/^\d+[-–]\d+$/.test(variant.size ?? '') ? 0.5 : 0) : null;
}

/** The heights a size names, by itself or in its hint: «98-104» and «2–4 роки» with «≈ 98–104 см» are 98 and 104. */
function heightsOf({ size, size_hint: hint }: ShopVariant): number[] {
  const words = /^\d{2,3}([-–]\d{2,3})?$/.test(size ?? '') ? size! : /см$/.test(hint ?? '') ? hint! : '';
  return (words.match(/\d+/g) ?? []).map(Number);
}

/**
 * The sizes a variant answers to, as the API's size filter names them: the
 * children's heights it covers, every 6 cm from 56 to 164, one between two of
 * them the next one up; a size that is no child's height («M», a shoe's 38) is
 * its own words, and no size is none.
 */
export function sizeValues(variant: ShopVariant): string[] {
  const own = variant.size?.trim().toLowerCase();
  if (!own) return [];
  const heights = heightsOf(variant);
  const [low, high] = [heights[0] ?? 0, heights[heights.length - 1] ?? 0];
  if (low < 50 || high > 170 || low > high) return [own];
  const covered: string[] = [];
  for (let cm = 56; cm <= 164; cm += 6) if (cm >= low && cm <= high) covered.push(String(cm));
  if (covered.length) return covered;
  const next = Math.max(56, 56 + Math.ceil((high - 56) / 6) * 6);
  return [next > 164 ? own : String(next)];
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
