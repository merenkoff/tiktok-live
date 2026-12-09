// The guest's mark on the storefront (the API's migration
// `pos_shop_guest_mark`, `src/pos/people-share/shop-guest.ts` there).
//
// A store whose super admin switched «Гості → база людей транспорту» on says so
// in its description (`guest_mark`). A visitor of such a store, on the shared
// address, gets a mark of their own — the `ls_guest` cookie on THIS host, not
// the QR menu's (that one lives on the-live.shop) — and once in
// `HOP_REPEAT_DAYS` days, per store, passes quietly through the transport
// site's `malin.kiev.ua/hop.html`: its Meta pixel sees the browser, and it
// sends the browser straight back with its own browser id in `_w`, which the
// API keeps beside the mark. After that every page the visitor browses is one
// row for the people base, and an order carries the mark.
//
// This file is the pure half: reading and writing the two cookies, telling a
// person's page from a crawler's, and building the addresses of the trip. It
// holds no secret and calls nothing — the API signs the trip and keeps the
// pair (the storefront has no settings), and server.ts asks it.
//
//   — only on pages a person BROWSES (home, category, product, search, info),
//     never the cart, the checkout or an order;
//   — never for a messenger's preview, a crawler, a prefetch or a fetch that is
//     not a page: no cookie, no trip, no event;
//   — the trip's cookie is `ls_hop`, set on the way out with the time of the
//     trip and `Path=/<code>/`, so each store has its own trip and its own
//     `StoreOpen` beacon;
//   — the cookie is set only when absent and only on the way out: every other
//     page stays as cacheable as it was.

import { randomBytes } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

export const GUEST_COOKIE = 'ls_guest';
export const HOP_COOKIE = 'ls_hop';
/** 395 days: a browser keeps a cookie at most 400. */
const COOKIE_MAX_AGE = 395 * 24 * 60 * 60;
/** A browser makes the trip again once this many days have passed since its last one, per store. */
export const HOP_REPEAT_DAYS = 30;
const HOP_REPEAT_S = HOP_REPEAT_DAYS * 24 * 60 * 60;

const GUEST_ID_RE = /^g[A-Za-z0-9_-]{20,40}$/;
/** The transport site's browser id as it comes back in `_w`. The API checks it again; here it only has to be harmless to pass on. */
export const WEB_ID_RE = /^[A-Za-z0-9-]{8,64}$/;
/** A label from the link, as the people base keeps it. */
const TAG_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** The pages the API takes an open for. A cart, a checkout and an order are not among them. */
export const GUEST_PAGES = ['home', 'category', 'product', 'search', 'info'] as const;
export type GuestPage = (typeof GUEST_PAGES)[number];

/**
 * A fetch that is not a guest: the preview a messenger makes of a pasted link, a
 * search or AI crawler, a headless browser, a command-line client. The QR menu's
 * own list, word for word (`PREVIEW_AGENT_RE` in the API's menu-opens service —
 * the API's test holds the two equal). Deliberately NOT Viber or any in-app
 * browser: buyers open the store from those.
 */
export const PREVIEW_AGENT_RE =
  /\bbot\b|bot\/|[a-z]bot\b|crawler|spider|preview|facebookexternalhit|facebookcatalog|twitterbot|telegrambot|whatsapp|slackbot|discordbot|linkedinbot|pinterestbot|skypeuripreview|google-pagerenderer|headlesschrome|lighthouse|gtmetrix|pagespeed|\bcurl\/|\bwget\/|python-requests|python-urllib|go-http-client|java\/|libwww|httpclient|node-fetch|undici|axios\//i;

export function isPreviewAgent(userAgent: unknown): boolean {
  return typeof userAgent === 'string' && PREVIEW_AGENT_RE.test(userAgent);
}

// ── cookies ───────────────────────────────────────────────────────────────

function cookieOf(headers: IncomingHttpHeaders, name: string): string | null {
  const header = headers.cookie;
  if (typeof header !== 'string' || !header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq >= 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

/** A fresh guest id: «g» and 24 url-safe characters, the API's own shape. */
export function newGuestId(): string {
  return `g${randomBytes(18).toString('base64url')}`;
}

/** The guest id the request carries, when it is one of ours. */
export function guestIdOf(headers: IncomingHttpHeaders): string | null {
  const value = cookieOf(headers, GUEST_COOKIE);
  return value !== null && GUEST_ID_RE.test(value) ? value : null;
}

/**
 * When this browser last went out through the transport site for this store, in
 * unix seconds — what its `ls_hop` cookie says (the browser sends it only under
 * `/<code>/`). Null for no cookie, for anything that is not a time and for a
 * time that has not come yet: none of them dates a trip.
 */
export function lastHopAt(headers: IncomingHttpHeaders, nowS: number): number | null {
  const value = cookieOf(headers, HOP_COOKIE);
  if (!value || !/^\d{9,11}$/.test(value)) return null;
  const at = Number(value);
  return at <= nowS + 60 ? at : null;
}

/**
 * Whether this browser owes a trip to this store: it has no mark (nothing else
 * works without one), or never made a trip we can date, or the last was over
 * `HOP_REPEAT_DAYS` ago.
 */
export function hopDue(headers: IncomingHttpHeaders, nowS: number): boolean {
  if (guestIdOf(headers) === null) return true;
  const at = lastHopAt(headers, nowS);
  return at === null || nowS - at > HOP_REPEAT_S;
}

function cookieHeader(name: string, value: string, path: string, secure: boolean): string {
  return `${name}=${value}; Path=${path}; Max-Age=${COOKIE_MAX_AGE}; HttpOnly;${secure ? ' Secure;' : ''} SameSite=Lax`;
}

/** The guest's mark, on the whole host: one mark for every store of the shared address. */
export function guestCookieHeader(guestId: string, secure: boolean): string {
  return cookieHeader(GUEST_COOKIE, guestId, '/', secure);
}

/** The trip's time, for this store's pages only — so the next trip is counted from it, store by store. */
export function hopCookieHeader(code: string, nowS: number, secure: boolean): string {
  return cookieHeader(HOP_COOKIE, String(nowS), `/${code}/`, secure);
}

// ── a person's page ───────────────────────────────────────────────────────

/** A prefetch or a prerender: the page is fetched, nobody has opened it. */
function isPrefetch(headers: IncomingHttpHeaders): boolean {
  const purpose = [headers['sec-purpose'], headers.purpose, headers['x-purpose'], headers['x-moz']]
    .filter((v): v is string => typeof v === 'string')
    .join(' ')
    .toLowerCase();
  return /prefetch|prerender|preview/.test(purpose);
}

/**
 * A person opening a page: a GET the browser says is a document (or, for a
 * browser that does not say, wants HTML), carrying a User-Agent that is no
 * preview or crawler, and no prefetch. A request with no User-Agent at all is
 * none either — a phone always sends one.
 */
export function isPersonNavigation(request: { method: string; headers: IncomingHttpHeaders }): boolean {
  if (request.method !== 'GET') return false;
  const { headers } = request;
  const ua = headers['user-agent'];
  if (typeof ua !== 'string' || !ua.trim() || isPreviewAgent(ua)) return false;
  if (isPrefetch(headers)) return false;
  const dest = headers['sec-fetch-dest'];
  if (typeof dest === 'string') return dest === 'document';
  const accept = headers.accept;
  return typeof accept === 'string' && accept.includes('text/html');
}

/** The visitor's own User-Agent, as the API takes it (it checks it against the same list). */
export function userAgentOf(headers: IncomingHttpHeaders): string {
  return String(headers['user-agent'] ?? '').slice(0, 300);
}

/** A label from the link — `utm_campaign`, else `c` — when it is a plain word. */
export function campaignTag(query: unknown): string | undefined {
  const q = (query ?? {}) as Record<string, unknown>;
  for (const key of ['utm_campaign', 'c']) {
    const value = q[key];
    if (typeof value === 'string' && TAG_RE.test(value)) return value;
  }
  return undefined;
}

// ── the trip ──────────────────────────────────────────────────────────────

/** `/p/7?x=1&_hop=…&_w=…` without the trip's two parameters: the way back's own address. */
export function withoutHopParams(rest: string): string {
  // `rest` starts with a slash; the dummy origin keeps a path like `//x` a path.
  const url = new URL(`http://x${rest}`);
  url.searchParams.delete('_hop');
  url.searchParams.delete('_w');
  return `${url.pathname}${url.search}`;
}

/** The address the transport site sends the browser back to: this very page, with the API's token in `_hop`. */
export function hopReturn(publicBase: string, root: string, rest: string, token: string): string {
  const back = new URL(`${root}${rest}`, `${publicBase}/`);
  back.searchParams.delete('_w');
  back.searchParams.set('_hop', token);
  return back.toString();
}

/** The hop page with the way back in `ret`. */
export function hopOut(hopUrl: string, ret: string): string {
  const out = new URL(hopUrl);
  out.searchParams.set('ret', ret);
  return out.toString();
}
