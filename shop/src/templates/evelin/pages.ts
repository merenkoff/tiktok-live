// «Evelin Kids» — the home page, the lists and the product card (track ПШ).
// One markup for every variant of «Казкова шафа»; a variant (`variants.ts`)
// puts the home page's sections in its own order and draws in the places the
// product card and the lists leave for it. Every block is drawn only from what
// the store's data says: no delivery promise, discount or review the shop did
// not give.
//
// The product card keeps every hook `shop.js` reads — `[data-product]` with
// `data-name` / `data-image`, the `[data-pick]` form, the size inputs with
// `data-price` / `data-old` / `data-label`, `[data-price]`, `[data-avail]`,
// `[data-add]`, `[data-added]` (contract test) — by reusing the base pieces.

import { html, paragraphs, raw, uah, type Html } from '../../html.js';
import {
  breadcrumbs,
  categoryLabel,
  colourGroups,
  frameOf,
  imageUrl,
  pager,
  pictureOf,
  priceLine,
  productJsonLd,
  storeJsonLd,
  trail,
  variantChip,
  type PageCtx,
} from '../../pages.js';
import { filterCount, isFiltered, listParams, type CatalogSort, type ListFilters, type ShopLabel } from '../../catalogQuery.js';
import type { PageSet } from '../types.js';
import type { Shop, ShopCategory, ShopPage, ShopProduct } from '../../types.js';
import { DELIVERY_WORDS, PAYMENT_WORDS, goodsCount, plural } from '../../words.js';
import { channels } from './channels.js';
import { BRAND, airOf } from './frame.js';
import { channelsBlock } from './parts.js';
import type { HeroWords, HomeSections, PageInfo, Variant } from './variant.js';

/** The folders the home page lays out as tiles, by their name in the till (a client's taxonomy, kept here). */
export const AGE_FOLDER = 'Вік';
export const SIZE_FOLDER = 'Розмір';

export function children(shop: Shop, name: string): ShopCategory[] {
  const parent = shop.categories.find((c) => c.parent_id == null && c.name.trim().toLowerCase() === name.toLowerCase());
  return parent ? shop.categories.filter((c) => c.parent_id === parent.id) : [];
}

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

function card(ctx: PageCtx, product: ShopProduct): Html {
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
    <span class="ev-price">${listPriceLine(product)}</span>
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

function cards(ctx: PageCtx, products: ShopProduct[]): Html {
  return html`<ul class="ev-grid">${products.map((p) => card(ctx, p))}</ul>`;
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

function tiles(ctx: PageCtx, title: string, list: ShopCategory[], label: (c: ShopCategory) => string, unit?: string): Html | string {
  if (!list.length) return '';
  return html`<section class="ev-section ev-by${unit ? ' ev-by-sizes' : ''}">
  <h2>${title}</h2>
  <ul class="ev-tiles">${list.map(
    (c) => html`<li><a href="${ctx.root}/c/${c.id}"><span class="ev-tile-name">${label(c)}</span>${unit && /^\d/.test(c.name) ? html`<small>${unit}</small>` : ''}</a></li>`
  )}</ul>
</section>`;
}

/** One row of tiles under a small caption — two of them make «За віком і зростом» under one heading. */
function tileRow(ctx: PageCtx, caption: string, list: ShopCategory[], label: (c: ShopCategory) => string): Html | string {
  if (!list.length) return '';
  return html`<div class="ev-by-row">
  <p class="ev-by-cap">${caption}</p>
  <ul class="ev-tiles">${list.map((c) => html`<li><a href="${ctx.root}/c/${c.id}"><span class="ev-tile-name">${label(c)}</span></a></li>`)}</ul>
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

/** The whole catalogue under the shelves: «Каталог», saying so when the newest come first. */
function catalogHead(page: ShopPage, first: boolean, title = 'Каталог'): Html {
  return html`<h2>${first ? title : `Каталог — сторінка ${page.page}`}</h2>${
    page.applied?.sort === 'new' ? html`<p class="ev-found">Спочатку нові надходження, продане — в кінці.</p>` : ''
  }`;
}

/** The home page's opening: the words, the button to the catalogue, the brand's two drawn garments. */
function hero(ctx: PageCtx, words: HeroWords = {}): Html {
  const [plain, accent] = words.title ?? ['Одяг, у якому дитині', 'затишно'];
  return html`<section class="ev-hero">
  <div class="ev-hero-text">
    <p class="ev-kicker">${words.kicker ?? 'магазин дитячого одягу'}</p>
    <h1>${plain} <span class="ev-accent">${accent}</span></h1>
    <p class="ev-lede">${words.lede ?? 'Від перших днів до школи. Розміри за зростом і віком, наявність — наживо з магазину.'}</p>
    ${words.actions ?? html`<a class="ev-btn" href="#catalog">${words.call ?? 'До каталогу'}</a>`}
    ${words.after ?? ''}
  </div>
  <div class="ev-hero-art" aria-hidden="true">
    <img class="ev-dress" src="${ctx.asset(`${BRAND}/dress.webp`)}" alt="" width="607" height="700">
    <img class="ev-romper" src="${ctx.asset(`${BRAND}/romper.webp`)}" alt="" width="634" height="736">
  </div>
</section>`;
}

const SHELF_BLOCK: Record<ShopLabel | 'sale', string> = { recommended: 'picks', hit: 'hits', new: 'news', sale: 'sale' };

export function homePage(ctx: PageCtx, page: ShopPage, variant: Variant): Html {
  const { shop } = ctx;
  const first = page.page === 1;
  const lines = trust(shop);
  const info: PageInfo = { air: airOf(ctx), links: channels(shop) };
  const sections: HomeSections = {
    hero: (words) => hero(ctx, words),
    shelf: (list) => shelf(ctx, list, ctx.blocks[SHELF_BLOCK[list]]),
    ages: (title) => tiles(ctx, title ?? 'За віком', children(shop, AGE_FOLDER), (c) => ageTile(c.name)),
    sizes: (title) => tiles(ctx, title ?? 'За розміром', children(shop, SIZE_FOLDER), (c) => c.name, 'см'),
    ageRow: (caption) => tileRow(ctx, caption, children(shop, AGE_FOLDER), (c) => ageTile(c.name)),
    sizeRow: (caption) => tileRow(ctx, caption, children(shop, SIZE_FOLDER), (c) => c.name),
    catalog: (title) => html`<section class="ev-section" id="catalog">
  ${catalogHead(page, first, title)}
  ${page.products.length ? cards(ctx, page.products) : html`<p class="ev-empty">Товари скоро з’являться.</p>`}
  ${pager(ctx, page, '/')}
</section>`,
    trust: () =>
      lines.length ? html`<section class="ev-trust" aria-label="Доставка й оплата"><ul>${lines.map((l) => html`<li>${l}</li>`)}</ul></section>` : '',
    channels: (words) => channelsBlock(info.links, info.air, words),
  };
  return frameOf(ctx)(ctx, {
    title: page.page > 1 ? `${shop.name} — сторінка ${page.page}` : `${shop.name} — магазин дитячого одягу`,
    description: `${shop.name}: дитячий одяг — каталог, ціни й наявність. Доставка Новою Поштою.`,
    path: page.page > 1 ? `/?page=${page.page}` : '/',
    kind: 'home',
    jsonLd: [storeJsonLd(ctx)],
    // The sections are the first page's; page 2 on is the catalogue going on.
    body: first ? variant.home(ctx, sections, info) : sections.catalog(),
  });
}

/** The size help under the sizes: each size of this product with the age it fits (the till's ladder). */
function sizeHelp(product: ShopProduct): Html | string {
  const rows = new Map<string, string>();
  for (const v of product.variants) if (v.size && v.size_hint && !rows.has(v.size)) rows.set(v.size, v.size_hint);
  if (rows.size === 0) return '';
  return html`<details class="ev-sizehelp">
  <summary>Як підібрати розмір</summary>
  <p>Обирайте за зростом дитини. Якщо між розмірами — беріть більший, на виріст.</p>
  <table><thead><tr><th scope="col">Розмір</th><th scope="col">Приблизно на вік</th></tr></thead>
  <tbody>${[...rows].map(([size, hint]) => html`<tr><td>${size}</td><td>${hint}</td></tr>`)}</tbody></table>
</details>`;
}

function deliveryBlock(ctx: PageCtx): Html {
  const { shop } = ctx;
  const delivery = shop.delivery_methods.map((m) => DELIVERY_WORDS[m]).filter(Boolean);
  const payment = shop.payment_methods.map((m) => PAYMENT_WORDS[m]).filter(Boolean);
  return html`<div class="ev-info">
  ${delivery.length ? html`<p><strong>Доставка:</strong> ${delivery.join(', ')}</p>` : ''}
  ${payment.length ? html`<p><strong>Оплата:</strong> ${payment.join('; ')}</p>` : ''}
  <p><a href="${ctx.root}/info">Доставка, оплата й повернення — докладно</a></p>
</div>`;
}

export function productPage(ctx: PageCtx, product: ShopProduct, variant: Variant): Html {
  const info: PageInfo = { air: airOf(ctx), links: channels(ctx.shop) };
  const image = imageUrl(ctx, product.image_url);
  const copies = pictureOf(ctx, product.image, 720);
  const groups = colourGroups(product.variants);
  const only = product.variants.length === 1;
  const firstTag = product.tag_ids.map((id) => ctx.shop.categories.find((c) => c.id === id)).find(Boolean);
  const crumbs = breadcrumbs(ctx, [
    ...(firstTag ? trail(ctx.shop, firstTag.id).map((c) => ({ name: labelOf(ctx.shop, c), path: `/c/${c.id}` })) : []),
    { name: product.name, path: `/p/${product.id}` },
  ]);
  const similar = ((ctx.blocks.similar as ShopPage | null | undefined)?.products ?? [])
    .filter((p) => p.id !== product.id)
    .slice(0, 8);
  return frameOf(ctx)(ctx, {
    title: `${product.name} — ${ctx.shop.name}`,
    description:
      product.description?.slice(0, 200) ??
      `${product.name} — ${uah(product.price_from_cents)}. ${product.available ? 'Є в наявності.' : 'Немає в наявності.'}`,
    path: `/p/${product.id}`,
    image,
    ogType: 'product',
    kind: 'product',
    activeTag: firstTag ? trail(ctx.shop, firstTag.id)[0]?.id : undefined,
    jsonLd: [productJsonLd(ctx, product), crumbs.ld],
    preload: copies ? { picture: copies, sizes: PRODUCT_SIZES } : null,
    body: html`${crumbs.markup}
<article class="ev-product product" data-product="${product.id}" data-name="${product.name}" data-image="${imageUrl(ctx, product.thumb_url ?? product.image_url) ?? ''}">
  <div class="ev-gallery">${
    copies
      ? html`<img src="${copies.src}" srcset="${copies.srcset}" sizes="${PRODUCT_SIZES}" alt="${product.name}" width="640" height="800" fetchpriority="high"${wideClass(copies.wide)}>`
      : image
        ? html`<img src="${image}" alt="${product.name}" width="640" height="800">`
        : html`<div class="ev-noimg"></div>`
  }</div>
  <div class="ev-buy">
    <h1>${product.name}</h1>
    <p class="ev-price-big"><span data-price>${priceLine(product)}</span></p>
    <form class="pick ev-pick" data-pick>
      ${groups.map(
        (g) => html`<fieldset>
        ${g.colour || groups.length > 1 ? html`<legend>${g.colour ?? 'Інше'}</legend>` : html`<legend>Розмір</legend>`}
        <div class="chips-row">${g.variants.map((v) => variantChip(v, only))}</div>
      </fieldset>`
      )}
      ${sizeHelp(product)}
      <p class="avail" data-avail>${product.available ? 'Оберіть розмір' : 'Зараз немає в наявності'}</p>
      <div class="ev-addbar">
        <button type="submit" class="btn big ev-btn" data-add${product.available ? '' : raw(' disabled')}>Додати в кошик</button>
      </div>
      <p class="added" data-added hidden>Додано. <a href="${ctx.root}/cart">Перейти в кошик</a></p>
    </form>
    ${variant.product?.underBuy?.(ctx, product, info) ?? ''}
    ${product.description ? html`<div class="ev-desc">${paragraphs(product.description)}</div>` : ''}
    ${deliveryBlock(ctx)}
    ${variant.product?.afterInfo?.(ctx, product, info) ?? ''}
  </div>
</article>
${similar.length ? html`<section class="ev-section"><h2>Схожі речі</h2>${cards(ctx, similar)}</section>` : ''}`,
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
  return html`<details class="ev-filters"${count ? raw(' open') : ''}>
  <summary>Фільтри${count ? ` (${count})` : ''}</summary>
  <form class="ev-filter-form" method="get" action="${ctx.root}${path}">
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
      <button class="ev-btn" type="submit">Показати</button>
      ${changed ? html`<a class="ev-btn ev-btn-quiet" href="${ctx.root}${path}${reset ? `?${reset}` : ''}">Скинути</a>` : ''}
    </div>
  </form>
</details>`;
}

/**
 * The sizes in stock as a row of links above a list — one tap instead of
 * «open the filters, tick, Показати» — for a variant that asks for it. A tap
 * shows that size alone; a tap on the chosen one shows every size again. The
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
  variant: Variant,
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
  const info: PageInfo = { air: airOf(ctx), links: channels(ctx.shop) };
  return html`${variant.list?.top?.(ctx, info) ?? ''}${variant.list?.sizeTabs ? sizeTabs(ctx, page, path, keep, listing) : ''}${filterForm(ctx, page, path, keep, listing)}
${page.products.length
  ? cards(ctx, page.products)
  : html`<p class="ev-empty">${filtered ? 'Нічого не знайшлося — спробуйте зняти частину фільтрів.' : empty}</p>`}
${pager(ctx, page, path, params)}${variant.list?.bottom?.(ctx, info) ?? ''}`;
}

export function categoryPage(ctx: PageCtx, category: ShopCategory, page: ShopPage, variant: Variant): Html {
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
${listBody(ctx, variant, page, path, {}, 'У цій категорії поки порожньо.')}`,
  });
}

/**
 * Search — and, with no words, the whole list a home-page shelf's «Усі» opens
 * (`?label=hit`, `?sale=1`): titled as the shelf is, its tick kept as what the
 * page is rather than counted as a filter.
 */
export function searchPage(ctx: PageCtx, q: string, page: ShopPage | null, variant: Variant): Html {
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
  const heading = list ? LIST_WORDS[list] : 'Пошук';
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
  ? html`<p class="ev-found">${list ? goodsCount(page.total) : `Знайдено: ${goodsCount(page.total)}`}</p>${listBody(
      ctx,
      variant,
      page,
      '/search',
      keep,
      list ? 'Тут поки порожньо.' : 'Нічого не знайдено.',
      shown
    )}`
  : ''}`,
  });
}

/** The pages one variant draws itself; the cart, the checkout and the rest are the base ones in its frame. */
export function evelinPages(variant: Variant): Partial<PageSet> {
  return {
    homePage: (ctx, page) => homePage(ctx, page, variant),
    productPage: (ctx, product) => productPage(ctx, product, variant),
    categoryPage: (ctx, category, page) => categoryPage(ctx, category, page, variant),
    searchPage: (ctx, q, page) => searchPage(ctx, q, page, variant),
  };
}
