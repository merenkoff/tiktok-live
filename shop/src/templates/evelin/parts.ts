// «Evelin Kids» — the pieces the variants of «Казкова шафа» are put together
// from (track ПШ): how a page says «a broadcast is on», and how it shows where
// the shop's community is. Each piece is plain markup that works without a
// script; a variant (`variants.ts`) decides which of them it uses and where.
//
// Words here state what is — «Зараз ефір у TikTok», «Група з відгуками
// покупців» — never a schedule, a number of viewers or a promise the shop's
// data does not hold.

import { html, raw, type Html } from '../../html.js';
import type { PageCtx } from '../../pages.js';
import { CHANNEL_ICON, type Channel } from './channels.js';
import type { Air, PageKind } from './frame.js';

/** The pulsing dot of «on air» (still for whoever asked for less motion). */
export const DOT = raw('<span class="ev-dot" aria-hidden="true"></span>');

/**
 * The ribbon of a broadcast that is on, on every page: the statement itself is
 * the way in («Зараз ефір у TikTok ›» opens the broadcast's room), and beside it
 * the buyer's own holds. Nothing at all when no broadcast is on, so it never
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
    ${air.reserves && kind !== 'live' && kind !== 'checkout'
      ? html`<a class="ev-air-mine" href="${ctx.root}/live"><span>Мої резерви<span class="ev-air-more"> з ефіру</span></span></a>`
      : ''}
  </div>
</div>
`;
}

/**
 * The sign of a broadcast in the header's own row: stays on top of the screen
 * with the header and costs it no height. It leads into the broadcast's room.
 */
export function airPill(air: Air, kind: PageKind): Html | string {
  if (!air.on) return '';
  const inner = html`${DOT}<span>Ефір</span>`;
  return air.room
    ? html`<a class="ev-air-pill" href="${air.room}" rel="noopener"${kind === 'checkout' ? raw(' target="_blank"') : ''} aria-label="Зараз ефір у TikTok — дивитися">${inner}</a>`
    : html`<span class="ev-air-pill">${inner}</span>`;
}

/**
 * The channels as round signs with a word under each — «ефіри», «новини»,
 * «відгуки» — so the row says what is there, not only where. While a broadcast
 * is on, the first sign leads into its room.
 */
export function channelSignsWithWords(links: Channel[], air: Air): Html | string {
  if (!links.length) return '';
  return html`<ul class="ev-signs ev-signs-words">${links.map((l) => {
    const live = l.key === 'tiktok' && air.on && air.room;
    return html`<li><a class="ev-sign-w${live ? ' is-on' : ''}" href="${live ? air.room! : l.href}" rel="noopener" aria-label="${l.name}: ${live ? 'зараз ефір' : l.short}"><span class="ev-sign">${CHANNEL_ICON[l.key]}${live ? DOT : ''}</span><span class="ev-sign-word">${live ? 'зараз ефір' : l.short}</span></a></li>`;
  })}</ul>`;
}

/** The channels at the end of the menu: a caption and each one with its sign and its name. */
export function menuChannels(links: Channel[]): Html | string {
  if (!links.length) return '';
  return html`<div class="ev-menu-net">
  <p>Ми в мережах</p>
  <ul>${links.map((l) => html`<li><a href="${l.href}" rel="noopener">${CHANNEL_ICON[l.key]}<span>${l.name}</span></a></li>`)}</ul>
</div>`;
}

/**
 * The channels as cards: the sign, the name, what a buyer finds there. The
 * broadcast's own card says «Зараз ефір» and leads into the room while one is
 * on.
 */
export function channelCards(links: Channel[], air: Air, cls = 'ev-channels'): Html | string {
  if (!links.length) return '';
  return html`<ul class="${cls}">${links.map((l) => {
    const live = l.key === 'tiktok' && air.on && air.room;
    return html`<li><a class="ev-channel ev-channel-${l.key}${live ? ' ev-channel-live' : ''}" href="${live ? air.room! : l.href}" rel="noopener">
    <span class="ev-channel-sign">${CHANNEL_ICON[l.key]}</span>
    <span class="ev-channel-text"><strong>${l.name}${live ? html` ${DOT}` : ''}</strong><small>${live ? 'Зараз ефір — заходьте' : l.what}</small></span>
  </a></li>`;
  })}</ul>`;
}

/**
 * «Ми в мережах» — the channels with a heading, for the home page and before
 * the footer. `after` is a variant's own last line under the cards.
 */
export function channelsBlock(
  links: Channel[],
  air: Air,
  words: { title?: string; text?: string; id?: string; after?: Html | string } = {}
): Html | string {
  if (!links.length) return '';
  return html`<section class="ev-section ev-social"${words.id ? raw(` id="${words.id}"`) : ''}>
  <h2>${words.title ?? 'Ми в мережах'}</h2>
  ${words.text ? html`<p>${words.text}</p>` : html`<p class="ev-lede-usual">Ефіри, новинки й відгуки покупців — у наших каналах.</p>`}
  ${channelCards(links, air)}${words.after ? html`
  ${words.after}` : ''}
</section>`;
}

// ── what a variant fixes to the screen ───────────────────────────────────────
//
// Both open without a script: a `<details>` whose `<summary>` is the button.
// While it is open the summary also lays a see-through sheet over the page
// (`::before`, in the stylesheet), so a tap anywhere outside closes it — the
// tap lands on the summary.

const line = (body: string, size = 24) =>
  raw(
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`
  );

export const SIGN = {
  grid: line('<rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8"/>'),
  bag: line('<path d="M5.5 8.5h13l-1 11.5h-11z"/><path d="M9 8.5V7a3 3 0 0 1 6 0v1.5"/>'),
  /** Two people side by side: «ми поруч». */
  near: line('<circle cx="9" cy="9" r="3"/><path d="M3.5 19c.5-3.2 2.7-5 5.5-5s5 1.8 5.5 5"/><circle cx="17" cy="8" r="2.3"/><path d="M16 13.3c2.6-.3 4.3 1.3 4.7 4.2"/>'),
  arrow: line('<path d="M9 6l6 6-6 6"/>', 18),
};

/** The channels as rows of a sheet: the sign, the name with what is there, an arrow. */
export function channelRows(links: Channel[], air: Air): Html | string {
  if (!links.length) return '';
  return html`<ul class="ev-rows">${links.map((l) => {
    const live = l.key === 'tiktok' && air.on && air.room;
    return html`<li><a class="ev-row ev-row-${l.key}" href="${live ? air.room! : l.href}" rel="noopener">
      <span class="ev-channel-sign">${CHANNEL_ICON[l.key]}</span>
      <span class="ev-channel-text"><strong>${l.name}${live ? html` ${DOT}` : ''}</strong><small>${live ? 'Зараз ефір — заходьте' : l.what}</small></span>
      ${SIGN.arrow}
    </a></li>`;
  })}</ul>`;
}

/** What the broadcast's own sheet says: where to watch and where the buyer's holds are — on air or not. */
export function airSheet(ctx: PageCtx, air: Air, links: Channel[]): Html {
  const tiktok = links.find((l) => l.key === 'tiktok');
  return html`<div class="ev-sheet-air">
    ${air.on
      ? html`<p class="ev-sheet-title">${DOT} Зараз ефір у TikTok</p>
    <p class="ev-sheet-text">Пишіть у чаті ефіру код речі — ми притримаємо її для вас. Свої резерви знайдете тут.</p>`
      : html`<p class="ev-sheet-title">Ефіри — у TikTok</p>
    <p class="ev-sheet-text">Зараз ефіру немає. Підпишіться в TikTok, щоб побачити, коли він почнеться. Те, що взяли в ефірі, — у «Моїх резервах».</p>`}
    <div class="ev-sheet-actions">
      ${air.on && air.room
        ? html`<a class="ev-btn" href="${air.room}" rel="noopener">Дивитися ефір</a>`
        : tiktok
          ? html`<a class="ev-btn" href="${tiktok.href}" rel="noopener">Відкрити TikTok</a>`
          : ''}
      ${air.reserves ? html`<a class="ev-btn ev-btn-quiet" href="${ctx.root}/live">Мої резерви з ефіру</a>` : ''}
    </div>
  </div>`;
}
