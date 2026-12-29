// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// What «Розбір ефіру» says (track ЕФ, ЕФ4, TechDocs/POS_LIVE_DESK.md §6.3), as
// pure functions. After «Стоп» the host turns from the camera to her buyers:
// who took what and for how much, the message she sends each of them, what
// still waits for her (no size, not from the catalogue) and who queues for
// what. Since ЕФ5 (path (в)) the message carries the buyer's own link to
// their cart on the storefront — delivery and payment there; a store without
// a storefront still asks for the delivery details in words.

import { buyerName, claimSubject, claimTone, money, sortClaims } from './deskWords';
import { thingsWord } from './tillCart';
import type { LiveBroadcast, LiveCardOffer, LiveClaim, LiveDeskBuyer, LiveDeskOrder } from '../types';

/** One buyer of a broadcast, with their claims by what the desk does with them. */
export interface BuyerGroup {
  /** The buyer's id, or the claim's when the server named nobody. */
  key: string;
  /** The server's buyer, for their link (ЕФ5); null when the claim names nobody. */
  buyerId: number | null;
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

/**
 * The claim's worth: at the price agreed with the buyer (ЕФ10, Е22 — «Ціна для
 * покупця»), else at the card's — what the cart page and the order charge.
 */
export function claimCents(claim: LiveClaim): number {
  return (claim.price_cents ?? claim.variant?.price_cents ?? 0) * claim.quantity;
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
        buyerId: claim.buyer?.id ?? null,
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
    // A soft claim (ЕФ8) is in the buyer's cart while the goods are free.
    if (tone === 'held' || tone === 'soft') {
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

/**
 * «Сукня A12 · 98 ×2» — the goods in words, not the code alone. The desk reads
 * the till's name; `forBuyer` the website's own where there is one (migration
 * 153), so a message the buyer gets names the goods as the cart page it links
 * to does.
 */
export function itemText(claim: LiveClaim, options: { forBuyer?: boolean } = {}): string {
  const parts: string[] = [];
  if (claim.product) parts.push((options.forBuyer && claim.product.site_name) || claim.product.name);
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

/** The goods that still hold for the buyer — not those already ordered. */
export function holdingClaims(g: BuyerGroup): LiveClaim[] {
  return g.held.filter((c) => c.status === 'held');
}

export interface MessageOptions {
  /** The buyer's own link to their cart on the storefront (ЕФ5). */
  link?: string | null;
  /** A second message to someone who has not ordered yet. */
  reminder?: boolean;
  /** ЕФ10: the goods were put aside at the till, not taken from a broadcast. */
  till?: boolean;
  /**
   * ЕФ10-Г: the cart offers card payment — the message says it, and names the
   * state child payment cards only where the owner switched them on.
   */
  card?: LiveCardOffer | null;
  /**
   * The messenger puts the link itself, apart from the text (Telegram's share
   * page): the last line then points at it instead of ending on a bare colon.
   */
  linkApart?: boolean;
}

/**
 * ЕФ10-Г: the line about paying by card, said only beside the link (the card
 * is paid on the cart's page). ОП §6.3: no sums, no buyer's bank, no
 * «гарантовано пройде».
 */
export function cardLine(card: LiveCardOffer | null | undefined): string | null {
  if (!card) return null;
  return card.child_cards
    ? 'Оплатити можна карткою на сайті — зокрема Дія.Карткою «Турбота про дитину» та іншими картками дитячих виплат.'
    : 'Оплатити можна карткою на сайті.';
}

/** How a site order a cart became stands, as the desk says it (ЕФ10-Г: the card too). */
export function orderText(o: LiveDeskOrder): { tone: 'paid' | 'wait' | 'bad' | 'plain'; text: string } {
  if (o.card != null) {
    if (o.card === 'paid') return { tone: 'paid', text: `${o.number} · оплачено карткою` };
    if (o.card === 'reversed') return { tone: 'plain', text: `${o.number} · гроші повернуто на картку` };
    // Sold another way (cash at the counter): the sale is what happened, not the card.
    if (o.sold || o.status === 'done') {
      return o.paid === true ? { tone: 'paid', text: `${o.number} · оплачено` } : { tone: 'plain', text: `${o.number} · ${o.status_text}` };
    }
    if (o.status === 'expired' || o.status === 'cancelled') {
      return { tone: 'bad', text: `${o.number} · карткою не оплачено — замовлення ${o.status_text}` };
    }
    if (o.card === 'failed' || o.card === 'expired') {
      return { tone: 'bad', text: `${o.number} · оплата карткою не пройшла — покупець може спробувати ще раз` };
    }
    if (o.card === 'pending') return { tone: 'wait', text: `${o.number} · банк перевіряє оплату` };
    return { tone: 'wait', text: `${o.number} · чекає оплати карткою` };
  }
  if (o.paid === true) return { tone: 'paid', text: `${o.number} · оплачено` };
  return { tone: 'plain', text: `${o.number} · ${o.status_text}` };
}

/** A message the buyer reads calls the goods by the website's name. */
const BUYER = { forBuyer: true } as const;

/**
 * The message the host sends one buyer from the review — into Viber, Telegram
 * or Instagram, by hand, because she knows whom she writes to (§7, path (в)).
 * With the buyer's link it sends them to their cart for delivery and payment;
 * without one it asks for the details in words. Goods already ordered are not
 * listed again. The goods go by the website's name where the store has one
 * (migration 153), as the cart page says them. Null when there is nothing to
 * tell them.
 */
export function buyerMessage(g: BuyerGroup, now: number = Date.now(), options: MessageOptions = {}): string | null {
  const holding = holdingClaims(g);
  if (holding.length === 0 && g.queue.length === 0) return null;
  const lines: string[] = [];
  const named = g.name.startsWith('@');
  const hello = named ? `Вітаємо, ${g.name}!` : 'Вітаємо!';
  const from = options.till ? 'відклали для вас' : 'з ефіру за вами';
  if (holding.length > 0) {
    lines.push(
      options.reminder
        ? `${named ? `Нагадуємо, ${g.name}:` : 'Нагадуємо:'} ${options.till ? 'для вас досі відкладено' : 'з ефіру за вами досі чекають'}:`
        : `${hello} ${from[0]!.toUpperCase()}${from.slice(1)}:`
    );
    let sum = 0;
    for (const c of holding) {
      const cents = claimCents(c);
      sum += cents;
      lines.push(`• ${itemText(c, BUYER)}${cents > 0 ? ` — ${money(cents)}` : ''}`);
    }
    if (holding.length > 1 && sum > 0) lines.push(`Разом: ${money(sum)}.`);
    if (g.holdUntil) lines.push(`Тримаємо до ${whenText(g.holdUntil, now)}.`);
  } else {
    lines.push(hello);
  }
  if (g.queue.length > 0) {
    lines.push(
      g.queue.length === 1
        ? `У черзі: ${itemText(g.queue[0]!, BUYER)}${g.queue[0]!.waitlist_position ? ` (ви ${g.queue[0]!.waitlist_position}-і)` : ''} — напишемо, щойно звільниться.`
        : `У черзі: ${g.queue.map((c) => itemText(c, BUYER)).join('; ')} — напишемо, щойно звільниться.`
    );
  }
  if (holding.length > 0) {
    if (options.link) {
      const card = cardLine(options.card);
      if (card) lines.push(card);
    }
    lines.push(
      options.link
        ? options.linkApart
          ? 'Оформіть доставку й оплату за цим посиланням.'
          : `Оформіть доставку й оплату за вашим посиланням: ${options.link}`
        : 'Напишіть, будь ласка, ім’я, телефон і місто з відділенням Нової Пошти — і ми все надішлемо.'
    );
  }
  return lines.join('\n');
}

/**
 * How much of `viber://forward?text=` Viber takes: «in case the text is longer
 * than 200 characters, it will be trimmed and only the first 200 will be
 * inserted» (developers.viber.com, Share Button). A Cyrillic letter, a line
 * break and «₴» are one character each — a real message was cut at exactly 200.
 */
export const VIBER_TEXT_MAX = 200;

/**
 * The buyer's message for Viber's button: the whole `buyerMessage` when it fits
 * `VIBER_TEXT_MAX`, else a shorter one that gives up words until it does —
 * never the link, which stood last and was the first thing Viber cut. The goods
 * by name go first (the cart page lists them), then the card, then the buyer's
 * name. Null when there is nothing to say, or the link alone is over the limit.
 */
export function viberMessage(g: BuyerGroup, now: number = Date.now(), options: MessageOptions = {}): string | null {
  const full = buyerMessage(g, now, options);
  if (full === null || full.length <= VIBER_TEXT_MAX) return full;
  const holding = holdingClaims(g);
  const word = options.reminder && holding.length > 0 ? 'Нагадуємо' : 'Вітаємо';
  const hello = g.name.startsWith('@') ? `${word}, ${g.name}!` : `${word}!`;
  const pieces = (list: readonly LiveClaim[]) => {
    const n = list.reduce((sum, c) => sum + c.quantity, 0);
    return `${n} ${thingsWord(n)}`;
  };
  const fit = (variants: ReadonlyArray<ReadonlyArray<string | null>>) =>
    variants.map((lines) => lines.filter((l) => l !== null).join('\n')).find((t) => t.length <= VIBER_TEXT_MAX) ?? null;

  if (holding.length === 0) {
    const queued = `У черзі: ${pieces(g.queue)} — напишемо, щойно звільниться.`;
    return fit([[hello, queued], [queued]]);
  }

  const from = options.till ? 'Відклали для вас' : 'З ефіру за вами';
  const sum = holding.reduce((cents, c) => cents + claimCents(c), 0);
  const goods = holding.map((c) => `• ${itemText(c, BUYER)}${claimCents(c) > 0 ? ` — ${money(claimCents(c))}` : ''}`);
  const total = holding.length > 1 && sum > 0 ? `Разом: ${money(sum)}.` : null;
  const short = `${from} ${pieces(holding)}${sum > 0 ? ` на ${money(sum)}` : ''}.`;
  const until = g.holdUntil ? `Тримаємо до ${whenText(g.holdUntil, now)}.` : null;
  const queue = g.queue.length > 0 ? `У черзі: ${pieces(g.queue)}.` : null;
  if (!options.link) {
    const ask = 'Напишіть, будь ласка, ім’я, телефон і місто з відділенням Нової Пошти.';
    return fit([
      [`${hello} ${from}:`, ...goods, total, until, queue, ask],
      [`${hello} ${short}`, until, queue, ask],
      [short, until, queue, ask],
      [ask],
    ]);
  }
  const card = options.card ? (options.card.child_cards ? 'Можна карткою дитячих виплат.' : 'Можна карткою.') : null;
  const order = `Доставка й оплата: ${options.link}`;
  return fit([
    [`${hello} ${from}:`, ...goods, total, until, queue, card, order],
    [`${hello} ${short}`, until, queue, card, order],
    [`${hello} ${short}`, until, queue, order],
    [short, until, queue, order],
    [`Ваш кошик: ${options.link}`],
    [options.link],
  ]);
}

/** Where a buyer of the review stands with their link and order (ЕФ5). */
export type LinkTone = 'none' | 'sent' | 'opened' | 'ordered' | 'paid';

export interface LinkState {
  tone: LinkTone;
  text: string;
}

/** The orders a buyer's claims of this broadcast became, as the desk knows them. */
export function ordersOf(g: BuyerGroup, orders: readonly LiveDeskOrder[] | undefined): LiveDeskOrder[] {
  const ids = new Set(g.held.map((c) => c.online_order_id).filter((id): id is number => id != null));
  return (orders ?? []).filter((o) => ids.has(o.id));
}

/**
 * «Оплачено · І-12», «Замовлення І-12 · нове», «Посилання відкрито 18:42»,
 * «Посилання надіслано 18:20», «Посилання ще не надіслано», or — the buyer
 * found it alone (ЕФ6) — «Кошик знайдено кодом у чаті 18:40». An order says more
 * than a link; a link opened after it was last sent says more than «sent».
 */
export function linkState(
  g: BuyerGroup,
  buyer: LiveDeskBuyer | undefined,
  orders: readonly LiveDeskOrder[] | undefined,
  now: number = Date.now()
): LinkState {
  const own = ordersOf(g, orders);
  // «Оплачено» is the buyer's money in, not a receipt rung: cash on delivery
  // is rung before the parcel leaves and paid only when it is collected.
  const unpaid = own.filter((o) => o.paid !== true);
  const pending = holdingClaims(g).length > 0;
  if (own.length > 0 && !pending) {
    if (unpaid.length === 0) {
      const byCard = own.every((o) => o.card === 'paid');
      return { tone: 'paid', text: `Оплачено${byCard ? ' карткою' : ''} · ${own.map((o) => o.number).join(', ')}` };
    }
    return { tone: 'ordered', text: unpaid.map((o) => `Замовлення ${orderText(o).text}`).join('; ') };
  }
  const link = buyer?.link;
  const opened = link?.opened_at && (!link.given_at || link.opened_at >= link.given_at) ? link.opened_at : null;
  const head = own.length > 0 ? `${own.map((o) => `Замовлення ${o.number}`).join(', ')} · ще не все: ` : '';
  // ЕФ6: the buyer found the cart through «Мої резерви» — a code in the chat —
  // with nothing sent (or after the last sending): that is theirs, not a link's.
  const found = buyer?.verified_at && (!link?.given_at || buyer.verified_at >= link.given_at) ? buyer.verified_at : null;
  if (found) return { tone: 'opened', text: `${head}Кошик знайдено кодом у чаті ${whenText(found, now)}` };
  if (opened) return { tone: 'opened', text: `${head}Посилання відкрито ${whenText(opened, now)}` };
  if (link?.given_at) return { tone: 'sent', text: `${head}Посилання надіслано ${whenText(link.given_at, now)}` };
  return { tone: 'none', text: `${head}Посилання ще не надіслано` };
}

/** One size somebody queues for, with the queue in its order. */
export interface WaitGroup {
  key: string;
  title: string;
  entries: LiveClaim[];
  /** The size's variant, or null for a queue on something the catalogue does not name. */
  variantId: number | null;
  /** ЕФ9, Е8: how many are free on the shelf now — «Віддати черзі» above 0. */
  freeNow: number;
}

/** The waiting list of a broadcast, by size, first in line first. */
export function waitlistGroups(claims: readonly LiveClaim[]): WaitGroup[] {
  const groups = new Map<string, WaitGroup>();
  for (const claim of claims) {
    if (claim.status !== 'waitlist') continue;
    const key = claim.variant ? `v${claim.variant.id}` : `c${claim.id}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, title: itemText({ ...claim, quantity: 1 }), entries: [], variantId: claim.variant?.id ?? null, freeNow: 0 };
      groups.set(key, g);
    }
    g.entries.push(claim);
    g.freeNow = Math.max(g.freeNow, claim.free_now ?? 0);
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
