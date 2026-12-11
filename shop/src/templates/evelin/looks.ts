// «Evelin Kids» — the looks offered for choosing, each previewed by
// `?look=<id>` on the store's own site (track ПШ). The owner chose «Казкова
// шафа» (ПШ-Д30, 2026-12-10); what is offered now are four VARIANTS of it
// (`variants.ts`) that differ in UX, not in the art direction. One markup
// (`frame.ts`, `pages.ts`), one base stylesheet of the look (`kazka.css`); a
// variant adds its own places, its order of the home page and, when it has one,
// its stylesheet. When the owner chooses one (ПШ-Д31) it becomes
// `REGISTRY.byStore.evelin` and the others leave the code.

import { shelfOf, similarOf } from './data.js';
import { evelinLayout } from './frame.js';
import { evelinPages } from './pages.js';
import type { StoreTemplate } from '../types.js';
import type { Variant } from './variant.js';
import { VARIANTS } from './variants.js';

const FOLDER = 't/evelin';
/** The look's faces: Lora for headings, Nunito for text (Bad Script, the handwritten accent, loads when met). */
const FONTS = [`${FOLDER}/fonts/lora/lora-cyrillic-600-normal.woff2`, `${FOLDER}/fonts/nunito/nunito-cyrillic-400-normal.woff2`];

const names = () => VARIANTS.map((v) => ({ id: v.id, title: v.title }));

function look(variant: Variant): StoreTemplate {
  return {
    id: `evelin-${variant.id}`,
    title: variant.title,
    styles: [`${FOLDER}/evelin.css`, `${FOLDER}/kazka.css`, ...(variant.style ? [`${FOLDER}/${variant.style}`] : [])],
    scripts: [],
    fonts: FONTS,
    layout: evelinLayout(variant, names),
    data: {
      // Every page's frame says whether a broadcast is on (kept a quarter of a minute by the API client).
      frame: (api, shop) => ({ live: api.liveNow(shop.code) }),
      home: (api, shop) => ({
        picks: shelfOf(api, shop.code, { label: 'recommended' }),
        hits: shelfOf(api, shop.code, { label: 'hit' }),
        sale: shelfOf(api, shop.code, { sale: true }),
      }),
      product: (api, shop, product) => ({ similar: similarOf(api, shop, product) }),
    },
    // Newest first, sold-out last (ПШ-Д35); the list pages read the buyer's filters.
    catalog: { defaultSort: 'new' },
    pages: evelinPages(variant),
  };
}

export const EVELIN_LOOKS: Record<string, StoreTemplate> = Object.fromEntries(VARIANTS.map((v) => [v.id, look(v)]));
