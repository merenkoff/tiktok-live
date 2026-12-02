// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * A variant's «код продажу» (track ІМ, phase ІМ1, migration 134): the short
 * code a seller says on a broadcast and a buyer writes back in a comment.
 *
 * Heard, not read — so what the buyer types is a guess at the spelling. The
 * stored form is therefore the one both sides fold to:
 *   - upper case;
 *   - a Cyrillic letter that LOOKS like a Latin one is the Latin one («А12»,
 *     «а12» and «A12» are one code), the others stay Cyrillic («Б7»);
 *   - no spaces, dashes, dots or slashes («A-12», «A 12»).
 * The comment parser (ІМ5) reads a buyer's code through the same function, so
 * the owner never has to think about which keyboard a buyer used.
 */

/** Cyrillic capitals that are drawn like a Latin capital. */
const LOOKALIKE: Record<string, string> = {
  А: 'A',
  В: 'B',
  Е: 'E',
  К: 'K',
  М: 'M',
  Н: 'H',
  О: 'O',
  Р: 'P',
  С: 'C',
  Т: 'T',
  У: 'Y',
  Х: 'X',
  І: 'I',
};

export const SALE_CODE_MAX = 12;

/** Latin capitals, digits and the Cyrillic capitals nothing Latin looks like. */
const CODE_RE = /^[A-Z0-9БГҐДЄЖЗИЇЙЛПФЦЧШЩЬЮЯ]+$/;

export class SaleCodeError extends Error {}

/** The code as stored, or null for an empty one; throws in words for a code that cannot be one. */
export function normalizeSaleCode(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') throw new SaleCodeError('Код продажу має бути текстом.');
  const folded = raw
    .toUpperCase()
    .replace(/[\s\-–—./\\_]+/g, '')
    .replace(/[АВЕКМНОРСТУХІ]/g, (ch) => LOOKALIKE[ch] ?? ch);
  if (folded === '') return null;
  if (folded.length > SALE_CODE_MAX) {
    throw new SaleCodeError(`Код продажу — не довше ${SALE_CODE_MAX} знаків.`);
  }
  if (!CODE_RE.test(folded)) {
    throw new SaleCodeError('Код продажу — лише літери й цифри, наприклад A12 або Б7.');
  }
  return folded;
}
