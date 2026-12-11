// What a template's frame may ask for on every page (track ПШ, the «Казка»
// variants): one cheap read before any page of the store is drawn
// (`data.frame`), «a broadcast is on» kept a quarter of a minute so a page view
// costs no request of its own, and a state a PREVIEW may be shown in
// (`?demo=<word>`) — never a buyer's page.

import { describe, expect, it } from 'vitest';
import { StorefrontApi } from '../src/api.js';
import { html } from '../src/html.js';
import { layout } from '../src/pages.js';
import { buildServer } from '../src/server.js';
import type { StoreTemplate, TemplateRegistry } from '../src/templates/types.js';
import { fakeApi } from './fixtures.js';

const CONFIG = { apiBase: 'https://api.example.test', publicBase: 'https://shop.example.test', port: 0 };
const LIVE = '/api/pos/public/shop/evelin/live-verify';

/** A template whose frame prints what it was given. */
const FRAMED: StoreTemplate = {
  id: 'framed',
  styles: [],
  scripts: [],
  fonts: [],
  data: { frame: (api, shop) => ({ live: api.liveNow(shop.code) }) },
  layout: (ctx, opts) =>
    layout(ctx, {
      ...opts,
      body: html`<p data-test-frame>live=${'live' in ctx.blocks ? JSON.stringify(ctx.blocks.live) : 'absent'} demo=${ctx.demo ?? 'none'} kind=${opts.kind ?? 'none'}</p>${opts.body}`,
    }),
  pages: {},
};

function app(registry: TemplateRegistry, answers: Parameters<typeof fakeApi>[0] = {}, clock?: () => number) {
  const fake = fakeApi(answers);
  const api = new StorefrontApi(CONFIG.apiBase, fake.fetchImpl, clock);
  return { server: buildServer({ config: CONFIG, api, templates: registry }), calls: fake.calls };
}

const lineOf = (body: string) => /<p data-test-frame>([^<]*)<\/p>/.exec(body)?.[1] ?? '';
const OWN: TemplateRegistry = { byStore: { evelin: FRAMED }, looks: {} };
const AS_LOOK: TemplateRegistry = { byStore: {}, looks: { evelin: { framed: FRAMED } } };

describe('what a frame reads on every page (data.frame)', () => {
  it('is read before every page of the store — the cart, the info page, a page that is not there', async () => {
    const { server, calls } = app(OWN, { [LIVE]: { status: 200, body: { live: true } } });
    for (const url of ['/evelin/cart', '/evelin/info', '/evelin/checkout', '/evelin/nothing-here', '/evelin/p/7']) {
      const page = await server.inject({ url });
      expect(lineOf(page.body), url).toContain('live={&quot;live&quot;:true}');
    }
    // One request served them all: the answer is kept a quarter of a minute.
    expect(calls.filter((c) => c.url === LIVE)).toHaveLength(1);
  });

  it('asks again once the answer is a quarter of a minute old', async () => {
    let at = 1_000_000;
    const { server, calls } = app(OWN, { [LIVE]: { status: 200, body: { live: false } } }, () => at);
    await server.inject({ url: '/evelin/cart' });
    at += 14_000;
    await server.inject({ url: '/evelin/cart' });
    expect(calls.filter((c) => c.url === LIVE)).toHaveLength(1);
    at += 2_000;
    await server.inject({ url: '/evelin/cart' });
    expect(calls.filter((c) => c.url === LIVE)).toHaveLength(2);
  });

  it('draws the page without a block whose read failed, and asks again on the next page', async () => {
    const { server, calls } = app(OWN, { [LIVE]: { status: 500, body: { error: 'boom' } } });
    const first = await server.inject({ url: '/evelin/cart' });
    expect(first.statusCode).toBe(200);
    expect(lineOf(first.body)).toContain('live=absent');
    await server.inject({ url: '/evelin/cart' });
    expect(calls.filter((c) => c.url === LIVE)).toHaveLength(2);
  });

  it('is null for a store without the broadcast, and never asked by the base template', async () => {
    const without = app(OWN);
    expect(lineOf((await without.server.inject({ url: '/evelin/cart' })).body)).toContain('live=null');
    const base = app({ byStore: {}, looks: {} }, { [LIVE]: { status: 200, body: { live: true } } });
    await base.server.inject({ url: '/evelin/cart' });
    await base.server.inject({ url: '/evelin/' });
    expect(base.calls.filter((c) => c.url === LIVE)).toHaveLength(0);
  });

  it('never keeps the reserve page waiting on the kept answer: that page asks for itself', async () => {
    let at = 0;
    const { server, calls } = app(OWN, { [LIVE]: { status: 200, body: { live: true } } }, () => at);
    await server.inject({ url: '/evelin/cart' });
    at += 1_000;
    const page = await server.inject({ url: '/evelin/live' });
    expect(page.body).toContain('data-reserve-form');
    // The frame's kept answer, and the page's own read.
    expect(calls.filter((c) => c.url === LIVE)).toHaveLength(2);
  });
});

describe('the state a preview is shown in (?demo=)', () => {
  it('is kept for a day beside the look, and dropped by ?demo=off', async () => {
    const { server } = app(AS_LOOK);
    const opened = await server.inject({ url: '/evelin/cart?look=framed&demo=live' });
    expect(lineOf(opened.body)).toContain('demo=live');
    const cookies = ([] as string[]).concat(opened.headers['set-cookie'] ?? []);
    expect(cookies).toContain('shop_look=framed; Path=/; Max-Age=86400; SameSite=Lax; HttpOnly; Secure');
    expect(cookies).toContain('shop_demo=live; Path=/; Max-Age=86400; SameSite=Lax; HttpOnly; Secure');
    expect(opened.headers['cache-control']).toBe('private, no-store');

    const kept = await server.inject({ url: '/evelin/info', headers: { cookie: 'shop_look=framed; shop_demo=live' } });
    expect(lineOf(kept.body)).toContain('demo=live');

    const off = await server.inject({ url: '/evelin/info?demo=off', headers: { cookie: 'shop_look=framed; shop_demo=live' } });
    expect(lineOf(off.body)).toContain('demo=none');
    expect(String(off.headers['set-cookie'])).toContain('shop_demo=; Path=/; Max-Age=0');
  });

  it('is never a buyer\'s: without a preview the address and the cookie say nothing', async () => {
    const { server } = app(OWN);
    const asked = await server.inject({ url: '/evelin/info?demo=live', headers: { cookie: 'shop_demo=live' } });
    expect(lineOf(asked.body)).toContain('demo=none');
    expect(asked.headers['set-cookie']).toBeUndefined();
    expect(asked.headers['cache-control']).toBe('public, max-age=60');
  });

  it('leaves with the preview, and takes only a plain word', async () => {
    const { server } = app(AS_LOOK);
    const left = await server.inject({ url: '/evelin/info?look=off', headers: { cookie: 'shop_look=framed; shop_demo=live' } });
    expect(left.body).not.toContain('data-test-frame');
    const cookies = ([] as string[]).concat(left.headers['set-cookie'] ?? []);
    expect(cookies.some((c) => c.startsWith('shop_look=; Path=/; Max-Age=0'))).toBe(true);
    expect(cookies.some((c) => c.startsWith('shop_demo=; Path=/; Max-Age=0'))).toBe(true);

    const junk = await server.inject({ url: '/evelin/info?look=framed&demo=%3Cb%3E' });
    expect(lineOf(junk.body)).toContain('demo=none');
    expect(String(junk.headers['set-cookie'])).not.toContain('shop_demo');
  });
});
