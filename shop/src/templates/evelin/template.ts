// «Evelin Kids» — the store's own template (track ПШ): what every buyer of the
// store sees (`REGISTRY.byStore.evelin`, ПШ-Д31).
//
// The owner chose the look «Казкова шафа» (ПШ-Д30) and, of the four variants it
// was then offered in, «Книжка-казка» (ПШ-Д38): the site is one picture book
// read top to bottom — a cover, numbered chapters, a last page. Nothing floats
// and nothing sticks besides the header. Plum is kept for the broadcast (the
// ordinary buttons are navy), so a broadcast is the one loud thing on a calm
// page: a plum silk bookmark hangs under the header only while the shop is on
// air, and the broadcast takes the cover of the home page.
//
// Where the shop's channels are: the first chapter of the home page, the end of
// «Зміст» (the menu), and «Ми в мережах» as the last page of every page but
// the checkout.
//
// The book has a night (the plan's §19, ПШ-Д40…Д43; for every buyer since
// 2026-12-14): the colours of the variant «Зоряна колискова» — a night sky
// around the day's paper — a moon in the header that switches it, and the
// evening that switches it by itself. Day or night is decided on the buyer's
// device (`public/t/evelin/theme.js`), never here: the page is one for
// everybody.
//
// The files: `frame.ts` (every page's frame, the base pages included),
// `pages.ts` (the home page, the lists, the product card), `extra.ts` (the size
// chart and «Про нас»), `parts.ts` (the
// broadcast and the channels, wherever they are drawn), `channels.ts`,
// `data.ts`; the stylesheets are the base of the look, the book's own and the
// night's, in that order — the night's last. The other three variants, and the
// places of the frame only they drew in, left the code with the choice.

import type { StoreTemplate } from '../types.js';
import { shelfOf, similarOf } from './data.js';
import { EVELIN_EXTRA } from './extra.js';
import { evelinLayout } from './frame.js';
import { EVELIN_PAGES } from './pages.js';

const FOLDER = 't/evelin';

export const EVELIN: StoreTemplate = {
  id: 'evelin',
  title: 'Книжка-казка',
  // The night's colours come last: every rule of theirs sits under the class the device's script sets.
  styles: [`${FOLDER}/evelin.css`, `${FOLDER}/kazka.css`, `${FOLDER}/kazka-knyzhka.css`, `${FOLDER}/kazka-nich.css`],
  scripts: [],
  // Lora for headings, Nunito for text; Marck Script, the handwritten accent, loads when met.
  fonts: [`${FOLDER}/fonts/lora/lora-cyrillic-600-normal.woff2`, `${FOLDER}/fonts/nunito/nunito-cyrillic-400-normal.woff2`],
  layout: evelinLayout,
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
  pages: EVELIN_PAGES,
  extra: EVELIN_EXTRA,
};
