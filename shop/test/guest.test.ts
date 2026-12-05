// The guest's mark on the storefront (guest.ts, server.ts; the API's migration
// 143): a store that does not share its guests is left exactly as it was; one
// that does puts a mark on a person browsing a page and sends them once in
// thirty days, per store, out through the transport site and back; every browse
// page tells the API it was opened and an order carries the mark; and a
// crawler, a preview, a prefetch, the cart, the checkout, another host or an API
// that does not answer gets no cookie, no trip and no event — and a page that is
// drawn as it always was.

import { describe, expect, it } from 'vitest';
import { StorefrontApi } from '../src/api.js';
import { buildServer } from '../src/server.js';
import {
  campaignTag,
  GUEST_PAGES,
  guestCookieHeader,
  guestIdOf,
  hopCookieHeader,
  hopDue,
  hopOut,
  hopReturn,
  HOP_REPEAT_DAYS,
  isPersonNavigation,
  lastHopAt,
  newGuestId,
  withoutHopParams,
} from '../src/guest.js';
import { fakeApi, SHOP, type Call } from './fixtures.js';

const CONFIG = { apiBase: 'https://api.example.test', publicBase: 'https://shop.example.test', port: 0 };
const PHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const GUEST = 'gShopGuestAAAAAAAAAAAAAA';
const TOKEN = '1800000000.AAAAAAAAAAAAAAAAAAAAAA';
const WEB = '0f4c2a8e-aaaa-bbbb-cccc-111122223333';
const HOP_URL = 'https://malin.test/hop.html';
const SHOP_API = '/api/pos/public/shop/evelin';
const DAY = 24 * 60 * 60;
/** The clock the server reads, so every cookie's time means the same thing in every test. */
const NOW_MS = Date.UTC(2026, 11, 4, 12, 0, 0);
const NOW_S = NOW_MS / 1000;

type Answers = Parameters<typeof fakeApi>[0];

function app(overrides: Answers = {}, options: { shop?: Record<string, unknown>; now?: () => number; guestTimeoutMs?: number; wrap?: (f: typeof fetch) => typeof fetch } = {}) {
  const fake = fakeApi({
    [SHOP_API]: { status: 200, body: { ...SHOP, guest_mark: true, ...(options.shop ?? {}) } },
    [`${SHOP_API}/guest/hop`]: { status: 200, body: { url: HOP_URL, token: TOKEN } },
    [`${SHOP_API}/guest/link`]: { status: 200, body: { linked: true } },
    [`${SHOP_API}/guest/open`]: { status: 204, body: null },
    [`${SHOP_API}/orders`]: { status: 201, body: { number: 'І-1', status: 'new' } },
    ...overrides,
  });
  const now = options.now ?? (() => NOW_MS);
  const fetchImpl = options.wrap ? options.wrap(fake.fetchImpl) : fake.fetchImpl;
  const api = new StorefrontApi(CONFIG.apiBase, fetchImpl, now, { guestTimeoutMs: options.guestTimeoutMs });
  return { server: buildServer({ config: CONFIG, api, now }), calls: fake.calls };
}

/** A person opening a page on the public address, as a phone's browser asks. */
function person(url: string, cookie?: string, extra: Record<string, string> = {}) {
  return {
    method: 'GET' as const,
    url,
    headers: {
      host: 'shop.example.test',
      'user-agent': PHONE_UA,
      accept: 'text/html,application/xhtml+xml',
      'sec-fetch-dest': 'document',
      ...(cookie ? { cookie } : {}),
      ...extra,
    },
  };
}

const setCookies = (res: { headers: Record<string, unknown> }): string[] => {
  const raw = res.headers['set-cookie'];
  return Array.isArray(raw) ? (raw as string[]) : raw ? [String(raw)] : [];
};
const guestCalls = (calls: Call[]) => calls.filter((c) => c.url.includes('/guest/'));
const callsTo = (calls: Call[], suffix: string) => calls.filter((c) => c.url.endsWith(suffix));
const bodyOf = (call: Call) => JSON.parse(call.body ?? 'null');
const fresh = `ls_guest=${GUEST}; ls_hop=${NOW_S - 5 * DAY}`;

describe('guest helpers', () => {
  it('reads only a mark of its own shape from the cookie', () => {
    expect(guestIdOf({ cookie: `a=1; ls_guest=${GUEST}; b=2` })).toBe(GUEST);
    expect(guestIdOf({ cookie: 'ls_guest=garbage' })).toBeNull();
    expect(guestIdOf({ cookie: `ls_guest=${GUEST}x!` })).toBeNull();
    expect(guestIdOf({})).toBeNull();
    expect(newGuestId()).toMatch(/^g[A-Za-z0-9_-]{24}$/);
    expect(newGuestId()).not.toBe(newGuestId());
  });

  it('owes a trip to a browser with no mark, no dated trip, or a trip over a month old', () => {
    const month = HOP_REPEAT_DAYS * DAY;
    expect(HOP_REPEAT_DAYS).toBe(30);
    expect(hopDue({}, NOW_S)).toBe(true);
    expect(hopDue({ cookie: `ls_hop=${NOW_S}` }, NOW_S)).toBe(true);
    expect(hopDue({ cookie: `ls_guest=${GUEST}` }, NOW_S)).toBe(true);
    expect(hopDue({ cookie: `ls_guest=${GUEST}; ls_hop=${NOW_S}` }, NOW_S)).toBe(false);
    expect(hopDue({ cookie: `ls_guest=${GUEST}; ls_hop=${NOW_S - month}` }, NOW_S)).toBe(false);
    expect(hopDue({ cookie: `ls_guest=${GUEST}; ls_hop=${NOW_S - month - 1}` }, NOW_S)).toBe(true);
    // A time that has not come, and anything that is not a time, date nothing.
    expect(lastHopAt({ cookie: `ls_hop=${NOW_S + 3600}` }, NOW_S)).toBeNull();
    expect(lastHopAt({ cookie: 'ls_hop=1' }, NOW_S)).toBeNull();
    expect(lastHopAt({ cookie: 'ls_hop=soon' }, NOW_S)).toBeNull();
    expect(lastHopAt({ cookie: `ls_hop=${NOW_S - 5}` }, NOW_S)).toBe(NOW_S - 5);
  });

  it('writes the mark on the whole host and the trip under the store, Secure where the address is https', () => {
    expect(guestCookieHeader(GUEST, true)).toBe(`ls_guest=${GUEST}; Path=/; Max-Age=34128000; HttpOnly; Secure; SameSite=Lax`);
    expect(guestCookieHeader(GUEST, false)).toBe(`ls_guest=${GUEST}; Path=/; Max-Age=34128000; HttpOnly; SameSite=Lax`);
    expect(hopCookieHeader('evelin', NOW_S, true)).toBe(`ls_hop=${NOW_S}; Path=/evelin/; Max-Age=34128000; HttpOnly; Secure; SameSite=Lax`);
  });

  it('takes for a person only a GET the browser calls a document, with an agent that is none of the crawlers', () => {
    const get = (headers: Record<string, string>, method = 'GET') => isPersonNavigation({ method, headers });
    expect(get({ 'user-agent': PHONE_UA, 'sec-fetch-dest': 'document' })).toBe(true);
    expect(get({ 'user-agent': PHONE_UA, accept: 'text/html,*/*' })).toBe(true);
    expect(get({ 'user-agent': PHONE_UA, 'sec-fetch-dest': 'iframe', accept: 'text/html' })).toBe(false);
    expect(get({ 'user-agent': PHONE_UA, accept: 'application/json' })).toBe(false);
    expect(get({ 'user-agent': PHONE_UA, 'sec-fetch-dest': 'document' }, 'HEAD')).toBe(false);
    expect(get({ 'user-agent': PHONE_UA, 'sec-fetch-dest': 'document' }, 'POST')).toBe(false);
    expect(get({ 'user-agent': '', 'sec-fetch-dest': 'document' })).toBe(false);
    expect(get({ 'sec-fetch-dest': 'document' })).toBe(false);
    for (const ua of [
      'TelegramBot (like TwitterBot)',
      'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'curl/8.4.0',
      'Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/120.0 Safari/537.36',
      'Slackbot-LinkExpanding 1.0',
    ]) {
      expect(get({ 'user-agent': ua, 'sec-fetch-dest': 'document' }), ua).toBe(false);
    }
    // In-app browsers are where buyers come from.
    expect(get({ 'user-agent': `${PHONE_UA} Instagram 330.0 FBAN/FBIOS`, 'sec-fetch-dest': 'document' })).toBe(true);
    expect(get({ 'user-agent': PHONE_UA, 'sec-fetch-dest': 'document', 'sec-purpose': 'prefetch' })).toBe(false);
    expect(get({ 'user-agent': PHONE_UA, 'sec-fetch-dest': 'document', 'sec-purpose': 'prefetch;prerender' })).toBe(false);
    expect(get({ 'user-agent': PHONE_UA, 'sec-fetch-dest': 'document', purpose: 'prefetch' })).toBe(false);
    expect(get({ 'user-agent': PHONE_UA, 'sec-fetch-dest': 'document', 'x-moz': 'prefetch' })).toBe(false);
  });

  it('builds the trip’s addresses and keeps the visitor’s own query', () => {
    expect(withoutHopParams('/p/7?x=1&_hop=1.x&_w=web-1234&y=2')).toBe('/p/7?x=1&y=2');
    expect(withoutHopParams('/?_hop=1.x&_w=web-1234')).toBe('/');
    expect(withoutHopParams('//evil.example/a?_hop=1.x')).toBe('//evil.example/a');

    const back = new URL(hopReturn('https://shop.example.test', '/evelin', '/p/7?x=1&_w=old', TOKEN));
    expect(`${back.origin}${back.pathname}`).toBe('https://shop.example.test/evelin/p/7');
    expect([...back.searchParams.keys()].sort()).toEqual(['_hop', 'x']);
    expect(back.searchParams.get('_hop')).toBe(TOKEN);
    // A path that starts with two slashes stays on this host.
    expect(new URL(hopReturn('https://shop.example.test', '/evelin', '//evil.example/', TOKEN)).origin).toBe('https://shop.example.test');

    const out = new URL(hopOut(HOP_URL, back.toString()));
    expect(`${out.origin}${out.pathname}`).toBe(HOP_URL);
    expect(out.searchParams.get('ret')).toBe(back.toString());
  });

  it('keeps a label from the link only when it is a plain word', () => {
    expect(campaignTag({ utm_campaign: 'spring-24', c: 'ig' })).toBe('spring-24');
    expect(campaignTag({ c: 'ig_bio' })).toBe('ig_bio');
    expect(campaignTag({ utm_campaign: '<script>', c: 'ig' })).toBe('ig');
    expect(campaignTag({ utm_campaign: 'x'.repeat(65) })).toBeUndefined();
    expect(campaignTag({ utm_campaign: ['a', 'b'] })).toBeUndefined();
    expect(campaignTag(undefined)).toBeUndefined();
  });

  it('browses the pages the API takes', () => {
    expect([...GUEST_PAGES]).toEqual(['home', 'category', 'product', 'search', 'info']);
  });
});

describe('storefront guest — a store that does not share its guests', () => {
  it('is left exactly as it was: no cookie, no trip, no call, a page that stays cacheable', async () => {
    for (const shop of [{ guest_mark: false }, { guest_mark: undefined }]) {
      const { server, calls } = app({}, { shop });
      for (const url of ['/evelin/', '/evelin/p/7', '/evelin/info', '/evelin/c/2']) {
        const res = await server.inject(person(url, `ls_guest=${GUEST}`));
        expect(res.statusCode, url).toBe(200);
        expect(setCookies(res), url).toEqual([]);
        expect(res.headers['cache-control'], url).not.toContain('no-store');
      }
      // A return that carries the trip's parameters is only a page with a query.
      const back = await server.inject(person(`/evelin/p/7?_hop=${TOKEN}&_w=${WEB}`, fresh));
      expect(back.statusCode).toBe(200);
      expect(guestCalls(calls)).toEqual([]);
    }
    // An API older than the mark has no field at all.
    const old = fakeApi({ [SHOP_API]: { status: 200, body: SHOP } });
    const server = buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, old.fetchImpl) });
    expect((await server.inject(person('/evelin/'))).statusCode).toBe(200);
    expect(guestCalls(old.calls)).toEqual([]);
  });
});

describe('storefront guest — the trip out', () => {
  it('sends a new visitor out through the transport site, with a mark and the trip’s own cookie, drawing nothing', async () => {
    const { server, calls } = app();
    const res = await server.inject(person('/evelin/p/7?x=1'));
    expect(res.statusCode).toBe(302);

    const location = new URL(String(res.headers.location));
    expect(`${location.origin}${location.pathname}`).toBe(HOP_URL);
    const ret = new URL(location.searchParams.get('ret')!);
    expect(`${ret.origin}${ret.pathname}`).toBe('https://shop.example.test/evelin/p/7');
    expect(ret.searchParams.get('x')).toBe('1');
    expect(ret.searchParams.get('_hop')).toBe(TOKEN);
    expect(ret.searchParams.has('_w')).toBe(false);

    const [mark, trip] = setCookies(res);
    expect(mark).toMatch(/^ls_guest=g[A-Za-z0-9_-]{24}; Path=\/; Max-Age=\d+; HttpOnly; Secure; SameSite=Lax$/);
    expect(trip).toBe(`ls_hop=${NOW_S}; Path=/evelin/; Max-Age=34128000; HttpOnly; Secure; SameSite=Lax`);
    expect(setCookies(res)).toHaveLength(2);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.headers['referrer-policy']).toBe('no-referrer');

    // The API was asked once, with this very mark and the visitor's own agent, and nothing was drawn or counted.
    const asked = callsTo(calls, '/guest/hop');
    expect(asked).toHaveLength(1);
    expect(asked[0].method).toBe('POST');
    expect(asked[0].headers['content-type']).toBe('application/json');
    expect(bodyOf(asked[0])).toEqual({ guest_id: mark.split(';')[0].split('=')[1], ua: PHONE_UA });
    expect(calls.some((c) => c.url.includes('/products/') || c.url.includes('/catalog'))).toBe(false);
    expect(callsTo(calls, '/guest/open')).toHaveLength(0);
  });

  it('goes out from every page a person browses, and from none of the buyer’s own', async () => {
    const { server, calls } = app();
    for (const url of ['/evelin/', '/evelin/c/2', '/evelin/search?q=%D1%81%D1%83%D0%BA', '/evelin/p/7', '/evelin/info', '/evelin/?page=2']) {
      const res = await server.inject(person(url));
      expect(res.statusCode, url).toBe(302);
      expect(String(res.headers.location), url).toContain(`${HOP_URL}?ret=`);
    }
    const before = calls.length;
    for (const url of ['/evelin/cart', '/evelin/checkout', '/evelin/order/0f4c2a8e-1111-4222-8333-444455556666', '/evelin/sitemap.xml', '/evelin/api/cart?products=7']) {
      const res = await server.inject(person(url));
      expect(res.statusCode === 302, url).toBe(false);
      expect(setCookies(res), url).toEqual([]);
    }
    expect(calls.slice(before).filter((c) => c.url.includes('/guest/'))).toEqual([]);
  });

  it('keeps the visitor’s own search and link out of nothing: the way back is this very page', async () => {
    const { server } = app();
    const res = await server.inject(person('/evelin/search?q=%D1%81%D1%83%D0%BA&utm_campaign=ig#top'));
    const ret = new URL(new URL(String(res.headers.location)).searchParams.get('ret')!);
    expect(ret.pathname).toBe('/evelin/search');
    expect(ret.searchParams.get('q')).toBe('сук');
    expect(ret.searchParams.get('utm_campaign')).toBe('ig');
  });

  it('writes no mark where it already is, and takes the trip again a month after the last one', async () => {
    const { server, calls } = app();
    // Three weeks after the last trip the page just opens.
    expect((await server.inject(person('/evelin/', `ls_guest=${GUEST}; ls_hop=${NOW_S - 21 * DAY}`))).statusCode).toBe(200);
    expect(callsTo(calls, '/guest/hop')).toHaveLength(0);

    // A month and a day after it the browser goes again, with the same mark and a fresh time.
    const out = await server.inject(person('/evelin/', `ls_guest=${GUEST}; ls_hop=${NOW_S - (HOP_REPEAT_DAYS + 1) * DAY}`));
    expect(out.statusCode).toBe(302);
    expect(setCookies(out)).toEqual([`ls_hop=${NOW_S}; Path=/evelin/; Max-Age=34128000; HttpOnly; Secure; SameSite=Lax`]);
    expect(bodyOf(callsTo(calls, '/guest/hop')[0]).guest_id).toBe(GUEST);

    // The first version of nothing: a time that is no time is a trip nobody can date.
    expect((await server.inject(person('/evelin/', `ls_guest=${GUEST}; ls_hop=1`))).statusCode).toBe(302);
  });

  it('gives a new mark to a browser that lost its own, however fresh its trip', async () => {
    const { server, calls } = app();
    for (const cookie of [`ls_hop=${NOW_S - DAY}`, `ls_guest=garbage; ls_hop=${NOW_S - DAY}`]) {
      const res = await server.inject(person('/evelin/', cookie));
      expect(res.statusCode, cookie).toBe(302);
      const [mark] = setCookies(res);
      expect(mark).toMatch(/^ls_guest=g[A-Za-z0-9_-]{24};/);
      expect(bodyOf(callsTo(calls, '/guest/hop').at(-1)!).guest_id).toBe(mark.split(';')[0].split('=')[1]);
    }
  });

  it('leaves crawlers, previews, prefetches and fetches that are not pages alone', async () => {
    const { server, calls } = app();
    const quiet: Array<[string, Record<string, string>, 'GET' | 'HEAD']> = [
      ['telegram', { 'user-agent': 'TelegramBot (like TwitterBot)' }, 'GET'],
      ['facebook', { 'user-agent': 'facebookexternalhit/1.1' }, 'GET'],
      ['google', { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' }, 'GET'],
      ['curl', { 'user-agent': 'curl/8.4.0', accept: '*/*', 'sec-fetch-dest': '' }, 'GET'],
      ['empty agent', { 'user-agent': '' }, 'GET'],
      ['prefetch', { 'sec-purpose': 'prefetch' }, 'GET'],
      ['prerender', { 'sec-purpose': 'prefetch;prerender' }, 'GET'],
      ['old prefetch', { purpose: 'prefetch' }, 'GET'],
      ['an image', { 'sec-fetch-dest': 'image' }, 'GET'],
      ['an iframe', { 'sec-fetch-dest': 'iframe' }, 'GET'],
      ['a script', { 'sec-fetch-dest': 'empty', accept: 'application/json' }, 'GET'],
      ['a head request', {}, 'HEAD'],
    ];
    for (const [name, headers, method] of quiet) {
      const res = await server.inject({ ...person('/evelin/', `ls_guest=${GUEST}`, headers), method });
      expect(res.statusCode, name).toBe(200);
      expect(setCookies(res), name).toEqual([]);
    }
    // And nobody gets a mark from a crawler's visit.
    const bare = await server.inject({ ...person('/evelin/p/7', undefined, { 'user-agent': 'TelegramBot (like TwitterBot)' }) });
    expect(bare.statusCode).toBe(200);
    expect(setCookies(bare)).toEqual([]);
    expect(guestCalls(calls)).toEqual([]);
  });

  it('goes out only from the public address, never from a store’s own domain or another host', async () => {
    const { server, calls } = app({
      '/api/pos/public/shop-domain/evelin.example.test': { status: 200, body: { code: 'evelin', primary_host: null } },
    });
    for (const host of ['localhost', 'evelin-production.up.railway.app']) {
      const res = await server.inject(person('/evelin/', undefined, { host }));
      expect(res.statusCode, host).toBe(200);
      expect(setCookies(res), host).toEqual([]);
    }
    // A store's own domain is routed under `/_h/<host>`: its guests stay unmarked.
    const own = await server.inject(person('/', undefined, { host: 'evelin.example.test' }));
    expect(own.statusCode).toBe(200);
    expect(setCookies(own)).toEqual([]);
    expect(guestCalls(calls)).toEqual([]);
  });
});

describe('storefront guest — the way back', () => {
  const back = (rest = '/p/7?x=1') => `/evelin${rest}${rest.includes('?') ? '&' : '?'}_hop=${TOKEN}&_w=${WEB}`;

  it('keeps the pair the API accepts and goes on to the clean address, with the visitor’s own query kept', async () => {
    const { server, calls } = app();
    const res = await server.inject(person(back('/p/7?x=1'), fresh));
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/evelin/p/7?x=1');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(setCookies(res)).toEqual([]);
    const asked = callsTo(calls, '/guest/link');
    expect(asked).toHaveLength(1);
    expect(bodyOf(asked[0])).toEqual({ guest_id: GUEST, token: TOKEN, web_id: WEB });
    // Nothing was drawn, counted or sent round again.
    expect(calls.some((c) => c.url.includes('/products/'))).toBe(false);
    expect(callsTo(calls, '/guest/open')).toHaveLength(0);
    expect(callsTo(calls, '/guest/hop')).toHaveLength(0);

    const home = await server.inject(person(back('/'), fresh));
    expect(home.headers.location).toBe('/evelin/');
  });

  it('opens the page as it is — and never sends the browser round again — when anything is in doubt', async () => {
    // The API says the token is not this browser's.
    const refused = app({ [`${SHOP_API}/guest/link`]: { status: 200, body: { linked: false } } });
    const res = await refused.server.inject(person(back(), fresh));
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Сукня');
    expect(callsTo(refused.calls, '/guest/link')).toHaveLength(1);
    expect(callsTo(refused.calls, '/guest/hop')).toHaveLength(0);

    // The API does not answer, or does not know the call.
    for (const answer of [() => { throw new Error('ECONNREFUSED'); }, { status: 404, body: { error: 'Магазин не знайдено' } }, { status: 502, body: null }] as const) {
      const quiet = app({ [`${SHOP_API}/guest/link`]: answer });
      const page = await quiet.server.inject(person(back(), fresh));
      expect(page.statusCode).toBe(200);
      expect(callsTo(quiet.calls, '/guest/hop')).toHaveLength(0);
    }

    // No mark came back (a browser that keeps no cookies), no id, an id that is not one: nothing to link.
    const plain = app();
    for (const [name, url, cookie] of [
      ['no cookies', back(), undefined],
      ['no id', `/evelin/p/7?_hop=${TOKEN}`, fresh],
      ['a bad id', `/evelin/p/7?_hop=${TOKEN}&_w=%3Cscript%3E`, fresh],
      ['no token', `/evelin/p/7?_hop=&_w=${WEB}`, fresh],
      ['twice the token', `/evelin/p/7?_hop=${TOKEN}&_hop=${TOKEN}&_w=${WEB}`, fresh],
    ] as const) {
      const res = await plain.server.inject(person(url, cookie));
      expect(res.statusCode, name).toBe(200);
      expect(res.headers.location, name).toBeUndefined();
    }
    expect(callsTo(plain.calls, '/guest/link')).toHaveLength(0);
    expect(callsTo(plain.calls, '/guest/hop')).toHaveLength(0);
  });

  it('is no trip back for a store that has switched sharing off, or for a crawler that kept a link', async () => {
    const off = app({}, { shop: { guest_mark: false } });
    expect((await off.server.inject(person(back(), fresh))).statusCode).toBe(200);
    const bot = app();
    const res = await bot.server.inject(person(back(), fresh, { 'user-agent': 'TelegramBot (like TwitterBot)' }));
    expect(res.statusCode).toBe(200);
    expect(guestCalls(off.calls)).toEqual([]);
    expect(guestCalls(bot.calls)).toEqual([]);
  });
});

describe('storefront guest — a page opened', () => {
  it('tells the API about every browse page a marked visitor opens, and leaves the page cacheable', async () => {
    const { server, calls } = app();
    const pages: Array<[string, Record<string, unknown>, string]> = [
      ['/evelin/', { page: 'home' }, 'public, max-age=15'],
      ['/evelin/c/2?utm_campaign=spring-24', { page: 'category', tag: 'spring-24' }, 'public, max-age=15'],
      ['/evelin/search?q=%D1%81%D1%83%D0%BA', { page: 'search' }, 'no-store'],
      ['/evelin/p/7?c=ig_bio', { page: 'product', product_id: 7, tag: 'ig_bio' }, 'public, max-age=15'],
      ['/evelin/info', { page: 'info' }, 'public, max-age=60'],
    ];
    for (const [url, want, cache] of pages) {
      const res = await server.inject(person(url, fresh));
      expect(res.statusCode, url).toBe(200);
      expect(res.headers['cache-control'], url).toBe(cache);
      expect(setCookies(res), url).toEqual([]);
      expect(bodyOf(callsTo(calls, '/guest/open').at(-1)!), url).toEqual({ guest_id: GUEST, ua: PHONE_UA, ...want });
    }
    expect(callsTo(calls, '/guest/open')).toHaveLength(pages.length);
    expect(callsTo(calls, '/guest/open')[0].method).toBe('POST');
    // The search words never leave: the page says it was a search, not for what.
    expect(JSON.stringify(callsTo(calls, '/guest/open').map(bodyOf))).not.toContain('сук');
  });

  it('counts a page that is drawn, not a 404, a cart, a checkout or an order', async () => {
    const { server, calls } = app();
    for (const url of ['/evelin/p/999', '/evelin/p/abc', '/evelin/c/555', '/evelin/cart', '/evelin/checkout', '/evelin/order/0f4c2a8e-1111-4222-8333-444455556666']) {
      await server.inject(person(url, fresh));
    }
    expect(callsTo(calls, '/guest/open')).toHaveLength(0);
  });

  it('counts nothing for a visitor with no mark, a crawler with one, another host, or an unmarked store', async () => {
    const { server, calls } = app();
    expect((await server.inject(person('/evelin/', `ls_hop=${NOW_S}; ls_guest=nope`, { 'user-agent': 'curl/8' }))).statusCode).toBe(200);
    expect((await server.inject(person('/evelin/', fresh, { 'user-agent': 'TelegramBot (like TwitterBot)' }))).statusCode).toBe(200);
    expect((await server.inject(person('/evelin/', fresh, { host: 'localhost' }))).statusCode).toBe(200);
    expect(callsTo(calls, '/guest/open')).toHaveLength(0);
    const off = app({}, { shop: { guest_mark: false } });
    await off.server.inject(person('/evelin/', fresh));
    expect(guestCalls(off.calls)).toEqual([]);
  });
});

describe('storefront guest — an order', () => {
  const order = (cookie?: string) =>
    ({
      method: 'POST' as const,
      url: '/evelin/api/orders',
      headers: { host: 'shop.example.test', 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      payload: { client_uuid: '0f4c2a8e-1111-4222-8333-444455556666', items: [] },
    });

  it('carries the visitor’s mark to the API, and only the mark', async () => {
    const { server, calls } = app();
    const res = await server.inject(order(`session=secret; ls_guest=${GUEST}; ls_hop=${NOW_S}`));
    expect(res.statusCode).toBe(201);
    const sent = callsTo(calls, '/orders')[0];
    expect(sent.headers['x-shop-guest']).toBe(GUEST);
    expect(sent.headers.cookie).toBeUndefined();
    expect(JSON.parse(sent.body!)).toEqual({ client_uuid: '0f4c2a8e-1111-4222-8333-444455556666', items: [] });
  });

  it('sends no mark for a visitor without one or with one that is not ours', async () => {
    const { server, calls } = app();
    for (const cookie of [undefined, 'ls_guest=garbage', `ls_guest=${GUEST}x!`]) {
      expect((await server.inject(order(cookie))).statusCode).toBe(201);
    }
    expect(callsTo(calls, '/orders').map((c) => c.headers['x-shop-guest'])).toEqual([undefined, undefined, undefined]);
  });
});

describe('storefront guest — an API that does not answer', () => {
  /** The guest calls hang until aborted (and are written down in `attempts`); everything else is the fake's. */
  const hanging =
    (attempts: string[]) =>
    (fetchImpl: typeof fetch): typeof fetch =>
      ((input: string | URL, init?: RequestInit) => {
        if (!String(input).includes('/guest/')) return fetchImpl(input, init);
        attempts.push(new URL(String(input)).pathname);
        return new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
      }) as typeof fetch;

  it('draws the page as before when it takes too long, and does not wait for it twice', async () => {
    let t = NOW_MS;
    const attempts: string[] = [];
    const { server } = app({}, { wrap: hanging(attempts), guestTimeoutMs: 25, now: () => t });
    const first = await server.inject(person('/evelin/'));
    expect(first.statusCode).toBe(200);
    expect(setCookies(first)).toEqual([]);
    expect(attempts).toEqual([`${SHOP_API}/guest/hop`]);

    // For half a minute the store's guest calls are left alone — a page open included.
    expect((await server.inject(person('/evelin/p/7'))).statusCode).toBe(200);
    expect((await server.inject(person('/evelin/', fresh))).statusCode).toBe(200);
    expect(attempts).toHaveLength(1);

    t += 31_000;
    await server.inject(person('/evelin/'));
    expect(attempts).toHaveLength(2);
  });

  it('draws the page as before when the API fails, does not know the call, or says there is nothing to do', async () => {
    for (const answer of [
      () => {
        throw new Error('ECONNREFUSED');
      },
      { status: 500, body: { error: 'x' } },
      { status: 404, body: { error: 'Магазин не знайдено' } },
      { status: 204, body: null },
      { status: 200, body: null },
      { status: 200, body: { url: HOP_URL } },
      { status: 200, body: { url: 'http://malin.test/hop.html', token: TOKEN } },
      { status: 200, body: { url: 'not a url', token: TOKEN } },
    ] as const) {
      const { server, calls } = app({ [`${SHOP_API}/guest/hop`]: answer });
      const res = await server.inject(person('/evelin/p/7'));
      expect(res.statusCode, JSON.stringify(answer)).toBe(200);
      expect(res.body).toContain('Сукня');
      expect(setCookies(res)).toEqual([]);
      expect(callsTo(calls, '/guest/hop')).toHaveLength(1);
    }
  });

  it('leaves a store that said «nothing to do» alone for a minute, then asks again', async () => {
    let t = NOW_MS;
    const { server, calls } = app({ [`${SHOP_API}/guest/hop`]: { status: 204, body: null } }, { now: () => t });
    await server.inject(person('/evelin/'));
    await server.inject(person('/evelin/info'));
    expect(callsTo(calls, '/guest/hop')).toHaveLength(1);
    t += 61_000;
    await server.inject(person('/evelin/'));
    expect(callsTo(calls, '/guest/hop')).toHaveLength(2);
  });

  it('does not let a failed open or a slow one reach the page', async () => {
    const failing = app({ [`${SHOP_API}/guest/open`]: () => { throw new Error('ECONNREFUSED'); } });
    const res = await failing.server.inject(person('/evelin/p/7', fresh));
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Сукня');
    const attempts: string[] = [];
    const hung = app({}, { wrap: hanging(attempts), guestTimeoutMs: 25 });
    expect((await hung.server.inject(person('/evelin/', fresh))).statusCode).toBe(200);
    expect(attempts).toEqual([`${SHOP_API}/guest/open`]);
  });
});
