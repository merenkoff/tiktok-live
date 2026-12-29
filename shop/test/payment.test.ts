// Card payment on the website (track ОП, ОП5): the way to the acquirer's page
// and back. The API is faked; what is held here is that a buyer is led only to
// an acquirer's own host, that the order's page says what the API says and never
// what the address says, that nobody is told to pay twice, and that the owner's
// test link reaches the API on every call and no buyer's cache.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { StorefrontApi } from '../src/api.js';
import { paymentGo, qrSvg } from '../src/payment.js';
import { buildServer } from '../src/server.js';
import { REGISTRY } from '../src/templates/index.js';
import type { TemplateRegistry } from '../src/templates/types.js';
import type { BuyerOrder, CardPayment, Shop } from '../src/types.js';
import { CARD, NO_TEMPLATES, SHOP, fakeApi } from './fixtures.js';

const CONFIG = { apiBase: 'https://api.example.test', publicBase: 'https://shop.example.test', port: 0 };
const UUID = '0b3f2c2e-8f0b-4c55-9d7a-1a2b3c4d5e6f';
const PRESS = '6f5e4d3c-2b1a-4a7d-8c55-0b8f2c2e3f0b';
const TEST = 'Abc_def-0123456789xyzQRS';
const S = '/api/pos/public/shop/evelin';
const PAGE = 'https://pay.mbnk.biz/2412xyzABC';

const PAYS: Shop = { ...SHOP, payment_methods: ['card_online', 'cod_np'], card: CARD };

function order(card: Partial<CardPayment>, over: Partial<BuyerOrder> = {}): BuyerOrder {
  return {
    client_uuid: UUID,
    number: 'І-12',
    status: 'new',
    status_text: 'прийняте',
    created_at: '2026-12-29T10:00:00Z',
    hold_until: '2026-12-29T10:30:00Z',
    total_cents: 150000,
    payment: 'card_online',
    prepay_details: null,
    delivery: { method: 'np_warehouse', city_name: 'Малин', warehouse_name: 'Відділення №1' },
    ttn: null,
    items: [{ name: 'Сукня', label: '98-104', quantity: 1, unit_price_cents: 150000 }],
    card_payment: { state: 'awaiting', decline: null, can_retry: true, expires_at: null, receipt: null, receipt_state: null, ...card },
    ...over,
  };
}

type Answers = Parameters<typeof fakeApi>[0];

function app(answers: Answers = {}, templates: TemplateRegistry = NO_TEMPLATES) {
  const fake = fakeApi({ [S]: { status: 200, body: PAYS }, ...answers });
  const api = new StorefrontApi(CONFIG.apiBase, fake.fetchImpl);
  // Ten minutes before the fixture's hold runs out, whatever day the tests run.
  const now = () => Date.parse('2026-12-29T10:20:00Z');
  return { server: buildServer({ config: CONFIG, api, templates, now }), calls: fake.calls };
}

const orderIs = (card: Partial<CardPayment>, over: Partial<BuyerOrder> = {}): Answers => ({
  [`${S}/orders/${UUID}`]: { status: 200, body: order(card, over) },
});

const read = async (answers: Answers, query = '', templates?: TemplateRegistry) =>
  (await app(answers, templates).server.inject({ url: `/evelin/order/${UUID}${query}` })).body;

const press = (server: ReturnType<typeof app>['server'], headers: Record<string, string> = {}) =>
  server.inject({
    method: 'POST',
    url: `/evelin/order/${UUID}/pay`,
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    payload: `client_uuid=${PRESS}`,
  });

describe('«Перейти до оплати»', () => {
  it('opens the payment through the API and leads the buyer to mono\'s page, with a button for one still here', async () => {
    const { server, calls } = app({
      [`${S}/orders/${UUID}/pay`]: { status: 200, body: { method: 'GET', action: PAGE, fields: {}, form_origin: 'https://pay.mbnk.biz' } },
    });
    const res = await press(server);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(calls.at(-1)).toEqual({ url: `${S}/orders/${UUID}/pay`, method: 'POST', body: JSON.stringify({ client_uuid: PRESS }) });
    expect(res.body).toContain(`<meta http-equiv="refresh" content="0;url=${PAGE}">`);
    expect(res.body).toContain(`<a class="btn big" href="${PAGE}">Перейти до оплати</a>`);
    expect(res.body).toContain('на захищеній сторінці plata by mono');
    expect(res.body).toContain('<meta name="robots" content="noindex">');
    // An address, not a form: the page's policy lets forms go nowhere new.
    expect(res.headers['content-security-policy']).toMatch(/form-action 'self'$/);
  });

  it('sends LiqPay\'s form from a page of its own — the only one whose policy lets it', async () => {
    const form = { method: 'POST', action: 'https://www.liqpay.ua/api/3/checkout', fields: { data: 'e30=', signature: 'a"b' }, form_origin: 'https://www.liqpay.ua' };
    const { server } = app({
      [S]: { status: 200, body: { ...PAYS, card: { ...CARD, provider: 'liqpay' } } },
      [`${S}/orders/${UUID}/pay`]: { status: 200, body: form },
      ...orderIs({}),
    });
    const res = await press(server);
    expect(res.body).toContain('<form method="post" action="https://www.liqpay.ua/api/3/checkout" data-pay-go>');
    expect(res.body).toContain('<input type="hidden" name="signature" value="a&quot;b">');
    expect(res.body).not.toContain('http-equiv="refresh"');
    expect(res.headers['content-security-policy']).toMatch(/form-action 'self' https:\/\/www\.liqpay\.ua$/);
    const page = await server.inject({ url: `/evelin/order/${UUID}` });
    expect(page.headers['content-security-policy']).toMatch(/form-action 'self'$/);
  });

  it('follows no address but an acquirer\'s own', () => {
    const page = (action: unknown) => paymentGo({ method: 'GET', action, fields: {}, form_origin: 'x' });
    expect(page(PAGE)).toEqual({ kind: 'page', url: PAGE });
    expect(page('https://pay.monobank.ua/abc')).toEqual({ kind: 'page', url: 'https://pay.monobank.ua/abc' });
    for (const bad of [
      'http://pay.mbnk.biz/x',
      'https://pay.mbnk.biz.evil.example/x',
      'https://evilmbnk.biz/x',
      'https://user@pay.mbnk.biz/x',
      'https://pay.mbnk.biz:8443/x',
      'javascript:alert(1)',
      '/order/x',
      null,
    ]) expect(page(bad), String(bad)).toBeNull();
    const form = (over: object) =>
      paymentGo({ method: 'POST', action: 'https://www.liqpay.ua/api/3/checkout', fields: { data: 'x' }, form_origin: 'https://www.liqpay.ua', ...over });
    expect(form({})?.kind).toBe('form');
    expect(form({ action: 'https://evil.example/', form_origin: 'https://evil.example' })).toBeNull();
    expect(form({ form_origin: 'https://evil.example' })).toBeNull();
    expect(form({ fields: {} })).toBeNull();
    expect(form({ fields: { data: { a: 1 } } })).toBeNull();
    expect(paymentGo(null)).toBeNull();
  });

  it('says a refusal on the order\'s page in the API\'s words, with a new key for the next press', async () => {
    const { server } = app({
      [`${S}/orders/${UUID}/pay`]: { status: 409, body: { error: 'Забагато спроб <оплати>.', code: 'too_many_tries' } },
      ...orderIs({}),
    });
    const res = await press(server);
    expect(res.statusCode).toBe(409);
    expect(res.body).toContain('Забагато спроб &lt;оплати&gt;.');
    const key = /name="client_uuid" value="([0-9a-f-]{36})"/.exec(res.body)![1];
    expect(key).not.toBe(PRESS);
  });

  it('says «спробуйте за хвилину» when the API is silent or names a stranger\'s page, and never leads there', async () => {
    for (const answer of [
      () => { throw new Error('timeout'); },
      { status: 200, body: { method: 'GET', action: 'https://evil.example/pay', fields: {} } },
      { status: 502, body: null },
    ] as Array<NonNullable<Answers>[string]>) {
      const { server } = app({ [`${S}/orders/${UUID}/pay`]: answer, ...orderIs({}) });
      const res = await press(server);
      expect(res.statusCode).toBe(503);
      expect(res.body).toContain('Оплата карткою зараз недоступна. Спробуйте за хвилину.');
      expect(res.body).not.toContain('evil.example');
    }
  });

  it('shows an order paid meanwhile as paid, and an unknown one as not found', async () => {
    const paid = app({
      [`${S}/orders/${UUID}/pay`]: { status: 409, body: { error: 'Замовлення вже оплачено.', code: 'already_paid' } },
      ...orderIs({ state: 'paid', can_retry: false, receipt_state: 'handover' }),
    });
    const res = await press(paid.server);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Сплачено карткою');
    expect(res.body).not.toContain('class="warn" role="alert"');
    expect((await press(app().server)).statusCode).toBe(404);
    // The address read, not pressed (a reload), is the order's page.
    const back = await paid.server.inject({ url: `/evelin/order/${UUID}/pay?paid=1` });
    expect(back.statusCode).toBe(303);
    expect(back.headers.location).toBe(`/evelin/order/${UUID}?paid=1`);
  });
});

describe('the page of an order paid by card', () => {
  it('waits for the payment: till when, how much, one button', async () => {
    const page = await read(orderIs({}));
    expect(page).toContain('<h1>Замовлення І-12</h1>');
    expect(page).toContain('Замовлення чекає на оплату');
    expect(page).toContain('Оплатіть до 12:30, потім товар повернеться в продаж.');
    expect(page).toMatch(/<button type="submit" class="btn big">Перейти до оплати · 1.500 ₴<\/button>/);
    expect(page).toContain(`action="/evelin/order/${UUID}/pay"`);
    expect(page).not.toContain('http-equiv="refresh"');
    expect(page).toContain('plata by mono (оплата карткою, Apple Pay, Google Pay)');
  });

  it('checks for a minute after the return, by itself, then stops and says not to pay twice', async () => {
    const back = await read(orderIs({}), '?paid=1');
    expect(back).toContain('Перевіряємо оплату…');
    expect(back).toContain('<meta http-equiv="refresh" content="5;url=?paid=1&amp;n=1">');
    expect(back).toContain('Повернутися до оплати');
    // The address alone never makes an order paid.
    expect(back).not.toContain('Сплачено');
    expect(await read(orderIs({}), '?paid=1&n=11')).toContain('content="5;url=?paid=1&amp;n=12"');
    for (const n of ['12', '999']) {
      const late = await read(orderIs({}), `?paid=1&n=${n}`);
      expect(late).not.toContain('http-equiv="refresh"');
      expect(late).toContain('Якщо гроші вже списано, не платіть удруге');
    }
    // The bank is checking: there is nothing to press, whoever opened the page.
    const pending = await read(orderIs({ state: 'pending', can_retry: false }));
    expect(pending).toContain('Перевіряємо оплату…');
    expect(pending).toContain('http-equiv="refresh"');
    expect(pending).not.toContain('data-pay>');
  });

  it('says why the card was refused, and lets the buyer try again', async () => {
    for (const state of ['failed', 'pending'] as const) {
      const page = await read(orderIs({ state, decline: 'insufficient_funds' }));
      expect(page).toContain('Оплата не пройшла');
      expect(page).toContain('На картці недостатньо коштів');
      expect(page).toContain('Перейти до оплати · ');
      expect(page).not.toContain('http-equiv="refresh"');
    }
    const child = await read(orderIs({ state: 'failed', decline: 'card_restricted' }));
    expect(child).toContain('картка дитячих виплат');
    // A kind this storefront does not know yet.
    const odd = await read(orderIs({ state: 'failed', decline: 'brand_new' as CardPayment['decline'], can_retry: false }));
    expect(odd).toContain('Банк не назвав причини');
    expect(odd).toContain('<a href="tel:+380671234567">');
  });

  it('waits after the return over a refused card and a time run out: the money may be on its way', async () => {
    // Refused once, paid with another card on the same page; the bank's word is not here yet.
    for (const state of ['failed', 'pending'] as const) {
      const back = await read(orderIs({ state, decline: 'insufficient_funds' }), '?paid=1');
      expect(back).toContain('Перевіряємо оплату…');
      expect(back).toContain('content="5;url=?paid=1&amp;n=1"');
      expect(back).toContain('Попередню оплату банк не пропустив. На картці недостатньо коштів');
      expect(back).toContain('Повернутися до оплати');
      expect(back).not.toContain('Перейти до оплати · ');
      const late = await read(orderIs({ state, decline: 'insufficient_funds' }), '?paid=1&n=12');
      expect(late).not.toContain('http-equiv="refresh"');
      expect(late).toContain('Оплата не пройшла');
      expect(late).toContain('Якщо гроші вже списано, не платіть удруге');
      expect(late).toContain('Перейти до оплати · ');
    }
    // Paid in the last seconds: the clock ran out before the notification.
    const over = orderIs({ state: 'expired', can_retry: false }, { hold_until: null });
    const back = await read(over, '?paid=1');
    expect(back).toContain('Перевіряємо оплату…');
    expect(back).toContain('http-equiv="refresh"');
    expect(back).not.toContain('Оформіть замовлення ще раз');
    const late = await read(over, '?paid=1&n=12');
    expect(late).not.toContain('http-equiv="refresh"');
    expect(late.indexOf('не платіть удруге')).toBeGreaterThan(0);
    expect(late.indexOf('не платіть удруге')).toBeLessThan(late.indexOf('Оформіть замовлення ще раз'));
  });

  it('asks for no money for an order the shop sold another way', async () => {
    const sold: Array<[Partial<CardPayment>, Partial<BuyerOrder>]> = [
      [{ state: 'expired', sold: true }, { status: 'new', hold_until: null }],
      [{ state: 'awaiting', sold: true }, { status: 'packed', status_text: 'зібране', hold_until: null }],
      // An API older than `sold`: the parcel has left.
      [{ state: 'failed', decline: 'other' }, { status: 'shipped', status_text: 'відправлене', hold_until: null, ttn: '20450000000001' }],
    ];
    for (const [card, over] of sold) {
      for (const query of ['', '?paid=1']) {
        const page = await read(orderIs({ can_retry: false, ...card }, over), query);
        expect(page).toContain('<h1>Дякуємо! Замовлення І-12</h1>');
        expect(page).not.toContain('data-pay-state');
        expect(page).not.toContain('повернувся в продаж');
        expect(page).not.toContain('http-equiv="refresh"');
      }
    }
    // Confirmed, unsold and not payable here: it keeps its goods, and the page does not say otherwise.
    const kept = await read(orderIs({ state: 'expired', can_retry: false, sold: false }, { status: 'confirmed', hold_until: null }));
    expect(kept).toContain('Замовлення не оплачено');
    expect(kept).not.toContain('повернувся в продаж');
    // The bank is checking a payment of a sold order: money may still move.
    expect(await read(orderIs({ state: 'pending', can_retry: false, sold: true }))).toContain('Перевіряємо оплату…');
  });

  it('names the day of a deadline that is not today', async () => {
    expect(await read(orderIs({}, { hold_until: '2026-12-30T10:30:00Z' }))).toContain('Оплатіть до 12:30 30.12, потім');
    // Kyiv's day, not UTC's: 22:30Z is already tomorrow.
    expect(await read(orderIs({}, { hold_until: '2026-12-29T22:30:00Z' }))).toContain('Оплатіть до 00:30 30.12, потім');
  });

  it('is over when the time is, and closed when the shop no longer takes it', async () => {
    const over = await read(orderIs({ state: 'expired', can_retry: false }, { hold_until: null }));
    expect(over).toContain('Час на оплату минув');
    expect(over).toContain('Оформіть замовлення ще раз');
    expect(over).not.toContain('data-pay>');
    const closed = await read(orderIs({ can_retry: false }, { status: 'cancelled', status_text: 'скасоване', hold_until: null }));
    expect(closed).toContain('Замовлення не оплачено');
    expect(await read(orderIs({ state: 'reversed', can_retry: false }))).toContain('Гроші повернуто на картку');
  });

  it('shows the receipt as its QR code, its number and the tax service\'s page', async () => {
    const tax = 'https://cabinet.tax.gov.ua/cashregs/check?id=TEST123&fn=4000000001&sm=1500.00';
    const page = await read(
      orderIs({ state: 'paid', can_retry: false, receipt: { fiscal_number: 'TEST123', tax_url: tax }, receipt_state: 'registered' }),
      '?paid=1'
    );
    expect(page).toContain('<h1>Дякуємо! Замовлення І-12</h1>');
    expect(page).toContain('Сплачено карткою');
    expect(page).toContain('<svg class="pay-qr"');
    expect(page).toContain('ЧЕК № TEST123');
    expect(page).toContain(`href="${tax.replace(/&/g, '&amp;')}" target="_blank" rel="noopener">Перевірити чек на сайті ДПС</a>`);
    expect(page).not.toContain('http-equiv="refresh"');
    // Drawn here: nothing of the text inside, and the same text is the same code.
    expect(qrSvg(tax).value).not.toContain('tax.gov.ua');
    expect(qrSvg(tax).value).toBe(qrSvg(tax).value);
    // Not an address: a number without a link or a code.
    const bad = await read(orderIs({ state: 'paid', receipt: { fiscal_number: '1', tax_url: 'javascript:alert(1)' }, receipt_state: 'registered' }));
    expect(bad).not.toContain('javascript:');
    expect(bad).not.toContain('pay-qr');
  });

  it('promises no receipt it will not have', async () => {
    const soon = await read(orderIs({ state: 'paid', can_retry: false, receipt_state: 'registering' }));
    expect(soon).toContain('Чек з’явиться тут');
    expect(soon).toContain('http-equiv="refresh"');
    const later = await read(orderIs({ state: 'paid', can_retry: false, receipt_state: 'handover' }));
    expect(later).toContain('Чек отримаєте разом із замовленням');
    expect(later).not.toContain('http-equiv="refresh"');
    expect(await read(orderIs({ state: 'paid', can_retry: false, receipt_state: 'none' }))).toContain('гроші не списано, чека немає');
    // A shop that registers no receipts: nothing is said and nothing is waited for.
    const none = await read(orderIs({ state: 'paid', can_retry: false, receipt_state: null }));
    expect(none).toContain('Сплачено карткою');
    expect(none).not.toMatch(/чек/i);
    expect(none).not.toContain('http-equiv="refresh"');
  });
});

describe('before the order', () => {
  it('offers the card at the checkout with its own words about the hold, and in the cart', async () => {
    const { server } = app();
    const page = (await server.inject({ url: '/evelin/checkout' })).body;
    expect(page).toMatch(/value="card_online" checked> <span>plata by mono \(оплата карткою, Apple Pay, Google Pay\)<\/span>/);
    expect(page).toContain('data-card-words="Після підтвердження відкриється сторінка оплати plata by mono. Оплатіть протягом 30 хв');
    expect(page).not.toContain('data-child-cards');
    expect((await server.inject({ url: '/evelin/cart' })).body).toContain('Оплатити можна карткою на сайті.');
  });

  it('says the child payment cards only behind the owner\'s switch', async () => {
    const { server } = app({ [S]: { status: 200, body: { ...PAYS, card: { ...CARD, child_cards: true, old_packet: true } } } });
    for (const url of ['/evelin/checkout', '/evelin/info']) {
      const page = (await server.inject({ url })).body;
      expect(page, url).toContain('Платіть картками дитячих виплат.');
      expect(page, url).toContain('Старі картки «Пакунок малюка»');
    }
    expect((await server.inject({ url: '/evelin/cart' })).body).toContain('і карткою дитячих виплат');
  });

  it('offers no card it cannot lead to: an API without `card`, or an acquirer this storefront does not know', async () => {
    for (const card of [undefined, null, { ...CARD, provider: 'newbank' }]) {
      const { server } = app({ [S]: { status: 200, body: { ...PAYS, payment_methods: ['cod_np', 'card_online', 'barter'], card } } });
      const page = (await server.inject({ url: '/evelin/checkout' })).body;
      expect(page).not.toContain('card_online');
      expect(page).not.toContain('barter');
      expect(page).toContain('value="cod_np" checked');
    }
  });
});

// ЕФ10-Г (TechDocs/POS_LIVE_DESK.md §21.12): the cart of a broadcast or of the
// till is the same checkout, so the card comes there with ОП5 — and the owner's
// test link reaches the API with the cart's order too.
describe('the broadcast cart (ЕФ10-Г)', () => {
  const TOKEN = 'Till_cart-0123456789abcd';
  const CART = {
    buyer: { name: 'Оля', asks_handle: false, contact_known: true },
    items: [
      {
        claim_id: 21, product_id: 7, variant_id: 70, name: 'Сукня', label: '98', quantity: 1,
        price_cents: 60000, compare_at_cents: 69000, image_url: null, thumb_url: null,
      },
    ],
    total_cents: 60000,
    live: false,
    hold_until: '2026-12-30T16:00:00.000Z',
    waitlist: [],
    orders: [],
  };
  const LIVE = `${S}/live/${TOKEN}`;

  it('offers the card on the cart, with the words about the hold, and the script goes on to pay after a card order', async () => {
    const { server } = app({ [LIVE]: { status: 200, body: CART } });
    const page = (await server.inject({ url: `/evelin/l/${TOKEN}` })).body;
    expect(page).toContain(`data-live-token="${TOKEN}"`);
    expect(page).toMatch(/value="card_online" checked> <span>plata by mono/);
    expect(page).toContain('data-card-words="Після підтвердження відкриється сторінка оплати plata by mono.');
    // One submit handler for the site's checkout and the cart: a card order goes on to `/order/<uuid>/pay`.
    const script = readFileSync(fileURLToPath(new URL('../public/shop.js', import.meta.url)), 'utf8');
    const submit = script.slice(script.indexOf("var url = formLive ? root + '/api/live/'"));
    expect(submit.indexOf("payload.payment === 'card_online'")).toBeGreaterThan(0);
    expect(submit.indexOf('goPay(key)')).toBeGreaterThan(submit.indexOf("payload.payment === 'card_online'"));
  });

  it('offers no card on the cart where the shop does not', async () => {
    const { server } = app({ [S]: { status: 200, body: SHOP }, [LIVE]: { status: 200, body: CART } });
    expect((await server.inject({ url: `/evelin/l/${TOKEN}` })).body).not.toContain('card_online');
  });

  it('carries the owner\'s test link with the cart and its order, and only for them', async () => {
    const { server, calls } = app({
      [S]: { status: 200, body: SHOP },
      [`${S}#test`]: { status: 200, body: { ...PAYS, card: { ...CARD, testing: true } } },
      [LIVE]: { status: 200, body: CART },
      [`${LIVE}/orders`]: { status: 201, body: {} },
    });
    const cookie = `shop_pay_test=${TEST}`;
    const opened = await server.inject({ url: `/evelin/l/${TOKEN}`, headers: { cookie } });
    expect(opened.body).toContain('value="card_online"');
    expect(opened.body).toContain('Тестова оплата');
    expect((await server.inject({ url: `/evelin/l/${TOKEN}` })).body).not.toContain('card_online');
    calls.length = 0;
    await server.inject({ method: 'POST', url: `/evelin/api/live/${TOKEN}/orders`, headers: { cookie }, payload: { a: 1 } });
    expect(calls.find((c) => c.url.endsWith(`/live/${TOKEN}/orders`))?.payTest).toBe(TEST);
  });
});

describe('the owner\'s test link (?pay_test=)', () => {
  const TRIAL: Answers = {
    [S]: { status: 200, body: SHOP },
    [`${S}#test`]: { status: 200, body: { ...PAYS, card: { ...CARD, testing: true } } },
    [`${S}/orders`]: { status: 201, body: {} },
    [`${S}/orders/${UUID}/pay`]: { status: 200, body: { method: 'GET', action: PAGE, fields: {} } },
    ...orderIs({}),
  };

  it('keeps the trial for a day on this store alone, says so on every page, and never in a cache', async () => {
    const { server, calls } = app(TRIAL);
    const opened = await server.inject({ url: `/evelin/checkout?pay_test=${TEST}` });
    expect(opened.headers['set-cookie']).toBe(`shop_pay_test=${TEST}; Max-Age=86400; Path=/evelin; SameSite=Lax; HttpOnly; Secure`);
    expect(opened.body).toContain('Тестова оплата — бачите лише ви. Гроші не списуються.');
    expect(opened.body).toContain('value="card_online"');
    const home = await server.inject({ url: '/evelin/', headers: { cookie: `x=1; shop_pay_test=${TEST}` } });
    expect(home.headers['cache-control']).toBe('private, no-store');
    expect(home.body).toContain('Тестова оплата');
    expect(home.body).toContain('<meta name="robots" content="noindex">');
    // A buyer beside it gets the shop as buyers have it.
    const buyer = await server.inject({ url: '/evelin/checkout' });
    expect(buyer.body).not.toContain('card_online');
    expect(buyer.body).not.toContain('Тестова');

    calls.length = 0;
    const cookie = `shop_pay_test=${TEST}`;
    await server.inject({ method: 'POST', url: '/evelin/api/orders', headers: { cookie }, payload: { a: 1 } });
    await press(server, { cookie });
    await server.inject({ url: `/evelin/order/${UUID}`, headers: { cookie } });
    for (const path of ['', '/orders', `/orders/${UUID}/pay`, `/orders/${UUID}`]) {
      const asked = calls.filter((c) => c.url === `${S}${path}`);
      expect(asked.length, path).toBeGreaterThan(0);
      expect(asked.every((c) => c.payTest === TEST), path).toBe(true);
    }
  });

  it('is dropped by «Вимкнути», and is not believed once it is dead or the payment is real', async () => {
    const { server } = app(TRIAL);
    const off = await server.inject({ url: '/evelin/?pay_test=off', headers: { cookie: `shop_pay_test=${TEST}` } });
    expect(off.headers['set-cookie']).toBe('shop_pay_test=; Max-Age=0; Path=/evelin; SameSite=Lax; HttpOnly; Secure');
    expect(off.body).not.toContain('look-bar');

    const dead = await app({ [S]: { status: 200, body: SHOP } }).server.inject({ url: `/evelin/?pay_test=${TEST}` });
    expect(dead.headers['set-cookie']).toBeUndefined();
    expect(dead.body).toContain('Тестове посилання застаріло');

    const real = await app().server.inject({ url: '/evelin/', headers: { cookie: `shop_pay_test=${TEST}` } });
    expect(real.body).toContain('оплата на сайті справжня, гроші спишуться');
    expect(real.body).not.toContain('Гроші не списуються');

    const junk = await app(TRIAL).server.inject({ url: '/evelin/?pay_test=%3Cscript%3E' });
    expect(junk.body).not.toContain('look-bar');
  });

  it('follows the store to its own domain', async () => {
    const { server } = app({
      [S]: { status: 200, body: { ...PAYS, domain: 'kids.example' } },
      '/api/pos/public/shop-domain/kids.example': { status: 200, body: { code: 'evelin', host: 'kids.example', primary_host: 'kids.example' } },
      [`${S}#test`]: { status: 200, body: { ...PAYS, domain: 'kids.example', card: { ...CARD, testing: true } } },
    });
    const moved = await server.inject({ url: `/evelin/?pay_test=${TEST}` });
    expect(moved.headers.location).toBe(`https://kids.example/?pay_test=${TEST}`);
    const own = await server.inject({ url: `/?pay_test=${TEST}`, headers: { host: 'kids.example' } });
    expect(own.headers['set-cookie']).toContain('; Path=/; ');
  });
});

describe('«Книжка-казка» around an order paid by card', () => {
  const VIBER: Answers = { [S]: { status: 200, body: { ...PAYS, viber: 'https://invite.viber.com/?g2=abc', tiktok: 'evelin.kids' } } };
  const book = (card: Partial<CardPayment>, query = '') => read({ ...VIBER, ...orderIs(card) }, query, REGISTRY);

  it('ends the tale only when it is paid', async () => {
    const paid = await book({ state: 'paid', can_retry: false, receipt_state: 'handover' });
    expect(paid).toContain('От і казці кінець');
    expect(paid).toContain('Отримаєте посилку');
    const waits = await book({}, '?paid=1');
    expect(waits).toContain('банк підтверджує оплату');
    expect(waits).toContain('http-equiv="refresh"');
    const refused = await book({ state: 'failed', decline: 'bank_declined' });
    for (const page of [waits, refused, await book({})]) {
      expect(page).not.toContain('молодець');
      expect(page).not.toContain('Отримаєте посилку');
    }
    const sold = await book({ state: 'expired', can_retry: false, sold: true });
    expect(sold).toContain('От і казці кінець');
    expect(sold).not.toContain('Якщо щось не так з оплатою');
    expect(refused).toContain('Якщо щось не так з оплатою, напишіть нам.');
    expect(refused).not.toContain('ev-signoff');
  });

  it('draws the way to the payment as a checkout page, without the channels', async () => {
    const { server } = app({ ...VIBER, [`${S}/orders/${UUID}/pay`]: { status: 200, body: { method: 'GET', action: PAGE, fields: {} } } }, REGISTRY);
    const page = (await press(server)).body;
    expect(page).toContain('ev-k-checkout');
    expect(page).toContain(`<meta http-equiv="refresh" content="0;url=${PAGE}">`);
    expect(page).not.toContain('ev-social');
  });
});
