// What a store's own template is (track ПШ, «преміум-шаблон»): a set of pages
// that replace the base ones (`../pages.ts`) and the files they need. A
// template is chosen IN CODE, by store code (`./index.ts`, decision ПШ-Д1) —
// the bespoke look of one client is private code, never a column in the public
// database.
//
// What every template keeps, whatever it draws (TechDocs/POS_ONLINE_STORE_PREMIUM.md §5.2):
// the addresses of the pages, the `data-*` hooks `public/shop.js` reads (the
// contract test lists them), the cart's key and line shape, robots, the
// sitemap and canonical links. Routing, the store lookup, the relays and the
// cache headers stay the server's.

import type { StorefrontApi } from '../api.js';
import type * as base from '../pages.js';
import type { CatalogSort } from '../catalogQuery.js';
import type { Html } from '../html.js';
import type { Shop, ShopProduct } from '../types.js';

/** The pages a template may draw itself; one it leaves out is the base one. */
export type PageSet = Pick<
  typeof base,
  | 'homePage'
  | 'categoryPage'
  | 'searchPage'
  | 'productPage'
  | 'cartPage'
  | 'checkoutPage'
  | 'liveCartPage'
  | 'liveReservePage'
  | 'orderPage'
  | 'payGoPage'
  | 'infoPage'
  | 'offerPage'
  | 'missingPage'
>;

/** Sources a template adds to the page's Content-Security-Policy (an analytics script, a font host). */
export interface TemplateCsp {
  script?: string[];
  style?: string[];
  font?: string[];
  img?: string[];
  connect?: string[];
}

/**
 * What a template's pages need beyond the page's own data, read before drawing
 * (track ПШ, ПШ3): each block is its own promise, settled apart — a block whose
 * read fails is left out of `ctx.blocks` and the page draws without it.
 */
export type Blocks = Record<string, Promise<unknown>>;

export interface TemplateData {
  /** For the frame — read before EVERY page of the store is drawn, so keep it to one cheap, memoised read. */
  frame?: (api: StorefrontApi, shop: Shop) => Blocks;
  home?: (api: StorefrontApi, shop: Shop) => Blocks;
  product?: (api: StorefrontApi, shop: Shop, product: ShopProduct) => Blocks;
}

/** Addresses only a template's store may have; for every other store they are «Сторінку не знайдено», as any unknown one. */
export const EXTRA_PATHS = ['/about', '/size-chart'] as const;
export type ExtraPath = (typeof EXTRA_PATHS)[number];

/** A page the base set has no counterpart of. */
export interface ExtraPage {
  /** Whether the store has it now (its text is written); absent — always. */
  on?: (shop: Shop) => boolean;
  data?: (api: StorefrontApi, shop: Shop) => Blocks;
  page: (ctx: base.PageCtx) => Html;
}

export interface StoreTemplate {
  /** `base`, `evelin`, `evelin-a`… — also the folder of its files: `public/t/<id>/`. */
  id: string;
  /** What the preview strip calls it: «Ательє». */
  title?: string;
  /** Its own frame (header, menu, footer) for every page, the base pages included. */
  layout?: typeof base.layout;
  data?: TemplateData;
  /** Stylesheets under `public/`, linked after the base ones: `t/evelin/evelin.css`. */
  styles: string[];
  /** Scripts under `public/`, loaded after `shop.js` (deferred): `t/evelin/evelin.js`. */
  scripts: string[];
  /** Fonts under `public/` to preload: `t/evelin/fonts/serif.woff2`. */
  fonts: string[];
  csp?: TemplateCsp;
  /**
   * Its list pages read a buyer's order and filters from the address (ПШ4-А) and
   * ask the API for them, in `defaultSort` when none is named. Without it the
   * catalogue is asked exactly what the base pages always asked.
   */
  catalog?: { defaultSort: CatalogSort };
  pages: Partial<PageSet>;
  /** Pages of its own, in the sitemap while they are on. */
  extra?: Partial<Record<ExtraPath, ExtraPage>>;
}

/**
 * Which store draws with which template. `byStore` is what buyers see;
 * `looks` are the variants shown only to whoever opened `?look=<id>` — the
 * art directions the owner chooses between (phase ПШ3).
 */
export interface TemplateRegistry {
  byStore: Record<string, StoreTemplate>;
  looks: Record<string, Record<string, StoreTemplate>>;
}
