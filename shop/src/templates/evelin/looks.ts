// «Evelin Kids» — the looks offered for choosing (track ПШ, phase ПШ3, decision
// ПШ-Д30), each previewed by `?look=<key>` on the store's own site. One markup
// (`frame.ts`, `pages.ts`); a look is its stylesheet, its fonts and the class on
// `<body>`. When the owner chooses one (ПШ-Д31) it becomes `REGISTRY.byStore.evelin`
// and the others leave the code.

import { liveSafe, shelfOf, similarOf } from './data.js';
import { evelinLayout } from './frame.js';
import { categoryPage, homePage, productPage, searchPage } from './pages.js';
import type { StoreTemplate } from '../types.js';

const SHARED = 't/evelin/evelin.css';

function look(key: string, title: string, fonts: string[]): StoreTemplate {
  return {
    id: `evelin-${key}`,
    title,
    styles: [SHARED, `t/evelin/${key}.css`],
    scripts: [],
    fonts,
    layout: evelinLayout(key),
    data: {
      home: (api, shop) => ({
        live: liveSafe(api, shop.code),
        picks: shelfOf(api, shop.code, { label: 'recommended' }),
        hits: shelfOf(api, shop.code, { label: 'hit' }),
        sale: shelfOf(api, shop.code, { sale: true }),
      }),
      product: (api, shop, product) => ({ similar: similarOf(api, shop, product) }),
    },
    // Newest first, sold-out last (ПШ-Д35); the list pages read the buyer's filters.
    catalog: { defaultSort: 'new' },
    pages: { homePage, productPage, categoryPage, searchPage },
  };
}

export const EVELIN_LOOKS: Record<string, StoreTemplate> = {
  atelier: look('atelier', 'Ательє', [
    't/evelin/fonts/cormorant-garamond/cormorant-garamond-cyrillic-600-normal.woff2',
    't/evelin/fonts/manrope/manrope-cyrillic-400-normal.woff2',
  ]),
  kazka: look('kazka', 'Казкова шафа', [
    't/evelin/fonts/lora/lora-cyrillic-600-normal.woff2',
    't/evelin/fonts/nunito/nunito-cyrillic-400-normal.woff2',
  ]),
  studio: look('studio', 'Студія ефіру', [
    't/evelin/fonts/unbounded/unbounded-cyrillic-600-normal.woff2',
    't/evelin/fonts/onest/onest-cyrillic-400-normal.woff2',
  ]),
  more: look('more', 'Морська класика', [
    't/evelin/fonts/jost/jost-cyrillic-600-normal.woff2',
    't/evelin/fonts/mulish/mulish-cyrillic-400-normal.woff2',
  ]),
};
