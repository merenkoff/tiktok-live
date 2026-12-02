// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * A typed word folded the way the server stores a «код продажу»
 * (`src/pos/sale-code.ts`, ІМ1): upper case, a Cyrillic letter that looks like a
 * Latin one read as the Latin one, no spaces or dashes. Only for FINDING a
 * variant by its code on the offline till and the owner's list — the server
 * is what refuses a code that cannot be one, so here anything else is simply
 * «not a code» (''). `saleCode.test.ts` holds the server's cases.
 */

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

const CODE_RE = /^[A-Z0-9БГҐДЄЖЗИЇЙЛПФЦЧШЩЬЮЯ]{1,12}$/;

export function saleCodeKey(raw: string | null | undefined): string {
  const folded = String(raw ?? '')
    .toUpperCase()
    .replace(/[\s\-–—./\\_]+/g, '')
    .replace(/[АВЕКМНОРСТУХІ]/g, (ch) => LOOKALIKE[ch] ?? ch);
  return CODE_RE.test(folded) ? folded : '';
}
