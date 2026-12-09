// «Evelin Kids» — the frame every page of the store is drawn in (track ПШ,
// phase ПШ3): the head, a header with the brand's wordmark, a menu that opens
// without a script (`<details>`), the cart with its count, and a footer with the
// shop's contacts and channels. One markup for every look; what a look changes
// is its stylesheet and the class on `<body>`.
//
// The hooks `shop.js` reads in the frame — `body[data-store][data-root]` and
// `[data-cart-count]` — are the base layout's, kept here (contract test).

import { html, jsonForScript, raw, type Html } from '../../html.js';
import { canonical, lookBar, messengerLink, preloadPicture, topCategories, type LayoutOpts, type PageCtx } from '../../pages.js';
import type { Shop } from '../../types.js';

export const BRAND = 't/evelin/brand';

/** The shop's channels as links, in the order its buyers come: the broadcast, then networks and messengers. */
export function channels(shop: Shop): Array<{ name: string; href: string }> {
  const handle = (prefix: string, value: string | null) => (value ? `${prefix}${encodeURIComponent(value)}` : null);
  const all: Array<[string, string | null]> = [
    ['TikTok', handle('https://www.tiktok.com/@', shop.tiktok)],
    ['Instagram', handle('https://instagram.com/', shop.instagram)],
    ['Telegram', messengerLink(shop.telegram)],
    ['Viber', messengerLink(shop.viber)],
    ['Facebook', handle('https://facebook.com/', shop.facebook)],
  ];
  return all.filter((c): c is [string, string] => !!c[1]).map(([name, href]) => ({ name, href }));
}

const ICON = {
  menu: raw('<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>'),
  search: raw('<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m16 16 4.5 4.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>'),
  bag: raw('<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M5.5 8.5h13l-1 11.5h-11z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M9 8.5V7a3 3 0 0 1 6 0v1.5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>'),
};

/**
 * The messengers within a thumb's reach — a bar a look may show at the foot of
 * the screen (hidden by default; «Студія ефіру» shows it outside the product
 * card, whose own bar is «Додати в кошик»).
 */
function dock(links: Array<{ name: string; href: string }>): Html | string {
  const near = links.filter((l) => l.name === 'Viber' || l.name === 'Telegram');
  if (!near.length) return '';
  return html`<nav class="ev-dock" aria-label="Написати нам">${near.map(
    (l) => html`<a href="${l.href}" rel="noopener">${l.name}</a>`
  )}</nav>
`;
}

/** The frame of the look `look`: `atelier`, `kazka`, `studio`, `more`. */
export function evelinLayout(look: string) {
  return function layout(ctx: PageCtx, opts: LayoutOpts): Html {
    const { shop, root } = ctx;
    const url = canonical(ctx, opts.path);
    const description = (opts.description ?? `${shop.name} — магазин дитячого одягу.`).slice(0, 300);
    // The share picture: the product's photo on a product page, else the brand's frame — on the store's canonical host.
    const share = opts.image ?? `${new URL(ctx.canonicalBase).origin}${ctx.asset(`${BRAND}/og-evelin.png`)}`;
    const tops = topCategories(shop);
    const phoneDigits = shop.phone?.replace(/[^\d+]/g, '') ?? '';
    const links = channels(shop);
    return html`<!doctype html>
<html lang="uk">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${opts.title}</title>
<meta name="description" content="${description}">
${opts.noindex || ctx.look ? raw('<meta name="robots" content="noindex">') : html`<link rel="canonical" href="${url}">`}
<meta property="og:site_name" content="${shop.name}">
<meta property="og:title" content="${opts.title}">
<meta property="og:description" content="${description}">
<meta property="og:type" content="${opts.ogType ?? 'website'}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${share}">
<meta name="theme-color" content="#FBF6F3">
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
<body class="ev ev-${look} ev-page-${opts.ogType ?? 'website'}" data-store="${shop.code}" data-root="${root}">
${lookBar(ctx)}<header class="ev-top">
  <div class="ev-wrap ev-top-row">
    <details class="ev-menu">
      <summary aria-label="Меню">${ICON.menu}</summary>
      <nav class="ev-menu-panel" aria-label="Меню">
        <a href="${root}/">Головна</a>
        ${tops.map((c) => html`<a href="${root}/c/${c.id}"${c.id === opts.activeTag ? raw(' aria-current="page"') : ''}>${c.name}</a>`)}
        <a href="${root}/info">Доставка, оплата й повернення</a>
        ${shop.phone ? html`<a href="tel:${phoneDigits}">${shop.phone}</a>` : ''}
      </nav>
    </details>
    <a class="ev-brand" href="${root}/" aria-label="${shop.name} — на головну"><img src="${ctx.asset(`${BRAND}/evelin-wordmark.svg`)}" alt="${shop.name}" width="160" height="91"></a>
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
</header>
<main class="ev-main wrap">
${opts.body}
</main>
${dock(links)}<footer class="ev-foot">
  <div class="ev-wrap ev-foot-row">
    <div class="ev-foot-brand">
      <img src="${ctx.asset(`${BRAND}/evelin-wordmark.svg`)}" alt="" width="128" height="73" loading="lazy">
      <p>Магазин дитячого одягу</p>
    </div>
    <div class="ev-foot-col">
      ${shop.phone ? html`<a href="tel:${phoneDigits}">${shop.phone}</a>` : ''}
      ${shop.email ? html`<a href="mailto:${shop.email}">${shop.email}</a>` : ''}
      ${shop.address ? html`<span>${shop.address}</span>` : ''}
      <a href="${root}/info">Доставка, оплата й повернення</a>
    </div>
    ${links.length ? html`<div class="ev-foot-col">${links.map((l) => html`<a href="${l.href}" rel="noopener">${l.name}</a>`)}</div>` : ''}
  </div>
  <p class="ev-wrap ev-credit">Магазин працює на <a href="https://the-live.shop/pos" rel="noopener">The Live Shop</a></p>
</footer>
</body>
</html>`;
  };
}
