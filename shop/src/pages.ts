// The storefront's pages. Server-rendered HTML with as little script as the
// cart needs (`public/shop.js`): a page reads and is indexed without it.
//
// Every address is built from `ctx.root` — `/evelin` on shop.the-live.shop,
// the empty string on a store's own domain (ІМ6) — so no page ever writes a
// store's code into a link by hand. Canonical links are built from
// `ctx.canonicalBase`, which is the store's primary address wherever the page
// is served.

import { html, jsonForScript, paragraphs, raw, sections, uah, type Html } from './html.js';
import type { ListFilters } from './catalogQuery.js';
import type { StoreTemplate } from './templates/types.js';
import type { BuyerOrder, LiveCart, LiveVerifyInfo, Shop, ShopCategory, ShopImage, ShopPage, ShopProduct, ShopVariant } from './types.js';
import {
  cartCardLine,
  childCards,
  goBody,
  paymentBox,
  payTestBar,
  refreshOf,
  stageOf,
  type OrderVisit,
  type PaymentGo,
  type PaymentStage,
  type PayTest,
} from './payment.js';
import { CARD_WORDS, COD_AT_PICKUP, DELIVERY_WORDS, goodsCount, paymentWords } from './words.js';

export interface PageCtx {
  now?: number;
  shop: Shop;
  /** Path prefix of the store: `/evelin`. */
  root: string;
  /** The address buyers see, no trailing slash: `https://shop.the-live.shop`. */
  publicBase: string;
  /**
   * Where the store's pages live for search engines, no trailing slash:
   * `https://shop.the-live.shop/evelin`, or `https://<primary domain>` (ІМ6).
   */
  canonicalBase: string;
  /** The POS API, for pictures: `https://the-live.shop`. */
  apiBase: string;
  /** Google Fonts family of the store's theme, or null. */
  headingFont: string | null;
  /** What the store draws with (track ПШ): its own template, a previewed look, or the base. */
  template: StoreTemplate;
  /** The look being previewed (`?look=`), or null: the page then says so and stays out of search. */
  look: string | null;
  /**
   * The state a previewed look is shown in (`?demo=<word>`, kept like the look
   * itself) — «as if a broadcast were on» — so whoever chooses a design sees
   * both states without waiting for one. Always null outside a preview.
   */
  demo?: string | null;
  /** The owner's test link for card payment (ОП-Д32), or null for everybody else. */
  payTest?: PayTest | null;
  /** The fingerprinted address of a file under `public/` (`../assets.ts`). */
  asset: (path: string) => string;
  /** What the template's `data` read for this page (track ПШ3), by block; a failed block is absent. */
  blocks: Record<string, unknown>;
  /** A list page's order and filters from its address — only where the template reads them (ПШ4-А). */
  listing?: ListFilters | null;
}

export interface LayoutOpts {
  title: string;
  description?: string;
  /** The page's own path under the store root, '' for the home page. */
  path: string;
  noindex?: boolean;
  image?: string | null;
  ogType?: 'website' | 'product';
  jsonLd?: unknown[];
  body: Html;
  /** The current category, to mark it in the menu. */
  activeTag?: number;
  /** What page this is, for a template's frame that draws its chrome by page: `home`, `list`, `product`… */
  kind?: string;
  /** The page's main photo, fetched before the stylesheets ask for it (ПШ1-В). */
  preload?: { picture: Picture; sizes: string } | null;
  /** The page opens this address by itself: an order asking again, the way to the acquirer's page. */
  refresh?: { seconds: number; url: string } | null;
  /** On an order paid by card: how it stands, for what a frame says around it. */
  payment?: PaymentStage;
}

/** `<meta http-equiv="refresh">` of a page that asks for one. */
export function refreshTag(opts: Pick<LayoutOpts, 'refresh'>): Html | string {
  return opts.refresh ? html`
<meta http-equiv="refresh" content="${opts.refresh.seconds};url=${opts.refresh.url}">` : '';
}

/** A picture the API serves, as an absolute address; anything not ours or https is dropped. */
export function imageUrl(ctx: Pick<PageCtx, 'apiBase'>, url: string | null): string | null {
  if (!url) return null;
  if (url.startsWith('/')) return `${ctx.apiBase}${url}`;
  return /^https:\/\//.test(url) ? url : null;
}

/** A product photo drawn at the size a page shows it (ПШ1-В). */
export interface Picture {
  /** The copy a browser that reads no `srcset` loads. */
  src: string;
  srcset: string;
  /** Wider than tall: shown whole in an upright frame. */
  wide: boolean;
}

/**
 * The longest side of the largest copy the server makes (`.s1600.webp`). The
 * API lists the photo itself among the copies when it is no larger than this —
 * and also when a copy it needs is missing (no room on the volume, a copy that
 * could not be read), which for a phone's 4032 px original means 3–5 MB.
 */
export const LARGEST_COPY = 1600;

export interface PictureOpts {
  /**
   * Leave the photo itself out unless it is known to be no larger than the
   * largest copy: a card never loads a 3–5 MB original. With no copy left the
   * answer is null, and the card draws its thumbnail (ПШ1-В, §16.3).
   */
  copiesOnly?: boolean;
}

const isPixels = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0;

/**
 * The photo's copies as `srcset`, with `src` the narrowest copy at least `want`
 * px wide (else the widest) — or null when the API sent no copies, and the
 * page draws the photo as before. Anything in `image` of the wrong shape is
 * passed by, never thrown on: the shop may meet an API of another version.
 */
export function pictureOf(
  ctx: Pick<PageCtx, 'apiBase'>,
  image: ShopImage | null | undefined,
  want: number,
  opts: PictureOpts = {}
): Picture | null {
  if (!image || typeof image !== 'object' || !Array.isArray(image.sizes)) return null;
  const shown = isPixels(image.width) && isPixels(image.height);
  const small = shown && Math.max(image.width, image.height) <= LARGEST_COPY;
  const sizes = (image.sizes as unknown[])
    .filter((s): s is { url: string; width: number } => {
      if (!s || typeof s !== 'object') return false;
      const { url, width } = s as { url?: unknown; width?: unknown };
      return typeof url === 'string' && isPixels(width);
    })
    .filter((s) => !opts.copiesOnly || ((small || s.url !== image.url) && s.width <= LARGEST_COPY))
    .map((s) => ({ url: imageUrl(ctx, s.url), width: s.width }))
    .filter((s): s is { url: string; width: number } => !!s.url)
    .sort((a, b) => a.width - b.width);
  if (sizes.length === 0) return null;
  return {
    src: (sizes.find((s) => s.width >= want) ?? sizes[sizes.length - 1]).url,
    srcset: sizes.map((s) => `${s.url} ${s.width}w`).join(', '),
    wide: shown && image.width > image.height,
  };
}

/**
 * `<link rel="preload">` for a page's main photo, so it starts before the
 * stylesheets are read. No `href`: a browser that reads no `imagesrcset`
 * (Safari before 17.2) would preload it and then load another copy for the
 * `<img>` — without one it preloads nothing.
 */
export function preloadPicture(opts: Pick<LayoutOpts, 'preload'>): Html | string {
  if (!opts.preload) return '';
  const { picture, sizes } = opts.preload;
  return html`
<link rel="preload" as="image" imagesrcset="${picture.srcset}" imagesizes="${sizes}" fetchpriority="high">`;
}

export function canonical(ctx: PageCtx, path: string): string {
  return `${ctx.canonicalBase}${path}`;
}

export function topCategories(shop: Shop): ShopCategory[] {
  return shop.categories.filter((c) => c.parent_id == null);
}

/** The frame a page is drawn in: the store's template's own, else the base one (track ПШ3). */
export function frameOf(ctx: PageCtx): (ctx: PageCtx, opts: LayoutOpts) => Html {
  return ctx.template.layout ?? layout;
}

export function layout(ctx: PageCtx, opts: LayoutOpts): Html {
  const { shop, root } = ctx;
  const url = canonical(ctx, opts.path);
  const description = (opts.description ?? `${shop.name} — інтернет-магазин.`).slice(0, 300);
  const logo = imageUrl(ctx, shop.logo_url);
  return html`<!doctype html>
<html lang="uk">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${opts.title}</title>
<meta name="description" content="${description}">
${opts.noindex || ctx.look || ctx.payTest ? raw('<meta name="robots" content="noindex">') : html`<link rel="canonical" href="${url}">`}${refreshTag(opts)}
<meta property="og:site_name" content="${shop.name}">
<meta property="og:title" content="${opts.title}">
<meta property="og:description" content="${description}">
<meta property="og:type" content="${opts.ogType ?? 'website'}">
<meta property="og:url" content="${url}">
${opts.image ?? logo ? html`<meta property="og:image" content="${opts.image ?? logo}">` : ''}
${logo ? html`<link rel="icon" href="${logo}">` : ''}${ctx.template.fonts.map(
  (font) => html`<link rel="preload" href="${ctx.asset(font)}" as="font" type="font/woff2" crossorigin>`
)}${preloadPicture(opts)}
${ctx.headingFont
  ? html`<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${ctx.headingFont.replace(/ /g, '+')}:wght@500;700&display=swap">`
  : ''}
<link rel="stylesheet" href="${ctx.asset('shop.css')}">
<link rel="stylesheet" href="/assets/theme/${shop.code}.css">${ctx.template.styles.map(
  (style) => html`<link rel="stylesheet" href="${ctx.asset(style)}">`
)}
${(opts.jsonLd ?? []).map((ld) => html`<script type="application/ld+json">${jsonForScript(ld)}</script>`)}
<script src="${ctx.asset('shop.js')}" defer></script>${ctx.template.scripts.map(
  (script) => html`<script src="${ctx.asset(script)}" defer></script>`
)}
</head>
<body data-store="${shop.code}" data-root="${root}">
${lookBar(ctx)}${payTestBar(ctx)}<header class="top">
  <div class="wrap top-row">
    <a class="brand" href="${root}/">${logo ? html`<img src="${logo}" alt="" width="40" height="40">` : ''}<span>${shop.name}</span></a>
    <form class="search" action="${root}/search" method="get" role="search">
      <input type="search" name="q" placeholder="Пошук" aria-label="Пошук товарів">
    </form>
    <a class="cart-link" href="${root}/cart">Кошик <span class="cart-count" data-cart-count hidden></span></a>
  </div>
  ${topCategories(shop).length
    ? html`<nav class="wrap cats" aria-label="Категорії">${topCategories(shop).map(
        (c) => html`<a href="${root}/c/${c.id}"${c.id === opts.activeTag ? raw(' aria-current="page"') : ''}>${c.name}</a>`
      )}</nav>`
    : ''}
</header>
<main class="wrap">
${opts.body}
</main>
${footer(ctx)}
</body>
</html>`;
}

/**
 * The strip over a previewed look (track ПШ, `?look=`): whoever opened the
 * link sees which variant this is and the way back; buyers never get here.
 */
export function lookBar(ctx: PageCtx): Html | string {
  if (!ctx.look) return '';
  return html`<div class="look-bar" role="status">Варіант дизайну «${ctx.template.title ?? ctx.look}» — бачите лише ви. <a href="?look=off">Повернутися до сайту</a></div>
`;
}

/**
 * A messenger address as the API sends it (`https://t.me/…`, `https://invite.viber.com/?g2=…`,
 * `https://vb.me/…` — built there, never typed). Checked again here, so a link
 * from anywhere else never reaches the footer.
 */
const MESSENGER_RE = /^https:\/\/(?:t\.me|invite\.viber\.com|vb\.me)\/[^\s"'<>]*$/;

export function messengerLink(url: string | null | undefined): string | null {
  return url && MESSENGER_RE.test(url) ? url : null;
}

function footer(ctx: PageCtx): Html {
  const { shop, root } = ctx;
  const phoneDigits = shop.phone?.replace(/[^\d+]/g, '') ?? '';
  const handle = (prefix: string, value: string | null): string | null => (value ? `${prefix}${encodeURIComponent(value)}` : null);
  // Where the shop's buyers are first: the broadcast, then the networks and messengers.
  const socials: Array<[string, string | null]> = [
    ['TikTok', handle('https://www.tiktok.com/@', shop.tiktok)],
    ['Instagram', handle('https://instagram.com/', shop.instagram)],
    ['Telegram', messengerLink(shop.telegram)],
    ['Viber', messengerLink(shop.viber)],
    ['Facebook', handle('https://facebook.com/', shop.facebook)],
  ];
  return html`<footer class="foot">
  <div class="wrap foot-row">
    <div>
      <strong>${shop.name}</strong>
      ${shop.address ? html`<p>${shop.address}</p>` : ''}
      ${shop.phone ? html`<p><a href="tel:${phoneDigits}">${shop.phone}</a></p>` : ''}
      ${shop.email ? html`<p><a href="mailto:${shop.email}">${shop.email}</a></p>` : ''}${shop.seller ? html`
      <p>Продавець: ${shop.seller.name}</p>` : ''}
    </div>
    <div class="foot-links">
      <a href="${root}/info">Доставка, оплата й повернення</a>${shop.offer ? html`
      <a href="${root}/offer">Публічна оферта</a>` : ''}${shop.card ? html`
      <span>${paymentWords(shop, 'card_online')}</span>` : ''}
      ${socials
        .filter(([, href]) => href)
        .map(([name, href]) => html`<a href="${href!}" rel="noopener">${name}</a>`)}
    </div>
  </div>
  <p class="wrap credit">Магазин працює на <a href="https://the-live.shop/pos" rel="noopener">The Live Shop</a></p>
</footer>`;
}

// ── product cards ───────────────────────────────────────────────────

/** The old price beside the cheapest one — only when every variant at that price carries the same old price. */
export function shownOldPrice(product: ShopProduct): number | null {
  const cheapest = product.variants.filter((v) => v.price_cents === product.price_from_cents);
  if (cheapest.length === 0) return null;
  const first = cheapest[0].compare_at_cents;
  return first != null && cheapest.every((v) => v.compare_at_cents === first) ? first : null;
}

export function priceLine(product: ShopProduct): Html {
  const several = new Set(product.variants.map((v) => v.price_cents)).size > 1;
  const old = shownOldPrice(product);
  return html`<span class="price${old ? ' sale' : ''}">${several ? 'від ' : ''}${uah(product.price_from_cents)}</span>${
    old ? html` <s class="old">${uah(old)}</s>` : ''
  }`;
}

function productCard(ctx: PageCtx, product: ShopProduct): Html {
  const picture = imageUrl(ctx, product.thumb_url ?? product.image_url);
  return html`<li class="card${product.available ? '' : ' out'}">
  <a href="${ctx.root}/p/${product.id}">
    <span class="pic">${picture ? html`<img src="${picture}" alt="${product.name}" loading="lazy" width="264" height="264">` : ''}</span>
    <span class="name">${product.name}</span>
    <span class="meta">${priceLine(product)}${product.available ? '' : html` <span class="badge">немає в наявності</span>`}</span>
  </a>
</li>`;
}

function grid(ctx: PageCtx, page: ShopPage, emptyText: string): Html {
  if (page.products.length === 0) return html`<p class="empty">${emptyText}</p>`;
  return html`<ul class="grid">${page.products.map((p) => productCard(ctx, p))}</ul>`;
}

export function pager(
  ctx: PageCtx,
  page: ShopPage,
  path: string,
  extra: Record<string, string> | URLSearchParams = {}
): Html {
  if (page.pages <= 1) return raw('');
  const link = (n: number) => {
    const params = new URLSearchParams(extra);
    params.delete('page');
    if (n > 1) params.set('page', String(n));
    const qs = params.toString();
    return `${ctx.root}${path}${qs ? `?${qs}` : ''}`;
  };
  return html`<nav class="pager" aria-label="Сторінки">
  ${page.page > 1 ? html`<a href="${link(page.page - 1)}" rel="prev">← Попередня</a>` : ''}
  <span>Сторінка ${page.page} з ${page.pages}</span>
  ${page.page < page.pages ? html`<a href="${link(page.page + 1)}" rel="next">Наступна →</a>` : ''}
</nav>`;
}

export function storeJsonLd(ctx: PageCtx): unknown {
  const { shop } = ctx;
  return {
    '@context': 'https://schema.org',
    '@type': 'Store',
    name: shop.name,
    url: canonical(ctx, '/'),
    ...(imageUrl(ctx, shop.logo_url) ? { logo: imageUrl(ctx, shop.logo_url), image: imageUrl(ctx, shop.logo_url) } : {}),
    ...(shop.phone ? { telephone: shop.phone } : {}),
    ...(shop.email ? { email: shop.email } : {}),
    ...(shop.address ? { address: shop.address } : {}),
    currenciesAccepted: 'UAH',
  };
}

// ── pages ───────────────────────────────────────────────────────────

export function homePage(ctx: PageCtx, page: ShopPage): Html {
  return frameOf(ctx)(ctx, {
    title: page.page > 1 ? `${ctx.shop.name} — сторінка ${page.page}` : ctx.shop.name,
    description: `${ctx.shop.name}: каталог, ціни й наявність. Доставка Новою Поштою.`,
    path: page.page > 1 ? `/?page=${page.page}` : '/',
    jsonLd: [storeJsonLd(ctx)],
    body: html`<h1>${ctx.shop.name}</h1>
${grid(ctx, page, 'Товари скоро з’являться.')}
${pager(ctx, page, '/')}`,
  });
}

export function trail(shop: Shop, id: number): ShopCategory[] {
  const byId = new Map(shop.categories.map((c) => [c.id, c]));
  const out: ShopCategory[] = [];
  let current = byId.get(id);
  const seen = new Set<number>();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    out.unshift(current);
    current = current.parent_id == null ? undefined : byId.get(current.parent_id);
  }
  return out;
}

/**
 * A category's name as a buyer reads it on its own: a name with no letter at
 * all («0», «104») says nothing without its parent, so it is said with it —
 * «Вік: 0», «Розмір: 104». A name that is a word («Сукні», «3–6 міс») stands
 * alone. Used for the page's title, heading and description and for the
 * breadcrumbs; the menu and the chips under a parent keep the bare name, the
 * parent being on screen right there.
 */
export function categoryLabel(shop: Shop, category: ShopCategory): string {
  if (/\p{L}/u.test(category.name) || category.parent_id == null) return category.name;
  const parent = shop.categories.find((c) => c.id === category.parent_id);
  return parent ? `${parent.name}: ${category.name}` : category.name;
}

export function breadcrumbs(ctx: PageCtx, crumbs: Array<{ name: string; path: string }>): { markup: Html; ld: unknown } {
  const all = [{ name: ctx.shop.name, path: '/' }, ...crumbs];
  return {
    markup: html`<nav class="crumbs" aria-label="Шлях">${all.map((c, i) =>
      i < all.length - 1 ? html`<a href="${ctx.root}${c.path}">${c.name}</a><span aria-hidden="true">›</span>` : html`<span>${c.name}</span>`
    )}</nav>`,
    ld: {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: all.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: canonical(ctx, c.path) })),
    },
  };
}

export function categoryPage(ctx: PageCtx, category: ShopCategory, page: ShopPage): Html {
  const path = `/c/${category.id}`;
  const crumbs = breadcrumbs(
    ctx,
    trail(ctx.shop, category.id).map((c) => ({ name: categoryLabel(ctx.shop, c), path: `/c/${c.id}` }))
  );
  const children = ctx.shop.categories.filter((c) => c.parent_id === category.id);
  const top = trail(ctx.shop, category.id)[0];
  const label = categoryLabel(ctx.shop, category);
  return frameOf(ctx)(ctx, {
    title: `${label} — ${ctx.shop.name}${page.page > 1 ? `, сторінка ${page.page}` : ''}`,
    description: `${label} у магазині ${ctx.shop.name}: ${goodsCount(page.total)}, ціни й наявність.`,
    path: page.page > 1 ? `${path}?page=${page.page}` : path,
    activeTag: top?.id,
    jsonLd: [crumbs.ld],
    body: html`${crumbs.markup}
<h1>${label}</h1>
${children.length ? html`<ul class="chips">${children.map((c) => html`<li><a href="${ctx.root}/c/${c.id}">${c.name}</a></li>`)}</ul>` : ''}
${grid(ctx, page, 'У цій категорії поки порожньо.')}
${pager(ctx, page, path)}`,
  });
}

export function searchPage(ctx: PageCtx, q: string, page: ShopPage | null): Html {
  return frameOf(ctx)(ctx, {
    title: q ? `«${q}» — пошук — ${ctx.shop.name}` : `Пошук — ${ctx.shop.name}`,
    path: '/search',
    noindex: true,
    body: html`<h1>Пошук</h1>
<form class="search big" action="${ctx.root}/search" method="get" role="search">
  <input type="search" name="q" value="${q}" placeholder="Назва або розмір" aria-label="Пошук товарів">
  <button type="submit" class="btn">Шукати</button>
</form>
${page ? html`<p class="muted">Знайдено: ${goodsCount(page.total)}</p>${grid(ctx, page, 'Нічого не знайдено.')}${pager(ctx, page, '/search', { q })}` : ''}`,
  });
}

/** Variants grouped by colour, in the API's order (sizes already sorted by the till's ladder). */
export function colourGroups(variants: ShopVariant[]): Array<{ colour: string | null; variants: ShopVariant[] }> {
  const groups: Array<{ colour: string | null; variants: ShopVariant[] }> = [];
  for (const v of variants) {
    const key = v.color ?? null;
    let group = groups.find((g) => g.colour === key);
    if (!group) {
      group = { colour: key, variants: [] };
      groups.push(group);
    }
    group.variants.push(v);
  }
  return groups;
}

/**
 * `said` is a template's own word for a variant whose size the card leaves out,
 * `article` the shop's own article, where a template shows it.
 */
export function variantChip(variant: ShopVariant, only: boolean, said: string | null = null, article: string | null = null): Html {
  const caption = said ?? variant.size ?? variant.label ?? '';
  return html`<label class="chip${variant.available ? '' : ' none'}">
  <input type="radio" name="variant" value="${variant.id}"${only && variant.available ? raw(' checked') : ''}${variant.available ? '' : raw(' disabled')}
    data-price="${variant.price_cents}" data-old="${variant.compare_at_cents ?? ''}" data-label="${variant.label}"${article ? html` data-article="${article}"` : ''}>
  <span>${caption || 'Один розмір'}${variant.size_hint ? html`<small>${variant.size_hint}</small>` : ''}</span>
</label>`;
}

export function productJsonLd(ctx: PageCtx, product: ShopProduct): unknown {
  const url = canonical(ctx, `/p/${product.id}`);
  const image = imageUrl(ctx, product.image_url);
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    ...(product.description ? { description: product.description.slice(0, 500) } : {}),
    ...(image ? { image } : {}),
    url,
    offers: product.variants.map((v) => ({
      '@type': 'Offer',
      sku: String(v.id),
      name: v.label ? `${product.name} · ${v.label}` : product.name,
      price: (v.price_cents / 100).toFixed(2),
      priceCurrency: 'UAH',
      availability: v.available ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      url,
      seller: { '@type': 'Organization', name: ctx.shop.name },
    })),
  };
}

/**
 * How wide the base product page shows its photo, from `shop.css`: `.wrap` is
 * 1120 px at most with 16 px each side, so the page is `100vw − 32px` up to
 * 1088 px; from 860 px the photo is 1.1 of 2.1 parts of it less the 24 px gap —
 * 557 px at most, ≈ 421 px at 860 px.
 */
const PRODUCT_SIZES = '(min-width: 1120px) 558px, (min-width: 860px) calc((100vw - 56px) * 0.524), calc(100vw - 32px)';

export function productPage(ctx: PageCtx, product: ShopProduct): Html {
  const image = imageUrl(ctx, product.image_url);
  const picture = pictureOf(ctx, product.image, 720);
  const groups = colourGroups(product.variants);
  const only = product.variants.length === 1;
  const firstTag = product.tag_ids.map((id) => ctx.shop.categories.find((c) => c.id === id)).find(Boolean);
  const crumbs = breadcrumbs(ctx, [
    ...(firstTag ? trail(ctx.shop, firstTag.id).map((c) => ({ name: categoryLabel(ctx.shop, c), path: `/c/${c.id}` })) : []),
    { name: product.name, path: `/p/${product.id}` },
  ]);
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
    preload: picture ? { picture, sizes: PRODUCT_SIZES } : null,
    body: html`${crumbs.markup}
<article class="product" data-product="${product.id}" data-name="${product.name}" data-image="${imageUrl(ctx, product.thumb_url ?? product.image_url) ?? ''}">
  <div class="gallery">${
    picture
      ? html`<img src="${picture.src}" srcset="${picture.srcset}" sizes="${PRODUCT_SIZES}" alt="${product.name}" width="640" height="640" fetchpriority="high">`
      : image
        ? html`<img src="${image}" alt="${product.name}" width="640" height="640">`
        : html`<div class="noimg"></div>`
  }</div>
  <div class="buy">
    <h1>${product.name}</h1>
    <p class="price-big"><span data-price>${priceLine(product)}</span></p>
    <form class="pick" data-pick>
      ${groups.map(
        (g) => html`<fieldset>
        ${g.colour || groups.length > 1 ? html`<legend>${g.colour ?? 'Інше'}</legend>` : html`<legend>Розмір</legend>`}
        <div class="chips-row">${g.variants.map((v) => variantChip(v, only))}</div>
      </fieldset>`
      )}
      <p class="avail" data-avail>${product.available ? 'Оберіть розмір' : 'Зараз немає в наявності'}</p>
      <button type="submit" class="btn big" data-add${product.available ? '' : raw(' disabled')}>Додати в кошик</button>
      <p class="added" data-added hidden>Додано. <a href="${ctx.root}/cart">Перейти в кошик</a></p>
    </form>
    ${product.description ? html`<div class="desc">${paragraphs(product.description)}</div>` : ''}
    <p class="muted"><a href="${ctx.root}/info">Доставка, оплата й повернення</a></p>
  </div>
</article>`,
  });
}

export function cartPage(ctx: PageCtx): Html {
  return frameOf(ctx)(ctx, {
    title: `Кошик — ${ctx.shop.name}`,
    path: '/cart',
    noindex: true,
    body: html`<h1>Кошик</h1>
<div data-cart>
  <p class="empty" data-cart-empty>Кошик порожній. <a href="${ctx.root}/">До каталогу</a></p>
  <ul class="lines" data-cart-lines></ul>
  <div class="total" data-cart-total hidden></div>
  <p class="warn" data-cart-warn hidden></p>${cartCardLine(ctx.shop)}
  <a class="btn big" href="${ctx.root}/checkout" data-cart-next hidden>Оформити замовлення</a>
</div>
<noscript><p class="warn">Для кошика потрібен JavaScript.</p></noscript>`,
  });
}

export function checkoutPage(ctx: PageCtx): Html {
  return frameOf(ctx)(ctx, {
    title: `Оформлення замовлення — ${ctx.shop.name}`,
    path: '/checkout',
    noindex: true,
    body: html`<h1>Оформлення замовлення</h1>
${checkoutForm(ctx, html`<section class="box" data-summary><p class="muted">Завантаження кошика…</p></section>`)}`,
  });
}

/**
 * The checkout form: who, where, how to pay. The site's cart fills `summary`
 * from this browser; a broadcast cart (ЕФ5) draws its lines on the server and
 * names its token, the claims and the sum it showed, which the order must match.
 */
function checkoutForm(ctx: PageCtx, summary: Html, live?: { token: string; claimIds: number[]; totalCents: number }): Html {
  const { shop } = ctx;
  const methods = shop.delivery_methods;
  const payments = shop.payment_methods;
  return html`<form class="checkout" data-checkout${
    live ? html` data-live-token="${live.token}" data-claims="${live.claimIds.join(',')}" data-shown-total="${live.totalCents}"` : ''
  } novalidate>
  ${summary}
  <section class="box">
    <h2>Отримувач</h2>
    <label>Ім’я та прізвище<input name="name" autocomplete="name" required maxlength="100"></label>
    <label>Телефон<input name="phone" type="tel" autocomplete="tel" inputmode="tel" required placeholder="067 123 45 67"></label>
  </section>
  <section class="box">
    <h2>Доставка</h2>
    ${methods.map(
      (m, i) => html`<label class="radio"><input type="radio" name="delivery" value="${m}"${i === 0 ? raw(' checked') : ''}> ${DELIVERY_WORDS[m]}</label>`
    )}
    <div data-np>
      <label>Місто<input name="city" autocomplete="off" placeholder="Почніть вводити назву" data-city></label>
      <ul class="suggest" data-city-list></ul>
      <label>Відділення або поштомат<input name="warehouse" autocomplete="off" placeholder="Номер або вулиця" data-warehouse disabled></label>
      <ul class="suggest" data-warehouse-list></ul>
    </div>
    ${methods.includes('pickup') && shop.address
      ? html`<p class="muted" data-pickup hidden>Самовивіз: ${shop.address}</p>`
      : ''}
  </section>
  <section class="box">
    <h2>Оплата</h2>
    ${payments.map((p, i) => {
      // Paying on receipt depends on where the buyer receives it (Д21):
      // «накладений платіж» by post, «в магазині» at a pickup. A store that
      // offers no `pay_on_pickup` keeps the one option, re-worded.
      const only =
        p === 'pay_on_pickup' ? 'pickup' : p === 'cod_np' && payments.includes('pay_on_pickup') ? 'post' : '';
      const reword = p === 'cod_np' && !only;
      return html`<label class="radio"${only ? html` data-only="${only}"` : ''}><input type="radio" name="payment" value="${p}"${
        i === 0 ? raw(' checked') : ''
      }> <span${reword ? html` data-pickup-words="${COD_AT_PICKUP}" data-post-words="${paymentWords(shop, p)}"` : ''}>${paymentWords(
        shop,
        p
      )}</span></label>`;
    })}${childCards(shop)}
  </section>
  <section class="box">
    <label>Коментар (необов’язково)<textarea name="comment" maxlength="500" rows="3"></textarea></label>
    <label class="hp" aria-hidden="true">Сайт<input name="website" tabindex="-1" autocomplete="off"></label>
  </section>
  <p class="muted"${shop.card ? html` data-hold data-card-words="Після підтвердження відкриється сторінка оплати ${CARD_WORDS[shop.card.provider].page}. Оплатіть протягом ${shop.card.hold_minutes} хв, інакше товар повернеться в продаж."` : ''}>Неоплачене замовлення тримаємо за вами ${shop.hold_hours} год. Після оформлення ми зателефонуємо або напишемо, щоб підтвердити.</p>${shop.offer ? html`
  <p class="muted">Підтверджуючи замовлення, ви приймаєте умови <a href="${ctx.root}/offer" target="_blank" rel="noopener">публічної оферти</a>.</p>` : ''}
  <p class="warn" data-checkout-error role="alert" hidden></p>
  <button type="submit" class="btn big" data-submit>Підтвердити замовлення</button>
</form>
<noscript><p class="warn">Для оформлення потрібен JavaScript.</p></noscript>`;
}

/** «04.12, 20:10» in Kyiv. */
export function kyivWhen(at: string): string {
  return new Date(at).toLocaleString('uk-UA', {
    timeZone: 'Europe/Kyiv',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** «ви 2-і в черзі» — the form the desk's message uses too. */
function queuePlace(position: number): string {
  return `ви ${position}-і в черзі`;
}

/**
 * `/<code>/l/<token>` (ЕФ5, path (в)): what the buyer took in a broadcast and
 * still holds, with the site's own checkout under it. Never indexed, never
 * cached — the link is personal and the holds change.
 */
/** What the page says back after «Зберегти нік» (ЕФ10): saved, or the refusal with what was typed. */
export interface LiveCartNote {
  /** `'saved'`, or the sentence that refused the nick. */
  handle: string;
  typed?: string;
}

/**
 * ЕФ10, Е20: a cart the shop made at the till knows no TikTok nick — the page
 * asks for one, optional, so goods taken in a broadcast can join this cart (the
 * shop joins them by hand). A plain form of its own, never inside the checkout.
 */
function handleBox(ctx: PageCtx, token: string, cart: LiveCart, note?: LiveCartNote): Html | string {
  if (note?.handle === 'saved') {
    return html`<section class="box" data-live-handle-saved role="status"><p>Дякуємо! Ваш нік запам’ятали — продавець поєднає його з вашим кошиком, і речі з ефіру потраплятимуть сюди.</p></section>`;
  }
  if (!cart.buyer.asks_handle) return '';
  return html`<form class="checkout box live-handle" method="post" action="${ctx.root}/l/${token}/handle" data-live-handle>
  <h2>Ваш нік у TikTok <span class="muted">(необов’язково)</span></h2>
  <p class="muted">Назвіть його, щоб речі, які ви візьмете в нашому ефірі, потрапляли в цей самий кошик.</p>
  <label>Нік
    <input name="handle" autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="@nick" maxlength="60" value="${note?.typed ?? ''}" required>
  </label>
  ${note ? html`<p class="warn" role="alert" data-live-handle-error>${note.handle}</p>` : ''}
  <button type="submit" class="btn">Зберегти нік</button>
</form>`;
}

/**
 * ЕФ10, Е18: the shop has no phone of this buyer — ask them to follow its
 * channels, so they can remind the shop of themselves. Only what the store's
 * profile has; none at all — nothing drawn.
 */
function followBox(ctx: PageCtx, cart: LiveCart): Html | string {
  if (cart.buyer.contact_known !== false) return '';
  const { shop } = ctx;
  const links: Array<[string, string | null]> = [
    ['Viber', messengerLink(shop.viber)],
    ['Telegram', messengerLink(shop.telegram)],
    ['Instagram', shop.instagram ? `https://instagram.com/${encodeURIComponent(shop.instagram)}` : null],
  ];
  const shown = links.filter((l): l is [string, string] => l[1] !== null);
  if (shown.length === 0) return '';
  return html`<section class="box live-follow" data-live-follow>
  <h2>Підпишіться, щоб не загубитися</h2>
  <p class="muted">У нас немає вашого номера телефону. Підпишіться на нас — так ви зможете нагадати про себе й не пропустите наступний ефір.</p>
  <p class="live-follow-links">${shown.map(([name, url]) => html`<a class="btn" href="${url}" rel="noopener" target="_blank">${name}</a> `)}</p>
</section>`;
}

/** Both boxes, each on its own line — nothing at all for a cart that needs neither (the page as before ЕФ10). */
function tillExtras(ctx: PageCtx, token: string, cart: LiveCart, note?: LiveCartNote): Html | string {
  const parts = [handleBox(ctx, token, cart, note), followBox(ctx, cart)].filter((p) => p !== '');
  return parts.length ? html`${parts.map((p) => html`\n${p}`)}` : '';
}

export function liveCartPage(ctx: PageCtx, token: string, cart: LiveCart, note?: LiveCartNote): Html {
  const hello = cart.buyer.name ? html`<p class="muted">Вітаємо, ${cart.buyer.name}!</p>` : '';
  // A cart may mix a broadcast still on with an earlier one whose holds run out first.
  const holds = cart.live
    ? cart.hold_until
      ? `Частину речей тримаємо за вами до ${kyivWhen(cart.hold_until)}, решту — поки йде ефір, і ще кілька годин після нього.`
      : 'Речі тримаємо за вами, поки йде ефір, і ще кілька годин після нього.'
    : cart.hold_until
      ? `Речі тримаємо за вами до ${kyivWhen(cart.hold_until)}.`
      : '';
  const other = cart.other ?? [];
  const taken = cart.taken ?? [];
  // ЕФ8: «лише після оплати» — the page says so instead of «тримаємо».
  const holdsText = cart.first_paid
    ? 'Ці речі за вами не тримаємо: вони дістануться тому, хто першим оформить замовлення.'
    : holds;
  const more = cart.more
    ? html`<p class="muted" data-live-more>Тут перші ${String(cart.items.length)} речей. Решту ви побачите на цій сторінці одразу після цього замовлення.</p>`
    : '';
  const lines = html`<section class="box" data-live-summary>
  <h2>Ваші речі з ефіру</h2>
  <ul class="lines">${cart.items.map((item) => {
    const picture = imageUrl(ctx, item.thumb_url ?? item.image_url);
    // ЕФ9, Е6: «Прибрати» asks once more (a <details>, no script). The button
    // belongs to a small form of its own after the checkout (`form=`), never to
    // the checkout: there it would be the first submit button, the one Enter in
    // any field presses. Plain HTML, so it works without the page's script.
    const remove = html`<details class="live-remove" data-live-remove-box><summary>Прибрати</summary><button type="submit" class="remove" form="live-remove-${String(item.claim_id)}">Так, прибрати</button></details>`;
    return html`<li><span class="line-main">${picture ? html`<img src="${picture}" alt="" width="56" height="56" loading="lazy">` : ''}<span>${item.name}${
      item.label ? html` <span class="muted">· ${item.label}</span>` : ''
    }${item.quantity > 1 ? html` × ${item.quantity}` : ''}${remove}</span></span><span>${
      item.compare_at_cents ? html`<s class="muted">${uah(item.compare_at_cents * item.quantity)}</s> ` : ''
    }${uah(item.price_cents * item.quantity)}</span></li>`;
  })}</ul>
  <p class="total"><span>Разом</span><strong>${uah(cart.total_cents)}</strong></p>
  ${holdsText ? html`<p class="muted"${cart.first_paid ? raw(' data-live-first-paid') : ''}>${holdsText}</p>` : ''}
  ${more}
</section>`;
  const removeForms = cart.items.map(
    (item) =>
      html`<form id="live-remove-${String(item.claim_id)}" method="post" action="${ctx.root}/l/${token}/remove/${String(item.claim_id)}" data-live-remove-form hidden></form>`
  );
  const settled = other.length
    ? html`<section class="box" data-live-other><h2>Оформить продавець</h2><ul class="lines">${other.map(
        (o) => html`<li><span>${o.name}${o.label ? html` <span class="muted">· ${o.label}</span>` : ''}</span></li>`
      )}</ul><p class="muted">Ці речі за вами, але замовити їх на сайті не можна — продавець напише вам, як їх отримати.</p></section>`
    : '';
  const gone = taken.length
    ? html`<section class="box" data-live-taken><h2>Уже забрали</h2><ul class="lines">${taken.map(
        (o) => html`<li><span>${o.name}${o.label ? html` <span class="muted">· ${o.label}</span>` : ''}</span></li>`
      )}</ul><p class="muted">Ці речі встиг оформити інший покупець. Якщо вони з’являться знову, продавець напише.</p></section>`
    : '';
  const waitlist = cart.waitlist.length
    ? html`<section class="box"><h2>У черзі</h2><ul class="lines">${cart.waitlist.map(
        (w) => html`<li><span>${w.name}${w.label ? html` <span class="muted">· ${w.label}</span>` : ''}</span><span class="muted">${queuePlace(w.position)}</span></li>`
      )}</ul><p class="muted">Щойно річ звільниться, вона перейде до вас — продавець напише.</p></section>`
    : '';
  const orders = cart.orders.length
    ? html`<section class="box"><h2>Ваші замовлення</h2><ul class="lines">${cart.orders.map(
        (o) => html`<li><a href="${ctx.root}/order/${o.client_uuid}">Замовлення ${o.number}</a><span>${o.status_text} · ${uah(o.total_cents)}</span></li>`
      )}</ul></section>`
    : '';
  const body =
    cart.items.length > 0
      ? html`<h1>Ваш кошик з ефіру</h1>
${hello}
${checkoutForm(ctx, lines, { token, claimIds: cart.items.map((i) => i.claim_id), totalCents: cart.total_cents })}
${removeForms}${tillExtras(ctx, token, cart, note)}
${settled || gone || waitlist || orders ? html`<div class="live-after">${settled}${gone}${waitlist}${orders}</div>` : ''}`
      : html`<h1>Ваш кошик з ефіру</h1>
${hello}
<p class="empty" data-live-empty>${
          other.length
            ? 'Замовити тут зараз нічого: речі нижче продавець оформить сам.'
            : `Зараз за вами нічого не заброньовано${cart.orders.length ? ' — усе вже оформлено' : ''}. Якщо щось не так, напишіть продавцю.`
        }</p>
${settled}
${gone}
${orders}
${waitlist}${tillExtras(ctx, token, cart, note)}
<p><a href="${ctx.root}/">До каталогу</a></p>`;
  return frameOf(ctx)(ctx, {
    title: `Ваш кошик з ефіру — ${ctx.shop.name}`,
    path: `/l/${token}`,
    noindex: true,
    // A day's key (ЕФ10, Е19) is never remembered as the device's cart: it would
    // take the place of the buyer's own link and lead nowhere tomorrow.
    body: html`<div data-live data-live-token="${token}"${cart.live ? raw(' data-live-on') : ''}${cart.buyer.day_key === true ? raw(' data-live-day-key') : ''}>${body}</div>`,
  });
}

/**
 * `/<code>/live` (ЕФ6, path (а)): the buyer finds their broadcast holds by
 * themselves. They give the nick they comment under and a phone, get a
 * four-digit code, write it in the broadcast's chat — the server matches the
 * comment to that nick — and the script opens their cart (`/l/<token>`).
 * The link sits in the shop's TikTok profile, so the page is the same for
 * everyone: never indexed or cached, and everything personal is drawn by the
 * script with `textContent`.
 */
/** What the nick form says back (ЕФ10): what was typed, and why no cart opened. */
export interface NickCartNote {
  nick: string;
  phone: string;
  message: string;
  /** The cart is there, held for a phone: the phone field becomes the question. */
  phoneNeeded: boolean;
}

/**
 * ЕФ10, Е19: «Кошик за ніком» — where the owner switched it on, the simpler way
 * in comes first: the nick (and the phone, when the cart already has one)
 * opens the cart without a code in the chat or a broadcast on. A plain form;
 * the storefront's server answers it.
 */
function nickBox(ctx: PageCtx, note?: NickCartNote): Html {
  return html`<form class="checkout box" method="post" action="${ctx.root}/live/nick" data-nick-form novalidate>
  <h2>Знайти кошик за ніком</h2>
  <label>Ваш нік у TikTok
    <input name="nick" autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="@nick" maxlength="60" value="${note?.nick ?? ''}" required>
  </label>
  <label>Телефон${note?.phoneNeeded ? '' : html` <span class="muted">(необов’язково)</span>`}
    <input name="phone" type="tel" autocomplete="tel" inputmode="tel" placeholder="067 123 45 67" maxlength="20" value="${note?.phone ?? ''}"${note?.phoneNeeded ? raw(' required autofocus') : ''}>
  </label>
  <div class="hp" aria-hidden="true"><label>Сайт <input name="website" tabindex="-1" autocomplete="off"></label></div>
  <p class="muted">Телефон потрібен, щоб продавець міг з вами зв’язатися. Якщо кошик уже закріплено за номером, він відкриється лише з цим номером.</p>
  ${note ? html`<p class="warn" role="alert" data-nick-error>${note.message}</p>` : ''}
  <button type="submit" class="btn big">Відкрити кошик</button>
</form>`;
}

/** «Мої резерви» is a page only while the owner keeps a way into it: the chat code, or the nick. */
export function hasReservePage(info: LiveVerifyInfo): boolean {
  return info.codes !== false || info.nick_cart === true;
}

/** A broadcast is on — with codes or without (an older API says only `live`). */
export function broadcastOn(info: LiveVerifyInfo): boolean {
  return info.on_air ?? info.live;
}

export function liveReservePage(ctx: PageCtx, info: LiveVerifyInfo, nick?: NickCartNote): Html {
  // An older API says neither: the code is on, the nick is not.
  const codes = info.codes !== false;
  // A broadcast with no codes: nobody reads one, so none is promised or given.
  const noCodes = !info.live && broadcastOn(info);
  const byNick = info.nick_cart === true ? nickBox(ctx, nick) : '';
  const form = !codes
    ? ''
    : info.live
    ? html`<form class="checkout box" data-reserve-form novalidate>
  <label>Ваш нік у TikTok
    <input name="handle" autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="@nick" maxlength="60" required>
  </label>
  <label>Телефон
    <input name="phone" type="tel" autocomplete="tel" inputmode="tel" placeholder="067 123 45 67" maxlength="20" required>
  </label>
  <div class="hp" aria-hidden="true"><label>Сайт <input name="website" tabindex="-1" autocomplete="off"></label></div>
  <p class="muted">Нік — той, з якого ви пишете в чаті ефіру. Телефон — щоб продавець міг з вами зв’язатися щодо замовлення.</p>
  <p class="warn" data-reserve-error role="alert" hidden></p>
  <button type="submit" class="btn big" data-reserve-submit>Отримати код</button>
</form>`
    : noCodes
    ? html`<p class="box" data-reserve-no-codes>Зараз іде ефір без кодів: напишіть у чаті, що хочете взяти, — із замовленням допоможе продавець. Якщо продавець уже надіслав вам посилання на кошик, відкрийте його.</p>`
    : html`<p class="box" data-reserve-off>Зараз ефіру немає. Код можна отримати, поки йде ефір, — тоді оновіть цю сторінку. Якщо продавець уже надіслав вам посилання на кошик, відкрийте його.</p>`;
  return frameOf(ctx)(ctx, {
    title: `Мої резерви з ефіру — ${ctx.shop.name}`,
    description: `Знайдіть речі, які ви взяли в ефірі ${ctx.shop.name}, і оформіть замовлення.`,
    path: '/live',
    noindex: true,
    body: html`<div class="reserve" data-live-reserve>
<h1>Мої резерви з ефіру</h1>
<p>${noCodes ? '' : 'Пишете в чаті ефіру код речі — і ми тримаємо її за вами. '}Тут ви знайдете свої речі й оформите замовлення.</p>${
  byNick ? html`\n${byNick}${codes && !noCodes ? html`\n<h2 class="reserve-or">Або кодом у чаті ефіру</h2>` : ''}` : ''
}
<section class="box" data-reserve-known hidden>
  <p>На цьому пристрої вже відкривали ваш кошик з ефіру.</p>
  <p><a class="btn" data-reserve-cart href="${ctx.root}/live">Мій кошик</a> <button type="button" class="remove" data-reserve-forget>Це не я</button></p>
</section>
${form}
<section class="box" data-reserve-code hidden aria-live="polite">
  <p>Напишіть у чаті ефіру цей код:</p>
  <p class="reserve-code" data-reserve-number></p>
  <p class="muted" data-reserve-until></p>
  <p data-reserve-wait>Чекаємо на ваш коментар… Щойно він з’явиться, тут відкриється ваш кошик.</p>
  <p class="warn" data-reserve-mismatch hidden></p>
  <p class="warn" data-reserve-expired hidden>Код більше не діє. Почніть знову — отримаєте новий.</p>
  <button type="button" class="remove" data-reserve-restart>Почати знову</button>
</section>
<noscript><p class="warn">Для цього потрібен JavaScript.</p></noscript>
</div>`,
  });
}

/** «Переходимо до оплати…» (ОП5): drawn as a checkout page, so a frame keeps out of its way. */
export function payGoPage(ctx: PageCtx, uuid: string, go: PaymentGo): Html {
  return frameOf(ctx)(ctx, {
    title: `Оплата замовлення — ${ctx.shop.name}`,
    path: `/order/${uuid}`,
    kind: 'checkout',
    noindex: true,
    refresh: go.kind === 'page' ? { seconds: 0, url: go.url } : null,
    body: goBody(ctx, uuid, go),
  });
}

export function orderPage(ctx: PageCtx, order: BuyerOrder, visit?: OrderVisit): Html {
  // Card payment has a box of its own (ОП5); every other order reads as it always did.
  const card = order.payment === 'card_online' && visit ? (order.card_payment ?? null) : null;
  const stage = card && visit ? stageOf(order, card, visit) : 'done';
  const where =
    order.delivery.method === 'pickup'
      ? html`Самовивіз${ctx.shop.address ? html`: ${ctx.shop.address}` : ''}`
      : html`${DELIVERY_WORDS[order.delivery.method]}: ${[order.delivery.city_name, order.delivery.warehouse_name].filter(Boolean).join(', ')}`;
  return frameOf(ctx)(ctx, {
    title: `Замовлення ${order.number} — ${ctx.shop.name}`,
    path: `/order/${order.client_uuid}`,
    noindex: true,
    ...(card && visit ? { refresh: refreshOf(order, card, visit), payment: stage } : {}),
    body: html`<div class="thanks" data-order-done>
<h1>${stage === 'done' ? 'Дякуємо! ' : ''}Замовлення ${order.number}</h1>${card && visit ? html`
${paymentBox(ctx, order, card, visit)}` : ''}
<p class="status">Стан: ${order.status_text}</p>
${order.hold_until && !card ? html`<p class="muted">Товар зарезервовано за вами до ${kyivWhen(order.hold_until)}.</p>` : ''}
<section class="box">
  <ul class="lines">${order.items.map(
    (item) => html`<li><span>${item.name}${item.label ? html` <span class="muted">· ${item.label}</span>` : ''} × ${item.quantity}</span><span>${uah(item.unit_price_cents * item.quantity)}</span></li>`
  )}</ul>
  <p class="total"><span>Разом</span><strong>${uah(order.total_cents)}</strong></p>
</section>
<section class="box">
  <p>${where}</p>
  <p>${order.delivery.method === 'pickup' && order.payment === 'cod_np' ? COD_AT_PICKUP : paymentWords(ctx.shop, order.payment)}</p>
  ${order.prepay_details ? html`<div class="prepay"><h2>Реквізити для оплати</h2>${paragraphs(order.prepay_details)}<p class="muted">У призначенні платежу вкажіть номер замовлення ${order.number}.</p></div>` : ''}
  ${order.ttn ? html`<p>ТТН Нової Пошти: <strong>${order.ttn}</strong></p>` : ''}
</section>
<p><a href="${ctx.root}/">Продовжити покупки</a></p>
</div>`,
  });
}

/** Who sells and how to reach them — nothing while the owner has not said who (migration 158). */
function sellerBox(shop: Shop): Html | string {
  if (!shop.seller) return '';
  const { name, tax_id, address } = shop.seller;
  return html`<section class="box" id="seller"><h2>Продавець</h2>
<p>${name}</p>
${tax_id ? html`<p>${tax_id.length === 10 ? 'РНОКПП' : 'ЄДРПОУ'}: ${tax_id}</p>` : ''}
${address ? html`<p>Адреса: ${address}</p>` : ''}
${shop.address ? html`<p>Адреса магазину: ${shop.address}</p>` : ''}
${shop.phone ? html`<p>Телефон: <a href="tel:${shop.phone.replace(/[^\d+]/g, '')}">${shop.phone}</a></p>` : ''}
${shop.email ? html`<p>E-mail: <a href="mailto:${shop.email}">${shop.email}</a></p>` : ''}
</section>`;
}

/** The public offer — a page only while the owner has one; the server answers 404 otherwise. */
export function offerPage(ctx: PageCtx): Html {
  return frameOf(ctx)(ctx, {
    title: `Публічна оферта — ${ctx.shop.name}`,
    path: '/offer',
    body: html`<h1>Публічна оферта</h1>
<section class="box">${sections(ctx.shop.offer ?? '')}
<p><a href="${ctx.root}/info">Доставка, оплата й повернення</a></p></section>
${sellerBox(ctx.shop)}`,
  });
}

export function infoPage(ctx: PageCtx, dispatch?: Html, card?: Html): Html {
  const { texts } = ctx.shop;
  const block = (title: string, text: string | undefined, extra?: Html) =>
    text || extra ? html`<section class="box"><h2>${title}</h2>${paragraphs(text)}${extra}</section>` : '';
  const any = texts.delivery || texts.payment || texts.returns;
  return frameOf(ctx)(ctx, {
    title: `Доставка, оплата й повернення — ${ctx.shop.name}`,
    path: '/info',
    body: html`<h1>Доставка, оплата й повернення</h1>
${block('Доставка', texts.delivery, dispatch)}
${block('Оплата', texts.payment, ctx.shop.card?.child_cards ? html`${card ?? ''}${childCards(ctx.shop)}` : card)}
${block('Обмін і повернення', texts.returns)}
${any ? '' : html`<p class="muted">Доставка: ${ctx.shop.delivery_methods.map((m) => DELIVERY_WORDS[m]).join(', ')}. Оплата: ${ctx.shop.payment_methods.map((p) => paymentWords(ctx.shop, p)).join('; ')}.</p>`}${sellerBox(ctx.shop)}${
      ctx.shop.offer ? html`<p><a href="${ctx.root}/offer">Публічна оферта</a></p>` : ''
    }`,
  });
}

/** A page for a store that is there but a thing in it that is not. */
export function missingPage(ctx: PageCtx, what: string): Html {
  return frameOf(ctx)(ctx, {
    title: `${what} — ${ctx.shop.name}`,
    path: '/',
    noindex: true,
    body: html`<h1>${what}</h1><p><a href="${ctx.root}/">На головну магазину</a></p>`,
  });
}

/** No store at all: a bare page that names nobody. */
export function bareNotFound(): Html {
  return html`<!doctype html><html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Магазин не знайдено</title><link rel="stylesheet" href="/assets/shop.css"></head><body><main class="wrap"><h1>Магазин не знайдено</h1><p>Перевірте адресу.</p></main></body></html>`;
}

export function unavailablePage(): Html {
  return html`<!doctype html><html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Магазин тимчасово недоступний</title><link rel="stylesheet" href="/assets/shop.css"></head><body><main class="wrap"><h1>Магазин тимчасово недоступний</h1><p>Спробуйте за хвилину.</p></main></body></html>`;
}
