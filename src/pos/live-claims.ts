// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/live-claims.ts — reading a buyer's comment on a broadcast and
// choosing the variant it asks for (track ЕФ, phase ЕФ1,
// TechDocs/POS_LIVE_DESK.md §4 and §5.1). Pure: no database, no clock.
//
// The seller shows one thing and says one code; a buyer writes the code back,
// usually with a size: «A12 98», «а12 98-104», «A 12 3-4 роки», «A12 x2»,
// «беру A12 М». Two halves:
//   - `parseClaimComment` finds the code among the store's codes (so «98» is
//     read as a size, not as a code, unless the store really has a code «98»),
//     the quantity («x2», «х2», «2 шт») and the size text;
//   - `resolveClaim` takes the code's set of variants and the size and says
//     what the desk must do — hold one variant, put the buyer in the queue,
//     ask for the size, or say the size is not in the model.
//
// The rules that are easy to get backwards (§4):
//   - nothing is guessed «by eye»: a size that matches two variants, or no
//     size for a set of several, is `needs_size` — never the first one;
//   - one claim is one thing; a quantity only when written out (cap 10);
//   - a set of ONE variant needs no size: a contradicting size is kept as a
//     note (`size_ignored`), the code having named the thing (Ф15);
//   - a size that is in the model but sold out is the queue, not a refusal.

import { normalizeSaleCode } from './sale-code.js';
import { parseSize } from './verticals/sizeLadder.js';

/** The most a comment may ask for at once; more is a typo or a joke. */
export const CLAIM_MAX_QUANTITY = 10;
/** Longest comment read; a broadcast comment is a line. */
const MAX_COMMENT = 200;

export interface ClaimParse {
  /** The code as stored, or null when the comment names none of the store's codes. */
  code: string | null;
  /** How many: 1 unless written out («x2», «2 шт»). */
  quantity: number;
  /** The size as the buyer wrote it, or null. */
  sizeText: string | null;
  /** What is left of the comment after the code, the quantity and the size. */
  rest: string;
}

/** Cyrillic letters a buyer types for a clothing size: «М», «Л», «С», «ХЛ». */
const LETTER_SIZE_CYR: Record<string, string> = { с: 's', м: 'm', л: 'l', х: 'x', ш: 'xs' };
const LETTER_SIZE = /^(?:xxxs|xxs|xs|s|m|l|xl|xxl|xxxl|[2-6]xl)$/;

/** A letter size folded to Latin lower case («ХЛ» → «xl», «М» → «m»), or null. */
function letterSize(token: string): string | null {
  const t = token.toLowerCase();
  const latin = t.length <= 2 && /^[смлх]+$/.test(t) ? [...t].map((ch) => LETTER_SIZE_CYR[ch] ?? ch).join('') : t;
  return LETTER_SIZE.test(latin) ? latin : null;
}

/** A token that is only punctuation is no part of a claim. */
function words(text: string): string[] {
  return text
    .split(/[\s,;!?()«»"']+/)
    .map((w) => w.replace(/^[.:]+|[.:]+$/g, ''))
    .filter((w) => w !== '');
}

function codeOf(text: string): string | null {
  try {
    return normalizeSaleCode(text);
  } catch {
    return null;
  }
}

const QTY_SUFFIX = /^(.+?)[xх×*](\d{1,2})$/i;
const QTY_TOKEN = /^[xх×*](\d{1,2})$/i;
const QTY_UNIT = /^(?:шт|штук|штуки|штуку|pcs)\.?$/i;

/**
 * Reads a comment against the store's codes. `knownCodes` are stored codes
 * (`normalizeSaleCode`'s form); a candidate is a token, or two tokens written
 * apart («A 12»). A candidate with a letter wins over an all-digit one, so a
 * size never takes the place of a code.
 */
export function parseClaimComment(comment: string, knownCodes: ReadonlySet<string>): ClaimParse {
  const tokens = words(String(comment ?? '').normalize('NFC').slice(0, MAX_COMMENT));
  const used = new Set<number>();
  let quantity = 1;

  // The quantity: «x2», «х2», «×2», «*2», «2 шт», or glued to the code («A12x2»).
  for (let i = 0; i < tokens.length; i += 1) {
    const alone = QTY_TOKEN.exec(tokens[i]);
    if (alone) {
      quantity = Number(alone[1]);
      used.add(i);
      break;
    }
    if (/^\d{1,2}$/.test(tokens[i]) && i + 1 < tokens.length && QTY_UNIT.test(tokens[i + 1])) {
      quantity = Number(tokens[i]);
      used.add(i);
      used.add(i + 1);
      break;
    }
  }

  // The code.
  type Candidate = { code: string; at: number[]; qty?: number };
  const candidates: Candidate[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (used.has(i)) continue;
    const one = codeOf(tokens[i]);
    if (one && knownCodes.has(one)) candidates.push({ code: one, at: [i] });
    const glued = QTY_SUFFIX.exec(tokens[i]);
    if (glued) {
      const head = codeOf(glued[1]);
      if (head && knownCodes.has(head)) candidates.push({ code: head, at: [i], qty: Number(glued[2]) });
    }
    if (i + 1 < tokens.length && !used.has(i + 1)) {
      const two = codeOf(`${tokens[i]}${tokens[i + 1]}`);
      if (two && knownCodes.has(two)) candidates.push({ code: two, at: [i, i + 1] });
    }
  }
  const chosen = candidates.find((c) => /[^0-9]/.test(c.code)) ?? candidates[0] ?? null;
  if (chosen) {
    for (const i of chosen.at) used.add(i);
    if (chosen.qty !== undefined) quantity = chosen.qty;
  }

  // The size: what follows the code first, then what precedes it («беру с A12
  // М» is M, not the «с» of «беру с»); within each, two tokens first («3-6
  // міс», «3-4 роки», «104 см»), then one. A lone Cyrillic «с» BEFORE the code
  // is the preposition. A short token with a digit is kept as written for an
  // exact match against the model's own sizes.
  let sizeText: string | null = null;
  const free = tokens.map((t, i) => (used.has(i) ? null : t));
  const all = free.map((_, i) => i);
  const first = chosen ? Math.min(...chosen.at) : free.length;
  const last = chosen ? Math.max(...chosen.at) : -1;
  const order = chosen ? [...all.filter((i) => i > last), ...all.filter((i) => i < first)] : all;
  const preposition = (i: number) => i < first && /^с$/i.test(free[i] ?? '');
  for (const i of order) {
    if (sizeText !== null) break;
    const a = free[i];
    if (a === null || preposition(i)) continue;
    const b = free[i + 1];
    if (b != null && parseSize(`${a} ${b}`)) {
      sizeText = `${a} ${b}`;
      free[i] = null;
      free[i + 1] = null;
    } else if (parseSize(a) || letterSize(a)) {
      sizeText = a;
      free[i] = null;
    }
  }
  if (sizeText === null) {
    const at = order.find((i) => {
      const t = free[i];
      return t !== null && t.length <= 8 && /\d/.test(t);
    });
    if (at !== undefined) {
      sizeText = free[at];
      free[at] = null;
    }
  }

  return {
    code: chosen?.code ?? null,
    quantity: Math.min(Math.max(quantity, 1), CLAIM_MAX_QUANTITY),
    sizeText,
    rest: free.filter((t): t is string => t !== null).join(' '),
  };
}

export interface ClaimVariant {
  id: number;
  label: string;
  attributes: Record<string, unknown>;
  /** Free to sell now: the shelf less every reserve. */
  free: number;
}

export interface ClaimOption {
  variant_id: number;
  label: string;
  size: string | null;
  free: number;
}

export type ClaimResolution =
  | { status: 'held'; variant_id: number; quantity: number; requested: number; note: 'size_ignored' | null; size_text: string | null }
  | { status: 'waitlist'; variant_id: number; quantity: number; size_text: string | null }
  | { status: 'needs_size'; options: ClaimOption[]; size_text: string | null }
  | { status: 'no_such_size'; size_text: string; options: ClaimOption[] }
  | { status: 'unmatched'; reason: 'no_code' | 'no_variants' };

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** A size as compared: lower case, dashes and slashes one «-», no spaces, a letter size in Latin. */
export function foldSize(value: string): string {
  const t = value.toLowerCase().replace(/[–—/]/g, '-').replace(/\s+/g, '');
  return letterSize(t) ?? t.replace(/см$/, '');
}

function option(v: ClaimVariant): ClaimOption {
  return { variant_id: v.id, label: v.label, size: text(v.attributes.size), free: Math.max(0, v.free) };
}

/** The variants a size names: the same text first, then the ladder (a height or an age inside a range). */
function bySize(variants: readonly ClaimVariant[], sizeText: string): ClaimVariant[] {
  const wanted = foldSize(sizeText);
  const exact = variants.filter((v) => {
    const size = text(v.attributes.size);
    return size !== null && foldSize(size) === wanted;
  });
  if (exact.length > 0) return exact;
  const asked = parseSize(sizeText);
  if (!asked) return [];
  const containing = variants.filter((v) => {
    const size = text(v.attributes.size);
    const own = size === null ? null : parseSize(size);
    return own !== null && own.low <= asked.high && asked.high <= own.high;
  });
  if (containing.length <= 1) return containing;
  // Two sizes overlap at the asked height («92-98» and «98-104» for «98»): a
  // garment is named after its largest height, so the one named so wins; if
  // none is, the desk asks.
  const named = containing.filter((v) => parseSize(String(v.attributes.size))?.high === asked.high);
  return named.length === 1 ? named : containing;
}

/** A colour the comment names, when the set has several («A12 рожева 98»). */
function byColour(variants: readonly ClaimVariant[], rest: string): ClaimVariant[] {
  const colours = [...new Set(variants.map((v) => text(v.attributes.color)).filter((c): c is string => c !== null))];
  if (colours.length < 2) return [...variants];
  const said = rest.toLowerCase();
  const named = colours.filter((c) => c.length >= 3 && said.includes(c.toLowerCase()));
  return named.length === 1 ? variants.filter((v) => text(v.attributes.color) === named[0]) : [...variants];
}

/**
 * What a parsed comment asks for in a code's set of variants (the set's
 * active variants, in the order the desk shows them).
 */
export function resolveClaim(parse: ClaimParse, set: readonly ClaimVariant[] | null): ClaimResolution {
  if (parse.code === null || set === null) return { status: 'unmatched', reason: 'no_code' };
  if (set.length === 0) return { status: 'unmatched', reason: 'no_variants' };
  const hold = (v: ClaimVariant, note: 'size_ignored' | null): ClaimResolution =>
    v.free <= 0
      ? { status: 'waitlist', variant_id: v.id, quantity: parse.quantity, size_text: parse.sizeText }
      : {
          status: 'held',
          variant_id: v.id,
          quantity: Math.min(parse.quantity, v.free),
          requested: parse.quantity,
          note,
          size_text: parse.sizeText,
        };

  const pool = byColour(set, parse.rest);
  if (pool.length === 1) {
    const only = pool[0];
    if (parse.sizeText === null || bySize(pool, parse.sizeText).length === 1) return hold(only, null);
    return hold(only, 'size_ignored');
  }
  if (parse.sizeText === null) {
    return { status: 'needs_size', options: pool.map(option), size_text: null };
  }
  const matched = bySize(pool, parse.sizeText);
  if (matched.length === 1) return hold(matched[0], null);
  if (matched.length > 1) return { status: 'needs_size', options: matched.map(option), size_text: parse.sizeText };
  return { status: 'no_such_size', size_text: parse.sizeText, options: pool.map(option) };
}

// ── «беру» for the goods in the frame (ЕФ8, П3 — an option, off by default) ──

/** Words that take whatever is shown: «беру», «моє», «+». */
const TAKE_WORDS = new Set([
  'беру',
  'берем',
  'беремо',
  'забираю',
  'заберу',
  'візьму',
  'возьму',
  'моє',
  'моё',
  'мені',
  'мне',
  'хочу',
  'бронь',
  'бронюю',
  'бронирую',
]);
/** Words that may stand beside them without making it chat. */
const FILLER_WORDS = new Set(['я', 'це', 'цю', 'цей', 'ось', 'будь', 'ласка', 'пж', 'плз', 'дякую', 'так', 'да', 'теж', 'тоже', 'і', 'й', 'на', 'розмір', 'размер']);
/** A comment longer than this is chat, whatever it says. */
const TAKE_MAX_WORDS = 6;

function sizeLike(token: string): boolean {
  return /\d/.test(token) || letterSize(token) !== null || QTY_TOKEN.test(token) || QTY_UNIT.test(token) || /^(?:міс|мес|роки|років|рік|года|лет|см)\.?$/i.test(token);
}

/**
 * A TikTok comment without what decorates it: emoji (a heart, a fire, their
 * skin tones and joiners) and «@mentions» — «моє 😍 104», «беру❤️», «@shop
 * беру» say the same as «моє 104», «беру», «беру». Digits, «+» and «#» stay.
 */
export function plainComment(comment: string): string {
  return String(comment ?? '')
    .normalize('NFC')
    .replace(/(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u200d|\ufe0f|\u20e3)/gu, ' ')
    .replace(/(^|\s)@[^\s@]+/g, '$1 ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Whether a comment without a code takes the goods in the frame: short, no
 * question, a «беру»/«моє»/«хочу» or a «+» in it, and nothing else but a size,
 * a quantity or a word like «я», «будь ласка» (emoji and «@mentions» aside,
 * `plainComment`). Chat («хочу побачити ближче», «а 98 є?») has other words or
 * asks.
 */
export function takesFrame(comment: string): boolean {
  const raw = plainComment(comment).slice(0, MAX_COMMENT);
  if (raw === '' || raw.includes('?')) return false;
  const tokens = words(raw.toLowerCase().replace(/^(\++)/, '$1 '));
  if (tokens.length === 0 || tokens.length > TAKE_MAX_WORDS) return false;
  let takes = false;
  for (const t of tokens) {
    if (TAKE_WORDS.has(t) || /^\++!*$/.test(t)) takes = true;
    else if (!FILLER_WORDS.has(t) && !sizeLike(t)) return false;
  }
  return takes;
}
