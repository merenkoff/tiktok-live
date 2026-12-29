// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The page's draft and its words (ОП4-Б, TechDocs/POS_ONLINE_PAYMENT.md §17.3).
// Pure. Each block saves on its own, and only what it holds goes to the server
// — the server decides; what is checked here only hints (its refusal is said
// as it comes).

import type { AcquirerChoice, AcquiringPatch, AcquiringPrograms, AcquiringView, ChildCardList, ReceiptAt } from './types';
import { wordsOf } from './acquirers';

export type Block = 'keys' | 'enabled' | 'receipt' | 'programs';

export interface ProgramsDraft {
  mcc: string;
  checkedOn: string;
  note: string;
  childCards: boolean;
  oldPacket: boolean;
  listedOn: string;
}

export interface Draft {
  /** The acquirer chosen; another than the stored one is saved together with its keys. */
  provider: string;
  /** Typed only: the stored keys never come back, an empty field keeps them. */
  publicKey: string;
  privateKey: string;
  /** plata by mono's one key… */
  token: string;
  /** …and what the owner says it is; null — not said yet, and the server refuses to guess. */
  tokenTesting: boolean | null;
  enabled: boolean;
  receiptAt: ReceiptAt;
  programs: ProgramsDraft;
}

export function programsDraftOf(p: AcquiringPrograms): ProgramsDraft {
  return {
    mcc: p.mcc ?? '',
    checkedOn: p.mcc_checked_on ?? '',
    note: p.note ?? '',
    childCards: p.child_cards === true,
    oldPacket: p.old_packet === true,
    listedOn: p.old_packet_listed_on ?? '',
  };
}

export function draftOf(view: AcquiringView): Draft {
  return {
    provider: view.provider,
    publicKey: '',
    privateKey: '',
    token: '',
    tokenTesting: null,
    enabled: view.enabled,
    receiptAt: view.receipt_at,
    programs: programsDraftOf(view.programs),
  };
}

/** The note as the server stores it: blank fields left out, a switch only when on. */
export function programsOf(d: ProgramsDraft): AcquiringPrograms {
  const out: AcquiringPrograms = {};
  if (d.mcc.trim()) out.mcc = d.mcc.trim();
  if (d.checkedOn.trim()) out.mcc_checked_on = d.checkedOn.trim();
  if (d.note.trim()) out.note = d.note.trim();
  if (d.childCards) out.child_cards = true;
  if (d.childCards && d.oldPacket) out.old_packet = true;
  if (d.listedOn.trim()) out.old_packet_listed_on = d.listedOn.trim();
  return out;
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

const LIQPAY_ONLY: AcquirerChoice[] = [{ id: 'liqpay', title: 'LiqPay', keys: [], asks_testing: false }];

/** The acquirers to choose from: the server's list, or LiqPay on a server that knows no other. */
export function acquirersOf(view: AcquiringView): AcquirerChoice[] {
  return view.acquirers?.length ? view.acquirers : LIQPAY_ONLY;
}

/** Is a key of the chosen acquirer typed? What was typed for the other one does not count. */
function keysTyped(d: Draft): boolean {
  return d.provider === 'mono' ? Boolean(d.token.trim()) : Boolean(d.publicKey.trim() || d.privateKey.trim());
}

/** Which blocks hold something the server does not have. */
export function dirtyBlocks(view: AcquiringView, d: Draft): Block[] {
  const out: Block[] = [];
  if (keysTyped(d) || d.provider !== view.provider) out.push('keys');
  if (d.enabled !== view.enabled) out.push('enabled');
  if (d.receiptAt !== view.receipt_at) out.push('receipt');
  if (!sameJson(programsOf(d.programs), programsOf(programsDraftOf(view.programs)))) out.push('programs');
  return out;
}

const BLOCK_WORDS: Readonly<Record<Exclude<Block, 'keys'>, string>> = {
  enabled: 'перемикач оплати',
  receipt: 'коли пробивається чек',
  programs: 'картки дитячих виплат',
};

/** The unsaved blocks in words. */
export function blockWords(blocks: Block[], d: Draft): string {
  return blocks.map((b) => (b === 'keys' ? wordsOf(d.provider).keys : BLOCK_WORDS[b])).join(', ');
}

/** What one block's «Зберегти» sends — that block's field and nothing else; the acquirer only when it changes. */
export function patchOf(block: Block, d: Draft, stored: string = d.provider): AcquiringPatch {
  switch (block) {
    case 'keys': {
      const chosen = d.provider === stored ? {} : { provider: d.provider };
      return d.provider === 'mono'
        ? { ...chosen, token: d.token.trim(), testing: d.tokenTesting ?? undefined }
        : { ...chosen, public_key: d.publicKey.trim(), private_key: d.privateKey.trim() };
    }
    case 'enabled':
      return { enabled: d.enabled };
    case 'receipt':
      return { receipt_at: d.receiptAt };
    case 'programs':
      return { programs: programsOf(d.programs) };
  }
}

/** «Прибрати ключі» of the stored acquirer. */
export function clearPatch(view: AcquiringView): AcquiringPatch {
  return view.provider === 'mono' ? { token: null } : { public_key: null, private_key: null };
}

/** A hint before the keys are sent (the server says the same in words): a pair for LiqPay, a named token for mono. */
export function keysHint(d: Draft): string | null {
  if (d.provider === 'mono') {
    if (d.token.trim() && d.tokenTesting === null) return 'Позначте, який це токен: справжній чи тестовий. Сам токен цього не каже.';
    return null;
  }
  const pub = d.publicKey.trim();
  const priv = d.privateKey.trim();
  if (!pub && !priv) return null;
  if (!pub || !priv) return 'Ключі — це пара: введіть і публічний, і приватний ключ.';
  if (pub.startsWith('sandbox_') !== priv.startsWith('sandbox_')) {
    return 'Один ключ тестовий (sandbox_…), другий справжній. Скопіюйте обидва з одного розділу кабінету LiqPay.';
  }
  return null;
}

const DATE_TIME = new Intl.DateTimeFormat('uk-UA', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Kyiv',
});

export function when(iso: string): string {
  const time = Date.parse(iso);
  return Number.isNaN(time) ? iso : DATE_TIME.format(new Date(time));
}

/** Can the keys block be saved as it stands? */
export function canSaveKeys(d: Draft): boolean {
  return keysTyped(d) && (d.provider !== 'mono' || d.tokenTesting !== null);
}

/** What the keys block says about the stored keys. */
export function keysState(view: AcquiringView): string {
  const words = wordsOf(view.provider);
  if (!view.secrets_set) return words.none;
  const which = view.testing ? words.test : words.real;
  const proof = view.checked_at
    ? `${words.accepted} ${when(view.checked_at)}.`
    : 'Ще не перевірено: натисніть «Перевірити ключі».';
  return `${which} ${proof}`;
}

/** One line: what a buyer sees on the website right now, and why. */
export function summaryText(view: AcquiringView): string {
  if (view.ready) {
    return view.testing
      ? 'Оплату карткою бачить лише той, хто відкрив тестове посилання. Покупці її не бачать.'
      : 'Покупці бачать оплату карткою на сайті.';
  }
  const why = !view.secrets_set
    ? `немає ${wordsOf(view.provider).missing}`
    : !view.checked_at
      ? 'ключі не перевірено'
      : !view.enabled
        ? 'оплату вимкнено'
        : view.blocked
          ? view.blocked.text
          : 'модуль «Інтернет-магазин» не підключено';
  return `Оплата карткою не пропонується: ${why}`;
}

/** Can the switch be turned ON from here (the server checks the same)? */
export function canSwitchOn(view: AcquiringView): boolean {
  return view.secrets_set && Boolean(view.checked_at);
}

export const RECEIPT_WORDS: Readonly<Record<ReceiptAt, { title: string; text: string }>> = {
  payment: {
    title: 'Одразу після оплати',
    text: 'Чек пробиває сервер, щойно еквайр скаже, що гроші ваші. Касі нічого робити не треба.',
  },
  handover: {
    title: 'Під час видачі на касі',
    text: 'Чек пробиває каса, коли замовлення продають під час видачі чи відправлення: гроші вже на рахунку, каса візьме ту саму картку. Оберіть це, якщо ПРРО працює в офлайн-режимі.',
  },
};

/** The storefront's address with the owner's test link (ОП-Д18). */
export function testLink(code: string, token: string): string {
  return `https://shop.the-live.shop/${code}/?pay_test=${encodeURIComponent(token)}`;
}

/** The choice of MCC: the appendix's codes, plus a stored code it no longer holds, so the note stays visible. */
export function mccOptions(list: ChildCardList, stored: string): Array<{ mcc: string; label: string; listed: boolean }> {
  const out = list.codes.map((row) => ({ mcc: row.mcc, label: `${row.mcc} — ${row.title}`, listed: true }));
  if (stored && !list.codes.some((row) => row.mcc === stored)) {
    out.unshift({ mcc: stored, label: `${stored} — немає в додатку 1`, listed: false });
  }
  return out;
}

/** A hint before the note is sent; the server's refusal is the word that counts. */
export function programsHint(d: ProgramsDraft, list: ChildCardList): string | null {
  if (!d.childCards) return null;
  if (!d.mcc) return 'Оберіть MCC магазину зі списку — той, що встановив банк-еквайр.';
  if (!list.codes.some((row) => row.mcc === d.mcc)) {
    return `MCC ${d.mcc} немає в додатку 1: картки дитячих виплат з ним не пройдуть.`;
  }
  if (!d.checkedOn) return 'Вкажіть дату, коли перевірили MCC у банку.';
  if (d.oldPacket && !d.listedOn) {
    return 'Для старих карток «Пакунок малюка» вкажіть дату, коли банк підтвердив, що магазин у переліку на 31.12.2025.';
  }
  return null;
}
