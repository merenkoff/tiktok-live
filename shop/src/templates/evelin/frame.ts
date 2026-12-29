// «Evelin Kids» — the frame every page of the store is drawn in (track ПШ), the
// base pages included: the head, a header with the brand's wordmark, «Зміст» —
// a menu that opens without a script (`<details>`) and ends with the shop's
// channels — the cart with its count, and a footer with the shop's contacts.
//
// The owner asked for the channels and «a broadcast is on» to be in plain
// sight. The frame's part of the answer (`parts.ts`): while a broadcast is on,
// a bookmark under the header's row on every page; before the footer, «Ми в
// мережах» as the last page of every page but the checkout. The frame says what
// page it is drawing (`PageKind`), so both can step aside for a form.
//
// The hooks `shop.js` reads in the frame — `body[data-store][data-root]` and
// `[data-cart-count]` — are the base layout's, kept here (contract test).
//
// Every page carries the night theme beside the day one (the plan's §19):
// `theme.js` in its head, the moon that switches the theme and the wordmark for
// a dark sky. Which of the two a person sees is decided on their device — the
// page stays one for everybody, with no cookie and no word from the server.

import { html, jsonForScript, raw, type Html } from '../../html.js';
import { broadcastOn, canonical, hasReservePage, preloadPicture, refreshTag, topCategories, type LayoutOpts, type PageCtx } from '../../pages.js';
import { payTestBar, type PaymentStage } from '../../payment.js';
import { hasAbout } from './extra.js';
import type { LiveVerifyInfo } from '../../types.js';
import { paymentWords } from '../../words.js';
import { channels, roomOf, type Channel } from './channels.js';
import { airRibbon, contents, lastPage, news, pageEnd } from './parts.js';

export const BRAND = 't/evelin/brand';

/**
 * Card payment on the site goes through plata by mono, monobank's internet
 * acquiring. The words are the ones its brand book gives for the name without a
 * logo: the name never alone, the ways to pay beside it, and never «monobank» —
 * a card of any bank pays (monobank.ua/knowledge-base/acquiring/online/brandbook,
 * read 2026-12-29). Until the storefront may offer it (`card_online`) they say it
 * is being connected, never that it works.
 */
export function cardPay(ctx: PageCtx): Html | undefined {
  if (!ctx.shop.offer) return undefined;
  if (ctx.shop.card?.provider === 'liqpay') return html`<p class="ev-cardpay">${paymentWords(ctx.shop, 'card_online')}</p>`;
  const on = ctx.shop.payment_methods.includes('card_online');
  return html`<p class="ev-cardpay">${on ? '' : 'Підключаємо '}<strong>plata by mono</strong> (оплата карткою, Apple Pay, Google Pay)</p>`;
}

/** Day or night: decided on the device, before the page is painted (loaded in the head, never deferred). */
export const THEME_SCRIPT = 't/evelin/theme.js';

/** What page the frame is drawing — its own pages say (`opts.kind`), the base ones are known by their address. */
export type PageKind = 'home' | 'list' | 'product' | 'cart' | 'checkout' | 'live' | 'order' | 'info' | 'other';

const KINDS: ReadonlySet<string> = new Set(['home', 'list', 'product', 'cart', 'checkout', 'live', 'order', 'info', 'other']);

export function kindOf(opts: Pick<LayoutOpts, 'kind' | 'ogType' | 'path'>): PageKind {
  if (opts.kind && KINDS.has(opts.kind)) return opts.kind as PageKind;
  if (opts.ogType === 'product') return 'product';
  if (opts.path === '/cart') return 'cart';
  // A broadcast buyer's own cart (`/l/<token>`) carries the checkout form: it is filed with the checkout.
  if (opts.path === '/checkout' || opts.path.startsWith('/l/')) return 'checkout';
  if (opts.path === '/live') return 'live';
  if (opts.path.startsWith('/order/')) return 'order';
  if (opts.path === '/info') return 'info';
  return 'other';
}

/**
 * What the frame knows about the broadcast (`data.frame` reads it before every
 * page): is one on, does the shop keep reservations at all (then «Мої резерви
 * з ефіру» is a page), and where to watch. A PREVIEW of the template (`?look=`)
 * may be shown «as if on air» (`?demo=live`); a buyer's page never is — the
 * server gives it no such state.
 */
export interface Air {
  on: boolean;
  /**
   * The broadcast's chat is read for the goods' codes. Without it («коди
   * продажу» are not set up) a broadcast is on all the same, but no page may
   * tell a buyer to write a code there.
   */
  codes: boolean;
  /** «Мої резерви» can open a cart now: by a code in that chat, or by the nick alone. */
  finds: boolean;
  /** The API answered whether a broadcast is on. Without its word the page says neither «ефір» nor «ефіру немає». */
  known: boolean;
  /** `/live` — «Мої резерви з ефіру» — exists for this shop. */
  reserves: boolean;
  /** The broadcast room in TikTok, or null for a shop that named no account. */
  room: string | null;
}

export function airOf(ctx: PageCtx): Air {
  const info = ctx.blocks.live as LiveVerifyInfo | null | undefined;
  const shown = ctx.demo === 'live';
  const reserves = shown || (!!info && hasReservePage(info));
  const codes = shown || info?.live === true;
  return {
    on: shown || (!!info && broadcastOn(info)),
    codes,
    finds: reserves && (codes || info?.nick_cart === true),
    known: shown || !!info,
    reserves,
    room: roomOf(ctx.shop),
  };
}

/** What the frame's own parts are drawn with: the page, the broadcast, the channels. */
export interface FrameInfo {
  kind: PageKind;
  air: Air;
  links: Channel[];
  /** An order paid by card: how it stands (ОП5). */
  payment?: PaymentStage;
}

export const ICON = {
  menu: raw('<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>'),
  search: raw('<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m16 16 4.5 4.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>'),
  bag: raw('<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M5.5 8.5h13l-1 11.5h-11z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M9 8.5V7a3 3 0 0 1 6 0v1.5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>'),
  moon: raw('<svg class="ev-moon" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M20 13.6A8 8 0 1 1 10.4 4a6.3 6.3 0 0 0 9.6 9.6z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>'),
  sun: raw('<svg class="ev-sun" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M5.6 18.4l1.6-1.6M16.8 7.2l1.6-1.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>'),
};

/**
 * The strip over a preview (`?look=<id>`): only whoever opened the link sees
 * it, and the pages under it stay out of search and every cache. It names what
 * is being looked at and keeps one tap away the state a buyer's page shows only
 * while a broadcast is really on (`?demo=live`). The store's own template is
 * kept as such a look for its owner (ПШ-Д39); buyers never get here.
 */
function previewBar(ctx: PageCtx): Html | string {
  if (!ctx.look) return '';
  const on = ctx.demo === 'live';
  return html`<div class="look-bar ev-preview" role="status">
  <span>Перегляд «${ctx.template.title ?? ctx.look}» — бачите лише ви.</span>
  <a href="?demo=${on ? 'off' : 'live'}">${on ? 'Показати без ефіру' : 'Показати, як під час ефіру'}</a>
  <a href="?look=off">Повернутися до сайту</a>
</div>
`;
}

/** The frame of every page of the store: what each of its buyers gets. */
export function evelinLayout(ctx: PageCtx, opts: LayoutOpts): Html {
  const { shop, root } = ctx;
  const url = canonical(ctx, opts.path);
  const description = (opts.description ?? `${shop.name} — магазин дитячого одягу.`).slice(0, 300);
  // The share picture: the product's photo on a product page, else the brand's frame — on the store's canonical host.
  const share = opts.image ?? `${new URL(ctx.canonicalBase).origin}${ctx.asset(`${BRAND}/og-evelin.png`)}`;
  const tops = topCategories(shop);
  const phoneDigits = shop.phone?.replace(/[^\d+]/g, '') ?? '';
  const info: FrameInfo = { kind: kindOf(opts), air: airOf(ctx), links: channels(shop), payment: opts.payment };
  // The look («Казкова шафа») and its variant («Книжка-казка») are the stylesheets' own names for themselves.
  // The wordmark for a dark sky stands before the day one; the stylesheet shows one of the two. Both are lazy, in the
  // header too, so the hidden one is never fetched — the night one by day, the day one at night.
  const nightMark = (width: number, height: number, alt: string): Html =>
    html`<img class="ev-wm-night" src="${ctx.asset(`${BRAND}/evelin-wordmark-on-dark.svg`)}" alt="${alt}" width="${width}" height="${height}" loading="lazy">`;
  const classes = ['ev', 'ev-kazka', 'ev-v-knyzhka', `ev-k-${info.kind}`, `ev-page-${opts.ogType ?? 'website'}`, info.air.on ? 'ev-on-air' : '']
    .filter(Boolean)
    .join(' ');
  return html`<!doctype html>
<html lang="uk">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${opts.title}</title>
<meta name="description" content="${description}">
${opts.noindex || ctx.look || ctx.payTest ? raw('<meta name="robots" content="noindex">') : html`<link rel="canonical" href="${url}">`}${refreshTag(opts)}
<meta property="og:site_name" content="${shop.name}">
<meta property="og:title" content="${opts.title}">
<meta property="og:description" content="${description}">
<meta property="og:type" content="${opts.ogType ?? 'website'}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${share}">
<meta name="theme-color" content="#F7EFE3">
<script src="${ctx.asset(THEME_SCRIPT)}"></script>
<link rel="icon" href="${ctx.asset(`${BRAND}/favicon.svg`)}" type="image/svg+xml">
<link rel="icon" href="${ctx.asset(`${BRAND}/favicon-32.png`)}" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="${ctx.asset(`${BRAND}/apple-touch-icon.png`)}">
${ctx.template.fonts.map((font) => html`<link rel="preload" href="${ctx.asset(font)}" as="font" type="font/woff2" crossorigin>`)}${preloadPicture(opts)}
<link rel="stylesheet" href="${ctx.asset('shop.css')}">
${ctx.template.styles.map((style) => html`<link rel="stylesheet" href="${ctx.asset(style)}">`)}
${(opts.jsonLd ?? []).map((ld) => html`<script type="application/ld+json">${jsonForScript(ld)}</script>`)}
<script src="${ctx.asset('shop.js')}" defer></script>
${ctx.template.scripts.map((script) => html`<script src="${ctx.asset(script)}" defer></script>`)}
</head>
<body class="${classes}" data-store="${shop.code}" data-root="${root}">
${previewBar(ctx)}${payTestBar(ctx)}<header class="ev-top">
  <div class="ev-wrap ev-top-row">
    <div class="ev-lead">
    <details class="ev-menu">
      <summary aria-label="Зміст">${ICON.menu}</summary>
      <nav class="ev-menu-panel" aria-label="Зміст">
        <a href="${root}/">Головна</a>
        ${tops.map((c) => html`<a href="${root}/c/${c.id}"${c.id === opts.activeTag ? raw(' aria-current="page"') : ''}>${c.name}</a>`)}
        ${info.air.reserves
          ? html`<a class="ev-menu-air" href="${root}/live"${info.kind === 'live' ? raw(' aria-current="page"') : ''}>Мої резерви з ефіру${
              info.air.on ? raw(' <span class="ev-dot" aria-hidden="true"></span>') : ''
            }</a>`
          : ''}
        <a href="${root}/size-chart"${opts.path === '/size-chart' ? raw(' aria-current="page"') : ''}>Таблиця розмірів</a>
        <a href="${root}/info"${info.kind === 'info' ? raw(' aria-current="page"') : ''}>Доставка, оплата й повернення</a>${hasAbout(shop) ? html`
        <a href="${root}/about"${opts.path === '/about' ? raw(' aria-current="page"') : ''}>Про нас</a>` : ''}
        ${shop.phone ? html`<a href="tel:${phoneDigits}">${shop.phone}</a>` : ''}
        ${contents(info, shop.storefront?.live ? info.air.room : null)}
      </nav>
    </details>
    <button class="ev-icon ev-theme" type="button" data-theme-toggle aria-label="Нічна тема" aria-pressed="false" hidden>${ICON.moon}${ICON.sun}</button>
    </div>
    <a class="ev-brand" href="${root}/" aria-label="${shop.name} — на головну">${nightMark(160, 91, shop.name)}<img src="${ctx.asset(`${BRAND}/evelin-wordmark.svg`)}" alt="${shop.name}" width="160" height="91" loading="lazy"></a>
    <div class="ev-actions">
      <a class="ev-icon" href="${root}/search" aria-label="Пошук">${ICON.search}</a>
      <a class="ev-icon ev-cart" href="${root}/cart" aria-label="Кошик">${ICON.bag}<span class="cart-count" data-cart-count hidden></span></a>
    </div>
  </div>
  ${tops.length
    ? html`<nav class="ev-cats" aria-label="Категорії"><div class="ev-wrap">${tops.map(
        (c) => html`<a href="${root}/c/${c.id}"${c.id === opts.activeTag ? raw(' aria-current="page"') : ''}>${c.name}</a>`
      )}</div></nav>`
    : ''}
  ${airRibbon(ctx, info.air, info.kind)}
</header>
${news(shop, info.kind === 'home' && opts.path === '/')}<main class="ev-main wrap">
${opts.body}
${pageEnd(ctx, info)}</main>
${lastPage(info)}<footer class="ev-foot">
  <div class="ev-wrap ev-foot-row">
    <div class="ev-foot-brand">
      ${nightMark(128, 73, '')}<img src="${ctx.asset(`${BRAND}/evelin-wordmark.svg`)}" alt="" width="128" height="73" loading="lazy">
      <p>Магазин дитячого одягу</p>
    </div>
    <div class="ev-foot-col">
      ${shop.phone ? html`<a href="tel:${phoneDigits}">${shop.phone}</a>` : ''}
      ${shop.email ? html`<a href="mailto:${shop.email}">${shop.email}</a>` : ''}
      ${shop.address ? html`<span>${shop.address}</span>` : ''}
      <a href="${root}/info">Доставка, оплата й повернення</a>
      <a href="${root}/size-chart">Таблиця розмірів</a>${hasAbout(shop) ? html`
      <a href="${root}/about">Про нас</a>` : ''}
      ${info.air.reserves ? html`<a href="${root}/live">Мої резерви з ефіру</a>` : ''}
    </div>${shop.seller || shop.offer
      ? html`
    <div class="ev-foot-col">
      ${shop.seller ? html`<a href="${root}/info#seller">Продавець: ${shop.seller.name}</a>` : ''}
      ${shop.offer ? html`<a href="${root}/offer">Публічна оферта</a>` : ''}
      ${cardPay(ctx) ?? ''}
    </div>`
      : ''}
  </div>
  <p class="ev-wrap ev-credit">Магазин працює на <a href="https://the-live.shop/pos" rel="noopener">The Live Shop</a></p>
</footer>
</body>
</html>`;
}
