// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

export interface Live {
  primary?: string;
  backups?: string[];
  selected?: string;
  weekly?: Array<{ day: number; time: string }>;
  cancelled_on?: string;
}

export interface Content {
  hero?: { title: string; intro?: string };
  announcement?: string;
  about?: string;
  live?: Live;
  dispatch_days?: number[];
}

export interface Snapshot {
  version: number;
  timezone: string;
  storefront: Content;
}

export type Section = keyof Content;
export type Changes = { [K in Section]?: Content[K] | null };
export const labels = {
  hero: 'Обкладинка',
  announcement: 'Оголошення',
  about: 'Про нас',
  live: 'Ефіри',
  dispatch_days: 'Відправлення',
};
export const sections = Object.keys(labels) as Section[];
export const days = ['Понеділок', 'Вівторок', 'Середа', 'Четвер', 'П’ятниця', 'Субота', 'Неділя'];
export const clean = (text = '') => text.replace(/\r\n?/g, '\n').trim();
export const nick = (value = '') => value.replace(/^@/, '');
export const validNick = (value: string) => /^[a-zA-Z0-9._]{1,24}$/.test(value);

export function profileNick(value = '') {
  const raw = value.trim();
  const handle = nick(raw.match(/^https?:\/\/(?:www\.)?tiktok\.com\/@?([^/?#]+)/i)?.[1] ?? raw.replace(/\/+$/, ''));
  return validNick(handle) ? handle : '';
}

export function shopDay(timezone: string, now = new Date()) {
  try {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: timezone }).format(now);
  } catch {
    return '';
  }
}

// Normalize both sides in a fixed key order. PostgreSQL JSONB order is not the form's order.
export function normalize(draft: Content): Content {
  const result: Content = {};
  const title = clean(draft.hero?.title);
  const intro = clean(draft.hero?.intro);
  if (draft.hero) result.hero = intro ? { title, intro } : { title };
  if (clean(draft.announcement)) result.announcement = clean(draft.announcement);
  if (clean(draft.about)) result.about = clean(draft.about);
  const raw = draft.live;
  if (raw) {
    const live: Live = {};
    if (raw.primary) live.primary = nick(raw.primary);
    const backups = raw.backups?.filter(Boolean).map(nick);
    if (backups?.length) live.backups = backups;
    if (raw.selected)
      live.selected = backups?.find((b) => b.toLowerCase() === raw.selected?.toLowerCase()) ?? raw.selected;
    if (raw.weekly?.length)
      live.weekly = raw.weekly.map(({ day, time }) => ({ day, time })).sort((a, b) => a.day - b.day);
    if (raw.cancelled_on) live.cancelled_on = raw.cancelled_on;
    if (Object.keys(live).length) result.live = live;
  }
  if (draft.dispatch_days?.length) result.dispatch_days = [...draft.dispatch_days].sort((a, b) => a - b);
  return result;
}

export function changesOf(saved: Content, draft: Content): Changes {
  const before = normalize(saved);
  const after = normalize(draft);
  const patch: Changes = {};
  for (const key of sections) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) Object.assign(patch, { [key]: after[key] ?? null });
  }
  return patch;
}

export function merge(current: Content, changes: Changes): Content {
  const result = { ...current };
  for (const key of sections) {
    if (changes[key] === null) delete result[key];
    else if (changes[key] !== undefined) Object.assign(result, { [key]: changes[key] });
  }
  return result;
}

// The server's own rule (storefront-content.ts): control characters, but a tab
// and a line break, and the bidi marks that would reorder what a buyer reads.
// eslint-disable-next-line no-control-regex -- finding these characters is the point
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;

export function issuesFor(draft: Content) {
  const errors: Record<string, string> = {};
  function check(field: string, value: string | undefined, limit: number) {
    const text = clean(value);
    if ([...text].length > limit) errors[field] = 'Скоротіть текст до ' + limit + ' символів.';
    if (field !== 'about' && /[\n\u2028\u2029]/u.test(text)) errors[field] = 'Вкажіть один рядок.';
    if (HIDDEN.test(text) || /[\ud800-\udfff]/u.test(text)) errors[field] = 'Приберіть некоректний символ.';
  }
  if (draft.hero && !clean(draft.hero.title))
    errors['hero.title'] = 'Вкажіть заголовок або поверніть стандартний вигляд.';
  check('hero.title', draft.hero?.title, 80);
  check('hero.intro', draft.hero?.intro, 220);
  check('announcement', draft.announcement, 160);
  check('about', draft.about, 2000);
  const live = draft.live ?? {};
  const seen = new Set<string>();
  [live.primary, ...(live.backups ?? [])].forEach((value, i) => {
    if (!value) return;
    const field = i ? 'live.backups[' + (i - 1) + ']' : 'live.primary';
    const handle = nick(value).toLowerCase();
    if (!validNick(handle)) errors[field] = 'Вкажіть нік TikTok до 24 символів без посилання чи пробілів.';
    else if (seen.has(handle)) errors[field] = 'Цей нік уже є у списку.';
    seen.add(handle);
  });
  if (live.selected && !live.backups?.some((b) => nick(b).toLowerCase() === live.selected?.toLowerCase())) {
    errors['live.selected'] = 'Обраний резерв змінено. Виберіть інший або підтвердьте основний.';
  }
  for (const slot of live.weekly ?? []) {
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(slot.time)) errors['time' + slot.day] = 'Вкажіть час початку.';
  }
  return errors;
}
