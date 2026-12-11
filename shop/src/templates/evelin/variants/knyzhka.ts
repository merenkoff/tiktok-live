// «Книжка-казка» — variant 2 of the four (see `../variants.ts`): the site is one
// picture book read top to bottom — a cover, numbered chapters, a last page.
// Nothing floats and nothing sticks besides the header; a plum silk bookmark
// (ляссе) hangs under it only while the shop is on air. Plum leaves the ordinary
// buttons (they are navy here) and is kept for the broadcast, so a broadcast is
// the one loud thing on a calm page.
//
// Where the channels are: the FIRST chapter of the home page — the broadcast's
// own wide card, then the groups, each saying what it is — and the last page
// (the footer) of every page.

import { html, raw, type Html } from '../../../html.js';
import type { PageCtx } from '../../../pages.js';
import { CHANNEL_ICON, type Channel } from '../channels.js';
import { BRAND, type Air, type FrameInfo } from '../frame.js';
import { DOT, airRibbon } from '../parts.js';
import type { HomeSections, PageInfo, Variant } from '../variant.js';

const by = (links: Channel[], key: Channel['key']) => links.find((l) => l.key === key);

/** The cover: the shop's words, the two drawn garments small beside them, and the way straight to the goods. */
function cover(ctx: PageCtx): Html {
  return html`<section class="ev-cover">
  <div class="ev-cover-text">
    <p class="ev-kicker">магазин дитячого одягу</p>
    <h1>Одяг, у якому дитині <span class="ev-accent">затишно</span></h1>
    <p class="ev-lede">Від перших днів до школи. Розміри за зростом і віком, наявність — наживо з магазину.</p>
    <p class="ev-cover-skip"><a href="#catalog">Одразу до каталогу ↓</a></p>
  </div>
  <div class="ev-cover-art" aria-hidden="true">
    <img class="ev-dress" src="${ctx.asset(`${BRAND}/dress.webp`)}" alt="" width="607" height="700">
    <img class="ev-romper" src="${ctx.asset(`${BRAND}/romper.webp`)}" alt="" width="634" height="736">
  </div>
</section>`;
}

/** While a broadcast is on it takes the cover: the shop's own heading stays, small, as the running head. */
function coverOnAir(ctx: PageCtx, air: Air): Html {
  return html`<section class="ev-cover ev-cover-air" aria-label="Ефір">
  <h1 class="ev-running">Одяг, у якому дитині затишно</h1>
  <div class="ev-cover-page">
    <span class="ev-lyasse" aria-hidden="true"></span>
    <p class="ev-kicker">казка наживо</p>
    <h2>${DOT} Зараз ефір у TikTok</h2>
    <p>Пишіть у чаті ефіру код речі — і ми тримаємо її за вами. Свої речі знайдете в резервах.</p>
    <div class="ev-live-links">
      ${air.room ? html`<a class="ev-btn ev-btn-air" href="${air.room}" rel="noopener">Дивитися ефір</a>` : ''}
      ${air.reserves ? html`<a class="ev-btn ev-btn-quiet" href="${ctx.root}/live">Мої резерви з ефіру</a>` : ''}
    </div>
  </div>
</section>`;
}

/** Chapter one: the broadcast's own card — what an «ефір» is, whether one is on, how to get in — and the groups beside it. */
function community(ctx: PageCtx, info: PageInfo): Html | string {
  const { air, links } = info;
  const tiktok = by(links, 'tiktok');
  const rest = links.filter((l) => l.key !== 'tiktok');
  if (!tiktok && !rest.length) return '';
  return html`<section class="ev-section ev-community" id="community">
  <h2>Ефіри й спільнота</h2>
  ${tiktok
    ? html`<div class="ev-tt${air.on ? ' is-on' : ''}">
    <span class="ev-channel-sign">${CHANNEL_ICON.tiktok}</span>
    <div class="ev-tt-text">
      <h3>Ефіри в TikTok</h3>
      <p>Показуємо речі в ефірі: пишете в чаті код — і ми тримаємо річ за вами.</p>
      <p class="ev-status">${air.on ? html`${DOT} Ефір іде зараз` : html`<span class="ev-dot-off" aria-hidden="true"></span> Зараз ефіру немає`}</p>
      <div class="ev-live-links">
        ${air.on && air.room
          ? html`<a class="ev-btn ev-btn-air" href="${air.room}" rel="noopener">Дивитися ефір</a>`
          : html`<a class="ev-btn" href="${tiktok.href}" rel="noopener">Підписатися</a>`}
        ${air.reserves ? html`<a class="ev-btn ev-btn-quiet" href="${ctx.root}/live">Мої резерви</a>` : ''}
      </div>
    </div>
  </div>`
    : ''}
  ${rest.length
    ? html`<ul class="ev-minis">${rest.map(
        (l) => html`<li><a class="ev-mini" href="${l.href}" rel="noopener"><span class="ev-channel-sign">${CHANNEL_ICON[l.key]}</span><strong>${l.name}</strong><small>${MINI[l.key] ?? l.short}</small></a></li>`
      )}</ul>`
    : ''}
</section>`;
}

const MINI: Partial<Record<Channel['key'], string>> = {
  telegram: 'новини й оголошення',
  viber: 'відгуки покупців',
  instagram: 'наша сторінка',
  facebook: 'наша сторінка',
};

/** The last page of every page: how the story goes on, and the four ways to follow it. */
function lastPage(_ctx: PageCtx, info: FrameInfo): Html | string {
  if (info.kind === 'checkout') return '';
  const { air, links } = info;
  return html`<div class="ev-wrap ev-last">
  <p class="ev-signoff">${air.on ? 'Далі буде — просто зараз, в ефірі' : 'Далі буде — в наступному ефірі…'}</p>
  ${air.on && air.room ? html`<p><a class="ev-btn ev-btn-air" href="${air.room}" rel="noopener">Дивитися ефір</a></p>` : ''}
  ${links.length
    ? html`<ul class="ev-last-links">${links.map(
        (l) => html`<li><a href="${l.href}" rel="noopener">${CHANNEL_ICON[l.key]}<span><strong>${l.name}</strong> · ${MINI[l.key] ?? l.short}</span></a></li>`
      )}</ul>`
    : ''}
</div>
`;
}

/** What the pages the base template draws get at their end: the cart, «Дякуємо», «Мої резерви». */
function pageEnd(ctx: PageCtx, info: FrameInfo): Html | string {
  const { air, links } = info;
  const tiktok = by(links, 'tiktok');
  if (info.kind === 'cart' && air.reserves) {
    return html`<aside class="ev-note ev-note-lyasse">
  <span class="ev-lyasse" aria-hidden="true"></span>
  <p><strong>Брали речі в ефірі?</strong> Шукайте їх не тут, а в резервах.</p>
  <p class="ev-note-actions"><a class="ev-btn ev-btn-quiet" href="${ctx.root}/live">Мої резерви з ефіру</a></p>
</aside>`;
  }
  if (info.kind === 'order') {
    const telegram = by(links, 'telegram');
    const viber = by(links, 'viber');
    if (!tiktok && !telegram && !viber) return '';
    return html`<section class="ev-section ev-next">
  <h2>Що далі</h2>
  <ul class="ev-channels">
    ${tiktok
      ? air.on && air.room
        ? html`<li><a class="ev-channel ev-channel-live" href="${air.room}" rel="noopener"><span class="ev-channel-sign">${CHANNEL_ICON.tiktok}</span><span class="ev-channel-text"><strong>Ефір ще триває ${DOT}</strong><small>Повернутися в ефір</small></span></a></li>`
        : html`<li><a class="ev-channel" href="${tiktok.href}" rel="noopener"><span class="ev-channel-sign">${CHANNEL_ICON.tiktok}</span><span class="ev-channel-text"><strong>TikTok</strong><small>Не пропустіть наступний ефір — підпишіться</small></span></a></li>`
      : ''}
    ${telegram ? html`<li><a class="ev-channel" href="${telegram.href}" rel="noopener"><span class="ev-channel-sign">${CHANNEL_ICON.telegram}</span><span class="ev-channel-text"><strong>Telegram</strong><small>Новини й оголошення магазину</small></span></a></li>` : ''}
    ${viber ? html`<li><a class="ev-channel" href="${viber.href}" rel="noopener"><span class="ev-channel-sign">${CHANNEL_ICON.viber}</span><span class="ev-channel-text"><strong>Viber</strong><small>Коли посилка приїде — покажіть, як підійшло</small></span></a></li>` : ''}
  </ul>
  <p class="ev-signoff">От і казці кінець, а хто замовив — молодець!</p>
</section>`;
  }
  if (info.kind === 'live') {
    const telegram = by(links, 'telegram');
    return html`<section class="ev-section ev-steps">
  <h2>${air.on ? 'Як це працює' : 'Як це працює під час ефіру'}</h2>
  <ol>
    <li>Вкажіть нік у TikTok і телефон.</li>
    <li>Напишіть у чаті ефіру код із чотирьох цифр.</li>
    <li>Відкриється ваш кошик — оформіть замовлення.</li>
  </ol>
  ${!air.on && (tiktok || telegram)
    ? html`<p class="ev-note-actions">
    ${tiktok ? html`<a class="ev-btn" href="${tiktok.href}" rel="noopener">Підписатися в TikTok</a>` : ''}
    ${telegram ? html`<a class="ev-btn ev-btn-quiet" href="${telegram.href}" rel="noopener">Telegram — новини й оголошення</a>` : ''}
  </p>`
    : ''}
</section>`;
  }
  return '';
}

/** «Зміст» ends with the channels, each with its word. */
function contents(_ctx: PageCtx, info: FrameInfo): Html | string {
  if (!info.links.length) return '';
  return html`<div class="ev-menu-net ev-menu-net-words">
  <p>Ми в мережах</p>
  <ul>${info.links.map(
    (l) => html`<li><a href="${l.href}" rel="noopener">${CHANNEL_ICON[l.key]}<span>${l.name} — ${l.short}</span></a></li>`
  )}</ul>
</div>`;
}

function home(ctx: PageCtx, s: HomeSections, info: PageInfo): Html {
  const { shop } = ctx;
  const phone = shop.phone?.replace(/[^\d+]/g, '') ?? '';
  const where = [shop.address, shop.phone ? html`<a href="tel:${phone}">${shop.phone}</a>` : ''].filter(Boolean);
  const ages = s.ageRow('Вік');
  const sizes = s.sizeRow('Зріст, см');
  const trust = s.trust();
  return html`${info.air.on ? coverOnAir(ctx, info.air) : cover(ctx)}
${community(ctx, info)}
${ages || sizes ? html`<section class="ev-section ev-by"><h2>За віком і зростом</h2>${ages}${sizes}</section>` : ''}
${s.shelf('recommended')}
${s.shelf('hit')}
${s.shelf('sale')}
${s.catalog()}
${trust || where.length
  ? html`<section class="ev-section ev-terms">
  <h2>Доставка й оплата</h2>
  ${trust}
  ${where.length ? html`<p class="ev-shop-line">Магазин: ${where.map((w, i) => (i ? [raw(' · '), w] : w))}</p>` : ''}
</section>`
  : ''}`;
}

export const knyzhka: Variant = {
  id: 'knyzhka',
  key: 'knyzhka',
  title: 'Книжка-казка',
  idea: 'Сайт як книжка з картинками: обкладинка, розділи з номерами, остання сторінка. Канали — перший розділ головної; під час ефіру під шапкою висить сливова закладка, а ефір займає обкладинку.',
  style: 'kazka-knyzhka.css',
  frame: {
    menuName: 'Зміст',
    menuEnd: contents,
    // The bookmark: inside the header, so it stays on top of the screen with it.
    underTop: (ctx, info) => airRibbon(ctx, info.air, info.kind),
    mainEnd: pageEnd,
    themeColor: () => '#F7EFE3',
    footLead: lastPage,
  },
  home,
  list: { sizeTabs: true },
};
