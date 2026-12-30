// «Evelin Kids» — the pages only this store has (track ПШ, ПШ6-Е): the size
// chart and «Про нас». Like the rest of the book they say only what is known:
// the chart is the till's own ladder of heights and ages, what is in stock is
// the catalogue's answer, and «Про нас» is the owner's words — with none there
// is no page and no link to it.

import { html, paragraphs, type Html } from '../../html.js';
import { frameOf, type PageCtx } from '../../pages.js';
import type { Shop, ShopPage } from '../../types.js';
import { goodsCount } from '../../words.js';
import type { ExtraPage, ExtraPath } from '../types.js';

/**
 * The heights children's clothes are named after and the age each fits — the
 * till's ladder (`src/pos/verticals/sizeLadder.ts`, outside this app), in the
 * very words of its hints: evelin-extra.test.ts compares the two.
 */
export const SIZES: ReadonlyArray<readonly [cm: string, age: string]> = [
  ['56', '0–1 міс'],
  ['62', '1–3 міс'],
  ['68', '3–6 міс'],
  ['74', '6–9 міс'],
  ['80', '9–12 міс'],
  ['86', '12–18 міс'],
  ['92', '18–24 міс'],
  ['98', '2–3 роки'],
  ['104', '3–4 роки'],
  ['110', '4–5 років'],
  ['116', '5–6 років'],
  ['122', '6–7 років'],
  ['128', '7–8 років'],
  ['134', '8–9 років'],
  ['140', '9–10 років'],
  ['146', '10–11 років'],
  ['152', '11–12 років'],
  ['158', '12–13 років'],
  ['164', '13–14 років'],
];

/** How to choose, said the same on a product's page and over the chart. */
export const HOW_TO_CHOOSE = 'Обирайте за зростом дитини. Якщо між розмірами — беріть більший, на виріст.';

/** The owner wrote about the shop — there is a page to lead to. */
export const hasAbout = (shop: Shop): boolean => !!shop.storefront?.about?.trim();

const phoneLink = (phone: string): Html => html`<a href="tel:${phone.replace(/[^\d+]/g, '')}">${phone}</a>`;

function sizeChart(ctx: PageCtx): Html {
  const { shop, root } = ctx;
  // Absent or without its facets — an API that did not answer: the chart stands without the column.
  const sizes = (ctx.blocks.sizes as ShopPage | null | undefined)?.facets?.sizes;
  const count = (cm: string) => sizes?.find((s) => s.value === cm)?.count ?? 0;
  return frameOf(ctx)(ctx, {
    title: `Таблиця розмірів дитячого одягу: зріст і вік — ${shop.name}`,
    description: 'Розміри дитячого одягу від 56 до 164 см: на який зріст і приблизний вік кожен. Як обрати, якщо дитина між розмірами.',
    path: '/size-chart',
    body: html`<h1>Таблиця розмірів</h1>
<p>${HOW_TO_CHOOSE}</p>
<section class="ev-sizehelp ev-chart">
<table><thead><tr><th scope="col">Розмір, см</th><th scope="col">Приблизно на вік</th>${sizes ? html`<th scope="col">Зараз є</th>` : ''}</tr></thead>
<tbody>${SIZES.map(([cm, age]) => html`<tr><th scope="row">${cm}</th><td>${age}</td>${
      sizes ? html`<td>${count(cm) ? html`<a href="${root}/search?size=${cm}">${goodsCount(count(cm))}</a>` : html`<span class="muted">немає</span>`}</td>` : ''
    }</tr>`)}</tbody></table>
</section>
<section class="ev-section">
  <h2>Як читати розмір</h2>
  <ul>
    <li><strong>86</strong> — на зріст приблизно до 86 см.</li>
    <li><strong>98–104</strong> — подвійний розмір: підійде і на 98, і на 104 см.</li>
    <li><strong>3–6 міс</strong> — розмір за віком, те саме, що 68.</li>
  </ul>
  <p>Вік приблизний: діти ростуть по-різному. Якщо вік і зріст не збігаються, дивіться на зріст.</p>
  ${shop.phone ? html`<p>Вагаєтеся — назвіть нам артикул речі та зріст дитини: ${phoneLink(shop.phone)}.</p>` : ''}
</section>`,
  });
}

function about(ctx: PageCtx): Html {
  const { shop, root } = ctx;
  const text = shop.storefront!.about!.trim();
  const line = text.replace(/\s+/g, ' ');
  return frameOf(ctx)(ctx, {
    title: `Про нас — ${shop.name}`,
    description: line.length > 160 ? `${line.slice(0, 159).trimEnd()}…` : line,
    path: '/about',
    body: html`<h1>Про нас</h1>
<section class="ev-about">${paragraphs(text)}</section>
${shop.address || shop.phone || shop.email
  ? html`<section class="ev-section">
  <h2>Де нас знайти</h2>
  ${shop.address ? html`<p>${shop.address}</p>` : ''}
  ${shop.phone ? html`<p>${phoneLink(shop.phone)}</p>` : ''}
  ${shop.email ? html`<p><a href="mailto:${shop.email}">${shop.email}</a></p>` : ''}
</section>`
  : ''}
<div class="ev-live-links"><a class="ev-btn" href="${root}/#catalog">До речей</a> <a class="ev-btn ev-btn-quiet" href="${root}/info">Доставка, оплата й повернення</a></div>`,
  });
}

export const EVELIN_EXTRA: Partial<Record<ExtraPath, ExtraPage>> = {
  '/about': { on: hasAbout, page: about },
  // How many goods each size has now: the catalogue's own count, kept a quarter of a minute like the home page's shelves.
  '/size-chart': { data: (api, shop) => ({ sizes: api.catalogKept(shop.code, { sort: 'new' }) }), page: sizeChart },
};
