// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/acquiring/child-cards.ts — the merchant category codes whose shops
// the state child payment cards may pay (track ОП, phase ОП4-А;
// TechDocs/POS_ONLINE_PAYMENT.md §2.1, §3.2, §17.2, ОП-Д28, ОП-Д29).
//
// The payment for a child under one, «єЯсла», «Пакунок школяра» and the money
// for «пакунок малюка» are spent only cashless, only where the acquiring bank
// gave the shop an MCC from appendix 1 to the Порядок of КМУ № 1751. The buyer's
// bank checks it on every payment, so the list below is a promise the shop can
// make only when its own MCC is one of these.
//
// A NORM, not a setting: the operator does not choose it. It changed five
// times in 2026 (№ 1805, № 169, № 617, № 877, № 1403), so it is a constant
// with its edition and its source, changed by a pull request after the text
// is read again — never by a migration or a screen.

/** The edition of appendix 1 these codes were read from. */
export const CHILD_CARD_EDITION = {
  /** What the appendix's own note names. */
  act: 'додаток 1 до Порядку, затвердженого постановою КМУ від 27.12.2001 № 1751, в редакції постанови КМУ № 617 від 15.05.2026, зі змінами постанови № 1403 від 11.11.2026',
  /** The document's edition on zakon.rada.gov.ua when it was read. */
  edition_of: '2026-11-13',
  /** The day the appendix was read in the source. */
  read_on: '2026-12-28',
  source_url: 'https://zakon.rada.gov.ua/laws/show/1751-2001-%D0%BF',
} as const;

export interface ChildCardMcc {
  mcc: string;
  /** The field of activity as the appendix names it. */
  title: string;
}

/** Appendix 1, in its own order — 31 codes. */
export const CHILD_CARD_MCC: readonly ChildCardMcc[] = Object.freeze([
  { mcc: '4119', title: 'Служба швидкої допомоги' },
  { mcc: '5192', title: 'Книги, періодичні видання та газети' },
  { mcc: '5310', title: 'Магазини, що торгують зі зниженими цінами' },
  { mcc: '5411', title: 'Бакалійні магазини, супермаркети' },
  { mcc: '5451', title: 'Продаж молочних продуктів в роздріб' },
  { mcc: '5499', title: 'Спеціалізовані продовольчі магазини' },
  { mcc: '5641', title: 'Дитячий одяг' },
  { mcc: '5651', title: 'Сімейний одяг' },
  { mcc: '5661', title: 'Взуттєві магазини: спеціалізоване дитяче взуття' },
  { mcc: '5732', title: 'Продаж електронного обладнання' },
  { mcc: '5912', title: 'Аптеки' },
  { mcc: '5941', title: 'Магазини спорттоварів' },
  { mcc: '5942', title: 'Книжкові магазини' },
  { mcc: '5943', title: 'Магазини канцтоварів, офісного та шкільного приладдя' },
  { mcc: '5945', title: 'Магазини іграшок' },
  { mcc: '7297', title: 'Масажний кабінет' },
  { mcc: '7991', title: 'Музеї та виставки' },
  {
    mcc: '7996',
    title: 'Парки атракціонів, цирки, карнавали, дитячі розважальні центри в торговельно-розважальних центрах',
  },
  { mcc: '7997', title: 'Спортивні клуби, абонементи до спортивних залів' },
  { mcc: '7998', title: 'Акваріуми, дельфінарії, звіринці та морські парки' },
  { mcc: '8011', title: 'Лікарі (загальна практика)' },
  { mcc: '8031', title: 'Лікарі-остеопати' },
  { mcc: '8042', title: 'Оптометристи, офтальмологи' },
  { mcc: '8043', title: 'Оптика, оптичні товари та окуляри' },
  { mcc: '8049', title: 'Ортопеди' },
  { mcc: '8050', title: 'Догляд і засоби персонального обслуговування' },
  { mcc: '8062', title: 'Лікарні' },
  { mcc: '8071', title: 'Зубні та медичні лабораторії' },
  { mcc: '8099', title: 'Практикуючі лікарі, медичні послуги, ніде раніше не класифіковані' },
  { mcc: '8299', title: 'Освітні послуги, що не віднесені до інших категорій' },
  { mcc: '8351', title: 'Послуги догляду за дітьми' },
].map((row) => Object.freeze(row)));

const BY_CODE: ReadonlyMap<string, ChildCardMcc> = new Map(CHILD_CARD_MCC.map((row) => [row.mcc, row]));

/** Is this MCC one the state child payment cards may pay? */
export function isChildCardMcc(mcc: unknown): boolean {
  return typeof mcc === 'string' && BY_CODE.has(mcc);
}

/** The appendix's row for a code, or null. */
export function childCardMcc(mcc: unknown): ChildCardMcc | null {
  return typeof mcc === 'string' ? (BY_CODE.get(mcc) ?? null) : null;
}

/** What the owner's page draws the choice from: the codes, the edition and the source. */
export function childCardList(): {
  act: string;
  edition_of: string;
  read_on: string;
  source_url: string;
  codes: ChildCardMcc[];
} {
  return { ...CHILD_CARD_EDITION, codes: CHILD_CARD_MCC.map((row) => ({ ...row })) };
}
