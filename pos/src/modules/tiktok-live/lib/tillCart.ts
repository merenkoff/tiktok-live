// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The cart made at the till (track ЕФ, ЕФ10, TechDocs/POS_LIVE_DESK.md §21),
// as pure functions: what «Відкласти для покупця» sends, who the buyer is, and
// the words around it.
//
// The price a line carries is what the till SHOWS for it (Е22): its sum after
// the share of the cart discount, the very share the server's
// `allocateCartDiscount` gives a sale — mirrored below line for line (the
// module is a standalone chunk and imports nothing from the backend). The
// server splits that sum over the units itself (`unitPrices`), so the cart on
// the site comes to what the till showed.

import type { TillCartLine, TillCartSummary, TillShortLine } from '../types';

/** What the till's cart line gives us — `CartLine` of the host, structurally. */
export interface TillLine {
  variant_id: number;
  product_name: string;
  variant_label: string;
  quantity: number;
  unit_price_cents: number;
  compare_at_cents?: number | null;
  price_per?: number;
  components?: readonly unknown[];
  modifiers?: readonly unknown[];
}

export interface TillDiscount {
  type: 'percent' | 'fixed';
  value: number;
}

/** The server's cap on one line (`CART_LINE_QUANTITY_MAX`) and on lines at once (`CART_LINES_MAX`). */
export const LINE_QUANTITY_MAX = 100;
export const LINES_MAX = 60;

/**
 * The cart discount shared over the lines, as `allocateCartDiscount` does it
 * for a sale: only lines without a product markdown, in proportion to their
 * sums, the rounding left on the last such line.
 */
export function shareCartDiscount(
  lines: ReadonlyArray<{ total: number; marked_down: boolean }>,
  discount: TillDiscount | null
): number[] {
  const shares = lines.map(() => 0);
  if (!discount) return shares;
  const eligible: number[] = [];
  let sum = 0;
  lines.forEach((line, i) => {
    if (!line.marked_down && line.total > 0) {
      eligible.push(i);
      sum += line.total;
    }
  });
  if (eligible.length === 0 || sum <= 0) return shares;
  const cents =
    discount.type === 'percent'
      ? Math.round((sum * Math.min(100, Math.max(0, discount.value))) / 100)
      : Math.min(Math.max(0, discount.value), sum);
  if (cents <= 0) return shares;
  let given = 0;
  eligible.forEach((i, k) => {
    if (k === eligible.length - 1) shares[i] = cents - given;
    else {
      shares[i] = Math.floor((cents * lines[i]!.total) / sum);
      given += shares[i]!;
    }
  });
  return shares;
}

function caption(line: TillLine): string {
  return line.variant_label ? `${line.product_name} · ${line.variant_label}` : line.product_name;
}

export interface AsidePlan {
  lines: TillCartLine[];
  /** What the till shows for the goods put aside. */
  totalCents: number;
  /** Lines that cannot be put aside, in words — the till sells them as usual. */
  refused: string[];
}

/**
 * The lines «Відкласти» sends, each with the sum the till shows for it. The
 * site orders goods by the piece only, as they are: a weighed line, a bouquet
 * assembled at the counter and a line with questions answered stay on the till
 * (the server would refuse them too, `not_orderable`) — said here before the tap.
 */
export function planAside(lines: readonly TillLine[], discount: TillDiscount | null): AsidePlan {
  const totals = lines.map((l) => ({ total: l.unit_price_cents * l.quantity, marked_down: !!l.compare_at_cents }));
  const shares = shareCartDiscount(totals, discount);
  const out: TillCartLine[] = [];
  const refused: string[] = [];
  let totalCents = 0;
  lines.forEach((line, i) => {
    if ((line.price_per ?? 1) > 1) refused.push(`${caption(line)} — на вагу`);
    else if ((line.components?.length ?? 0) > 0) refused.push(`${caption(line)} — зібрано на касі`);
    else if ((line.modifiers?.length ?? 0) > 0) refused.push(`${caption(line)} — з відповідями на питання`);
    else if (line.quantity > LINE_QUANTITY_MAX) refused.push(`${caption(line)} — більше ${LINE_QUANTITY_MAX} шт в одному рядку`);
    else {
      const total = totals[i]!.total - shares[i]!;
      out.push({ variant_id: line.variant_id, quantity: line.quantity, total_cents: total });
      totalCents += total;
    }
  });
  if (out.length > LINES_MAX) refused.push(`не більше ${LINES_MAX} рядків за раз`);
  return { lines: out, totalCents, refused };
}

/**
 * A phone as the server keeps it («067 123 45 67» → «380671234567»), or null —
 * the server's `normalizeBuyerPhone`, for finding a buyer the till already has.
 */
export function normalizePhone(raw: string): string | null {
  let digits = raw.replace(/\D/g, '');
  if (digits.length === 10 && digits.startsWith('0')) digits = `38${digits}`;
  else if (digits.length === 9) digits = `380${digits}`;
  if (digits.length < 10 || digits.length > 15) return null;
  return digits;
}

/** A nick as the server keeps it: lower case, no «@», no spaces; null when empty. */
export function foldHandle(raw: string): string | null {
  const t = raw.normalize('NFC').toLowerCase().replace(/\s+/g, '').replace(/^@+/, '');
  return t === '' ? null : t;
}

const HANDLE_RE = /^[a-z0-9._]{2,40}$/;

export interface BuyerForm {
  phone: string;
  handle: string;
  name: string;
}

/** Why the form cannot be sent yet, in words; null when it can (Е18: a phone OR a nick). */
export function buyerFormError(form: BuyerForm): string | null {
  const phone = form.phone.trim();
  const handle = foldHandle(form.handle);
  if (!phone && !handle) return 'Вкажіть телефон або нік у TikTok.';
  if (phone && !normalizePhone(phone)) return 'Телефон — у форматі 067 123 45 67.';
  if (handle && !HANDLE_RE.test(handle)) return 'Нік у TikTok — латинські літери, цифри, крапка й підкреслення.';
  return null;
}

/** Е18: without a phone the shop can hardly reach the buyer again — said before the tap. */
export function noPhoneWarning(form: BuyerForm): string | null {
  if (form.phone.trim() || !foldHandle(form.handle)) return null;
  return 'Без телефону покупцю складно написати ще раз. На сторінці кошика ми запропонуємо йому підписатися на Viber, Telegram чи Instagram магазину.';
}

/**
 * A cart the shop already keeps for this phone or nick (Е17: the goods are
 * ADDED to it). The nick a buyer typed about themselves (`claimed_handle`)
 * finds nobody — the server does not trust it either.
 */
export function knownCart(carts: readonly TillCartSummary[], form: BuyerForm): TillCartSummary | null {
  const phone = form.phone.trim() ? normalizePhone(form.phone) : null;
  const handle = foldHandle(form.handle);
  if (!phone && !handle) return null;
  return (
    carts.find(
      (c) =>
        (phone != null && c.buyer.phone === phone) ||
        (handle != null && c.buyer.handle != null && c.buyer.handle.toLowerCase() === handle)
    ) ?? null
  );
}

/** «річ», «речі», «речей». */
export function thingsWord(n: number): string {
  const tens = n % 100;
  const ones = n % 10;
  if (tens >= 11 && tens <= 14) return 'речей';
  if (ones === 1) return 'річ';
  if (ones >= 2 && ones <= 4) return 'речі';
  return 'речей';
}

/** How many pieces a cart holds. */
export function cartPieces(cart: Pick<TillCartSummary, 'claims'>): number {
  return cart.claims.filter((c) => c.status === 'held').reduce((n, c) => n + c.quantity, 0);
}

/** «сьогодні до 18:00», «до пт, 18:00». */
export function untilText(iso: string, now: number = Date.now()): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
  if (at.toDateString() === new Date(now).toDateString()) return `сьогодні до ${time}`;
  const day = at.toLocaleDateString('uk-UA', { weekday: 'short', day: 'numeric', month: 'numeric' });
  return `до ${day}, ${time}`;
}

/** Е23: «Сукня · 98: відкладено 1 з 2, у черзі 1» — what got less than it asked. */
export function shortText(line: TillShortLine): string {
  const what = line.label ? `${line.name} · ${line.label}` : line.name;
  const parts: string[] = [];
  if (line.held > 0) parts.push(`відкладено ${line.held} з ${line.wanted}`);
  else parts.push('немає на полиці');
  if (line.queued > 0) parts.push(`у черзі ${line.queued}`);
  return `${what}: ${parts.join(', ')}`;
}

/** What is left of a short line to queue (Е23 — «У чергу» only on the shop's word). */
export function queueLine(line: TillShortLine): TillCartLine | null {
  const left = line.wanted - line.held - line.queued;
  return left > 0 ? { variant_id: line.variant_id, quantity: left, queue: true } : null;
}

/** Viber's «forward» address with the message in it — a phone or a computer with Viber opens it. */
export function viberHref(text: string): string {
  return `viber://forward?text=${encodeURIComponent(text)}`;
}

/** Telegram's share page with the link and the message. */
export function telegramHref(url: string, text: string): string {
  const rest = text.replace(url, '').trim();
  return `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(rest)}`;
}

/**
 * A price typed in hryvnias («450», «450,50», «1 200») as kopecks; null for an
 * empty box (the card's price); undefined when it is not a price.
 */
export function parseUah(raw: string): number | null | undefined {
  const t = raw.replace(/\s|₴|грн/g, '').replace(',', '.');
  if (t === '') return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return undefined;
  const cents = Math.round(Number(t) * 100);
  return Number.isSafeInteger(cents) ? cents : undefined;
}

/** Kopecks as the box shows them: «450», «450,50». */
export function uahText(cents: number): string {
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2).replace('.', ',');
}

/**
 * Е20: which of two buyers who are the same person the other joins. A buyer
 * the broadcast knows (TikTok's own id) stays — its nick is what comments
 * arrive under; between two alike, the older one.
 */
export function mergeDirection(
  here: { id: number; source: string },
  other: { id: number; source: string }
): { from: number; into: number } {
  const hereTiktok = here.source === 'tiktok';
  const otherTiktok = other.source === 'tiktok';
  if (hereTiktok !== otherTiktok) return hereTiktok ? { from: other.id, into: here.id } : { from: here.id, into: other.id };
  return here.id < other.id ? { from: other.id, into: here.id } : { from: here.id, into: other.id };
}

/** «з каси» / «з ефіру» — where a cart came from, by its buyer. */
export function sourceWords(source: string): string {
  return source === 'till' ? 'з каси' : 'з ефіру';
}
