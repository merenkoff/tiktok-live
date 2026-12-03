// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// What «Розбір ефіру» says (track ЕФ, ЕФ4, TechDocs/POS_LIVE_DESK.md §6.3), as
// pure functions. After «Стоп» the host turns from the camera to her buyers:
// who took what and for how much, the message she sends each of them, what
// still waits for her (no size, not from the catalogue) and who queues for
// what. The buyer's own link and payment come with ЕФ5 — until then the
// message asks for the delivery details in words.

import { buyerName, claimSubject, claimTone, money, sortClaims } from './deskWords';
import type { LiveBroadcast, LiveClaim } from '../types';

/** One buyer of a broadcast, with their claims by what the desk does with them. */
export interface BuyerGroup {
  /** The buyer's id, or the claim's when the server named nobody. */
  key: string;
  name: string;
  /** Holds and orders — the goods set aside for them. */
  held: LiveClaim[];
  queue: LiveClaim[];
  /** Rows waiting for the desk: no size, not from the catalogue. */
  action: LiveClaim[];
  /** Cancelled or lapsed — history. */
  closed: LiveClaim[];
  /** What the holds and orders are worth. */
  heldCents: number;
  /** When the earliest live hold lapses; null while the broadcast runs or nothing is held. */
  holdUntil: string | null;
  /** When they first wrote — the order the review lists buyers in. */
  firstAt: string;
}

function keyOf(claim: LiveClaim): string {
  return claim.buyer ? `b${claim.buyer.id}` : `c${claim.id}`;
}

function oldest(a: LiveClaim, b: LiveClaim): number {
  const t = Date.parse(a.created_at) - Date.parse(b.created_at);
  return t !== 0 ? t : a.id - b.id;
}

/** The claim's worth at the price it was held at. */
export function claimCents(claim: LiveClaim): number {
  return (claim.variant?.price_cents ?? 0) * claim.quantity;
}

/**
 * The broadcast's buyers in the order they first wrote, each with their claims
 * oldest first — the order the host remembers them in from the chat.
 */
export function groupByBuyer(claims: readonly LiveClaim[]): BuyerGroup[] {
  const groups = new Map<string, BuyerGroup>();
  for (const claim of [...claims].sort(oldest)) {
    const key = keyOf(claim);
    let g = groups.get(key);
    if (!g) {
      g = {
        key,
        name: buyerName(claim),
        held: [],
        queue: [],
        action: [],
        closed: [],
        heldCents: 0,
        holdUntil: null,
        firstAt: claim.created_at,
      };
      groups.set(key, g);
    }
    const tone = claimTone(claim);
    if (tone === 'held') {
      g.held.push(claim);
      g.heldCents += claimCents(claim);
      if (claim.status === 'held' && claim.expires_at && (!g.holdUntil || claim.expires_at < g.holdUntil)) {
        g.holdUntil = claim.expires_at;
      }
    } else if (tone === 'queue') g.queue.push(claim);
    else if (tone === 'action') g.action.push(claim);
    else g.closed.push(claim);
  }
  return [...groups.values()];
}

/** Buyers who still have something to answer for — the review leaves the rest folded. */
export function isOpenGroup(g: BuyerGroup): boolean {
  return g.held.length + g.queue.length + g.action.length > 0;
}

/** «Сукня A12 · 98 ×2» — the goods in the buyer's words, not the code alone. */
export function itemText(claim: LiveClaim): string {
  const parts: string[] = [];
  if (claim.product) parts.push(claim.product.name);
  else if (claim.code) parts.push(claim.code);
  if (claim.variant?.label) parts.push(claim.variant.label);
  const head = parts.join(' · ') || claimSubject(claim) || 'товар';
  return claim.quantity > 1 ? `${head} ×${claim.quantity}` : head;
}

/** «21:15», or «3 грудня, 09:30» when the time falls on another day than `now`. */
export function whenText(iso: string, now: number = Date.now()): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
  if (at.toDateString() === new Date(now).toDateString()) return time;
  return `${at.toLocaleDateString('uk-UA', { day: 'numeric', month: 'long' })}, ${time}`;
}

/**
 * The message the host sends one buyer from the review — into Viber, Telegram
 * or Instagram, by hand, because she knows whom she writes to (§7, path (в)).
 * Null when there is nothing to tell them.
 */
export function buyerMessage(g: BuyerGroup, now: number = Date.now()): string | null {
  if (g.held.length === 0 && g.queue.length === 0) return null;
  const lines: string[] = [];
  const hello = g.name.startsWith('@') ? `Вітаємо, ${g.name}!` : 'Вітаємо!';
  if (g.held.length > 0) {
    lines.push(`${hello} З ефіру за вами:`);
    for (const c of g.held) {
      const cents = claimCents(c);
      lines.push(`• ${itemText(c)}${cents > 0 ? ` — ${money(cents)}` : ''}`);
    }
    if (g.held.length > 1 && g.heldCents > 0) lines.push(`Разом: ${money(g.heldCents)}.`);
    if (g.holdUntil) lines.push(`Тримаємо до ${whenText(g.holdUntil, now)}.`);
  } else {
    lines.push(hello);
  }
  if (g.queue.length > 0) {
    lines.push(
      g.queue.length === 1
        ? `У черзі: ${itemText(g.queue[0]!)}${g.queue[0]!.waitlist_position ? ` (ви ${g.queue[0]!.waitlist_position}-і)` : ''} — напишемо, щойно звільниться.`
        : `У черзі: ${g.queue.map((c) => itemText(c)).join('; ')} — напишемо, щойно звільниться.`
    );
  }
  if (g.held.length > 0) {
    lines.push('Напишіть, будь ласка, ім’я, телефон і місто з відділенням Нової Пошти — і ми все надішлемо.');
  }
  return lines.join('\n');
}

/** One size somebody queues for, with the queue in its order. */
export interface WaitGroup {
  key: string;
  title: string;
  entries: LiveClaim[];
}

/** The waiting list of a broadcast, by size, first in line first. */
export function waitlistGroups(claims: readonly LiveClaim[]): WaitGroup[] {
  const groups = new Map<string, WaitGroup>();
  for (const claim of claims) {
    if (claim.status !== 'waitlist') continue;
    const key = claim.variant ? `v${claim.variant.id}` : `c${claim.id}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, title: itemText({ ...claim, quantity: 1 }), entries: [] };
      groups.set(key, g);
    }
    g.entries.push(claim);
  }
  for (const g of groups.values()) {
    g.entries.sort((a, b) => (a.waitlist_position ?? 1e9) - (b.waitlist_position ?? 1e9) || oldest(a, b));
  }
  return [...groups.values()].sort((a, b) => oldest(a.entries[0]!, b.entries[0]!));
}

/** The rows the host still has to answer, oldest first — she reads them in chat order. */
export function actionClaims(claims: readonly LiveClaim[]): LiveClaim[] {
  return sortClaims(claims)
    .filter((c) => claimTone(c) === 'action')
    .reverse();
}

/** «2 грудня, 19:05–20:40», «2 грудня, з 19:05 — триває». */
export function broadcastTitle(b: Pick<LiveBroadcast, 'started_at' | 'ended_at'>): string {
  const start = new Date(b.started_at);
  const day = start.toLocaleDateString('uk-UA', { day: 'numeric', month: 'long' });
  const t = (d: Date) => d.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
  if (!b.ended_at) return `${day}, з ${t(start)} — триває`;
  return `${day}, ${t(start)}–${t(new Date(b.ended_at))}`;
}

/** «12 покупців», «1 покупець», «3 покупці». */
export function buyersWord(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} покупець`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} покупці`;
  return `${n} покупців`;
}
