// «Evelin Kids» — the home page, the lists and the product card (track ПШ);
// the cart, the checkout and the rest are the base pages in this template's
// frame. Every block is drawn only from what the store's data says: no
// delivery promise, discount or review the shop did not give.
//
// The home page is the book's opening: a cover (the broadcast takes it while
// one is on), then numbered chapters — the broadcasts and the groups, the ages
// and heights, the shelves, the catalogue, delivery and payment.
//
// The product card keeps every hook `shop.js` reads — `[data-product]` with
// `data-name` / `data-image`, the `[data-pick]` form, the size inputs with
// `data-price` / `data-old` / `data-label`, `[data-price]`, `[data-avail]`,
// `[data-add]`, `[data-added]` (contract test) — by reusing the base pieces.

import { html, paragraphs, raw, uah, type Html } from '../../html.js';
import {
  breadcrumbs,
  categoryLabel,
  frameOf,
  imageUrl,
  infoPage,
  pager,
  pictureOf,
  priceLine,
  productJsonLd,
  storeJsonLd,
  trail,
  variantChip,
  type PageCtx,
  type Picture,
} from '../../pages.js';
import { filterCount, isFiltered, listParams, type CatalogSort, type ListFilters, type ShopLabel } from '../../catalogQuery.js';
import type { PageSet } from '../types.js';
import type { Shop, ShopCategory, ShopPage, ShopPhoto, ShopProduct, ShopVariant } from '../../types.js';
import { DELIVERY_WORDS, goodsCount, paymentWords, plural } from '../../words.js';
import { CHANNEL_ICON, channels, tiktokPage, type Channel } from './channels.js';
import { BRAND, airOf, cardPay, type Air } from './frame.js';
import { broadcastDetails, dispatch } from './content.js';
import { choiceOf, sameColour, sizeValues, unsized } from './choice.js';
import { HOW_TO_CHOOSE } from './extra.js';
import { DOT } from './parts.js';
import { AGE_FOLDER, SIZE_FOLDER, TYPE_FOLDER, children, leadTag } from './categories.js';

/**
 * An age folder named by a bare number reads as completed years — the way this
 * store names them («0» is a baby under one); anything with words stays as is.
 */
export function ageTile(name: string): string {
  if (!/^\d{1,2}$/.test(name.trim())) return name;
  const n = Number(name);
  return n === 0 ? 'до року' : `${n} ${plural(n, 'рік', 'роки', 'років')}`;
}

/** Whether a category is one of the ages under the age folder. */
function isAge(shop: Shop, category: ShopCategory): boolean {
  if (category.parent_id == null) return false;
  const parent = shop.categories.find((c) => c.id === category.parent_id);
  return !!parent && parent.parent_id == null && parent.name.trim().toLowerCase() === AGE_FOLDER.toLowerCase();
}

/** A category as a chip under its parent says it: an age folder's «0» is «до року», as the home page's tiles say. */
export function spoken(shop: Shop, category: ShopCategory): string {
  return isAge(shop, category) ? ageTile(category.name) : category.name;
}

/**
 * A category's name on its own — a heading, a title, a crumb: an age the till
 * names by a bare number is «Вік: до року», never «Вік: 0»; a name that is a
 * word stands as the base pages have it.
 */
export function labelOf(shop: Shop, category: ShopCategory): string {
  if (!isAge(shop, category) || /\p{L}/u.test(category.name)) return categoryLabel(shop, category);
  const parent = shop.categories.find((c) => c.id === category.parent_id);
  return `${parent?.name ?? AGE_FOLDER}: ${ageTile(category.name)}`;
}

/*
 * How wide a photo is shown (ПШ1-В), from the stylesheets: the page is
 * `.wrap` — 1120 px at most with 16 px each side, so `100vw − 32px` up to
 * 1088 px.
 *
 * A card (`.ev-grid`): two columns with a 12 px gap on a phone, three from
 * 700 px, four with a 20 px gap from 1000 px — 257 px at most.
 */
const CARD_SIZES =
  '(min-width: 1120px) 257px, (min-width: 1000px) calc((100vw - 92px) / 4), (min-width: 700px) calc((100vw - 56px) / 3), calc((100vw - 44px) / 2)';
/**
 * The product page (`.ev-product`): from 900 px the photo is 1.05 of 2.05 parts
 * of the page less the 48 px gap — 533 px at most, ≈ 420 px at 900 px.
 */
const PRODUCT_SIZES = '(min-width: 1120px) 533px, (min-width: 900px) calc((100vw - 80px) * 0.512), calc(100vw - 32px)';

/** ` class="ev-wide"` for a photo wider than tall: shown whole in the 4:5 frame, not cut (ПШ-Д33). */
const wideClass = (wide: boolean) => (wide ? raw(' class="ev-wide"') : '');

function card(ctx: PageCtx, product: ShopProduct, sizes: string[] = []): Html {
  // Which of the sizes asked for this one has, in the shop's own words.
  const fits = [...new Set(product.variants.filter((v) => v.available && sizeValues(v).some((s) => sizes.includes(s))).map((v) => v.size))];
  const thumb = imageUrl(ctx, product.thumb_url ?? product.image_url);
  // Copies only: with none, the thumbnail — never the 3–5 MB original (§16.3).
  const copies = pictureOf(ctx, product.image, 360, { copiesOnly: true });
  const photo = copies
    ? html`<img src="${copies.src}" srcset="${copies.srcset}" sizes="${CARD_SIZES}" alt="${product.name}" loading="lazy" width="264" height="330"${wideClass(copies.wide)}>`
    : thumb
      ? html`<img src="${thumb}" alt="${product.name}" loading="lazy" width="264" height="330">`
      : '';
  const marks = (product.labels ?? []).filter((l): l is 'new' | 'hit' => l === 'new' || l === 'hit');
  return html`<li class="ev-card${product.available ? '' : ' out'}">
  <a href="${ctx.root}/p/${product.id}">
    <span class="ev-pic">${photo}${
      marks.length
        ? html`<span class="ev-labels">${marks.map((l) => html`<span class="ev-label ev-label-${l}">${LABEL_WORDS[l]}</span>`)}</span>`
        : ''
    }${product.available ? '' : html`<span class="ev-badge">немає</span>`}</span>
    <span class="ev-name">${product.name}</span>
    <span class="ev-price">${listPriceLine(product)}</span>${fits.length ? html`
    <small class="muted">Є розмір: ${fits.join(', ')}</small>` : ''}
  </a>
</li>`;
}

/**
 * A card's price in a list: the one the list ordered it by (`list_price` — the
 * cheapest size in stock, or the one the buyer's size and price filters
 * found), so «Спочатку дешевші» reads in order and «74, до 400 ₴» never says
 * «від 120 ₴» of a sold-out 68. An API without it gets the base line.
 */
function listPriceLine(product: ShopProduct): Html {
  const price = product.list_price;
  if (!price) return priceLine(product);
  const old = price.compare_at_cents;
  return html`<span class="price${old ? ' sale' : ''}">${price.from ? 'від ' : ''}${uah(price.cents)}</span>${
    old ? html` <s class="old">${uah(old)}</s>` : ''
  }`;
}

/** The owner's ticks a card shows (ПШ-Д15); «Рекомендуємо» is the home page's shelf, not a badge. */
const LABEL_WORDS = { new: 'Новинка', hit: 'Хіт' } as const;

/** A list of one tick or of the markdowns, as its shelf and its page call it (ПШ-Д15: one word on the till and the site). */
const LIST_WORDS: Record<ShopLabel | 'sale', string> = {
  recommended: 'Рекомендуємо',
  hit: 'Хіти',
  new: 'Новинки',
  sale: 'Розпродаж',
};

/** A home-page shelf is drawn from four goods in stock up — fewer reads as an accident. */
const SHELF_MIN = 4;
const SHELF_MAX = 8;

const SORT_WORDS: Array<[CatalogSort, string]> = [
  ['new', 'Спочатку нові'],
  ['price_asc', 'Спочатку дешевші'],
  ['price_desc', 'Спочатку дорожчі'],
];

function cards(ctx: PageCtx, products: ShopProduct[], sizes?: string[]): Html {
  return html`<ul class="ev-grid">${products.map((p) => card(ctx, p, sizes))}</ul>`;
}

/** What the shop's own settings say about getting an order — nothing more. */
function trust(shop: Shop): string[] {
  const lines: string[] = [];
  const delivery = shop.delivery_methods.map((m) => DELIVERY_WORDS[m]).filter(Boolean);
  if (delivery.length) lines.push(delivery.join(' · '));
  if (shop.payment_methods.includes('cod_np')) lines.push('Оплата при отриманні');
  if (shop.hold_hours > 0) lines.push(`Тримаємо замовлення ${shop.hold_hours} ${plural(shop.hold_hours, 'годину', 'години', 'годин')}`);
  if (shop.texts.returns) lines.push('Обмін і повернення — умови на сторінці доставки');
  return lines;
}

/** One row of tiles under a small caption. */
function tileRow(ctx: PageCtx, caption: string, list: ShopCategory[], label: (c: ShopCategory) => string, grid = false): Html | string {
  if (!list.length) return '';
  return html`<div class="ev-by-row">
  <p class="ev-by-cap">${caption}</p>
  <ul class="ev-tiles${grid ? ' ev-types' : ''}">${list.map((c) => html`<li><a href="${ctx.root}/c/${c.id}"><span class="ev-tile-name">${label(c)}</span></a></li>`)}</ul>
</div>`;
}

/**
 * A shelf of the home page from a data block: goods in stock only, nothing
 * below four or on an API that did not filter, and «Усі N» to the whole list
 * when there are more than the shelf shows.
 */
function shelf(ctx: PageCtx, list: ShopLabel | 'sale', block: unknown): Html | string {
  const page = block as ShopPage | null | undefined;
  const found = page?.products ?? [];
  if (found.length < SHELF_MIN) return '';
  const all = `${ctx.root}/search?${list === 'sale' ? 'sale=1' : `label=${list}`}&available=1`;
  return html`<section class="ev-section ev-shelf">
  <h2>${LIST_WORDS[list]}</h2>
  ${cards(ctx, found.slice(0, SHELF_MAX))}
  ${page && page.total > SHELF_MAX
    ? html`<p class="ev-shelf-all"><a class="ev-btn ev-btn-quiet" href="${all}">Усі ${goodsCount(page.total)}</a></p>`
    : ''}
</section>`;
}

/** The whole catalogue under the shelves: «Каталог», saying so when the newest come first. Page 2 on has no cover, so this is its one `h1`. */
function catalogHead(page: ShopPage, first: boolean): Html {
  return html`${first ? html`<h2>Каталог</h2>` : html`<h1>Каталог — сторінка ${page.page}</h1>`}${
    page.applied?.sort === 'new' ? html`<p class="ev-found">Спочатку нові надходження, продане — в кінці.</p>` : ''
  }`;
}

/** The cover: the shop's words, the two drawn garments small beside them, and the way straight to the goods. */
function cover(ctx: PageCtx): Html {
  const hero = ctx.shop.storefront?.hero;
  return html`<section class="ev-cover">
  <div class="ev-cover-text">
    <p class="ev-kicker">магазин дитячого одягу</p>
    ${hero?.title
      ? html`<h1>${hero.title}</h1>${hero.intro ? html`<p class="ev-lede">${hero.intro}</p>` : ''}`
      : html`<h1>Одяг, у якому дитині <span class="ev-accent">затишно</span></h1>
    <p class="ev-lede">Від перших днів до школи. Розміри за зростом і віком, наявність — наживо з магазину.</p>`}
    <p class="ev-cover-skip"><a href="#catalog">Одразу до каталогу ↓</a></p>
  </div>
  <div class="ev-cover-art" aria-hidden="true">
    <img class="ev-dress" src="${ctx.asset(`${BRAND}/dress.webp`)}" alt="" width="607" height="700">
    <img class="ev-romper" src="${ctx.asset(`${BRAND}/romper.webp`)}" alt="" width="634" height="736">
  </div>
</section>`;
}

/** What a broadcast without codes is, in place of «пишете код»: nobody reads one there. */
const NO_CODES = 'Показуємо речі наживо. Напишіть у чаті ефіру, що сподобалось, — із замовленням допоможемо.';

/** While a broadcast is on it takes the cover: the shop's own heading stays, small, as the running head. */
function coverOnAir(ctx: PageCtx, air: Air): Html {
  return html`<section class="ev-cover ev-cover-air" aria-label="Ефір">
  <h1 class="ev-running">${ctx.shop.storefront?.hero?.title || 'Одяг, у якому дитині затишно'}</h1>
  <div class="ev-cover-page">
    <span class="ev-lyasse" aria-hidden="true"></span>
    <p class="ev-kicker">казка наживо</p>
    <h2>${DOT} Зараз ефір у TikTok</h2>
    <p>${air.codes ? 'Пишіть у чаті ефіру код речі — і ми тримаємо її за вами. Свої речі знайдете в резервах.' : NO_CODES}</p>
    <div class="ev-live-links">
      ${air.room ? html`<a class="ev-btn ev-btn-air" href="${air.room}" rel="noopener">Дивитися ефір</a>` : ''}
      ${air.finds ? html`<a class="ev-btn ev-btn-quiet" href="${ctx.root}/live">Мої резерви з ефіру</a>` : ''}
    </div>
  </div>
</section>`;
}

/** What a group or a page is, in the two words its small card has room for. */
const MINI: Partial<Record<Channel['key'], string>> = {
  telegram: 'новини й оголошення',
  viber: 'відгуки покупців',
  instagram: 'наша сторінка',
  facebook: 'наша сторінка',
};

/** Chapter one: the broadcast's own card — what an «ефір» is, whether one is on, how to get in — and the groups beside it. */
function community(ctx: PageCtx, air: Air, links: Channel[]): Html | string {
  const tiktok = links.find((l) => l.key === 'tiktok');
  const rest = links.filter((l) => l.key !== 'tiktok');
  const details = broadcastDetails(ctx.shop, air.on, ctx.now ?? Date.now());
  const profile = tiktokPage(ctx.shop.tiktok);
  const status = air.on
    ? html`${DOT} Ефір іде зараз`
    : details?.cancelled
      ? 'Сьогодні ефіру не буде'
      : air.known
        ? html`<span class="ev-dot-off" aria-hidden="true"></span> Зараз ефіру немає`
        : '';
  if (!tiktok && !details && !rest.length) return '';
  const buttons = air.on && air.room
    ? html`<a class="ev-btn ev-btn-air" href="${air.room}" rel="noopener">Дивитися ефір</a>`
    : [
        profile ? html`<a class="ev-btn" href="${profile}" rel="noopener">Підписатися</a>` : '',
        details && air.room ? html`<a class="ev-btn ev-btn-quiet" href="${air.room}" rel="noopener">Кімната ефіру</a>` : '',
      ];
  return html`<section class="ev-section ev-community" id="community">
  <h2>Ефіри й спільнота</h2>
  ${tiktok || details
    ? html`<div class="ev-tt${air.on ? ' is-on' : ''}">
    <span class="ev-channel-sign">${CHANNEL_ICON.tiktok}</span>
    <div class="ev-tt-text">
      <h3>Ефіри в TikTok</h3>
      <p>${air.on && !air.codes ? NO_CODES : 'Показуємо речі в ефірі: пишете в чаті код — і ми тримаємо річ за вами.'}</p>
      ${status ? html`<p class="ev-status">${status}</p>` : ''}${details?.markup}
      <div class="ev-live-links">
        ${buttons}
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

const SHELF_BLOCK: Record<ShopLabel | 'sale', string> = { recommended: 'picks', hit: 'hits', new: 'news', sale: 'sale' };

/**
 * The home page's first page, in the book's order: the cover, the broadcasts
 * and the groups, the ages and heights under one heading, the shelves (each
 * only from four goods in stock), the whole catalogue, and what the shop's
 * settings say about getting an order.
 */
function opening(ctx: PageCtx, catalog: Html): Html {
  const { shop } = ctx;
  const air = airOf(ctx);
  const phone = shop.phone?.replace(/[^\d+]/g, '') ?? '';
  const where = [shop.address, shop.phone ? html`<a href="tel:${phone}">${shop.phone}</a>` : ''].filter(Boolean);
  const types = tileRow(ctx, TYPE_FOLDER, children(shop, TYPE_FOLDER), (c) => c.name, true);
  const ages = tileRow(ctx, 'Вік', children(shop, AGE_FOLDER), (c) => ageTile(c.name));
  const sizes = tileRow(ctx, 'Зріст, см', children(shop, SIZE_FOLDER), (c) => c.name);
  const lines = trust(shop);
  const terms = lines.length ? html`<section class="ev-trust" aria-label="Доставка й оплата"><ul>${lines.map((l) => html`<li>${l}</li>`)}</ul></section>` : '';
  const shelfOf = (list: ShopLabel | 'sale') => shelf(ctx, list, ctx.blocks[SHELF_BLOCK[list]]);
  const { announcement, about } = shop.storefront ?? {};
  return html`${air.on ? coverOnAir(ctx, air) : cover(ctx)}${announcement?.trim() ? html`<p class="ev-notice">${announcement}</p>` : ''}
${community(ctx, air, channels(shop))}
${types || ages || sizes ? html`<section class="ev-section ev-by"><h2>Що шукаєте</h2>${types}${ages}${sizes}</section>` : ''}
${shelfOf('recommended')}
${shelfOf('hit')}
${shelfOf('sale')}${about?.trim() ? html`<section class="ev-section ev-about"><h2>Про нас</h2>${paragraphs(about)}</section>` : ''}
${catalog}
${terms || where.length
  ? html`<section class="ev-section ev-terms">
  <h2>Доставка й оплата</h2>
  ${terms}
  ${where.length ? html`<p class="ev-shop-line">Магазин: ${where.map((w, i) => (i ? [raw(' · '), w] : w))}</p>` : ''}
</section>`
  : ''}`;
}

export function homePage(ctx: PageCtx, page: ShopPage): Html {
  const { shop } = ctx;
  const first = page.page === 1;
  // The whole catalogue, newest first — the page's anchor `#catalog`.
  const catalog = html`<section class="ev-section" id="catalog">
  ${catalogHead(page, first)}
  ${page.products.length ? cards(ctx, page.products) : html`<p class="ev-empty">Товари скоро з’являться.</p>`}
  ${pager(ctx, page, '/')}
</section>`;
  return frameOf(ctx)(ctx, {
    title: page.page > 1 ? `${shop.name} — сторінка ${page.page}` : `${shop.name} — магазин дитячого одягу`,
    description: `${shop.name}: дитячий одяг — каталог, ціни й наявність. Доставка Новою Поштою.`,
    path: page.page > 1 ? `/?page=${page.page}` : '/',
    kind: 'home',
    jsonLd: [storeJsonLd(ctx)],
    // The chapters are the first page's; page 2 on is the catalogue going on.
    body: first ? opening(ctx, catalog) : catalog,
  });
}

/** The size help under the sizes: each size of this product with the age it fits (the till's ladder). */
function sizeHelp(ctx: PageCtx, variants: ShopVariant[]): Html | string {
  const rows = new Map<string, string>();
  for (const v of variants) if (v.size && v.size_hint && !rows.has(v.size)) rows.set(v.size, v.size_hint);
  if (rows.size === 0) return '';
  // «86» is explained by an age, «2–3 роки» by a height: the column is named after what it holds.
  const heights = [...rows.values()].filter((hint) => hint.endsWith('см')).length;
  const column = heights === 0 ? 'Приблизно на вік' : heights === rows.size ? 'Приблизно на зріст' : 'Приблизно відповідає';
  return html`<details class="ev-sizehelp">
  <summary>Як підібрати розмір</summary>
  <p>${HOW_TO_CHOOSE}</p>
  <table><thead><tr><th scope="col">Розмір</th><th scope="col">${column}</th></tr></thead>
  <tbody>${[...rows].map(([size, hint]) => html`<tr><td>${size}</td><td>${hint}</td></tr>`)}</tbody></table>
  <p><a href="${ctx.root}/size-chart">Уся таблиця розмірів</a></p>
</details>`;
}

function deliveryBlock(ctx: PageCtx): Html {
  const { shop } = ctx;
  const delivery = shop.delivery_methods.map((m) => DELIVERY_WORDS[m]).filter(Boolean);
  const payment = shop.payment_methods.map((m) => paymentWords(shop, m)).filter(Boolean);
  // The shop's own terms open right here, word for word: the page adds no promise of its own.
  const row = (name: string, ways: string, terms: string | undefined): Html | '' => {
    const line = html`<strong>${name}${ways ? ':' : ''}</strong>${ways ? ` ${ways}` : ''}`;
    if (terms?.trim()) return html`<details><summary>${line}</summary>${paragraphs(terms)}</details>`;
    return ways ? html`<p>${line}</p>` : '';
  };
  return html`<div class="ev-info">
  ${row('Доставка', delivery.join(', '), shop.texts.delivery)}${dispatch(shop)}
  ${row('Оплата', payment.join('; '), shop.texts.payment)}
  ${row('Обмін і повернення', '', shop.texts.returns)}
  <p><a href="${ctx.root}/info">Доставка, оплата й повернення — докладно</a></p>
</div>`;
}

interface Frame {
  photo: ShopPhoto;
  url: string;
  color: string;
}

/**
 * The series as the page shows it; empty — the cover alone. The cover stays
 * authoritative even when the API sends a stale or incomplete series.
 */
function framesOf(ctx: PageCtx, product: ShopProduct): Frame[] {
  const photos = product.images;
  if (!imageUrl(ctx, product.image_url) || !Array.isArray(photos) || photos.length < 2 || photos[0]?.url !== product.image_url) return [];
  const seen = new Set<string>();
  const frames: Frame[] = [];
  for (const photo of photos) {
    const url = typeof photo?.url === 'string' && imageUrl(ctx, photo.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const color = typeof photo.color === 'string' ? photo.color.trim() : '';
    frames.push({ photo, url, color });
    if (frames.length === 8) break;
  }
  return frames.length < 2 ? [] : frames;
}

function gallery(ctx: PageCtx, product: ShopProduct, image: string | null, copies: Picture | null, frames: Frame[]): Html {
  const cover = copies
    ? html`<img src="${copies.src}" srcset="${copies.srcset}" sizes="${PRODUCT_SIZES}" alt="${product.name}" width="640" height="800" fetchpriority="high"${wideClass(copies.wide)}>`
    : image
      ? html`<img src="${image}" alt="${product.name}" width="640" height="800">`
      : html`<div class="ev-noimg"></div>`;
  if (frames.length === 0) return cover;

  const label = (i: number) => `Фото ${i + 1} з ${frames.length}`;
  return html`<div class="ev-reel" role="region" aria-label="Фото товару" tabindex="0">
    ${frames.map(({ photo, url, color }, i) => html`<figure class="ev-shot" id="photo-${i + 1}" tabindex="-1">
      ${i === 0 ? cover : extraPhoto(ctx, photo, url, `${product.name} — ${label(i)}`)}
      <figcaption><span>${i + 1} / ${frames.length}</span>${color}</figcaption>
    </figure>`)}
  </div>
  <nav class="ev-photo-nav" aria-label="Перейти до фото">
    ${frames.map((_, i) => html`<a href="#photo-${i + 1}" aria-label="${label(i)}">${i + 1}</a>`)}
  </nav>`;
}

/** Browsers may eagerly fetch adjacent lazy slides. Never offer a large original in their srcset. */
function extraPhoto(ctx: PageCtx, photo: ShopPhoto, url: string, alt: string): Html {
  // A pending thumbnail has no dimensions yet. Contain it until we know the aspect ratio.
  const source = photo.image?.url === photo.url ? photo.image : null;
  const copies = pictureOf(ctx, source, 720, { copiesOnly: true });
  if (copies) {
    return html`<img src="${copies.src}" srcset="${copies.srcset}" sizes="${PRODUCT_SIZES}" alt="${alt}" width="640" height="800" loading="lazy"${wideClass(copies.wide)}>`;
  }
  const thumb = typeof photo.thumb_url === 'string' && imageUrl(ctx, photo.thumb_url);
  if (thumb && thumb !== url) {
    return html`<img src="${thumb}" alt="${alt}" width="640" height="800" loading="lazy"${wideClass(!source || source.width > source.height)}>`;
  }
  return html`<a class="ev-original" href="${url}" aria-label="Відкрити оригінал · ${alt}">Відкрити оригінал</a>`;
}

export function productPage(ctx: PageCtx, product: ShopProduct): Html {
  const image = imageUrl(ctx, product.image_url);
  const copies = pictureOf(ctx, product.image, 720);
  const frames = framesOf(ctx, product);
  const choice = choiceOf(product.variants);
  const only = product.variants.length === 1;
  // Each size has its own article: all of them until one is chosen (`product.js`); any of them finds the goods on the till, so a long row is cut.
  const articles = [...new Set(choice.groups.flatMap((g) => g.variants.map((v) => v.sku?.trim())).filter(Boolean))];
  const { tag: primaryTag, type } = leadTag(ctx.shop, product);
  const crumbs = breadcrumbs(ctx, [
    ...(primaryTag ? trail(ctx.shop, primaryTag.id).map((c) => ({ name: labelOf(ctx.shop, c), path: `/c/${c.id}` })) : []),
    { name: product.name, path: `/p/${product.id}` },
  ]);
  const similar = ctx.blocks.similar as ShopPage | null | undefined;
  const ld = productJsonLd(ctx, product);
  return frameOf(ctx)(ctx, {
    title: `${product.name} — ${ctx.shop.name}`,
    description:
      product.description?.slice(0, 200) ??
      `${product.name} — ${uah(product.price_from_cents)}. ${product.available ? 'Є в наявності.' : 'Немає в наявності.'}`,
    path: `/p/${product.id}`,
    image,
    ogType: 'product',
    kind: 'product',
    activeTag: primaryTag ? trail(ctx.shop, primaryTag.id)[0]?.id : undefined,
    jsonLd: [type ? { ...(ld as object), category: type.name } : ld, crumbs.ld],
    preload: copies ? { picture: copies, sizes: PRODUCT_SIZES } : null,
    body: html`${crumbs.markup}
<article class="ev-product product" data-product="${product.id}" data-name="${product.name}" data-image="${imageUrl(ctx, product.thumb_url ?? product.image_url) ?? ''}">
  <div class="ev-gallery">${gallery(ctx, product, image, copies, frames)}</div>
  <div class="ev-buy">
    <h1>${product.name}</h1>${articles.length ? html`
    <p class="muted">Артикул: <span data-articles>${articles.length > 3 ? `${articles[0]} і ще ${articles.length - 1}` : articles.join(', ')}</span></p>` : ''}
    <p class="ev-price-big"><span data-price>${priceLine(product)}</span></p>
    <form class="pick ev-pick" data-pick>
      ${choice.colour ? html`<p class="muted">Колір: ${choice.colour}</p>` : ''}
      ${choice.groups.map((g) => {
        const shot = frames.findIndex((f) => sameColour(f.color, g.colour));
        const thumb = shot < 0 ? null : imageUrl(ctx, frames[shot]!.photo.thumb_url ?? null);
        return html`<fieldset${shot < 0 ? '' : html` data-shot="photo-${shot + 1}"`}${thumb ? html` data-thumb="${thumb}"` : ''}>
        <legend>${choice.groups.length === 1 ? 'Розмір' : (g.colour ?? 'Колір не вказано')}</legend>
        <div class="chips-row">${thumb ? html`<a class="ev-swatch" href="#photo-${shot + 1}"><img src="${thumb}" alt="Фото: ${g.colour}" width="44" height="55"></a>` : ''}${g.variants.map((v) => variantChip(v, only, unsized(v, g), v.sku?.trim() || null))}</div>
      </fieldset>`;
      })}
      ${sizeHelp(ctx, choice.groups.flatMap((g) => g.variants))}
      <div class="ev-addbar">
        <p class="avail" role="status"><span data-chosen></span><span data-avail>${product.available ? 'Оберіть розмір' : 'Зараз немає в наявності'}</span></p>
        <p class="added" role="status" data-added hidden>Додано. <a href="${ctx.root}/cart">Перейти в кошик</a></p>
        <button type="submit" class="btn big ev-btn" data-add${product.available ? '' : raw(' disabled')}>Додати в кошик</button>
      </div>
    </form>
    <script src="${ctx.asset('t/evelin/product.js')}" defer></script>
    ${product.description ? html`<div class="ev-desc">${paragraphs(product.description)}</div>` : ''}
    ${deliveryBlock(ctx)}
  </div>
</article>
${similar?.products.length ? html`<section class="ev-section"><h2>Схожі речі</h2>${cards(ctx, similar.products, product.variants.flatMap(sizeValues))}
${type ? html`<p class="ev-shelf-all"><a class="ev-btn ev-btn-quiet" href="${ctx.root}/c/${type.id}?available=1">Увесь розділ «${type.name}» — ${similar.total} →</a></p>` : ''}
</section>` : ''}`,
  });
}

// ── list pages: a category and search, with the buyer's filters (ПШ4-А) ──────

function defaultSortOf(ctx: PageCtx): CatalogSort {
  return ctx.template.catalog?.defaultSort ?? 'new';
}

/**
 * The filters above a list: the order, the sizes in stock (with the age beside
 * a height), a price from–to, «Лише зі знижкою», «Лише в наявності» — a GET
 * form that works without a script. Drawn only when the API said what it
 * understood (`applied`); open when a filter is on, folded otherwise. Every
 * filter it counts is on screen and can be taken off: a category or a tick
 * that came in the address is a ticked chip, not a hidden field.
 */
function filterForm(
  ctx: PageCtx,
  page: ShopPage,
  path: string,
  keep: Record<string, string>,
  listing: ListFilters | null | undefined
): Html | string {
  if (!listing || !page.applied) return '';
  const def = defaultSortOf(ctx);
  const count = filterCount(listing);
  const facetSizes = page.facets?.sizes ?? [];
  const sizes = [
    ...facetSizes.filter((s) => s.count > 0 || listing.size.includes(s.value)),
    // A chosen size the facets do not list (a store too large to count them) still shows, ticked.
    ...listing.size
      .filter((v) => !facetSizes.some((s) => s.value === v))
      .map((v) => ({ value: v, label: v, hint: null as string | null, count: 0 })),
  ];
  const categories = listing.tag
    .map((id) => ctx.shop.categories.find((c) => c.id === id))
    .filter((c): c is ShopCategory => !!c);
  const price = page.facets?.price ?? null;
  const showSale = !('sale' in keep) && (listing.sale || (page.facets?.sale ?? 0) > 0);
  const reset = new URLSearchParams(keep).toString();
  const changed = count > 0 || listing.sort !== def;
  const chip = (name: string, value: string, words: string, checked: boolean, hint?: string | null) =>
    html`<label class="ev-size"><input type="checkbox" name="${name}" value="${value}"${checked ? raw(' checked') : ''}><span>${words}${
      hint ? html`<small>${hint}</small>` : ''
    }</span></label>`;
  return html`<details class="ev-filters" data-shut-below="700"${count ? raw(' open') : ''}>
  <summary aria-controls="ev-filter-panel">Фільтри${count ? ` (${count})` : ''}</summary>
  <form class="ev-filter-form" id="ev-filter-panel" method="get" action="${ctx.root}${path}">
    ${Object.entries(keep).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}
    <label class="ev-field">Порядок
      <select name="sort">${SORT_WORDS.map(
        ([value, words]) => html`<option value="${value}"${value === listing.sort ? raw(' selected') : ''}>${words}</option>`
      )}</select>
    </label>
    ${categories.length || listing.label
      ? html`<fieldset class="ev-sizes"><legend>Також</legend>${categories.map((c) =>
          chip('tag', String(c.id), labelOf(ctx.shop, c), true)
        )}${listing.label ? chip('label', listing.label, LIST_WORDS[listing.label], true) : ''}</fieldset>`
      : ''}
    ${sizes.length
      ? html`<fieldset class="ev-sizes"><legend>Розмір</legend>${sizes.map((s) =>
          chip('size', s.value, s.label, listing.size.includes(s.value), s.hint)
        )}</fieldset>`
      : ''}
    <fieldset class="ev-price-range"><legend>Ціна, ₴</legend>
      <input type="number" name="price_min" inputmode="numeric" min="0" step="1" value="${listing.price_min ?? ''}" placeholder="${price ? `від ${price.min}` : 'від'}" aria-label="Ціна від, ₴">
      <span aria-hidden="true">—</span>
      <input type="number" name="price_max" inputmode="numeric" min="0" step="1" value="${listing.price_max ?? ''}" placeholder="${price ? `до ${price.max}` : 'до'}" aria-label="Ціна до, ₴">
    </fieldset>
    ${showSale ? html`<label class="ev-check"><input type="checkbox" name="sale" value="1"${listing.sale ? raw(' checked') : ''}> Лише зі знижкою</label>` : ''}
    <label class="ev-check"><input type="checkbox" name="available" value="1"${listing.available ? raw(' checked') : ''}> Лише в наявності</label>
    <div class="ev-filter-actions">
      <button class="ev-btn" type="submit">Показати товари</button>
      ${changed ? html`<a class="ev-btn ev-btn-quiet" href="${ctx.root}${path}${reset ? `?${reset}` : ''}">Скинути</a>` : ''}
    </div>
  </form>
</details>`;
}

/**
 * The sizes in stock as a row of links above a list — one tap instead of
 * «open the filters, tick, Показати». A tap shows that size alone; a tap on the chosen one shows every size again. The
 * rest of what the buyer chose (the order, the price, «лише в наявності») stays.
 */
function sizeTabs(
  ctx: PageCtx,
  page: ShopPage,
  path: string,
  keep: Record<string, string>,
  listing: ListFilters | null | undefined
): Html | string {
  if (!listing || !page.applied) return '';
  const sizes = (page.facets?.sizes ?? []).filter((s) => s.count > 0 || listing.size.includes(s.value));
  if (sizes.length < 2) return '';
  const def = defaultSortOf(ctx);
  const link = (value: string) => {
    const on = listing.size.length === 1 && listing.size[0] === value;
    const params = listParams({ ...listing, size: on ? [] : [value] }, def);
    for (const [k, v] of Object.entries(keep)) params.set(k, v);
    const qs = params.toString();
    return `${ctx.root}${path}${qs ? `?${qs}` : ''}`;
  };
  return html`<nav class="ev-size-tabs" aria-label="Розмір">
  <span class="ev-size-tabs-name">Розмір</span>
  <ul>${sizes.map(
    (s) => html`<li><a href="${link(s.value)}"${listing.size.includes(s.value) ? raw(' aria-current="true"') : ''}>${s.label}${
      s.hint ? html`<small>${s.hint}</small>` : ''
    }</a></li>`
  )}</ul>
</nav>`;
}

/**
 * A list's filters, cards and pager. `keep` is what the page is (its words, or
 * the tick a shelf's «Усі» opened) — kept by the form, «Скинути» and the pager,
 * and not a filter to count.
 */
function listBody(
  ctx: PageCtx,
  page: ShopPage,
  path: string,
  keep: Record<string, string>,
  empty: string,
  listing: ListFilters | null | undefined = ctx.listing
): Html {
  const def = defaultSortOf(ctx);
  const params = listing ? listParams(listing, def) : new URLSearchParams();
  for (const [k, v] of Object.entries(keep)) params.set(k, v);
  const filtered = listing ? isFiltered(listing, def) : false;
  return html`${sizeTabs(ctx, page, path, keep, listing)}${filterForm(ctx, page, path, keep, listing)}
${page.products.length
  ? cards(ctx, page.products)
  : html`<p class="ev-empty">${filtered ? 'Нічого не знайшлося — спробуйте зняти частину фільтрів.' : empty}</p>`}
${pager(ctx, page, path, params)}`;
}

export function categoryPage(ctx: PageCtx, category: ShopCategory, page: ShopPage): Html {
  const path = `/c/${category.id}`;
  const crumbs = breadcrumbs(
    ctx,
    trail(ctx.shop, category.id).map((c) => ({ name: labelOf(ctx.shop, c), path: `/c/${c.id}` }))
  );
  const sub = ctx.shop.categories.filter((c) => c.parent_id === category.id);
  const top = trail(ctx.shop, category.id)[0];
  const label = labelOf(ctx.shop, category);
  // A page a buyer narrowed or reordered is theirs, not one for a search engine.
  const filtered = ctx.listing ? isFiltered(ctx.listing, defaultSortOf(ctx)) : false;
  return frameOf(ctx)(ctx, {
    title: `${label} — ${ctx.shop.name}${page.page > 1 ? `, сторінка ${page.page}` : ''}`,
    description: `${label} у магазині ${ctx.shop.name}: ${goodsCount(page.total)}, ціни й наявність.`,
    path: page.page > 1 ? `${path}?page=${page.page}` : path,
    noindex: filtered,
    kind: 'list',
    activeTag: top?.id,
    jsonLd: [crumbs.ld],
    body: html`${crumbs.markup}
<h1>${label}</h1>
${sub.length ? html`<ul class="chips">${sub.map((c) => html`<li><a href="${ctx.root}/c/${c.id}">${spoken(ctx.shop, c)}</a></li>`)}</ul>` : ''}
${listBody(ctx, page, path, {}, 'У цій категорії поки порожньо.')}`,
  });
}

/**
 * Search — and, with no words, the whole list a home-page shelf's «Усі» opens
 * (`?label=hit`, `?sale=1`): titled as the shelf is, its tick kept as what the
 * page is rather than counted as a filter.
 */
export function searchPage(ctx: PageCtx, q: string, page: ShopPage | null): Html {
  const listing = ctx.listing;
  const list: ShopLabel | 'sale' | null = !q && listing ? (listing.label ?? (listing.sale ? 'sale' : null)) : null;
  let keep: Record<string, string> = q ? { q } : {};
  let shown = listing;
  if (list === 'sale' && listing) {
    keep = { sale: '1' };
    shown = { ...listing, sale: false };
  } else if (list && listing) {
    keep = { label: list };
    const { label: _label, ...rest } = listing;
    shown = rest;
  }
  // A row of the size chart opens the goods of its size: named by it, and the size stays an ordinary filter to change.
  const size = !q && !list && page ? (listing?.size ?? []) : [];
  const heading = list ? LIST_WORDS[list] : size.length ? `Розмір ${size.join(', ')}` : 'Пошук';
  return frameOf(ctx)(ctx, {
    title: q ? `«${q}» — пошук — ${ctx.shop.name}` : `${heading} — ${ctx.shop.name}`,
    path: '/search',
    noindex: true,
    kind: 'list',
    body: html`<h1>${heading}</h1>
<form class="search big" action="${ctx.root}/search" method="get" role="search">
  <input type="search" name="q" value="${q}" placeholder="Назва або розмір" aria-label="Пошук товарів">
  <button type="submit" class="ev-btn">Шукати</button>
</form>
${page
  ? html`<p class="ev-found">${list || size.length ? goodsCount(page.total) : `Знайдено: ${goodsCount(page.total)}`}</p>${listBody(
      ctx,
      page,
      '/search',
      keep,
      list ? 'Тут поки порожньо.' : 'Нічого не знайдено.',
      shown
    )}`
  : ''}`,
  });
}

/** The pages the template draws itself; the cart, the checkout and the rest are the base ones in its frame. */
/** An address that holds nothing: said plainly, with the ways on a lost buyer wants — the goods, the search, the types. */
export function missingPage(ctx: PageCtx, what: string): Html {
  const types = tileRow(ctx, TYPE_FOLDER, children(ctx.shop, TYPE_FOLDER), (c) => c.name, true);
  return frameOf(ctx)(ctx, {
    title: `${what} — ${ctx.shop.name}`,
    path: '/',
    noindex: true,
    body: html`<h1>${what}</h1>
<p>Можливо, посилання застаріло або товар уже прибрали з сайту.</p>
<div class="ev-live-links"><a class="ev-btn" href="${ctx.root}/">На головну магазину</a> <a class="ev-btn ev-btn-quiet" href="${ctx.root}/search">Пошук</a></div>
${types ? html`<section class="ev-section ev-by"><h2>Що шукаєте</h2>${types}</section>` : ''}`,
  });
}

export const EVELIN_PAGES: Partial<PageSet> = {
  homePage, productPage, categoryPage, searchPage, missingPage,
  infoPage: (ctx) => infoPage(ctx, dispatch(ctx.shop), cardPay(ctx)),
};
