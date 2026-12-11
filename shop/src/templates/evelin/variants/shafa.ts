// «Казкова шафа» — variant 1 of the four (see `../variants.ts`): the look the
// owner chose, with the least change.

import { html } from '../../../html.js';
import type { PageCtx } from '../../../pages.js';
import type { FrameInfo } from '../frame.js';
import { airPill, airRibbon, channelSignsWithWords, channelsBlock, menuChannels } from '../parts.js';
import type { Variant } from '../variant.js';

const PLUM = '#912C62';

/** «Ми в мережах» before the footer, said for the page it closes; the checkout and the home page (which has its own) get none. */
function closingChannels(_ctx: PageCtx, info: FrameInfo) {
  if (info.kind === 'home' || info.kind === 'checkout') return '';
  const words =
    info.kind === 'order'
      ? { title: 'Залишаймося на зв’язку', text: 'Отримаєте посилку — покажіть обновку в нашій групі у Viber.' }
      : info.kind === 'live' && !info.air.on
        ? { title: 'Щоб не пропустити наступний ефір', text: 'Ефіри — у TikTok, новини магазину — в Telegram.' }
        : {};
  return html`<div class="ev-wrap ev-before-foot">${channelsBlock(info.links, info.air, words)}</div>`;
}

/**
 * 1 — «Казкова шафа», the least change. The page the owner chose stays as it
 * is; what was at the very bottom of the home page comes within reach:
 *   · a broadcast that is on opens EVERY page — a ribbon above the header, in
 *     the page's own flow (the header and «Додати в кошик» stay the only things
 *     that stick), and a small sign in the header's row once the ribbon has
 *     scrolled away;
 *   · the channels' signs, a word under each, sit under the first button of the
 *     home page, and the menu lists them by name;
 *   · «Ми в мережах», each channel saying what it is, closes every page, not
 *     only the home page.
 */
export const shafa: Variant = {
  id: 'kazka',
  key: 'shafa',
  title: 'Казкова шафа',
  idea: 'Обраний вигляд з найменшими змінами: стрічка ефіру над шапкою на кожній сторінці, знаки каналів з підписами на першому екрані, «Ми в мережах» наприкінці кожної сторінки.',
  frame: {
    beforeTop: (ctx, info) => airRibbon(ctx, info.air, info.kind),
    topLead: (_ctx, info) => airPill(info.air, info.kind),
    menuEnd: (_ctx, info) => menuChannels(info.links),
    beforeFoot: closingChannels,
    themeColor: (info) => (info.air.on ? PLUM : '#FAF4EC'),
  },
  home: (_ctx, s, info) => html`${s.hero({
    after: info.links.length
      ? html`<div class="ev-hero-signs"><p>Ми в мережах</p>${channelSignsWithWords(info.links, info.air)}</div>`
      : '',
  })}
${s.shelf('recommended')}
${s.ages()}
${s.sizes()}
${s.shelf('hit')}
${s.shelf('sale')}
${s.catalog()}
${s.trust()}
${s.channels()}`,
};
