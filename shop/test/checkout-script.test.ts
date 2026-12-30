// The cart and the checkout as a buyer uses them: the storefront's real pages
// with the real `shop.js` run over them, its requests answered by the real
// server over a fake API. jsdom does not navigate, so an order made is seen by
// what the script leaves behind — an empty cart and no order key.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';
import { afterEach, describe, expect, it } from 'vitest';
import { StorefrontApi } from '../src/api.js';
import { buildServer } from '../src/server.js';
import { CARD, DRESS, fakeApi, NO_TEMPLATES, SHOP } from './fixtures.js';

const SCRIPT = readFileSync(fileURLToPath(new URL('../public/shop.js', import.meta.url)), 'utf8');
const CONFIG = { apiBase: 'https://api.example.test', publicBase: 'https://shop.example.test', port: 0 };
const S = '/api/pos/public/shop/evelin';
const TOKEN = 'abcdefghijklmnopqrstuvwx';
const LINE = { variant_id: 70, product_id: 7, name: DRESS.name, label: 'біла · 98-104', price_cents: 69000, image: '', quantity: 1 };
const CITY = { ref: 'c-1', name: 'м. Малин' };
const OFFICE = { ref: 'w-1', name: 'Відділення №1' };
const KEY = 'shop:order-uuid:evelin';

type Answer = { status: number; body: unknown };
type Answers = Record<string, Answer | (() => never)>;
const opened: JSDOM[] = [];
afterEach(() => { for (const dom of opened.splice(0)) dom.window.close(); });

/** The dress as the API has it now. */
const dress = (price_cents: number, available = true): Answer => ({
  status: 200, body: { ...DRESS, variants: DRESS.variants.map((v) => ({ ...v, price_cents, available: v.id === 70 && available })) },
});

/** One buyer's tab: pages opened in it share the device's storage and the tab's. */
function buyer(extra: Answers = {}) {
  const answers: Answers = {
    [`${S}/products/7`]: dress(69000),
    [`${S}/orders`]: { status: 201, body: { number: 'І-7' } },
    [`${S}/np/cities`]: { status: 200, body: { cities: [CITY] } },
    [`${S}/np/warehouses`]: { status: 200, body: { warehouses: [OFFICE] } },
    ...extra,
  };
  const seen: Array<{ url: string; body: Record<string, unknown> | null }> = [];
  const kept = { local: {} as Record<string, string>, tab: {} as Record<string, string> };
  kept.local['shop:cart:evelin'] = JSON.stringify([LINE]);

  async function open(path: string) {
    const ask = (url: string, init: { method?: string; body?: string } = {}) =>
      buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, fakeApi(answers).fetchImpl), templates: NO_TEMPLATES }).inject({
        method: (init.method ?? 'GET') as 'GET', url, ...(init.body ? { payload: init.body, headers: { 'content-type': 'application/json' } } : {}),
      });
    const page = await ask(`/evelin${path}`);
    const errors: string[] = [];
    const console = new VirtualConsole();
    let left = 0;
    console.on('jsdomError', (e: Error) => { if (/Not implemented: navigation/.test(e.message)) left++; else if (!/Not implemented/.test(e.message)) errors.push(e.message); });
    const dom = new JSDOM(page.body, { url: `https://shop.example.test/evelin${path}`, runScripts: 'outside-only', virtualConsole: console });
    opened.push(dom);
    const { window } = dom;
    for (const [k, v] of Object.entries(kept.local)) window.localStorage.setItem(k, v);
    for (const [k, v] of Object.entries(kept.tab)) window.sessionStorage.setItem(k, v);
    let offline = false;
    window.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
      seen.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
      if (offline) throw new TypeError('Failed to fetch');
      const res = await ask(String(url), init);
      return { status: res.statusCode, json: async () => res.json() };
    }) as unknown as typeof fetch;
    window.eval(SCRIPT);
    const $ = <T extends HTMLElement = HTMLInputElement>(sel: string) => window.document.querySelector(sel) as unknown as T;
    const settle = (ms = 40) => new Promise((done) => setTimeout(done, ms));
    const type = (name: string, value: string) => { $(`[name="${name}"]`).value = value; $(`[name="${name}"]`).dispatchEvent(new window.Event('input', { bubbles: true })); };
    await settle();
    return {
      window, $, settle, type, errors,
      /** How many times the script led the page elsewhere or read it anew. */
      left: () => left,
      offline: (is: boolean) => { offline = is; },
      text: (sel: string) => $(sel)?.textContent?.trim() ?? null,
      error: () => ($('[data-checkout-error]').hidden ? '' : $('[data-checkout-error]').textContent),
      values: () => ['name', 'phone', 'city', 'warehouse', 'comment'].map((n) => $(`[name="${n}"]`).value),
      async fill() {
        type('name', 'Олена Коваль'); type('phone', '067 123 45 67'); type('comment', 'Після 18:00'); type('city', 'Мал');
        await settle(360); $('[data-city-list] button').click();
        await settle(); $('[data-warehouse-list] button').click();
      },
      async send() { $('[data-submit]').click(); await settle(60); },
      leave() {
        kept.local = { ...window.localStorage } as Record<string, string>;
        kept.tab = { ...window.sessionStorage } as Record<string, string>;
      },
      ordered: () => JSON.parse(window.localStorage.getItem('shop:cart:evelin') ?? 'null')?.length === 0 && !window.sessionStorage.getItem(KEY),
    };
  }
  return { open, answers, kept, orders: () => seen.filter((x) => /\/orders$/.test(x.url)).map((x) => x.body!) };
}
const FORM = ['Олена Коваль', '067 123 45 67', CITY.name, OFFICE.name, 'Після 18:00'];

describe('the checkout form', () => {
  it('keeps what was typed through a reload and a look into the cart, until the order is made', async () => {
    const b = buyer();
    const first = await b.open('/checkout');
    await first.fill();
    first.leave();
    const again = await b.open('/checkout');
    expect(again.values()).toEqual(FORM);
    await again.send();
    expect(b.orders()).toHaveLength(1);
    expect(b.orders()[0]).toMatchObject({ delivery: { method: 'np_warehouse', city_ref: 'c-1', warehouse_ref: 'w-1' }, items: [{ variant_id: 70, quantity: 1 }] });
    expect(again.ordered()).toBe(true);
    again.leave();
    expect((await b.open('/checkout')).values()).toEqual(['', '', '', '', '']);
  });

  it('says a mistake under its own field, goes there, and takes it back as the field is typed in', async () => {
    const page = await buyer().open('/checkout');
    for (const [name, words, value] of [['name', 'Вкажіть ім’я', 'Олена Коваль'], ['phone', 'Вкажіть номер телефону', '0671234567']] as const) {
      await page.send();
      expect(page.window.document.activeElement).toBe(page.$(`[name="${name}"]`));
      expect(page.$(`[name="${name}"]`).getAttribute('aria-describedby')).toBe(`wrong-${name}`);
      expect(page.text(`#wrong-${name}`)).toContain(words);
      expect(page.error()).toBe('');
      page.type(name, value);
      expect(page.$(`#wrong-${name}`)).toBeNull();
      expect(page.$(`[name="${name}"]`).hasAttribute('aria-invalid')).toBe(false);
    }
    await page.send();
    expect(page.text('#wrong-city')).toBe('Оберіть місто зі списку.');
  });

  it('says that no such city is found, and that Nova Poshta did not answer, at the field', async () => {
    const page = await buyer({ [`${S}/np/cities`]: { status: 200, body: { cities: [] } } }).open('/checkout');
    page.type('city', 'Ззз');
    await page.settle(360);
    expect(page.text('[data-city-list]')).toContain('Такого міста не знайшли');
    page.offline(true);
    page.type('city', 'Мал');
    await page.settle(360);
    expect(page.text('#wrong-city')).toContain('Немає зв’язку з Новою Поштою');
  });

  it('says the sum is without the delivery, but not to whoever comes for the goods', async () => {
    const page = await buyer().open('/checkout');
    const note = () => [...page.window.document.querySelectorAll('p')].find((p) => p.textContent!.includes('Сума без доставки'))!;
    expect(note().hidden).toBe(false);
    page.$('[name="delivery"][value="pickup"]').click();
    expect(note().hidden).toBe(true);
  });
});

describe('an order is sent for the sum on the screen', () => {
  it('shows a price that changed under the page and sends only once it is confirmed', async () => {
    const b = buyer();
    const page = await b.open('/checkout');
    await page.fill();
    b.answers[`${S}/products/7`] = dress(75000);
    await page.send();
    expect(b.orders()).toHaveLength(0);
    expect(page.error()).toBe('Ціна змінилася: було 690 ₴, тепер 750 ₴. Перевірте суму й підтвердьте ще раз.');
    expect(page.text('[data-summary] .total')).toContain('750 ₴');
    expect([page.$('[data-submit]').disabled, page.text('[data-submit]')]).toEqual([false, 'Підтвердити замовлення']);
    await page.send();
    expect(b.orders()).toHaveLength(1);
  });

  it('names what somebody else took meanwhile, and sends nothing', async () => {
    const b = buyer();
    const page = await b.open('/checkout');
    await page.fill();
    b.answers[`${S}/products/7`] = dress(69000, false);
    await page.send();
    expect(b.orders()).toHaveLength(0);
    expect(page.error()).toContain('немає в наявності');
    expect(page.$('[data-submit]').disabled).toBe(true);
  });

  it('keeps the shop’s own refusal on the screen where the goods are there but not that many', async () => {
    const refusal = 'Немає стільки в наявності: Сукня. Зменште кількість.';
    const b = buyer({ [`${S}/orders`]: { status: 409, body: { error: refusal, code: 'out_of_stock' } } });
    const page = await b.open('/checkout');
    await page.fill();
    await page.send();
    expect([page.error(), page.$('[data-submit]').disabled]).toEqual([refusal, false]);
    expect(page.values()).toEqual(FORM);
  });

  it('says in words that there is no connection, and that nothing was sent', async () => {
    const b = buyer();
    const page = await b.open('/checkout');
    await page.fill();
    page.offline(true);
    await page.send();
    expect(b.orders()).toHaveLength(0);
    expect(page.error()).toBe('Немає зв’язку з магазином. Замовлення ще не надіслано — натисніть «Підтвердити замовлення» ще раз.');
  });

  it('sends an order that got no answer again under the same key, though its own reserve took the last one', async () => {
    const b = buyer({ [`${S}/orders`]: () => { throw new Error('down'); } });
    const page = await b.open('/checkout');
    await page.fill();
    await page.send();
    expect(page.error()).toContain('Магазин не відповів');
    page.leave();
    b.answers[`${S}/products/7`] = dress(69000, false);
    b.answers[`${S}/orders`] = { status: 200, body: { number: 'І-7' } };
    const again = await b.open('/checkout');
    expect(again.error()).toContain('лишилося без відповіді');
    expect(again.$('[data-submit]').disabled).toBe(false);
    await again.send();
    const keys = b.orders().map((o) => o.client_uuid);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect(again.ordered()).toBe(true);
  });

  it('reads itself anew when the browser gives back the page of an order already made', async () => {
    const page = await buyer().open('/checkout');
    const back = () => page.window.dispatchEvent(Object.assign(new page.window.Event('pageshow'), { persisted: true }));
    back();
    expect(page.left()).toBe(0);
    await page.fill();
    await page.send();
    expect(page.left()).toBe(1);
    back();
    expect(page.left()).toBe(2);
  });

  it('leaves the order, not the emptied checkout, behind the payment page for «назад»', async () => {
    const b = buyer({ [S]: { status: 200, body: { ...SHOP, payment_methods: ['card_online', 'cod_np'], card: CARD } } });
    const page = await b.open('/checkout');
    await page.fill();
    page.$('[name="payment"][value="card_online"]').click();
    const steps = page.window.history.length;
    await page.send();
    const key = b.orders()[0].client_uuid;
    expect(page.ordered()).toBe(true);
    expect(page.window.location.pathname).toBe(`/evelin/order/${key}`);
    // In place of the checkout, not after it.
    expect(page.window.history.length).toBe(steps);
    expect(page.$<HTMLFormElement>('form[action$="/pay"]').getAttribute('action')).toBe(`/evelin/order/${key}/pay`);
  });

  it('makes one order of an impatient double tap', async () => {
    const b = buyer();
    const page = await b.open('/checkout');
    await page.fill();
    const form = page.$<HTMLFormElement>('[data-checkout]');
    for (let i = 0; i < 2; i++) form.dispatchEvent(new page.window.Event('submit', { cancelable: true }));
    await page.settle(80);
    expect(b.orders()).toHaveLength(1);
  });
});

describe('the cart page', () => {
  it('leads to the goods and keeps a keyboard on its button when the list is drawn anew', async () => {
    const page = await buyer().open('/cart');
    expect(page.$<HTMLAnchorElement>('[data-cart-lines] a').getAttribute('href')).toBe('/evelin/p/7');
    page.$('[data-act="more-70"]').focus();
    page.$('[data-act="more-70"]').click();
    await page.settle();
    expect(page.window.document.activeElement?.getAttribute('data-act')).toBe('more-70');
    expect(page.text('[data-cart-total]')).toMatch(/1\s380 ₴/);
    page.$('[data-act="drop-70"]').focus();
    page.$('[data-act="drop-70"]').click();
    await page.settle();
    expect(page.window.document.activeElement).toBe(page.$('[data-cart-empty] a'));
  });

  it('stops at ten of one thing', async () => {
    const b = buyer();
    b.kept.local['shop:cart:evelin'] = JSON.stringify([{ ...LINE, quantity: 10 }]);
    expect((await b.open('/cart')).$('[data-act="more-70"]').disabled).toBe(true);
  });

  it('says which goods left the site, and keeps those the server only had no room to read', async () => {
    const many = Array.from({ length: 31 }, (_, i) => ({ ...LINE, variant_id: 100 + i, product_id: 100 + i, name: `Річ ${i}` }));
    const b = buyer(Object.fromEntries(many.slice(1, 30).map((l) => [`${S}/products/${l.product_id}`, {
      status: 200, body: { ...DRESS, id: l.product_id, name: l.name, variants: [{ ...DRESS.variants[0], id: l.variant_id }] },
    }])));
    b.kept.local['shop:cart:evelin'] = JSON.stringify(many);
    const page = await b.open('/cart');
    expect(page.text('[data-cart-warn]')).toContain('Річ 0 · біла · 98-104 — більше не продається');
    const left = JSON.parse(page.window.localStorage.getItem('shop:cart:evelin')!).map((l: { name: string }) => l.name);
    expect(left).toHaveLength(30);
    expect(left).toContain('Річ 30');
  });

  it('follows another tab, and is not stopped by a cart nobody can read', async () => {
    const b = buyer();
    const page = await b.open('/cart');
    page.window.localStorage.setItem('shop:cart:evelin', '[]');
    page.window.dispatchEvent(new page.window.StorageEvent('storage', { key: 'shop:cart:evelin' }));
    await page.settle();
    expect(page.$('[data-cart-empty]').hidden).toBe(false);
    b.kept.local['shop:cart:evelin'] = JSON.stringify([null, 5, { variant_id: 70 }, LINE]);
    const broken = await b.open('/cart');
    expect([broken.errors, broken.window.document.querySelectorAll('[data-cart-lines] li').length]).toEqual([[], 1]);
  });
});

describe('the broadcast cart', () => {
  const CART = {
    buyer: { name: 'Оля', handle: 'olia', asks_handle: true, contact_known: true }, live: false, hold_until: null,
    items: [{ claim_id: 1, name: DRESS.name, label: 'біла · 110', quantity: 1, price_cents: 69000, compare_at_cents: null, image_url: null, thumb_url: null }],
    total_cents: 69000, waitlist: [], orders: [],
  };

  it('keeps the typed form through «Зберегти нік» and a reload, says the sum is without delivery, and orders its claims', async () => {
    const b = buyer({ [`${S}/live/${TOKEN}`]: { status: 200, body: CART }, [`${S}/live/${TOKEN}/orders`]: { status: 201, body: {} } });
    const first = await b.open(`/l/${TOKEN}`);
    expect(first.errors).toEqual([]);
    expect(first.text('[data-live-summary]')).toContain('Сума без доставки');
    await first.fill();
    first.leave();
    const again = await b.open(`/l/${TOKEN}`);
    expect(again.values()).toEqual(FORM);
    await again.send();
    expect(b.orders()).toHaveLength(1);
    expect(b.orders()[0]).toMatchObject({ claim_ids: [1], shown_total_cents: 69000 });
    expect(b.orders()[0]).not.toHaveProperty('items');
    // The site's own cart is another order's.
    expect(JSON.parse(again.window.localStorage.getItem('shop:cart:evelin')!)).toHaveLength(1);
  });

  it('leaves the order behind the payment page too, and reads it anew without a mark of its own reload', async () => {
    const b = buyer({
      [S]: { status: 200, body: { ...SHOP, payment_methods: ['card_online', 'cod_np'], card: CARD } },
      [`${S}/live/${TOKEN}`]: { status: 200, body: CART }, [`${S}/live/${TOKEN}/orders`]: { status: 201, body: {} },
    });
    const page = await b.open(`/l/${TOKEN}`);
    await page.fill();
    page.$('[name="payment"][value="card_online"]').click();
    await page.send();
    expect(page.window.location.pathname).toBe(`/evelin/order/${b.orders()[0].client_uuid}`);
    const [left, kept] = [page.left(), page.window.sessionStorage.length];
    page.window.dispatchEvent(Object.assign(new page.window.Event('pageshow'), { persisted: true }));
    // A mark left here would make the buyer's next look into the cart no «відкрито».
    expect([page.left(), page.window.sessionStorage.length]).toEqual([left + 1, kept]);
  });
});

it('the fixtures’ shop offers what these tests choose', () => {
  expect(SHOP.delivery_methods).toEqual(['np_warehouse', 'np_postomat', 'pickup']);
});
