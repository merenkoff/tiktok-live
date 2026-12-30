// What a search engine reads besides the pages: robots.txt for the whole host
// and a sitemap per store, both by the address buyers see.

import type { StorefrontApi } from './api.js';
import { escapeHtml } from './html.js';
import type { Shop } from './types.js';

/**
 * Pages no search result should lead to: a buyer's own cart, order and
 * searches. The shared host serves every store, so it closes them under any
 * first segment and names the sitemap of every store it knows (`sitemaps`,
 * absolute addresses); a store's own domain (`ownDomain`, ІМ6) is one store,
 * its pages at the root.
 */
export function robotsTxt(sitemaps: string[] = [], opts: { ownDomain?: boolean } = {}): string {
  const under = opts.ownDomain ? '' : '/*';
  return [
    'User-agent: *',
    `Disallow: ${under}/cart`,
    `Disallow: ${under}/checkout`,
    `Disallow: ${under}/order/`,
    `Disallow: ${under}/search`,
    `Disallow: ${under}/api/`,
    ...(sitemaps.length ? ['', ...sitemaps.map((url) => `Sitemap: ${url}`)] : []),
    '',
  ].join('\n');
}

/** Pages of the catalogue the sitemap walks at most — 48 products each. */
const MAX_PAGES = 40;

/** `extra` — the pages only this store's template has. */
export async function sitemapXml(api: StorefrontApi, shop: Shop, base: string, extra: readonly string[] = []): Promise<string> {
  const urls: string[] = [`${base}/`, `${base}/info`, ...(shop.offer ? [`${base}/offer`] : []), ...extra.map((path) => `${base}${path}`)];
  for (const c of shop.categories) urls.push(`${base}/c/${c.id}`);
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const found = await api.catalog(shop.code, { page });
    if (!found) break;
    for (const p of found.products) urls.push(`${base}/p/${p.id}`);
    if (page >= found.pages) break;
  }
  const body = urls.map((u) => `  <url><loc>${escapeHtml(u)}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}
