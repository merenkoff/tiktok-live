// «Чарівний ліхтарик» — variant 4 of the four (see `../variants.ts`): a lantern
// hangs on a hook under the header of every page and is the ONE door to all the
// channels; while a broadcast is on it lights up and reads «Ефір зараз». Besides
// it, a page says one warm thing about the community — a NOTE — where that
// page's own question arises: «не знайшли потрібне?» under a list, the reviews
// by a product, «брали речі в ефірі?» in the cart.
//
// Colour has roles here: the page is sky, navy is for buying, and plum with
// blush is the lantern's voice — so the lit lantern is the loudest thing on a
// page. Nothing is fixed to the foot of the screen: there «Додати в кошик»
// stays alone.

import { html, raw, type Html } from '../../../html.js';
import type { PageCtx } from '../../../pages.js';
import type { ShopProduct } from '../../../types.js';
import { CHANNEL_ICON, type Channel } from '../channels.js';
import type { FrameInfo } from '../frame.js';
import { DOT } from '../parts.js';
import type { HomeSections, PageInfo, Variant } from '../variant.js';

const by = (links: Channel[], key: Channel['key']) => links.find((l) => l.key === key);

/** The lantern: a wooden handle, a cap, a glass with the look's own heart for a flame. */
const LANTERN = raw(
  '<svg class="ev-lantern" viewBox="0 0 32 32" width="28" height="28" aria-hidden="true"><path d="M11.5 9.5a4.5 4.5 0 0 1 9 0" fill="none" stroke="#C98550" stroke-width="2" stroke-linecap="round"/><rect x="9" y="9" width="14" height="3.2" rx="1.6" fill="currentColor"/><rect x="8.5" y="12" width="15" height="14" rx="4.5" fill="#FEFEFD" stroke="currentColor" stroke-width="2"/><path class="ev-flame" d="M16 23.2s-3.8-2.3-3.8-4.9c0-1.4 1-2.3 2.1-2.3.7 0 1.4.4 1.7 1.1.3-.7 1-1.1 1.7-1.1 1.1 0 2.1.9 2.1 2.3 0 2.6-3.8 4.9-3.8 4.9z" fill="#F3BDBC"/><rect x="11.5" y="26" width="9" height="2.6" rx="1.3" fill="currentColor"/></svg>'
);

/** The lantern under the header and the card it opens. Not on a page that is a form: nothing may lure a buyer out of an order. */
function lamp(ctx: PageCtx, info: FrameInfo): Html | string {
  const { air, links } = info;
  if (info.kind === 'checkout' || info.kind === 'live') return '';
  if (!links.length && !air.reserves) return '';
  const { shop } = ctx;
  const phone = shop.phone?.replace(/[^\d+]/g, '') ?? '';
  const rows = air.on && air.room ? links.filter((l) => l.key !== 'tiktok') : links;
  return html`<details class="ev-lamp${air.on ? ' is-on' : ''}">
    <summary aria-label="${air.on ? 'Зараз ефір. Де нас знайти' : 'Де нас знайти: ефіри й групи'}">
      <span class="ev-lamp-sign">${LANTERN}</span>
      <span class="ev-lamp-word">${air.on ? 'Ефір зараз' : html`Ефіри<span class="ev-lamp-more"> й групи</span>`}</span>
      <span class="ev-lamp-close">Закрити</span>
    </summary>
    <div class="ev-lamp-panel" role="group" aria-label="Де нас знайти">
      <p class="ev-kicker">ліхтарик підкаже</p>
      <p class="ev-sheet-title">Де нас знайти</p>
      ${air.on
        ? html`<div class="ev-lamp-air">
        <p>${DOT} <strong>Зараз ефір у TikTok</strong></p>
        <div class="ev-sheet-actions">
          ${air.room ? html`<a class="ev-btn" href="${air.room}" rel="noopener">Дивитися ефір</a>` : ''}
          ${air.reserves ? html`<a class="ev-btn ev-btn-quiet" href="${ctx.root}/live">Мої резерви з ефіру</a>` : ''}
        </div>
      </div>`
        : ''}
      <ul class="ev-rows">
        ${rows.map(
          (l) => html`<li><a class="ev-row" href="${l.href}" rel="noopener"><span class="ev-channel-sign">${CHANNEL_ICON[l.key]}</span><span class="ev-channel-text"><strong>${l.name}</strong><small>${l.what}</small></span><span class="ev-row-call">${l.call}</span></a></li>`
        )}
        ${air.reserves && !air.on
          ? html`<li><a class="ev-row" href="${ctx.root}/live"><span class="ev-channel-sign ev-lamp-mine">${LANTERN}</span><span class="ev-channel-text"><strong>Мої резерви з ефіру</strong><small>Речі, які ви взяли в ефірі</small></span><span class="ev-row-call">Відкрити</span></a></li>`
          : ''}
      </ul>
      ${shop.address || shop.phone
        ? html`<p class="ev-lamp-contacts">${shop.address ? html`<span>${shop.address}</span>` : ''}${shop.phone ? html`<a href="tel:${phone}">${shop.phone}</a>` : ''}</p>`
        : ''}
    </div>
  </details>`;
}

/** A note: the lantern, one sentence, one way on. The lantern is lit when the way on is a broadcast that is on. */
function note(text: Html | string, link: { href: string; words: string } | null, lit = false): Html {
  return html`<aside class="ev-note ev-note-lamp${lit ? ' ev-note-on' : ''}">
  <span class="ev-note-sign">${LANTERN}</span>
  <div class="ev-note-body">
    <p>${text}</p>
    ${link ? html`<p class="ev-note-actions"><a class="ev-note-link" href="${link.href}" rel="noopener">${link.words} ›</a></p>` : ''}
  </div>
</aside>`;
}

/** Where the broadcast is: its room while one is on, the shop's TikTok otherwise — with the words for each. */
function toBroadcast(
  info: PageInfo,
  on: string,
  off: string
): { text: string; link: { href: string; words: string }; lit: boolean } | null {
  const tiktok = by(info.links, 'tiktok');
  if (!tiktok) return null;
  return info.air.on && info.air.room
    ? { text: on, link: { href: info.air.room, words: 'Дивитися ефір' }, lit: true }
    : { text: off, link: { href: tiktok.href, words: 'Підписатися в TikTok' }, lit: false };
}

/** The channels in one row of the home page's first screen: the sign, the name, one word. */
function where(info: PageInfo): Html | string {
  const { air, links } = info;
  if (!links.length) return '';
  return html`<div class="ev-where">
  <p class="ev-kicker">де нас знайти</p>
  <ul class="ev-where-tiles">${links.map((l) => {
    const live = l.key === 'tiktok' && air.on && air.room;
    return html`<li><a class="ev-where-tile${live ? ' is-on' : ''}" href="${live ? air.room! : l.href}" rel="noopener"><span class="ev-sign">${CHANNEL_ICON[l.key]}${live ? DOT : ''}</span><strong>${l.name}</strong><small>${live ? 'зараз ефір' : l.short}</small></a></li>`;
  })}</ul>
</div>`;
}

function home(ctx: PageCtx, s: HomeSections, info: PageInfo): Html {
  const { air } = info;
  const hero = air.on
    ? s.hero({
        kicker: 'зараз ефір у TikTok',
        lede: 'Пишіть у чаті ефіру код речі — ми тримаємо її за вами. Потім знайдете її в «Моїх резервах».',
        actions: html`<div class="ev-live-links">
      ${air.room ? html`<a class="ev-btn ev-btn-lamp" href="${air.room}" rel="noopener">Дивитися ефір</a>` : ''}
      ${air.reserves ? html`<a class="ev-btn ev-btn-quiet" href="${ctx.root}/live">Мої резерви з ефіру</a>` : ''}
    </div>
    <p class="ev-hero-skip"><a href="#catalog">До каталогу ↓</a></p>`,
        after: where(info),
      })
    : s.hero({
        lede: 'Показуємо речі в прямих ефірах у TikTok. Усе, що є в наявності, — тут, з розмірами за зростом і віком.',
        after: where(info),
      });
  return html`${hero}
${s.shelf('recommended')}
${s.ages()}
${s.sizes()}
${s.shelf('hit')}
${s.shelf('sale')}
${s.catalog()}
${s.trust()}`;
}

/** Under a list, where «не знайшла» happens. */
function listEnd(_ctx: PageCtx, info: PageInfo): Html | string {
  const to = toBroadcast(
    info,
    'Не знайшли потрібне? Зараз ефір у TikTok — показуємо речі наживо.',
    'Не знайшли потрібне? Нові речі показуємо в ефірах у TikTok — підпишіться, щоб не пропустити ефір.'
  );
  return to ? note(to.text, to.link, to.lit) : '';
}

/** By a product that is sold out: where the next ones are shown. */
function soldOut(_ctx: PageCtx, product: ShopProduct, info: PageInfo): Html | string {
  if (product.available) return '';
  const to = toBroadcast(
    info,
    'Цю річ уже забрали. Зараз ефір у TikTok — показуємо речі наживо.',
    'Цю річ уже забрали. Щоб не пропустити наступні — підпишіться на наші ефіри в TikTok.'
  );
  return to ? note(to.text, to.link, to.lit) : '';
}

/** By a product in stock: the shop has no reviews on the site — they are in its Viber group. */
function reviews(_ctx: PageCtx, product: ShopProduct, info: PageInfo): Html | string {
  const viber = by(info.links, 'viber');
  if (!viber || !product.available) return '';
  return note('Відгуки покупців збираємо в групі у Viber — загляньте, а після покупки залиште свій.', {
    href: viber.href,
    words: 'Відкрити групу у Viber',
  });
}

/** What the pages the base template draws get at their end: the cart, «Дякуємо». */
function pageEnd(ctx: PageCtx, info: FrameInfo): Html | string {
  const { air, links } = info;
  if (info.kind === 'cart' && air.reserves) {
    return note(html`<strong>Брали речі в ефірі?</strong> Вони чекають у «Моїх резервах з ефіру», а не в цьому кошику.`, {
      href: `${ctx.root}/live`,
      words: 'Мої резерви з ефіру',
    });
  }
  if (info.kind === 'order') {
    const words: Partial<Record<Channel['key'], [string, string]>> = {
      telegram: ['Новини магазину', 'Приєднатися'],
      viber: ['Отримаєте посилку — покажіть річ у групі відгуків', 'Відкрити групу'],
      tiktok: air.on ? ['Ефір ще триває', 'Повернутися до ефіру'] : ['Ефіри — щоб не пропустити наступний', 'Підписатися'],
    };
    const order: Array<Channel['key']> = air.on ? ['tiktok', 'telegram', 'viber'] : ['telegram', 'viber', 'tiktok'];
    const rows = order.map((key) => by(links, key)).filter((l): l is Channel => !!l);
    if (!rows.length) return '';
    return html`<section class="ev-note ev-note-lamp ev-note-stay">
  <span class="ev-note-sign">${LANTERN}</span>
  <div class="ev-note-body">
    <p class="ev-kicker">дякуємо, що ви з нами</p>
    <p class="ev-sheet-title">Залишайтеся поруч</p>
    <ul class="ev-rows">${rows.map((l) => {
      const live = l.key === 'tiktok' && air.on && air.room;
      return html`<li><a class="ev-row" href="${live ? air.room! : l.href}" rel="noopener"><span class="ev-channel-sign">${CHANNEL_ICON[l.key]}</span><span class="ev-channel-text"><strong>${l.name}</strong><small>${words[l.key]![0]}</small></span><span class="ev-row-call">${words[l.key]![1]}</span></a></li>`;
    })}</ul>
  </div>
</section>`;
  }
  if (info.kind === 'live') {
    const tiktok = by(links, 'tiktok');
    const telegram = by(links, 'telegram');
    if (air.on) {
      return air.room ? note('Код пишуть у чаті ефіру.', { href: air.room, words: 'Відкрити ефір у TikTok' }, true) : '';
    }
    if (!tiktok) return '';
    return note(
      `Щоб не пропустити наступний ефір, підпишіться на нас у TikTok.${telegram ? ' Новини магазину — в групі в Telegram.' : ''}`,
      { href: tiktok.href, words: 'Підписатися в TikTok' }
    );
  }
  return '';
}

export const lihtaryk: Variant = {
  id: 'lihtaryk',
  key: 'lihtaryk',
  title: 'Чарівний ліхтарик',
  idea: 'Під шапкою кожної сторінки висить ліхтарик — одні двері до всіх каналів; під час ефіру він загоряється й каже «Ефір зараз». Крім нього, на сторінці одна тепла записка там, де виникає питання: під списком, біля товару, у кошику.',
  style: 'kazka-lihtaryk.css',
  frame: {
    // Inside the header: the lantern hangs from it and stays with it.
    underTop: lamp,
    mainEnd: pageEnd,
    themeColor: () => '#E3EFF7',
    footLead: () => html`<p class="ev-wrap ev-foot-love">з любов’ю, Evelin</p>`,
  },
  home,
  product: { underBuy: soldOut, afterInfo: reviews },
  list: { bottom: listEnd },
};
