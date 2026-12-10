// «Evelin Kids» — where the shop's buyers are (track ПШ, the «Казка» variants):
// the broadcast first, then the groups and pages. One list for the header, the
// home page, the footer and whatever a variant adds, so a channel reads the
// same wherever it is met — its name, what a buyer finds there (a statement of
// what the channel IS, never a promise of a schedule or a discount), and its
// little drawn sign.
//
// Only what the owner filled in at the till is here: a channel with no address
// is not drawn at all.

import { raw, type Html } from '../../html.js';
import { messengerLink } from '../../pages.js';
import type { Shop } from '../../types.js';

export type ChannelKey = 'tiktok' | 'telegram' | 'viber' | 'instagram' | 'facebook';

export interface Channel {
  key: ChannelKey;
  /** «TikTok». */
  name: string;
  href: string;
  /** What a buyer finds there, in a sentence: «Ефіри: показуємо речі, ви бронюєте в чаті». */
  what: string;
  /** The same in a word or two, for a tight row: «ефіри». */
  short: string;
  /** The words on its button: «Підписатися». */
  call: string;
}

const svg = (body: string) =>
  raw(
    `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`
  );

/** The channels' signs, drawn in the frame's own line (the menu, the search and the bag are the same hand). */
export const CHANNEL_ICON: Record<ChannelKey, Html> = {
  tiktok: svg('<path d="M14 4v10.2a3.8 3.8 0 1 1-3.8-3.8"/><path d="M14 4c.4 2.5 2 4.1 4.6 4.4"/>'),
  telegram: svg('<path d="M20.3 4.6 3.7 11c-.7.3-.7 1.2.1 1.4l4.2 1.3 1.6 5c.2.7 1 .8 1.5.3l2.3-2.4 4.2 3.1c.5.4 1.3.1 1.4-.6l2.5-13.7c.1-.6-.5-1.1-1.2-.8z"/><path d="m8 13.7 8.7-6"/>'),
  viber: svg('<path d="M12 3.5c-4.7 0-8 2.7-8 7 0 2.3 1 4.2 2.7 5.5V20l3.2-2.2c.7.1 1.4.2 2.1.2 4.7 0 8-2.8 8-7.5s-3.3-7-8-7z"/><path d="M9.4 8.3c-.2 2.9 2 5.4 5.2 5.6"/>'),
  instagram: svg('<rect x="4" y="4" width="16" height="16" rx="4.6"/><circle cx="12" cy="12" r="3.6"/><path d="M16.7 7.3h.01"/>'),
  facebook: svg('<path d="M14.2 20v-7.5h2.3l.4-2.8h-2.7V8.2c0-.9.4-1.5 1.5-1.5h1.3V4.2c-.5-.1-1.2-.2-2-.2-2.1 0-3.5 1.3-3.5 3.6v2.1H9.2v2.8h2.3V20"/>'),
};

/** The shop's account in TikTok, or null: the address of its page and of its broadcast room. */
export function tiktokOf(shop: Shop): { page: string; room: string } | null {
  if (!shop.tiktok) return null;
  const page = `https://www.tiktok.com/@${encodeURIComponent(shop.tiktok)}`;
  // TikTok opens an account's broadcast at `/live` — the profile itself when nothing is on.
  return { page, room: `${page}/live` };
}

/** The shop's channels in the order its buyers come: the broadcast, the groups, the pages. */
export function channels(shop: Shop): Channel[] {
  const handle = (prefix: string, value: string | null) => (value ? `${prefix}${encodeURIComponent(value)}` : null);
  const all: Array<[ChannelKey, string, string | null, string, string, string]> = [
    ['tiktok', 'TikTok', tiktokOf(shop)?.page ?? null, 'Ефіри: показуємо речі, ви бронюєте в чаті', 'ефіри', 'Підписатися'],
    ['telegram', 'Telegram', messengerLink(shop.telegram), 'Група магазину: новини й оголошення', 'новини', 'Приєднатися'],
    ['viber', 'Viber', messengerLink(shop.viber), 'Група з відгуками покупців', 'відгуки', 'Читати відгуки'],
    ['instagram', 'Instagram', handle('https://instagram.com/', shop.instagram), 'Наша сторінка з фото', 'фото', 'Підписатися'],
    ['facebook', 'Facebook', handle('https://facebook.com/', shop.facebook), 'Наша сторінка', 'сторінка', 'Підписатися'],
  ];
  return all
    .filter((c): c is [ChannelKey, string, string, string, string, string] => !!c[2])
    .map(([key, name, href, what, short, call]) => ({ key, name, href, what, short, call }));
}
