// «Evelin Kids» — how a page says «a broadcast is on» and where it shows the
// shop's community (track ПШ): the pieces the frame and the home page are put
// together from. Each is plain markup that works without a script.
//
// Words here state what is — «Зараз ефір у TikTok», «Група з відгуками
// покупців» — never a schedule, a number of viewers or a promise the shop's
// data does not hold.

import { html, raw, type Html } from '../../html.js';
import type { PageCtx } from '../../pages.js';
import type { Shop } from '../../types.js';
import { CHANNEL_ICON, type Channel } from './channels.js';
import type { Air, FrameInfo, PageKind } from './frame.js';

/** The pulsing dot of «on air» (still for whoever asked for less motion). */
export const DOT = raw('<span class="ev-dot" aria-hidden="true"></span>');

/**
 * The bookmark of a broadcast that is on, under the header's row on every page
 * (so it stays on top of the screen with it): the statement itself is the way
 * in («Зараз ефір у TikTok ›» opens the broadcast's room), and beside it the
 * buyer's own holds, when this broadcast has a way to them. Nothing at all when no broadcast is on, so it never
 * becomes wallpaper. On the checkout the room opens in another tab — a form
 * half filled in is not lost to a tap.
 */
export function airRibbon(ctx: PageCtx, air: Air, kind: PageKind): Html | string {
  if (!air.on) return '';
  const words = html`${DOT}<span>Зараз ефір у TikTok</span>`;
  return html`<div class="ev-air">
  <div class="ev-wrap ev-air-row">
    ${air.room
      ? html`<a class="ev-air-go" href="${air.room}" rel="noopener"${kind === 'checkout' ? raw(' target="_blank"') : ''}>${words}<span aria-hidden="true">›</span></a>`
      : html`<strong class="ev-air-go">${words}</strong>`}
    ${air.finds && kind !== 'live' && kind !== 'checkout'
      ? html`<a class="ev-air-mine" href="${ctx.root}/live"><span>Мої резерви<span class="ev-air-more"> з ефіру</span></span></a>`
      : ''}
  </div>
</div>
`;
}

/**
 * The shop's announcement above every page (ПШ-Д50): what a buyer must know
 * before ordering is as true on a product and at the checkout as on the home
 * page, whose cover carries it itself.
 */
export function news(shop: Shop, onCover: boolean): Html | string {
  const text = shop.storefront?.announcement?.trim();
  if (!text || onCover) return '';
  return html`<aside class="wrap ev-news" aria-label="Оголошення"><p class="ev-notice">${text}</p></aside>
`;
}

/**
 * The channels as cards: the sign, the name, what a buyer finds there. The
 * broadcast's own card says «Зараз ефір» and leads into the room while one is
 * on.
 */
function channelCards(links: Channel[], air: Air): Html {
  return html`<ul class="ev-channels">${links.map((l) => {
    const live = l.key === 'tiktok' && air.on && air.room;
    return html`<li><a class="ev-channel ev-channel-${l.key}${live ? ' ev-channel-live' : ''}" href="${live ? air.room! : l.href}" rel="noopener">
    <span class="ev-channel-sign">${CHANNEL_ICON[l.key]}</span>
    <span class="ev-channel-text"><strong>${l.name}${live ? html` ${DOT}` : ''}</strong><small>${live ? 'Зараз ефір — заходьте' : l.what}</small></span>
  </a></li>`;
  })}</ul>`;
}

const by = (links: Channel[], key: Channel['key']) => links.find((l) => l.key === key);

/**
 * The last page of every page, before the footer: «Ми в мережах» — the channels
 * as cards, each saying what it is; while a broadcast is on, the first card says
 * so and leads into its room. The heading speaks for the page it closes, and a
 * handwritten line ends it. Not on the checkout: a form keeps to itself.
 */
export function lastPage(info: FrameInfo): Html | string {
  const { air, links, kind } = info;
  if (kind === 'checkout' || !links.length) return '';
  // An order whose card has not been charged yet: no parcel and no «молодець» while the bank thinks or has refused (ОП5).
  const open = kind === 'order' && (info.payment === 'checking' || info.payment === 'unpaid');
  const words: { title?: string; text?: string } = open
    ? { title: 'Ми поруч', text: 'Якщо щось не так з оплатою, напишіть нам.' }
    : kind === 'order' && by(links, 'viber')
      ? { title: 'Залишаймося на зв’язку', text: 'Отримаєте посилку — покажіть обновку в нашій групі у Viber.' }
      : kind === 'live' && !air.on && by(links, 'tiktok') && by(links, 'telegram')
        ? { title: 'Щоб не пропустити наступний ефір', text: 'Ефіри — у TikTok, новини магазину — в Telegram.' }
        : {};
  // A one-letter word stays with the next one (a no-break space), so the line never ends on it.
  const line = open
    ? info.payment === 'checking'
      ? 'Казка триває: банк підтверджує оплату…'
      : ''
    : kind === 'order'
      ? 'От і казці кінець, а хто замовив — молодець!'
      : air.on
        ? 'Далі буде — просто зараз, в ефірі'
        : 'Далі буде — в наступному ефірі…';
  return html`<div class="ev-wrap ev-before-foot"><section class="ev-section ev-social" aria-labelledby="ev-social">
  <h2 id="ev-social">${words.title ?? 'Ми в мережах'}</h2>
  ${words.text ? html`<p>${words.text}</p>` : html`<p class="ev-lede-usual">Ефіри, новинки й відгуки покупців — у наших каналах.</p>`}
  ${channelCards(links, air)}
  ${line ? html`<p class="ev-signoff">${line}</p>` : ''}
</section></div>
`;
}

/** What the pages the base template draws get at their end: the cart's note and the three steps of «Мої резерви». */
export function pageEnd(ctx: PageCtx, info: FrameInfo): Html | string {
  const { air } = info;
  if (info.kind === 'cart' && air.reserves) {
    return html`<aside class="ev-note ev-note-lyasse">
  <span class="ev-lyasse" aria-hidden="true"></span>
  <p><strong>Брали речі в ефірі?</strong> Шукайте їх не тут, а в резервах.</p>
  <p class="ev-note-actions"><a class="ev-btn ev-btn-quiet" href="${ctx.root}/live">Мої резерви з ефіру</a></p>
</aside>`;
  }
  // A broadcast without codes has no four digits to write: the page itself says how to order.
  if (info.kind === 'live' && !(air.on && !air.codes)) {
    return html`<section class="ev-section ev-steps">
  <h2>${air.on ? 'Як це працює' : 'Як це працює під час ефіру'}</h2>
  <ol>
    <li>Вкажіть нік у TikTok і телефон.</li>
    <li>Напишіть у чаті ефіру код із чотирьох цифр.</li>
    <li>Відкриється ваш кошик — оформіть замовлення.</li>
  </ol>
</section>`;
  }
  return '';
}

/** «TikTok — ефіри» follows the configured room. Legacy shops keep their profile link. */
export function contents(info: FrameInfo, selectedRoom: string | null): Html | string {
  if (!info.links.length) return '';
  return html`<div class="ev-menu-net ev-menu-net-words">
  <p>Ми в мережах</p>
  <ul>${info.links.map((l) => {
    const room = l.key === 'tiktok' ? selectedRoom : null;
    const target = room && info.kind === 'checkout' ? raw(' target="_blank"') : '';
    return html`<li><a href="${room ?? l.href}" rel="noopener"${target}>${CHANNEL_ICON[l.key]}<span>${l.name} — ${l.short}</span></a></li>`;
  })}</ul>
</div>`;
}
