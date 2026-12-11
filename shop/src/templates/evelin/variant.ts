// What a variant of «Казкова шафа» is (track ПШ): the same pages, the same
// data, the same hooks — and its own answer to «where are the channels, and how
// does a page say a broadcast is on». A variant draws in the places the frame
// and the pages leave for it; everything it does not name stays as the shared
// markup has it.

import type { Html } from '../../html.js';
import type { PageCtx } from '../../pages.js';
import type { ShopLabel } from '../../catalogQuery.js';
import type { ShopProduct } from '../../types.js';
import type { Channel } from './channels.js';
import type { Air, FrameSlots, VariantName } from './frame.js';

/** The words of the home page's opening. */
export interface HeroWords {
  kicker?: string;
  /** The heading: plain words, then the word drawn in the handwritten face. */
  title?: [string, string];
  lede?: string;
  /** The button's words; it leads to the catalogue further down the page. */
  call?: string;
  /** What stands in the button's place (a broadcast's two ways in, say). */
  actions?: Html | string;
  /** What comes right under the button — within the first screen of a phone. */
  after?: Html | string;
}

/** The home page's sections, each drawn from the store's own data — a variant puts them in its order. */
export interface HomeSections {
  hero: (words?: HeroWords) => Html;
  /** A shelf of the owner's ticks or of the markdowns — nothing below four goods in stock. */
  shelf: (list: ShopLabel | 'sale') => Html | string;
  ages: (title?: string) => Html | string;
  sizes: (title?: string) => Html | string;
  /** The ages, and the sizes, as a row of tiles under a small caption — for one heading over both. */
  ageRow: (caption: string) => Html | string;
  sizeRow: (caption: string) => Html | string;
  /** The whole catalogue, newest first — the page's anchor `#catalog`. */
  catalog: (title?: string) => Html;
  trust: () => Html | string;
  /** «Ми в мережах»: the channels as cards under a heading. */
  channels: (words?: { title?: string; text?: string; id?: string }) => Html | string;
}

export interface PageInfo {
  air: Air;
  links: Channel[];
}

export interface Variant extends VariantName {
  /** Its class on `<body>` (`ev-v-<key>`) and, when it has one, its stylesheet `kazka-<key>.css`. */
  key: string;
  /** In a sentence, for the plan and the owner: what this variant tries. */
  idea: string;
  /** Its own stylesheet after the shared ones, when it has one. */
  style?: string;
  frame: FrameSlots;
  /** The first page of the home page, in this variant's order. */
  home: (ctx: PageCtx, s: HomeSections, info: PageInfo) => Html;
  product?: {
    /** Under «Додати в кошик» and the size help. */
    underBuy?: (ctx: PageCtx, product: ShopProduct, info: PageInfo) => Html | string;
    /** After the delivery lines, at the end of the buying column. */
    afterInfo?: (ctx: PageCtx, product: ShopProduct, info: PageInfo) => Html | string;
  };
  list?: {
    /** The sizes in stock as a row of links above the filters: one tap to a size. */
    sizeTabs?: boolean;
    /** Under a list page's heading, before the filters. */
    top?: (ctx: PageCtx, info: PageInfo) => Html | string;
    /** After the cards and the pager. */
    bottom?: (ctx: PageCtx, info: PageInfo) => Html | string;
  };
}
