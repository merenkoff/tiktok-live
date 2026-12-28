// A store's own template (track ПШ, ПШ1-А): chosen in code, previewed by a
// link, linked to its own files, held to the hooks `shop.js` reads, and the
// store's own «not found» page instead of Fastify's JSON.

import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { StorefrontApi } from '../src/api.js';
import { html } from '../src/html.js';
import { layout } from '../src/pages.js';
import { buildServer, csp } from '../src/server.js';
import { REGISTRY } from '../src/templates/index.js';
import type { StoreTemplate, TemplateRegistry } from '../src/templates/types.js';
import { fakeApi } from './fixtures.js';

const CONFIG = { apiBase: 'https://api.example.test', publicBase: 'https://shop.example.test', port: 0 };
const BASE_PUBLIC = fileURLToPath(new URL('../public', import.meta.url));

/** A `public/` with the base files and one template's own. */
function publicWith(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'shop-public-'));
  for (const name of ['shop.css', 'shop.js']) writeFileSync(join(dir, name), readFileSync(join(BASE_PUBLIC, name)));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
  return dir;
}

const LOOK_A: StoreTemplate = {
  id: 'evelin-a',
  styles: ['t/evelin-a/look.css'],
  scripts: ['t/evelin-a/look.js'],
  fonts: ['t/evelin-a/serif.woff2'],
  csp: { img: ['https://cdn.example.test'] },
  pages: {
    infoPage: (ctx) => layout(ctx, { title: 'Про нас', path: '/info', body: html`<h1 class="look-a">Варіант A</h1>` }),
  },
};

function app(registry: TemplateRegistry, publicDir?: string, overrides: Parameters<typeof fakeApi>[0] = {}) {
  const fake = fakeApi(overrides);
  return buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, fake.fetchImpl), templates: registry, publicDir });
}

const PREVIEW = publicWith({ 't/evelin-a/look.css': '.look-a{color:red}', 't/evelin-a/look.js': '', 't/evelin-a/serif.woff2': 'woff2' });
const WITH_LOOK: TemplateRegistry = { byStore: {}, looks: { evelin: { a: LOOK_A } } };

describe('previewing a look (?look=)', () => {
  it('draws the look only for whoever opened the link, out of search and every cache', async () => {
    const server = app(WITH_LOOK, PREVIEW);
    const opened = await server.inject({ url: '/evelin/info?look=a' });
    expect(opened.statusCode).toBe(200);
    expect(opened.body).toContain('<h1 class="look-a">Варіант A</h1>');
    expect(opened.body).toContain('Варіант дизайну «a» — бачите лише ви.');
    expect(opened.body).toContain('<meta name="robots" content="noindex">');
    expect(opened.body).not.toContain('rel="canonical"');
    expect(opened.headers['cache-control']).toBe('private, no-store');
    expect(String(opened.headers['set-cookie'])).toMatch(/^shop_look=a; Path=\/; Max-Age=86400; SameSite=Lax; HttpOnly; Secure$/);
    // Its files, fingerprinted, after the base ones; its CSP source too.
    expect(opened.body).toMatch(/<link rel="stylesheet" href="\/assets\/t\/evelin-a\/look\.[0-9a-f]{8}\.css">/);
    expect(opened.body).toMatch(/<script src="\/assets\/t\/evelin-a\/look\.[0-9a-f]{8}\.js" defer><\/script>/);
    expect(opened.body).toMatch(/<link rel="preload" href="\/assets\/t\/evelin-a\/serif\.[0-9a-f]{8}\.woff2" as="font"/);
    expect(opened.headers['content-security-policy']).toContain("img-src 'self' data: https://api.example.test https: https://cdn.example.test");

    // The cookie keeps it on the next page; a page the look does not draw is the base one, still in preview.
    const kept = await server.inject({ url: '/evelin/info', headers: { cookie: 'x=1; shop_look=a' } });
    expect(kept.body).toContain('look-a');
    const product = await server.inject({ url: '/evelin/p/7', headers: { cookie: 'shop_look=a' } });
    expect(product.body).toContain('data-product');
    expect(product.body).toContain('Варіант дизайну «a»');
    expect(product.headers['cache-control']).toBe('private, no-store');

    // «Повернутися до сайту» drops it.
    const back = await server.inject({ url: '/evelin/info?look=off', headers: { cookie: 'shop_look=a' } });
    expect(back.body).not.toContain('look-a');
    expect(back.body).not.toContain('look-bar');
    expect(String(back.headers['set-cookie'])).toContain('shop_look=; Path=/; Max-Age=0');
  });

  it('never previews a look the store does not have, nor another store\'s', async () => {
    const server = app(WITH_LOOK, PREVIEW);
    const unknown = await server.inject({ url: '/evelin/info?look=zzz' });
    expect(unknown.body).not.toContain('look-bar');
    expect(unknown.headers['set-cookie']).toBeUndefined();
    expect(unknown.headers['cache-control']).toBe('public, max-age=60');
    const junk = await server.inject({ url: '/evelin/info?look=%3Cscript%3E' });
    expect(junk.body).not.toContain('look-bar');
    const other = await server.inject({
      url: '/other/info',
      headers: { cookie: 'shop_look=a' },
    });
    expect(other.body).not.toContain('look-a');
  });

  it('draws a store\'s own template for every buyer once it is registered', async () => {
    const server = app({ byStore: { evelin: LOOK_A }, looks: {} }, PREVIEW);
    const page = await server.inject({ url: '/evelin/info' });
    expect(page.body).toContain('look-a');
    expect(page.body).not.toContain('look-bar');
    expect(page.body).toContain('rel="canonical"');
    expect(page.headers['cache-control']).toBe('public, max-age=60');
  });
});

describe('the policy and the files', () => {
  it('lets a template\'s own fonts in, and adds only what a template names', () => {
    expect(csp('https://api.example.test')).toBe(
      "default-src 'self'; img-src 'self' data: https://api.example.test https:; style-src 'self' https://fonts.googleapis.com; " +
        "font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
    );
    expect(csp('https://api.example.test', { ...LOOK_A, csp: { script: ['https://analytics.example.test'] } })).toContain(
      "script-src 'self' https://analytics.example.test"
    );
  });

  it('serves a fingerprinted file for a year, the plain base files for an hour, and nothing it does not list', async () => {
    const server = app(REGISTRY);
    const page = (await server.inject({ url: '/evelin/' })).body;
    const css = /href="(\/assets\/shop\.[0-9a-f]{8}\.css)"/.exec(page)![1]!;
    const hashed = await server.inject({ url: css });
    expect(hashed.statusCode).toBe(200);
    expect(hashed.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(hashed.headers['content-type']).toContain('text/css');
    const plain = await server.inject({ url: '/assets/shop.js' });
    expect(plain.statusCode).toBe(200);
    expect(plain.headers['cache-control']).toBe('public, max-age=3600');
    for (const url of ['/assets/../package.json', '/assets/%2e%2e/package.json', '/assets/shop.00000000.css', '/assets/t/nope.css', '/assets/']) {
      expect((await server.inject({ url })).statusCode, url).toBe(404);
    }
    // The generated theme is still there.
    expect((await server.inject({ url: '/assets/theme/evelin.css' })).statusCode).toBe(200);
  });

  it('keeps every stylesheet whole: a comment ends where it was meant to, and every file it names is there', () => {
    const sheets = (readdirSync(BASE_PUBLIC, { recursive: true }) as string[]).filter((name) => name.endsWith('.css'));
    expect(sheets.length).toBeGreaterThan(1);
    for (const name of sheets) {
      const file = join(BASE_PUBLIC, name);
      const rules = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      // A comment that holds «*/» (a path like fonts/*/x) ends there: its tail then stands before the next rule as
      // part of that rule's selector, and a browser drops the rule — a font face, once, and the text fell to another font.
      expect(rules.includes('*/'), `${name}: a comment ends early`).toBe(false);
      // An address in double quotes, in single quotes, or in none: each its own group.
      for (const [, double, single, bare] of rules.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']*))\s*\)/g)) {
        const target = (double ?? single ?? bare ?? '').trim();
        if (!target || /^(data:|https?:|\/)/.test(target)) continue;
        const path = join(dirname(file), target.replace(/[?#].*$/, ''));
        expect(existsSync(path), `${name} names ${relative(BASE_PUBLIC, path)}`).toBe(true);
      }
    }
  });

  it('keeps the ribbon of a broadcast on the screen of the narrowest phone', () => {
    // «Зараз ефір у TikTok» and «Мої резерви» stand on one line that never wraps, 315 px of pills and 32 of margins:
    // on a phone 320 wide — or a bigger one with its text set large — the whole page scrolled sideways while a
    // broadcast was on. Measured in a browser: the smaller pills fit from 310 px up, and under that they go one
    // over the other.
    const book = readFileSync(join(BASE_PUBLIC, 't/evelin/kazka-knyzhka.css'), 'utf8');
    expect(book).toContain('.ev-v-knyzhka .ev-air-row{flex-wrap:nowrap;');
    expect(book).toContain('@media(max-width:349px){\n.ev-v-knyzhka .ev-air a,.ev-v-knyzhka .ev-air strong{gap:6px;padding:0 10px;font-size:13px}\n}');
    expect(book).toContain('@media(max-width:309px){\n.ev-v-knyzhka .ev-air-row{flex-wrap:wrap;justify-content:center}\n}');
  });
});

describe('an address no route knows', () => {
  it('is the store\'s own «not found», on its own domain too — never the internal prefix', async () => {
    const domain = { '/api/pos/public/shop-domain/www.kids.example': { status: 200, body: { code: 'evelin', host: 'www.kids.example', primary_host: null } } };
    const server = app(REGISTRY, undefined, domain);
    const shared = await server.inject({ url: '/evelin/about' });
    expect(shared.statusCode).toBe(404);
    expect(shared.headers['content-type']).toContain('text/html');
    expect(shared.body).toContain('Сторінку не знайдено');
    expect(shared.body).toContain('data-store="evelin"');
    const own = await server.inject({ url: '/about', headers: { host: 'www.kids.example' } });
    expect(own.statusCode).toBe(404);
    expect(own.body).toContain('Сторінку не знайдено');
    expect(own.body).not.toContain('/_h/');
  });

  it('answers a browser call and a write with JSON, and an address outside any store with the bare page', async () => {
    const server = app(REGISTRY);
    const call = await server.inject({ url: '/evelin/api/nothing' });
    expect(call.statusCode).toBe(404);
    expect(call.json()).toEqual({ error: 'Not found' });
    const write = await server.inject({ method: 'POST', url: '/evelin/nothing', payload: {} });
    expect(write.statusCode).toBe(404);
    expect(write.json()).toEqual({ error: 'Not found' });
    const bare = await server.inject({ url: '/_h/x' });
    expect(bare.statusCode).toBe(404);
    expect(bare.body).not.toContain('data-store');
  });
});

/** The `data-*` attributes `shop.js` reads (the template contract, §5.2). */
const SCRIPT_HOOKS = new Set(readFileSync(join(BASE_PUBLIC, 'shop.js'), 'utf8').match(/data-[a-z][a-z-]*/g) ?? []);
function hooksOf(page: string): Set<string> {
  return new Set((page.match(/\sdata-[a-z][a-z-]*(?==|[\s>])/g) ?? []).map((h) => h.trim()).filter((h) => SCRIPT_HOOKS.has(h)));
}

describe('the contract every template keeps', () => {
  const PAGES = ['/evelin/', '/evelin/c/1', '/evelin/p/7', '/evelin/info', '/evelin/cart', '/evelin/checkout'];
  const registered: Array<[string, StoreTemplate]> = [
    ...Object.entries(REGISTRY.byStore),
    ...Object.entries(REGISTRY.looks).flatMap(([code, looks]) => Object.entries(looks).map(([id, t]) => [`${code}?look=${id}`, t] as [string, StoreTemplate])),
  ];

  it('knows the hooks of the base pages', async () => {
    const base = app({ byStore: {}, looks: {} });
    const product = (await base.inject({ url: '/evelin/p/7' })).body;
    for (const hook of ['data-store', 'data-root', 'data-product', 'data-pick', 'data-add', 'data-avail', 'data-cart-count']) {
      expect(hooksOf(product), hook).toContain(hook);
    }
    expect(hooksOf((await base.inject({ url: '/evelin/checkout' })).body)).toContain('data-checkout');
  });

  it.each(registered.length ? registered : [['(none registered yet)', null]] as Array<[string, StoreTemplate | null]>)(
    'keeps every hook of the base pages and links only files that exist: %s',
    async (_name, template) => {
      if (!template) return;
      const base = app({ byStore: {}, looks: {} });
      const own = app({ byStore: { evelin: template }, looks: {} });
      for (const url of PAGES) {
        const mine = (await own.inject({ url })).body;
        const missing = [...hooksOf((await base.inject({ url })).body)].filter((h) => !hooksOf(mine).has(h));
        expect(missing, url).toEqual([]);
        for (const asset of mine.match(/\/assets\/[^"' >]+/g) ?? []) {
          expect((await own.inject({ url: asset })).statusCode, asset).toBe(200);
        }
      }
    }
  );

  it('names a page that drops a hook', async () => {
    const dropping: StoreTemplate = {
      id: 'drops',
      styles: [],
      scripts: [],
      fonts: [],
      pages: { productPage: (ctx, product) => layout(ctx, { title: product.name, path: `/p/${product.id}`, body: html`<h1>${product.name}</h1>` }) },
    };
    const base = (await app({ byStore: {}, looks: {} }).inject({ url: '/evelin/p/7' })).body;
    const mine = (await app({ byStore: { evelin: dropping }, looks: {} }).inject({ url: '/evelin/p/7' })).body;
    const missing = [...hooksOf(base)].filter((h) => !hooksOf(mine).has(h));
    expect(missing).toEqual(expect.arrayContaining(['data-product', 'data-pick', 'data-add']));
  });
});


describe('a list\'s filters the server opened, on a narrow screen', () => {
  // The real shop.js, with a page that holds only the <details> in question:
  // with no data-store on the body the rest of the script returns at once.
  const run = (width: number, attrs: { open: boolean; shutBelow?: string }) => {
    const box = {
      open: attrs.open,
      getAttribute: (name: string) => (name === 'data-shut-below' ? (attrs.shutBelow ?? null) : null),
    };
    const matches = (box.open && attrs.shutBelow !== undefined) ? [box] : [];
    const document = {
      body: { getAttribute: () => null },
      querySelectorAll: (sel: string) => (sel === 'details[open][data-shut-below]' ? matches : []),
      querySelector: () => null,
    };
    const window = {
      matchMedia: (query: string) => {
        const max = /max-width:\s*(\d+)px/.exec(query);
        return { matches: max ? width <= Number(max[1]) : false };
      },
    };
    vm.runInNewContext(readFileSync(join(BASE_PUBLIC, 'shop.js'), 'utf8'), { window, document });
    return box.open;
  };

  it('shuts on a phone, so the goods just asked for are not under the drawer', () => {
    expect(run(375, { open: true, shutBelow: '700' })).toBe(false);
    expect(run(699, { open: true, shutBelow: '700' })).toBe(false);
  });

  it('stays open from that width up, where the form stands above the list', () => {
    expect(run(700, { open: true, shutBelow: '700' })).toBe(true);
    expect(run(1280, { open: true, shutBelow: '700' })).toBe(true);
  });

  it('leaves alone a <details> that does not ask for it', () => {
    expect(run(375, { open: true })).toBe(true);
  });
});
