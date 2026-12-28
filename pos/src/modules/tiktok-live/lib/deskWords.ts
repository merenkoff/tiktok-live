// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com


// What the broadcast desk says, as pure functions (track ЕФ, ЕФ3,
// TechDocs/POS_LIVE_DESK.md §4, §6.1). The desk is read at a glance by a host
// who is talking to a camera, so every claim gets one tone and a few words, and
// the frame gets one sentence she can say out loud.

import type { LiveClaim, LiveFrame, LiveFrameVariant } from '../types';

/**
 * The colours of a claim row: `soft` is a «лише після оплати» buyer's claim
 * (ЕФ8) — seen, but holding nothing, so it never looks like a hold (ЕФ9, Е13).
 */
export type ClaimTone = 'held' | 'soft' | 'queue' | 'action' | 'closed';

/** Statuses the desk still acts on — a size to pick or a product to name. */
export function needsAction(claim: LiveClaim): boolean {
  return claim.status === 'needs_size' || claim.status === 'unmatched';
}

export function claimTone(claim: LiveClaim): ClaimTone {
  switch (claim.status) {
    case 'held':
      return claim.soft ? 'soft' : 'held';
    case 'ordered':
      return 'held';
    case 'waitlist':
      return 'queue';
    case 'needs_size':
    case 'unmatched':
      return 'action';
    default:
      return 'closed';
  }
}

/** «@olena_k», else the display name, else «покупець». */
export function buyerName(claim: Pick<LiveClaim, 'buyer'>): string {
  const b = claim.buyer;
  if (b?.handle) return `@${b.handle.replace(/^@/, '')}`;
  if (b?.nickname) return b.nickname;
  // ЕФ10: a buyer the till made by phone — the name the shop gave them.
  if (b?.display_name) return b.display_name;
  return 'покупець';
}

/** The status in a few words, as the row says it. */
export function claimStatusText(claim: LiveClaim): string {
  switch (claim.status) {
    case 'held':
      // ЕФ8: «лише після оплати» — seen, but nothing is held for this buyer.
      if (claim.soft) return 'без броні — хто перший оформить';
      return claim.quantity < claim.requested ? `взято ${claim.quantity} з ${claim.requested}` : 'взято';
    case 'ordered':
      return 'замовлено';
    case 'waitlist':
      return claim.waitlist_position ? `у черзі #${claim.waitlist_position}` : 'у черзі';
    case 'needs_size':
      return claim.reason === 'no_such_size'
        ? `немає розміру${claim.size_text ? ` ${claim.size_text}` : ''}`
        : 'який розмір?';
    case 'unmatched':
      return 'не з каталогу';
    case 'expired':
      return 'бронь згоріла';
    case 'cancelled':
      if (claim.reason === 'waitlist_full') return 'черга повна';
      if (claim.reason === 'blocked') return 'покупець заблокований';
      if (claim.reason === 'buyer_removed') return 'покупець прибрав із кошика';
      return 'скасовано';
    default:
      return claim.status;
  }
}

/**
 * The server's remark on a claim in words; null for none. An unknown one is
 * shown as it came rather than hidden.
 */
export function noteText(claim: Pick<LiveClaim, 'note' | 'size_text'>): string | null {
  switch (claim.note) {
    case null:
    case undefined:
    case '':
      return null;
    case 'size_ignored':
      return claim.size_text ? `у коментарі розмір ${claim.size_text} — взято за кодом` : 'розмір у коментарі інший — взято за кодом';
    // ЕФ9, Е7: what «x2» did not get while only part was free.
    case 'remainder':
      return 'решта заявки — чекає в черзі';
    default:
      return claim.note;
  }
}

/** What the row names: «A12 · 98» for a known variant, else the code or the comment. */
export function claimSubject(claim: LiveClaim): string {
  const parts: string[] = [];
  if (claim.code) parts.push(claim.code);
  if (claim.variant) parts.push(claim.variant.label);
  else if (claim.product) parts.push(claim.product.name);
  if (claim.quantity > 1 || claim.requested > 1) parts.push(`×${Math.max(claim.quantity, claim.requested)}`);
  return parts.join(' · ');
}

/** Newest first, by the order the server reads them in (`created_at`, then id). */
function newer(a: LiveClaim, b: LiveClaim): number {
  const t = Date.parse(b.created_at) - Date.parse(a.created_at);
  return t !== 0 ? t : b.id - a.id;
}

/** The list in the desk's order, whatever order it came in. */
export function sortClaims(list: readonly LiveClaim[]): LiveClaim[] {
  return [...list].sort(newer);
}

/** A claim that changed (a WebSocket frame, an answer) put in its place in the list. */
export function mergeClaim(list: readonly LiveClaim[], claim: LiveClaim): LiveClaim[] {
  const next = list.filter((c) => c.id !== claim.id);
  next.push(claim);
  return next.sort(newer);
}

export type ClaimFilter = 'all' | 'action' | 'held' | 'queue';

export function filterClaims(list: readonly LiveClaim[], filter: ClaimFilter): LiveClaim[] {
  if (filter === 'all') return [...list];
  // A «лише після оплати» claim sits with the holds: it is what the buyer took.
  return list.filter((c) => {
    const tone = claimTone(c);
    return tone === filter || (filter === 'held' && tone === 'soft');
  });
}

/** How many claims the phone draws large (ЕФ3-Б, §6.1). */
export const PHONE_LATEST = 3;

/**
 * The phone's «Останні заявки» (ЕФ3-Б): the newest OPEN claims — a cancelled
 * or lapsed one is history, not something to answer — and how many rows that
 * wait for the desk did not fit, so an older «який розмір?» never sinks out of
 * sight while new claims keep coming.
 */
export function latestClaims(
  list: readonly LiveClaim[],
  n = PHONE_LATEST
): { shown: LiveClaim[]; moreAction: number } {
  const open = sortClaims(list).filter((c) => claimTone(c) !== 'closed');
  const shown = open.slice(0, n);
  const moreAction = open.slice(n).filter((c) => claimTone(c) === 'action').length;
  return { shown, moreAction };
}

export interface DeskTotals {
  /** Claims that hold goods now. */
  held: number;
  /** What those holds are worth. */
  heldCents: number;
  /** Rows waiting for the desk. */
  action: number;
  /** Claims in a queue. */
  queue: number;
}

export function deskTotals(list: readonly LiveClaim[]): DeskTotals {
  const totals: DeskTotals = { held: 0, heldCents: 0, action: 0, queue: 0 };
  for (const c of list) {
    const tone = claimTone(c);
    if (tone === 'held' && c.status === 'held') {
      totals.held += 1;
      totals.heldCents += (c.variant?.price_cents ?? 0) * c.quantity;
    } else if (tone === 'action') totals.action += 1;
    else if (tone === 'queue') totals.queue += 1;
  }
  return totals;
}

/** «690 ₴», «690,50 ₴». */
export function money(cents: number): string {
  const whole = cents % 100 === 0;
  return `${new Intl.NumberFormat('uk-UA', {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(cents / 100)} ₴`;
}

/** «00:42», «1:05:09» — how long the broadcast has run. */
export function elapsed(startedAt: string, now: number): string {
  const s = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

/** «98 і 104», «92, 98 і 104». */
export function joinWords(words: readonly string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} і ${words[words.length - 1]}`;
}

export interface FrameRow {
  /** The colour this row is, or null when the frame has one colour (or none). */
  colour: string | null;
  variants: LiveFrameVariant[];
}

function colourOf(v: LiveFrameVariant): string | null {
  const c = v.attributes.color;
  return typeof c === 'string' && c.trim() !== '' ? c : null;
}

/**
 * The frame's grid: one row per colour when the frame shows several (a code
 * on the whole model), else one row. Order is the server's (sizes in ladder
 * order), colours by first appearance.
 */
export function frameRows(frame: Pick<LiveFrame, 'variants'>): FrameRow[] {
  const colours: Array<string | null> = [];
  for (const v of frame.variants) {
    const c = colourOf(v);
    if (!colours.includes(c)) colours.push(c);
  }
  if (colours.length <= 1) return [{ colour: null, variants: [...frame.variants] }];
  return colours.map((colour) => ({ colour, variants: frame.variants.filter((v) => colourOf(v) === colour) }));
}

/** What a size cell says: the size alone in a grid of one colour or a row of its colour, else the caption. */
export function cellLabel(v: LiveFrameVariant): string {
  const size = v.attributes.size;
  return typeof size === 'string' && size.trim() !== '' ? size : v.label || '—';
}

/**
 * The one sentence for the host to say about the frame — what is still there
 * and what to queue for. Null when there is nothing to say (no variants).
 */
export function frameHint(frame: Pick<LiveFrame, 'variants'>): string | null {
  const vs = frame.variants;
  if (vs.length === 0) return null;
  if (vs.length === 1) {
    return vs[0]!.free > 0 ? `Ще є: ${vs[0]!.free} шт.` : 'Закінчилось — пишіть у чергу.';
  }
  const rows = frameRows(frame);
  const label = (v: LiveFrameVariant) => (rows.length > 1 ? v.label : cellLabel(v));
  const left = vs.filter((v) => v.free > 0).map(label);
  const gone = vs.filter((v) => v.free === 0).map(label);
  if (left.length === 0) return 'Усе розібрали — пишіть у чергу.';
  const say = `Ще є: ${joinWords(left)}.`;
  if (gone.length === 0) return say;
  return `${say} ${joinWords(gone)} — ${gone.length === 1 ? 'закінчився' : 'закінчились'}, пишіть у чергу.`;
}

/** «690 ₴» or «590 ₴ – 690 ₴», with the old price when the cheapest is marked down. */
export function framePrice(frame: Pick<LiveFrame, 'variants'>): { now: string; was: string | null } | null {
  const prices = frame.variants.map((v) => v.price_cents);
  if (prices.length === 0) return null;
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  const was = frame.variants.find((v) => v.price_cents === lo)?.compare_at_cents ?? null;
  return { now: lo === hi ? money(lo) : `${money(lo)} – ${money(hi)}`, was: was && was > lo ? money(was) : null };
}

/** The sizes a claim may be given from a frame: those of its product only. */
export function choicesFor(frame: LiveFrame | null, claim: Pick<LiveClaim, 'product'>): LiveFrameVariant[] {
  if (!frame) return [];
  if (claim.product && claim.product.id !== frame.product.id) return [];
  return frame.variants;
}

/** The chat line's text without the server's «🎬 Comment from X:» prefix. */
export function commentText(message: string, data?: Record<string, unknown>): string {
  if (data && typeof data.comment === 'string') return data.comment;
  const m = /^🎬 Comment from [^:]*:\s?(.*)$/s.exec(message);
  return m ? m[1]! : message;
}

/** ЕФ8: the buyer's marks in words, for a pill beside the name; empty when there are none. */
export function buyerMarkWords(buyer: LiveClaim['buyer']): string[] {
  if (!buyer) return [];
  const words: string[] = [];
  if (buyer.blocked) words.push('заблоковано');
  if (buyer.first_paid) words.push(buyer.first_paid_auto ? 'лише після оплати (бронь згоряла)' : 'лише після оплати');
  return words;
}
