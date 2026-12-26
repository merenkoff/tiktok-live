import { html, type Html } from '../../html.js';
import type { Shop, Storefront } from '../../types.js';
import { roomOf, tiktokPage } from './channels.js';

const DAYS = ['понеділок', 'вівторок', 'середа', 'четвер', 'п’ятниця', 'субота', 'неділя'];

/** Kyiv's names, old and new, said as a buyer says it; any other zone keeps its id. */
const KYIV = new Set(['Europe/Kyiv', 'Europe/Kiev', 'Europe/Uzhgorod', 'Europe/Zaporozhye']);
export function zoneWords(timezone: string | undefined): string {
  if (!timezone) return '';
  return KYIV.has(timezone) ? ', за київським часом' : ` (${timezone})`;
}

export function dispatch(shop: Shop): Html | undefined {
  const days = shop.storefront?.dispatch_days?.map(day => DAYS[day - 1]).filter(Boolean);
  return days?.length ? html`<p><strong>Дні відправлення:</strong> ${days.join(', ')}</p>` : undefined;
}

// A calendar date in the shop, never a 24-hour duration since a cancellation.
// The API cache may still hold yesterday's date at local midnight.
export function schedule(content: Storefront, on: boolean, now: number) {
  const { live, timezone } = content;
  let skipped = 0;
  if (!on && live?.cancelled_on && timezone && Number.isFinite(now)) {
    try {
      const date = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone }).format(now);
      if (date === live.cancelled_on) skipped = new Date(date + 'T00:00:00Z').getUTCDay() || 7;
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
  const slots = (live?.weekly ?? [])
    .filter(({ day }) => day !== skipped && DAYS[day - 1])
    .map(({ day, time }) => `${DAYS[day - 1]} ${time}`);
  return { cancelled: !!skipped, slots };
}

export function broadcastDetails(shop: Shop, on: boolean, now: number) {
  const content = shop.storefront;
  if (!content?.live) return null;
  const { slots, cancelled } = schedule(content, on, now);
  const room = roomOf(shop);
  const seen = new Set([room?.toLowerCase()]);
  const links: Html[] = [];
  for (const nick of content.live.alternatives ?? []) {
    const page = tiktokPage(nick);
    if (!page) continue;
    const url = page + '/live';
    if (seen.has(url.toLowerCase())) continue;
    seen.add(url.toLowerCase());
    links.push(html`<a href="${url}" rel="noopener">@${nick}</a>`);
  }
  if (!room && !cancelled && !slots.length && !links.length) return null;
  return {
    cancelled,
    markup: html`${slots.length ? html`<p><strong>Щотижня${zoneWords(content.timezone)}:</strong> ${slots.join(' · ')}</p>` : ''}
${links.length ? html`<p>Резервні акаунти: ${links.map((link, i) => html`${i ? ' · ' : ''}${link}`)}</p>` : ''}`,
  };
}
