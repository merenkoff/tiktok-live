// Card payment on the website, as its buyer sees it (track ОП, phase ОП5): the
// way to the acquirer's page and what the order's page says before and after.
//
// Rules it keeps:
// - the card is typed only on the acquirer's page; this site only leads there;
// - the page the buyer returns to believes nothing in its address: `?paid=1` is
//   a reason to say «Перевіряємо оплату», the state is the API's;
// - an address the API gives is followed only to an acquirer's own host
//   (`ACQUIRER_ORIGINS`, `PAGE_HOSTS`), so a wrong answer never sends a buyer
//   with a card in hand to a stranger's site;
// - while money may be on its way the page says not to pay twice — after a
//   refused card and after the time ran out too, for whoever came back;
// - an order the shop sold another way is asked for no money.

import qrcode from 'qrcode-generator';
import { html, raw, uah, type Html } from './html.js';
import type { PageCtx } from './pages.js';
import type { BuyerOrder, CardPayment, Shop } from './types.js';
import { CARD_WORDS, DECLINE_WORDS } from './words.js';

// ── the way to the acquirer's page ──────────────────────────────────

/** Where a payment form may be sent; the redirect page adds the one it needs to its `form-action`. */
const ACQUIRER_ORIGINS: ReadonlySet<string> = new Set(['https://www.liqpay.ua']);
/**
 * Hosts (and their subdomains) a buyer may be sent to by address: plata by mono
 * names `pay.mbnk.biz` in its documentation and `monobank.ua` is its own.
 */
const PAGE_HOSTS = ['mbnk.biz', 'monobank.ua'];

/** What «Перейти до оплати» leads to: an address (mono), or a form to send (LiqPay). */
export type PaymentGo =
  | { kind: 'page'; url: string }
  | { kind: 'form'; action: string; origin: string; fields: Array<[string, string]> };

function httpsUrl(value: unknown): URL | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port ? url : null;
  } catch {
    return null;
  }
}

/** The API's answer to «Перейти до оплати», or null when it is not a way to an acquirer we know. */
export function paymentGo(body: unknown): PaymentGo | null {
  const answer = (body ?? {}) as { method?: unknown; action?: unknown; fields?: unknown; form_origin?: unknown };
  const url = httpsUrl(answer.action);
  if (!url) return null;
  if (answer.method === 'GET') {
    const known = PAGE_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
    return known ? { kind: 'page', url: url.href } : null;
  }
  if (answer.method !== 'POST' || !ACQUIRER_ORIGINS.has(url.origin) || answer.form_origin !== url.origin) return null;
  const fields = Object.entries((answer.fields ?? {}) as Record<string, unknown>);
  if (fields.length === 0 || fields.some(([, value]) => typeof value !== 'string')) return null;
  return { kind: 'form', action: url.href, origin: url.origin, fields: fields as Array<[string, string]> };
}

/**
 * «Переходимо до оплати…», the page between the order and the acquirer. mono's is
 * an address, opened by the page's own refresh: a redirect after a form is held
 * to `form-action` by Chrome, a refresh is not. LiqPay's is a form `shop.js`
 * sends by itself. Both have a button for whoever is still here.
 */
export function goBody(ctx: PageCtx, uuid: string, go: PaymentGo): Html {
  const page = ctx.shop.card ? CARD_WORDS[ctx.shop.card.provider].page : 'банку';
  const button =
    go.kind === 'page'
      ? html`<p><a class="btn big" href="${go.url}">Перейти до оплати</a></p>`
      : html`<form method="post" action="${go.action}" data-pay-go>
  ${go.fields.map(([name, value]) => html`<input type="hidden" name="${name}" value="${value}">`)}
  <button type="submit" class="btn big">Перейти до оплати</button>
</form>`;
  return html`<h1>Переходимо до оплати…</h1>
<p>Дані картки ви вводите на захищеній сторінці ${page}. Після оплати повернетеся сюди, до свого замовлення.</p>
${button}
<p class="muted"><a href="${ctx.root}/order/${uuid}">Повернутися до замовлення</a></p>`;
}

// ── the order's page ────────────────────────────────────────────────

/** What the order's page knows beside the order: how the buyer came to it. */
export interface OrderVisit {
  /** The key of a press made on this page: the same page pressed twice is one press. */
  press: string;
  /** Back from the acquirer's page (`?paid=1`). */
  returned: boolean;
  /** How many times the page has already asked again by itself. */
  asked: number;
  /** Why the last «Перейти до оплати» led nowhere, in the API's words. */
  refused?: string;
}

/** The page asks again every five seconds, for a minute. */
const ASK_EVERY_S = 5;
export const ASK_TIMES = 12;

/** What a frame may say around the order: all is well, the bank is still thinking, or nothing is paid. */
export type PaymentStage = 'done' | 'checking' | 'unpaid';

/** The bank is looking at the payment right now: money may move whatever else the page knows. */
const bankThinks = (card: CardPayment): boolean => card.state === 'pending' && card.decline == null;

/** The shop sold the order another way (cash, a transfer): the site asks for no money and says nothing of its time. */
function soldOtherwise(order: BuyerOrder, card: CardPayment): boolean {
  if (card.state === 'paid' || card.state === 'reversed' || bankThinks(card)) return false;
  return card.sold === true || order.status === 'shipped' || order.status === 'done';
}

/** Back from the acquirer's page, with nothing refused since: money may be on its way. */
const cameBack = (visit: OrderVisit): boolean => visit.returned && !visit.refused;

/**
 * Is the bank's word still awaited? After the return a refused card and a time
 * that ran out are waited over too: the buyer may have paid with another card on
 * the same page, or in the last seconds, and the API's «paid» comes after both.
 */
function checking(order: BuyerOrder, card: CardPayment, visit: OrderVisit): boolean {
  if (bankThinks(card)) return true;
  if (!cameBack(visit) || soldOtherwise(order, card)) return false;
  if (card.state === 'awaiting') return true;
  return (card.state === 'pending' || card.state === 'failed' || card.state === 'expired') && visit.asked < ASK_TIMES;
}

export function stageOf(order: BuyerOrder, card: CardPayment, visit: OrderVisit): PaymentStage {
  if (card.state === 'paid' || soldOtherwise(order, card)) return 'done';
  return checking(order, card, visit) ? 'checking' : 'unpaid';
}

/** The page's own refresh, while there is something to wait for. */
export function refreshOf(order: BuyerOrder, card: CardPayment, visit: OrderVisit): { seconds: number; url: string } | null {
  const waits = checking(order, card, visit) || (card.state === 'paid' && card.receipt_state === 'registering');
  if (!waits || visit.asked >= ASK_TIMES) return null;
  return { seconds: ASK_EVERY_S, url: `?paid=1&n=${visit.asked + 1}` };
}

/** «18:40» in Kyiv, with the day when it is not today: a reserve the shop gave back runs for a day. */
function kyivTill(at: string, now: number): string {
  const day = (when: Date) => when.toLocaleDateString('uk-UA', { timeZone: 'Europe/Kyiv', day: '2-digit', month: '2-digit' });
  const till = new Date(at);
  const time = till.toLocaleTimeString('uk-UA', { timeZone: 'Europe/Kyiv', hour: '2-digit', minute: '2-digit' });
  return day(till) === day(new Date(now)) ? time : `${time} ${day(till)}`;
}

function contact(shop: Shop): Html {
  if (!shop.phone) return html`Зв’яжіться з магазином.`;
  return html`Зв’яжіться з магазином: <a href="tel:${shop.phone.replace(/[^\d+]/g, '')}">${shop.phone}</a>.`;
}

function payForm(ctx: PageCtx, order: BuyerOrder, visit: OrderVisit, words: string | null): Html {
  return html`<form method="post" action="${ctx.root}/order/${order.client_uuid}/pay" data-pay>
    <input type="hidden" name="client_uuid" value="${visit.press}">
    <button type="submit" class="${words === null ? 'btn big' : 'remove'}">${words ?? html`Перейти до оплати · ${uah(order.total_cents)}`}</button>
  </form>`;
}

/** A receipt's QR code as SVG drawn here: no script, no picture from elsewhere. */
export function qrSvg(text: string): Html {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let path = '';
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) if (qr.isDark(y, x)) path += `M${x + 4} ${y + 4}h1v1h-1z`;
  }
  const size = n + 8;
  return raw(
    `<svg class="pay-qr" viewBox="0 0 ${size} ${size}" width="200" height="200" role="img" aria-label="QR-код чека" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`
  );
}

function receiptBox(card: CardPayment): Html | string {
  if (card.receipt) {
    const url = httpsUrl(card.receipt.tax_url);
    const tax = url && (url.hostname === 'tax.gov.ua' || url.hostname.endsWith('.tax.gov.ua'));
    return html`${url ? qrSvg(url.href) : ''}
  ${card.receipt.fiscal_number ? html`<p>ЧЕК № ${card.receipt.fiscal_number}</p>` : ''}
  ${url ? html`<p><a href="${url.href}" target="_blank" rel="noopener">${tax ? 'Перевірити чек на сайті ДПС' : 'Відкрити чек'}</a></p>` : ''}`;
  }
  if (card.receipt_state === 'registering') return html`<p class="muted">Чек з’явиться тут, щойно його зареєструє ДПС.</p>`;
  if (card.receipt_state === 'handover') return html`<p class="muted">Чек отримаєте разом із замовленням.</p>`;
  if (card.receipt_state === 'none') return html`<p class="muted">Це тестова оплата: гроші не списано, чека немає.</p>`;
  return '';
}

/** The payment's own box at the top of an order paid by card: what is so now, and the one thing to do about it. */
export function paymentBox(ctx: PageCtx, order: BuyerOrder, card: CardPayment, visit: OrderVisit): Html | string {
  if (soldOtherwise(order, card)) return '';
  const box = (title: string, rest: Html | string, warn = false) => html`<section class="box pay" data-pay-state="${card.state}">
  <h2${warn ? raw(' class="warn"') : ''}>${title}</h2>
  ${visit.refused ? html`<p class="warn" role="alert">${visit.refused}</p>` : ''}
  ${rest}
</section>`;
  const pay = card.can_retry ? payForm(ctx, order, visit, null) : html`<p>${contact(ctx.shop)}</p>`;

  if (card.state === 'paid') return box('Сплачено карткою', receiptBox(card));
  if (card.state === 'reversed') {
    return box('Гроші повернуто на картку', html`<p class="muted">Банк зараховує їх на ту саму картку, з якої ви платили.</p>`);
  }
  const declined = card.state === 'failed' || (card.state === 'pending' && card.decline != null);
  const why = DECLINE_WORDS[card.decline ?? 'other'] ?? DECLINE_WORDS.other;
  if (checking(order, card, visit)) {
    if (visit.asked < ASK_TIMES) {
      return box(
        'Перевіряємо оплату…',
        html`<p role="status">Це кілька секунд. Сторінка оновиться сама.</p>${
          declined ? html`
  <p>Попередню оплату банк не пропустив. ${why}</p>` : ''
        }${
          card.can_retry ? html`
  <p class="muted">Ще не оплатили?</p>
  ${payForm(ctx, order, visit, 'Повернутися до оплати')}` : ''
        }`
      );
    }
    return box(
      'Банк ще не підтвердив оплату',
      html`<p>Якщо гроші вже списано, не платіть удруге: оплата зарахується сама. Оновіть сторінку за хвилину.</p>
  <p><a href="?paid=1">Оновити</a></p>${card.can_retry ? html`
  <p class="muted">Ще не оплатили?</p>
  ${payForm(ctx, order, visit, 'Повернутися до оплати')}` : ''}`
    );
  }
  // A minute after the return the bank has said nothing better, but it still may.
  const late = cameBack(visit) ? html`<p>Якщо гроші вже списано, не платіть удруге: оплата зарахується сама. <a href="?paid=1">Перевірити ще раз</a></p>
  ` : '';
  if (declined) {
    return box('Оплата не пройшла', html`<p>${why}</p>
  ${late}${pay}`, true);
  }
  // The goods are back on sale only when the order lost them: a confirmed one keeps its own.
  const lost = order.status === 'expired' || (order.status === 'new' && !order.hold_until);
  if (card.state === 'expired' && !card.can_retry && lost) {
    return box(
      'Час на оплату минув',
      html`${late}<p>Товар повернувся в продаж. <a href="${ctx.root}/">Оформіть замовлення ще раз</a>, якщо він ще потрібен.</p>`,
      true
    );
  }
  if (card.can_retry) {
    return box(
      card.state === 'expired' ? 'Час на оплату минув' : 'Замовлення чекає на оплату',
      html`${late}${order.hold_until && card.state === 'awaiting' ? html`<p>Оплатіть до ${kyivTill(order.hold_until, ctx.now ?? Date.now())}, потім товар повернеться в продаж.</p>` : ''}
  ${pay}`
    );
  }
  return box('Замовлення не оплачено', html`${late}<p>Оплатити його на сайті зараз не можна. ${contact(ctx.shop)}</p>`, true);
}

// ── around the shop ─────────────────────────────────────────────────

/** What a request that carries the owner's test link gets (ОП-Д32): the trial, a dead link, or a link gone real. */
export type PayTest = 'on' | 'stale' | 'real';

/** The strip over every page of a trial: only whoever opened the test link sees it. */
export function payTestBar(ctx: PageCtx): Html | string {
  if (!ctx.payTest) return '';
  const words: Record<PayTest, string> = {
    on: 'Тестова оплата — бачите лише ви. Гроші не списуються.',
    stale: 'Тестове посилання застаріло, або оплату карткою вимкнено.',
    real: 'Тестове посилання вже не діє: оплата на сайті справжня, гроші спишуться.',
  };
  return html`<div class="look-bar" role="status">${words[ctx.payTest]} <a href="?pay_test=off">Вимкнути</a></div>
`;
}

/**
 * The state child payment cards (the plan's §6.3), only behind the owner's own
 * switch — which asks for the MCC the bank confirmed. No sums, no terms of the
 * programmes and no «гарантовано»: the buyer's bank decides.
 */
export function childCards(shop: Shop): Html | string {
  if (!shop.card?.child_cards) return '';
  return html`<p class="muted" data-child-cards><strong>Платіть картками дитячих виплат.</strong> Приймаємо оплату з Дія.Картки «Турбота про дитину» й інших спецрахунків, на які приходять допомога до року, єЯсла й «пакунок малюка», — карткою на сайті.${
    shop.card.old_packet ? ' Старі картки «Пакунок малюка» теж приймаємо.' : ''
  } Післяплатою на пошті ці кошти не пройдуть. Повернення — лише на ту саму картку.</p>`;
}

/** The cart's line about paying by card. */
export function cartCardLine(shop: Shop): Html | string {
  if (!shop.card) return '';
  return html`
<p class="muted">Оплатити можна карткою на сайті${shop.card.child_cards ? ' і карткою дитячих виплат' : ''}.</p>`;
}
