// «Evelin Kids» — the frame every page of the store is drawn in (track ПШ):
// the head, a header with the brand's wordmark, a menu that opens without a
// script (`<details>`), the cart with its count, and a footer with the shop's
// contacts and channels.
//
// The owner chose the look «Казкова шафа» (2026-12-10) and asked for the
// channels and «a broadcast is on» to be in plain sight. How that is done is
// what the four VARIANTS differ in (`variants.ts`): the frame leaves them
// places to draw in — under the header, before the footer, fixed to the screen —
// and says what page it is drawing (`PageKind`), so a variant's bar can step
// aside on the checkout.
//
// The hooks `shop.js` reads in the frame — `body[data-store][data-root]` and
// `[data-cart-count]` — are the base layout's, kept here (contract test).

import { html, jsonForScript, raw, type Html } from '../../html.js';
import { canonical, preloadPicture, topCategories, type LayoutOpts, type PageCtx } from '../../pages.js';
import type { LiveVerifyInfo } from '../../types.js';
import { CHANNEL_ICON, channels, tiktokOf, type Channel } from './channels.js';

export const BRAND = 't/evelin/brand';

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
 * з ефіру» is a page), and where to watch. A preview may be shown «as if on
 * air» (`?demo=live`) — the owner chooses a design without waiting for one.
 */
export interface Air {
  on: boolean;
  /** `/live` — «Мої резерви з ефіру» — exists for this shop. */
  reserves: boolean;
  /** The broadcast room in TikTok, or null for a shop that named no account. */
  room: string | null;
}

export function airOf(ctx: PageCtx): Air {
  const info = ctx.blocks.live as LiveVerifyInfo | null | undefined;
  const shown = ctx.demo === 'live';
  return { on: shown || info?.live === true, reserves: shown || !!info, room: tiktokOf(ctx.shop)?.room ?? null };
}

/** What a variant draws with: the page, the broadcast, the channels. */
export interface FrameInfo {
  kind: PageKind;
  air: Air;
  links: Channel[];
  opts: LayoutOpts;
}

type Slot = (ctx: PageCtx, info: FrameInfo) => Html | string;

/** The places of the frame a variant draws in; one it leaves out stays empty. */
export interface FrameSlots {
  /** Above the header, in the page's own flow: opens every page and scrolls away with it. */
  beforeTop?: Slot;
  /** In the header's row beside the menu — a small sign that stays on top of the screen. */
  topLead?: Slot;
  /** In the header's row beside the search and the bag (wide screens have the room). */
  topActions?: Slot;
  /** Inside the header, under its row — stays on top of the screen with it. */
  underTop?: Slot;
  /** Right under the header, in the page's own flow — scrolls away with it. */
  afterTop?: Slot;
  /** What the menu's button is called («Меню», «Зміст»). */
  menuName?: string;
  /** At the end of the menu's panel. */
  menuEnd?: Slot;
  /** At the end of the page's own column, after what the page drew. */
  mainEnd?: Slot;
  /** Between the page and the footer, on every page. */
  beforeFoot?: Slot;
  /** The footer's first lines, above its columns. */
  footLead?: Slot;
  /** After the footer: what a variant fixes to the screen. */
  fixed?: Slot;
  /** More classes on `<body>` (a variant's own states). */
  bodyClass?: (ctx: PageCtx, info: FrameInfo) => string;
  /** The wordmark on the header: the plain one, or the one for a dark ground. */
  wordmark?: 'plain' | 'on-dark';
  /** The browser's own chrome colour (a phone's status bar), when it is not the look's paper. */
  themeColor?: (info: FrameInfo) => string;
}

/** What `looks.ts` needs to know of a variant to draw the strip over a preview. */
export interface VariantName {
  /** The look's id — `?look=<id>`. */
  id: string;
  title: string;
}

export const ICON = {
  menu: raw('<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>'),
  search: raw('<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m16 16 4.5 4.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>'),
  bag: raw('<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M5.5 8.5h13l-1 11.5h-11z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M9 8.5V7a3 3 0 0 1 6 0v1.5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>'),
};

/**
 * The strip over a preview (`?look=`): which variant this is, the others one
 * tap away on the same page, and «as if a broadcast were on» — so the owner
 * sees both states of every variant. Buyers never get here.
 */
function previewBar(ctx: PageCtx, variants: VariantName[], current: string): Html | string {
  if (!ctx.look) return '';
  const on = ctx.demo === 'live';
  return html`<div class="look-bar ev-preview" role="status">
  <span class="ev-preview-what">Перегляд — бачите лише ви.</span>
  <span class="ev-preview-set">Варіант ${variants.map(
    (v, i) => html`<a href="?look=${v.id}"${v.id === ctx.look ? raw(' aria-current="true"') : ''} title="${v.title}">${i + 1}</a>`
  )}</span>
  <strong>«${current}»</strong>
  <a class="ev-preview-air" href="?demo=${on ? 'off' : 'live'}">${on ? 'Сховати ефір' : 'Показати, як під час ефіру'}</a>
  <a class="ev-preview-out" href="?look=off">Вийти</a>
</div>
`;
}

/** The frame of one variant of «Казкова шафа». */
export function evelinLayout(variant: VariantName & { key: string; frame: FrameSlots }, all: () => VariantName[]) {
  const slots = variant.frame;
  return function layout(ctx: PageCtx, opts: LayoutOpts): Html {
    const { shop, root } = ctx;
    const url = canonical(ctx, opts.path);
    const description = (opts.description ?? `${shop.name} — магазин дитячого одягу.`).slice(0, 300);
    // The share picture: the product's photo on a product page, else the brand's frame — on the store's canonical host.
    const share = opts.image ?? `${new URL(ctx.canonicalBase).origin}${ctx.asset(`${BRAND}/og-evelin.png`)}`;
    const tops = topCategories(shop);
    const phoneDigits = shop.phone?.replace(/[^\d+]/g, '') ?? '';
    const info: FrameInfo = { kind: kindOf(opts), air: airOf(ctx), links: channels(shop), opts };
    const wordmark = slots.wordmark === 'on-dark' ? 'evelin-wordmark-on-dark.svg' : 'evelin-wordmark.svg';
    const slot = (draw: Slot | undefined) => (draw ? draw(ctx, info) : '');
    const classes = [
      'ev',
      'ev-kazka',
      `ev-v-${variant.key}`,
      `ev-k-${info.kind}`,
      `ev-page-${opts.ogType ?? 'website'}`,
      info.air.on ? 'ev-on-air' : '',
      slots.bodyClass?.(ctx, info) ?? '',
    ]
      .filter(Boolean)
      .join(' ');
    return html`<!doctype html>
<html lang="uk">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${opts.title}</title>
<meta name="description" content="${description}">
${opts.noindex || ctx.look ? raw('<meta name="robots" content="noindex">') : html`<link rel="canonical" href="${url}">`}
<meta property="og:site_name" content="${shop.name}">
<meta property="og:title" content="${opts.title}">
<meta property="og:description" content="${description}">
<meta property="og:type" content="${opts.ogType ?? 'website'}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${share}">
<meta name="theme-color" content="${slots.themeColor?.(info) ?? '#FAF4EC'}">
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
${previewBar(ctx, all(), variant.title)}${slot(slots.beforeTop)}<header class="ev-top">
  <div class="ev-wrap ev-top-row">
    <div class="ev-lead">
    <details class="ev-menu">
      <summary aria-label="${slots.menuName ?? 'Меню'}">${ICON.menu}</summary>
      <nav class="ev-menu-panel" aria-label="${slots.menuName ?? 'Меню'}">
        <a href="${root}/">Головна</a>
        ${tops.map((c) => html`<a href="${root}/c/${c.id}"${c.id === opts.activeTag ? raw(' aria-current="page"') : ''}>${c.name}</a>`)}
        ${info.air.reserves
          ? html`<a class="ev-menu-air" href="${root}/live"${info.kind === 'live' ? raw(' aria-current="page"') : ''}>Мої резерви з ефіру${
              info.air.on ? raw(' <span class="ev-dot" aria-hidden="true"></span>') : ''
            }</a>`
          : ''}
        <a href="${root}/info"${info.kind === 'info' ? raw(' aria-current="page"') : ''}>Доставка, оплата й повернення</a>
        ${shop.phone ? html`<a href="tel:${phoneDigits}">${shop.phone}</a>` : ''}
        ${slot(slots.menuEnd)}
      </nav>
    </details>${slot(slots.topLead)}
    </div>
    <a class="ev-brand" href="${root}/" aria-label="${shop.name} — на головну"><img src="${ctx.asset(`${BRAND}/${wordmark}`)}" alt="${shop.name}" width="160" height="91"></a>
    <div class="ev-actions">
      ${slot(slots.topActions)}<a class="ev-icon" href="${root}/search" aria-label="Пошук">${ICON.search}</a>
      <a class="ev-icon ev-cart" href="${root}/cart" aria-label="Кошик">${ICON.bag}<span class="cart-count" data-cart-count hidden></span></a>
    </div>
  </div>
  ${tops.length
    ? html`<nav class="ev-cats" aria-label="Категорії"><div class="ev-wrap">${tops.map(
        (c) => html`<a href="${root}/c/${c.id}"${c.id === opts.activeTag ? raw(' aria-current="page"') : ''}>${c.name}</a>`
      )}</div></nav>`
    : ''}
  ${slot(slots.underTop)}
</header>
${slot(slots.afterTop)}<main class="ev-main wrap">
${opts.body}
${slot(slots.mainEnd)}</main>
${slot(slots.beforeFoot)}<footer class="ev-foot">
  ${slot(slots.footLead)}<div class="ev-wrap ev-foot-row">
    <div class="ev-foot-brand">
      <img src="${ctx.asset(`${BRAND}/${wordmark}`)}" alt="" width="128" height="73" loading="lazy">
      <p>Магазин дитячого одягу</p>
    </div>
    <div class="ev-foot-col">
      ${shop.phone ? html`<a href="tel:${phoneDigits}">${shop.phone}</a>` : ''}
      ${shop.email ? html`<a href="mailto:${shop.email}">${shop.email}</a>` : ''}
      ${shop.address ? html`<span>${shop.address}</span>` : ''}
      <a href="${root}/info">Доставка, оплата й повернення</a>
      ${info.air.reserves ? html`<a href="${root}/live">Мої резерви з ефіру</a>` : ''}
    </div>
    ${info.links.length
      ? html`<div class="ev-foot-col ev-foot-links">${info.links.map(
          (l) => html`<a href="${l.href}" rel="noopener">${CHANNEL_ICON[l.key]}<span>${l.name}</span></a>`
        )}</div>`
      : ''}
  </div>
  <p class="ev-wrap ev-credit">Магазин працює на <a href="https://the-live.shop/pos" rel="noopener">The Live Shop</a></p>
</footer>
${slot(slots.fixed)}</body>
</html>`;
  };
}
