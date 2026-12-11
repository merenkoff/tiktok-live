// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The words and rules of «Переміщення» (СК6). Pure.
//
// A quantity is typed the way the stock screens take it — kilograms for goods
// sold by weight, the base unit otherwise (`stockUnits.ts`) — and leaves as
// whole base units, which is all the server takes.

import { formatUah } from '@pos/platform';
import { parseDecimal, stockText, typedToBase } from '@host/modules/stock/lib/stockUnits';
import type {
  TransferBody,
  TransferGoodsRow,
  TransferLineResult,
  TransferLineStatus,
  TransferLinks,
  TransferSummary,
  TransferTarget,
} from './transferApi';

/** «Латте · M», or the name alone when the variant has no caption. */
export function goodsName(row: { name: string; label: string | null }): string {
  const label = row.label?.trim();
  return label ? `${row.name} · ${label}` : row.name;
}

/** A goods row put on the transfer, with what the owner typed in the box. */
export interface DraftLine {
  variant_id: number;
  name: string;
  label: string;
  unit: string;
  price_per: number;
  on_hand: number;
  reserved: number;
  /** In the unit the box counts in: «2,5» kilograms, «12» pieces. */
  typed: string;
}

export function draftLineOf(row: TransferGoodsRow): DraftLine {
  return {
    variant_id: row.variant_id,
    name: row.name,
    label: row.label,
    unit: row.unit,
    price_per: row.price_per,
    on_hand: row.on_hand,
    reserved: row.reserved,
    typed: '',
  };
}

/** What a line's box holds in base units, or why it does not hold a quantity yet. */
export function draftQuantity(line: DraftLine): { base: number | null; problem: string | null } {
  const typed = parseDecimal(line.typed);
  if (typed == null) return { base: null, problem: line.typed.trim() ? 'Кількість — число' : null };
  const base = typedToBase(line, 'base', typed);
  if (base <= 0) return { base: null, problem: 'Кількість — більше нуля' };
  if (!Number.isInteger(base)) {
    return { base: null, problem: line.price_per > 1 ? 'Не точніше за грам' : 'Кількість — ціле число' };
  }
  return { base, problem: null };
}

/** A word beside the box, never a refusal: the server judges the shelf at the moment of the move. */
export function draftHint(line: DraftLine, base: number | null): string | null {
  if (base == null) return null;
  if (base > line.on_hand) return `Є лише ${stockText(Math.max(line.on_hand, 0), line)}`;
  if (line.reserved > 0 && base > line.on_hand - line.reserved) {
    return `${stockText(line.reserved, line)} відкладено (кошики, замовлення)`;
  }
  return null;
}

/** The request, or null while a line has no quantity. */
export function draftBody(to: number, lines: readonly DraftLine[], links: TransferLinks, note: string): TransferBody | null {
  if (lines.length === 0) return null;
  const out: TransferBody['lines'] = [];
  for (const line of lines) {
    const { base } = draftQuantity(line);
    if (base == null) return null;
    out.push({ variant_id: line.variant_id, quantity: base });
  }
  const own: TransferLinks = {};
  for (const line of lines) if (links[line.variant_id] !== undefined) own[line.variant_id] = links[line.variant_id];
  return { to_store_id: to, lines: out, links: own, note: note.trim() || null };
}

/**
 * One key per request body: a retry of the SAME transfer after no answer reuses
 * it, so the server answers the transfer the first attempt made (and makes no
 * second one); a changed body is a new transfer and gets a new key.
 */
export function bodyKey(body: TransferBody): string {
  const links = Object.keys(body.links)
    .map(Number)
    .sort((a, b) => a - b)
    .map((id) => [id, body.links[id]]);
  return JSON.stringify([body.to_store_id, body.lines, links, body.note]);
}

export const STATUS_WORDS: Record<TransferLineStatus, string> = {
  ok: 'Піде',
  choose: 'Оберіть, куди',
  refuse: 'Не можна',
};

const SUGGEST_WORDS: Record<'barcode' | 'sku' | 'name', string> = {
  barcode: 'той самий штрихкод',
  sku: 'той самий артикул',
  name: 'та сама назва',
};

/** «Схоже: «Латте · M» — той самий артикул». */
export function suggestText(suggested: NonNullable<TransferLineResult['suggested']>): string {
  return `Схоже: «${goodsName(suggested)}» — ${SUGGEST_WORDS[suggested.by]}`;
}

/** What the line becomes in the receiver, in a sentence; null when it has nowhere to go yet. */
export function matchText(line: TransferLineResult, to: string): string | null {
  if (line.status === 'refuse') return null;
  if (line.matched_by === 'new') return `У «${to}» буде створено копію${line.target ? ` «${goodsName(line.target)}»` : ''}`;
  if (!line.target) return null;
  const there = `«${goodsName(line.target)}», там є ${stockText(Math.max(line.target.on_hand, 0), line.target)}`;
  if (line.matched_by === 'chosen') return `Прийде як ${there} — обрано вами`;
  return `Прийде як ${there}`;
}

/** «Там: «Латте · M»» on a search result, or that the receiver has no such goods yet. */
export function thereText(target: TransferTarget | null, to: string): string {
  return target ? `у «${to}»: «${goodsName(target)}»` : `у «${to}» такого ще немає`;
}

function plural(n: number, one: string, few: string, many: string): string {
  const d = n % 10;
  const h = n % 100;
  if (d === 1 && h !== 11) return one;
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return few;
  return many;
}

export function linesText(n: number): string {
  return `${n} ${plural(n, 'товар', 'товари', 'товарів')}`;
}

/** «2 підуть, 1 чекає вибору, 1 не можна перемістити». */
export function countsText(counts: Record<TransferLineStatus, number>): string {
  const parts: string[] = [];
  if (counts.ok) parts.push(`${counts.ok} ${plural(counts.ok, 'піде', 'підуть', 'підуть')}`);
  if (counts.choose) parts.push(`${counts.choose} ${plural(counts.choose, 'чекає', 'чекають', 'чекають')} вибору`);
  if (counts.refuse) parts.push(`${counts.refuse} не можна перемістити`);
  return parts.join(', ') || 'Нічого не переміщується';
}

/** «на 1 240,00 ₴ за закупівельною ціною», with what is not priced. */
export function costText(costCents: number, unpriced: number, lines: number): string {
  if (lines > 0 && unpriced === lines) return 'Закупівельна ціна невідома';
  const sum = `${formatUah(costCents)} за закупівельною ціною`;
  return unpriced > 0 ? `${sum}; без ціни — ${linesText(unpriced)}` : sum;
}

/** May it go as it stands? Every line has somewhere to go. */
export function canApply(counts: Record<TransferLineStatus, number>): boolean {
  return counts.ok > 0 && counts.choose === 0 && counts.refuse === 0;
}

/** «У «Кухня»» / «З «Парк»» — seen from this store. */
export function directionText(t: Pick<TransferSummary, 'direction' | 'from' | 'to'>): string {
  return t.direction === 'out' ? `У «${t.to.name}»` : `З «${t.from.name}»`;
}

/** The question before «Скасувати»: what happens, in both stores. */
export function reverseQuestion(t: TransferSummary): string {
  const number = t.document.doc_number ?? 'переміщення';
  return (
    `Скасувати ${number}? Товар повернеться в «${t.from.name}», ` +
    `в обох магазинах з’являться документи скасування. ` +
    `Якщо в «${t.to.name}» його вже продали чи списали, скасувати не вийде.`
  );
}

/** «Скасовано 10.12.2026, 14:05 — Марія». */
export function reversedText(t: Pick<TransferSummary, 'reversed_at' | 'reversed_person_name' | 'reversal'>): string {
  const when = t.reversed_at ? ` ${new Date(t.reversed_at).toLocaleString('uk-UA')}` : '';
  const who = t.reversed_person_name ? ` — ${t.reversed_person_name}` : '';
  const doc = t.reversal?.doc_number ? ` (${t.reversal.doc_number})` : '';
  return `Скасовано${when}${who}${doc}`;
}
