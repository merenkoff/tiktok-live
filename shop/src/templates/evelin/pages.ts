// «Evelin Kids» — the home page and the product card (track ПШ, phase ПШ3).
// One markup for every look; a look's stylesheet makes it «Ательє» or
// «Студія ефіру». Every block is drawn only from what the store's data says:
// no delivery promise, discount or review the shop did not give.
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
import type { LiveVerifyInfo, Shop, ShopCategory, ShopPage, ShopProduct } from '../../types.js';
import { DELIVERY_WORDS, PAYMENT_WORDS, plural } from '../../words.js';
import { BRAND, channels } from './frame.js';

/** The folders the home page lays out as tiles, by their name in the till (a client's taxonomy, kept here). */
const AGE_FOLDER = 'Вік';
const SIZE_FOLDER = 'Розмір';

function children(shop: Shop, name: string): ShopCategory[] {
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
  return html`<li class="ev-card${product.available ? '' : ' out'}">
  <a href="${ctx.root}/p/${product.id}">
    <span class="ev-pic">${photo}${
      product.available ? '' : html`<span class="ev-badge">немає</span>`
    }</span>
    <span class="ev-name">${product.name}</span>
    <span class="ev-price">${priceLine(product)}</span>
  </a>
</li>`;
}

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

function liveBlock(ctx: PageCtx): Html | string {
  const info = ctx.blocks.live as LiveVerifyInfo | null | undefined;
  if (!info?.live) return '';
  const tiktok = channels(ctx.shop).find((c) => c.name === 'TikTok');
  return html`<section class="ev-live" aria-label="Ефір">
  <span class="ev-dot" aria-hidden="true"></span>
  <p><strong>Зараз ефір у TikTok.</strong> Беріть речі з ефіру — і знаходьте свої резерви тут.</p>
  <div class="ev-live-links">
    ${tiktok ? html`<a class="ev-btn" href="${tiktok.href}" rel="noopener">Дивитися ефір</a>` : ''}
    <a class="ev-btn ev-btn-quiet" href="${ctx.root}/live">Мої резерви з ефіру</a>
  </div>
</section>`;
}

function tiles(ctx: PageCtx, title: string, list: ShopCategory[], label: (c: ShopCategory) => string, unit?: string): Html | string {
  if (!list.length) return '';
  return html`<section class="ev-section ev-by">
  <h2>${title}</h2>
  <ul class="ev-tiles">${list.map(
    (c) => html`<li><a href="${ctx.root}/c/${c.id}"><span class="ev-tile-name">${label(c)}</span>${unit && /^\d/.test(c.name) ? html`<small>${unit}</small>` : ''}</a></li>`
  )}</ul>
</section>`;
}

export function homePage(ctx: PageCtx, page: ShopPage): Html {
  const { shop } = ctx;
  const first = page.page === 1;
  const lines = trust(shop);
  const links = channels(shop);
  return frameOf(ctx)(ctx, {
    title: page.page > 1 ? `${shop.name} — сторінка ${page.page}` : `${shop.name} — магазин дитячого одягу`,
    description: `${shop.name}: дитячий одяг — каталог, ціни й наявність. Доставка Новою Поштою.`,
    path: page.page > 1 ? `/?page=${page.page}` : '/',
    jsonLd: [storeJsonLd(ctx)],
    body: html`${first
      ? html`<section class="ev-hero">
  <div class="ev-hero-text">
    <p class="ev-kicker">магазин дитячого одягу</p>
    <h1>Одяг, у якому дитині <span class="ev-accent">затишно</span></h1>
    <p class="ev-lede">Від перших днів до школи. Розміри за зростом і віком, наявність — наживо з магазину.</p>
    <a class="ev-btn" href="#catalog">До каталогу</a>
  </div>
  <div class="ev-hero-art" aria-hidden="true">
    <img class="ev-dress" src="${ctx.asset(`${BRAND}/dress.webp`)}" alt="" width="607" height="700">
    <img class="ev-romper" src="${ctx.asset(`${BRAND}/romper.webp`)}" alt="" width="634" height="736">
  </div>
</section>
${liveBlock(ctx)}
${tiles(ctx, 'За віком', children(shop, AGE_FOLDER), (c) => ageTile(c.name))}
${tiles(ctx, 'За розміром', children(shop, SIZE_FOLDER), (c) => c.name, 'см')}`
      : ''}
<section class="ev-section" id="catalog">
  <h2>${first ? 'Каталог' : `Каталог — сторінка ${page.page}`}</h2>
  ${page.products.length ? cards(ctx, page.products) : html`<p class="ev-empty">Товари скоро з’являться.</p>`}
  ${pager(ctx, page, '/')}
</section>
${first && lines.length
  ? html`<section class="ev-trust" aria-label="Доставка й оплата"><ul>${lines.map((l) => html`<li>${l}</li>`)}</ul></section>`
  : ''}
${first && links.length
  ? html`<section class="ev-section ev-social">
  <h2>Ми в мережах</h2>
  <p>Ефіри, новинки й відгуки покупців — у наших каналах.</p>
  <ul class="ev-social-links">${links.map((l) => html`<li><a href="${l.href}" rel="noopener">${l.name}</a></li>`)}</ul>
</section>`
  : ''}`,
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

export function productPage(ctx: PageCtx, product: ShopProduct): Html {
  const image = imageUrl(ctx, product.image_url);
  const copies = pictureOf(ctx, product.image, 720);
  const groups = colourGroups(product.variants);
  const only = product.variants.length === 1;
  const firstTag = product.tag_ids.map((id) => ctx.shop.categories.find((c) => c.id === id)).find(Boolean);
  const crumbs = breadcrumbs(ctx, [
    ...(firstTag ? trail(ctx.shop, firstTag.id).map((c) => ({ name: categoryLabel(ctx.shop, c), path: `/c/${c.id}` })) : []),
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
    ${product.description ? html`<div class="ev-desc">${paragraphs(product.description)}</div>` : ''}
    ${deliveryBlock(ctx)}
  </div>
</article>
${similar.length ? html`<section class="ev-section"><h2>Схожі речі</h2>${cards(ctx, similar)}</section>` : ''}`,
  });
}
