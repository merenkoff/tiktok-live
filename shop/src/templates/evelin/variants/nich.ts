// «Зоряна колискова» — variant 3 of the four (see `../variants.ts`): everything
// about the community and the broadcast lives in a night sky — the header, the
// home page's opening, the bar at the foot of the phone, the footer — and
// everything about goods and ordering on lamp-lit paper between them.
//
// The bar is in the thumb's reach on every page: the catalogue (a sheet with
// the ages and sizes), search, the broadcast, the channels, the cart. The moon
// in its middle IS the broadcast: a crescent when none is on, a full glowing
// moon with a red dot when one is. On a wide screen there is no bar; the same
// sheet opens from the header.
//
// The sheets open without a script (`<details>`; one at a time where the
// browser knows `name`, and a tap outside closes).

import { html, raw, type Html } from '../../../html.js';
import type { PageCtx } from '../../../pages.js';
import { CHANNEL_ICON, type Channel } from '../channels.js';
import { BRAND, ICON, type Air, type FrameInfo } from '../frame.js';
import { AGE_FOLDER, SIZE_FOLDER, ageTile, children } from '../pages.js';
import { DOT, SIGN, airSheet, channelRows } from '../parts.js';
import type { HomeSections, PageInfo, Variant } from '../variant.js';

const NIGHT = '#181E35';
const by = (links: Channel[], key: Channel['key']) => links.find((l) => l.key === key);
const MOON = raw('<span class="ev-moon-tab" aria-hidden="true"></span>');

/** The home page opens in the sky: the shop's words — or the broadcast, while one is on — the two garments before the moon, and the channels as a constellation. */
function sky(ctx: PageCtx, air: Air, links: Channel[]): Html {
  return html`<section class="ev-sky${air.on ? ' is-on' : ''}">
  <div class="ev-wrap ev-sky-in">
    <div class="ev-sky-text">
      ${air.on
        ? html`<p class="ev-kicker">${DOT} зараз в ефірі</p>
      <h2 class="ev-sky-title">Зараз ефір у TikTok</h2>
      <p class="ev-lede">Беріть речі з ефіру — і знаходьте свої резерви тут.</p>
      <div class="ev-live-links">
        ${air.room ? html`<a class="ev-btn ev-btn-glow" href="${air.room}" rel="noopener">Дивитися ефір</a>` : ''}
        ${air.reserves ? html`<a class="ev-btn ev-btn-quiet" href="${ctx.root}/live">Мої резерви з ефіру</a>` : ''}
      </div>
      <h1 class="ev-sky-brand">Одяг, у якому дитині затишно</h1>`
        : html`<p class="ev-kicker">магазин дитячого одягу</p>
      <h1>Одяг, у якому дитині <span class="ev-accent">затишно</span></h1>
      <p class="ev-lede">Від перших днів до школи. Розміри за зростом і віком, наявність — наживо з магазину.</p>
      <a class="ev-btn ev-btn-glow" href="#catalog">До каталогу</a>`}
    </div>
    <div class="ev-sky-art" aria-hidden="true">
      <span class="ev-moon"></span>
      <img class="ev-dress" src="${ctx.asset(`${BRAND}/dress.webp`)}" alt="" width="607" height="700">
      <img class="ev-romper" src="${ctx.asset(`${BRAND}/romper.webp`)}" alt="" width="634" height="736">
    </div>
    ${links.length
      ? html`<nav class="ev-stars" aria-label="Ми в мережах">
      <p>Ми в мережах</p>
      <ul>${links.map((l) => {
        const live = l.key === 'tiktok' && air.on && air.room;
        return html`<li><a class="ev-star${live ? ' is-on' : ''}" href="${live ? air.room! : l.href}" rel="noopener" aria-label="${l.name}: ${live ? 'зараз ефір' : l.short}"><span class="ev-sign">${CHANNEL_ICON[l.key]}</span><span>${live ? 'зараз ефір' : l.short}</span></a></li>`;
      })}</ul>
    </nav>`
      : ''}
  </div>
</section>
`;
}

/** Under the header of every other page while a broadcast is on: one line, one way in. Phones only — a wide header says it itself. */
function strip(air: Air, kind: FrameInfo['kind']): Html | string {
  if (!air.on || !air.room) return '';
  return html`<a class="ev-strip" href="${air.room}" rel="noopener"${kind === 'checkout' ? raw(' target="_blank"') : ''}>${DOT}<span>Зараз ефір у TikTok. <u>Дивитися</u></span></a>
`;
}

/** The catalogue's sheet: the ages and the sizes as chips, the other folders, every product, the terms. */
function catalogSheet(ctx: PageCtx): Html {
  const { shop, root } = ctx;
  const ages = children(shop, AGE_FOLDER);
  const sizes = children(shop, SIZE_FOLDER);
  const known = new Set([AGE_FOLDER.toLowerCase(), SIZE_FOLDER.toLowerCase()]);
  const tops = shop.categories.filter((c) => c.parent_id == null);
  const others = tops.filter((c) => !known.has(c.name.trim().toLowerCase()));
  const folder = (name: string) => tops.find((c) => c.name.trim().toLowerCase() === name.toLowerCase());
  const chips = (title: string, parent: ReturnType<typeof folder>, list: typeof ages, label: (name: string) => string) =>
    list.length
      ? html`<p class="ev-sheet-cap">${parent ? html`<a href="${root}/c/${parent.id}">${title}</a>` : title}</p>
      <ul class="ev-sheet-chips">${list.map((c) => html`<li><a href="${root}/c/${c.id}">${label(c.name)}</a></li>`)}</ul>`
      : '';
  return html`<p class="ev-sheet-title">Каталог</p>
      ${chips('За віком', folder(AGE_FOLDER), ages, ageTile)}
      ${chips('За розміром, см', folder(SIZE_FOLDER), sizes, (name) => name)}
      <ul class="ev-rows">
        ${others.map((c) => html`<li><a class="ev-row" href="${root}/c/${c.id}"><span>${c.name}</span>${SIGN.arrow}</a></li>`)}
        <li><a class="ev-row" href="${root}/#catalog"><span>Усі товари</span>${SIGN.arrow}</a></li>
        <li><a class="ev-row" href="${root}/info"><span>Доставка, оплата й повернення</span>${SIGN.arrow}</a></li>
      </ul>`;
}

/** The channels' sheet: each one with what is there, then how to reach the shop itself. */
function netSheet(ctx: PageCtx, air: Air, links: Channel[]): Html {
  const { shop } = ctx;
  const phone = shop.phone?.replace(/[^\d+]/g, '') ?? '';
  return html`<p class="ev-sheet-title">Ми в мережах</p>
      <p class="ev-sheet-text">Ефіри, новинки й відгуки покупців — у наших каналах.</p>
      ${channelRows(links, air)}
      ${shop.phone || shop.address
        ? html`<p class="ev-sheet-contacts">${shop.phone ? html`<a href="tel:${phone}">${shop.phone}</a>` : ''}${shop.address ? html`<span>${shop.address}</span>` : ''}</p>`
        : ''}`;
}

/** The bar at the foot of a phone's screen. Not on the checkout: a form with a keyboard wants the whole screen. */
function moonBar(ctx: PageCtx, info: FrameInfo): Html | string {
  if (info.kind === 'checkout') return '';
  const { air, links } = info;
  const here = (is: boolean) => (is ? raw(' aria-current="page"') : '');
  return html`<nav class="ev-bar" aria-label="Швидкі дії">
  <details class="ev-tab-sheet" name="ev-bar">
    <summary class="ev-tab">${SIGN.grid}<span>Каталог</span></summary>
    <div class="ev-sheet ev-sheet-paper" role="group" aria-label="Каталог">
      ${catalogSheet(ctx)}
    </div>
  </details>
  <a class="ev-tab" href="${ctx.root}/search"${here(info.opts.path === '/search')}>${ICON.search}<span>Пошук</span></a>
  <details class="ev-tab-sheet ev-tab-air${air.on ? ' is-on' : ''}" name="ev-bar">
    <summary class="ev-tab">${MOON}<span>${air.on ? 'В ефірі' : 'Ефір'}</span></summary>
    <div class="ev-sheet" role="group" aria-label="Ефір">
      ${airSheet(ctx, air, links)}
      ${air.on ? '' : html`<p class="ev-sheet-hint">Коли місяць уповні — ми в ефірі.</p>`}
    </div>
  </details>
  ${links.length
    ? html`<details class="ev-tab-sheet" name="ev-bar">
    <summary class="ev-tab">${SIGN.near}<span>Мережі</span></summary>
    <div class="ev-sheet" role="group" aria-label="Ми в мережах">
      ${netSheet(ctx, air, links)}
    </div>
  </details>`
    : ''}
  <a class="ev-tab ev-tab-cart" href="${ctx.root}/cart"${here(info.kind === 'cart')}>${SIGN.bag}<span>Кошик</span><span class="cart-count" data-cart-count hidden></span></a>
</nav>
`;
}

/** A wide screen has no bar: the broadcast and the channels open from the header. */
function topMoon(ctx: PageCtx, info: FrameInfo): Html | string {
  const { air, links } = info;
  if (info.kind === 'checkout' || (!links.length && !air.reserves)) return '';
  return html`<details class="ev-top-air${air.on ? ' is-on' : ''}">
        <summary>${MOON}<span>${air.on ? 'В ефірі' : 'Ефір і мережі'}</span></summary>
        <div class="ev-top-card" role="group" aria-label="Ефір і наші канали">
          ${airSheet(ctx, air, links)}
          ${channelRows(links, air)}
        </div>
      </details>`;
}

/** What the pages the base template draws get at their end: the cart, «Дякуємо», «Мої резерви». */
function pageEnd(ctx: PageCtx, info: FrameInfo): Html | string {
  const { air, links } = info;
  const tiktok = by(links, 'tiktok');
  if (info.kind === 'cart' && air.reserves) {
    return html`<aside class="ev-note">
  <p>Речі з ефіру лежать окремо — у «Моїх резервах з ефіру».</p>
  <p class="ev-note-actions"><a class="ev-btn ev-btn-quiet" href="${ctx.root}/live">Мої резерви з ефіру</a></p>
</aside>`;
  }
  if (info.kind === 'order' && links.length) {
    const words: Partial<Record<Channel['key'], string>> = {
      tiktok: air.on ? 'Ефір ще триває — повертайтеся' : 'Наступні ефіри — підпишіться, щоб не пропустити',
      telegram: 'Новини й оголошення магазину',
      viber: 'Покажіть обновку, коли приїде',
    };
    const rows = links.filter((l) => words[l.key]);
    if (!rows.length) return '';
    return html`<section class="ev-note ev-note-night">
  <p class="ev-sheet-title">Залишайтеся з нами</p>
  <ul class="ev-rows">${rows.map((l) => {
    const live = l.key === 'tiktok' && air.on && air.room;
    return html`<li><a class="ev-row" href="${live ? air.room! : l.href}" rel="noopener"><span class="ev-channel-sign">${CHANNEL_ICON[l.key]}</span><span class="ev-channel-text"><strong>${l.name}${live ? html` ${DOT}` : ''}</strong><small>${words[l.key]}</small></span>${SIGN.arrow}</a></li>`;
  })}</ul>
</section>`;
  }
  if (info.kind === 'live' && !air.on) {
    return html`<aside class="ev-note ev-note-night">
  ${tiktok ? html`<p>Підпишіться в TikTok, щоб не пропустити наступний ефір.</p>` : ''}
  <p>Речі, що лишилися після ефірів, — у каталозі.</p>
  <p class="ev-note-actions">
    ${tiktok ? html`<a class="ev-btn ev-btn-glow" href="${tiktok.href}" rel="noopener">Підписатися</a>` : ''}
    <a class="ev-btn ev-btn-quiet" href="${ctx.root}/#catalog">До каталогу</a>
  </p>
</aside>`;
  }
  return '';
}

/** What the shop's own settings say about getting an order, in one line under the sky. */
function trustLine(ctx: PageCtx): Html | string {
  const { shop } = ctx;
  const words: string[] = [];
  if (shop.payment_methods.includes('cod_np')) words.push('Оплата при отриманні');
  if (shop.delivery_methods.some((m) => m === 'np_warehouse' || m === 'np_postomat')) words.push('Нова Пошта');
  if (shop.delivery_methods.includes('pickup')) words.push('Самовивіз');
  if (!words.length) return '';
  return html`<ul class="ev-trustline">${words.map((w) => html`<li>${w}</li>`)}<li><a href="${ctx.root}/info">Умови</a></li></ul>`;
}

function home(ctx: PageCtx, s: HomeSections, _info: PageInfo): Html {
  return html`${trustLine(ctx)}
${s.shelf('recommended')}
${s.ages()}
${s.sizes()}
${s.shelf('hit')}
${s.shelf('sale')}
${s.catalog()}
${s.trust()}`;
}

export const nich: Variant = {
  id: 'nich',
  key: 'nich',
  title: 'Зоряна колискова',
  idea: 'Нічне небо довкола паперу: унизу екрана телефона — панель під великий палець (каталог, пошук, ефір, мережі, кошик). Місяць посередині — це ефір: серпик, коли ефіру немає, і повний місяць з червоною крапкою, коли він іде.',
  style: 'kazka-nich.css',
  frame: {
    wordmark: 'on-dark',
    themeColor: () => NIGHT,
    topActions: topMoon,
    // The home page's first page opens in the sky; every other page says a broadcast is on in one line.
    afterTop: (ctx, info) =>
      info.kind === 'home' && info.opts.path === '/' ? sky(ctx, info.air, info.links) : strip(info.air, info.kind),
    mainEnd: pageEnd,
    fixed: moonBar,
  },
  home,
  list: { sizeTabs: true },
};
