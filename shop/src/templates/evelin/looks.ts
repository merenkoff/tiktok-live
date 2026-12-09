// «Evelin Kids» — the looks offered for choosing (track ПШ, phase ПШ3, decision
// ПШ-Д30), each previewed by `?look=<key>` on the store's own site. One markup
// (`frame.ts`, `pages.ts`); a look is its stylesheet, its fonts and the class on
// `<body>`. When the owner chooses one (ПШ-Д31) it becomes `REGISTRY.byStore.evelin`
// and the others leave the code.

import { liveSafe, similarOf } from './data.js';
import { evelinLayout } from './frame.js';
import { homePage, productPage } from './pages.js';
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
      home: (api, shop) => ({ live: liveSafe(api, shop.code) }),
      product: (api, shop, product) => ({ similar: similarOf(api, shop, product) }),
    },
    pages: { homePage, productPage },
  };
}

export const EVELIN_LOOKS: Record<string, StoreTemplate> = {
  atelier: look('atelier', 'Ательє', [
    't/evelin/fonts/cormorant-garamond/cormorant-garamond-cyrillic-600-normal.woff2',
    't/evelin/fonts/manrope/manrope-cyrillic-400-normal.woff2',
  ]),
};
