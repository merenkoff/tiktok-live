// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { isDeepStrictEqual } from 'node:util';
import { pool } from '../../db.js';
import { isLocalDateString, localDateString } from '../core/localDate.js';
import { isSocialHandle } from '../public-menu/profile.js';

interface Live {
  primary?: string;
  backups?: string[];
  selected?: string;
  weekly?: Array<{ day: number; time: string }>;
  cancelled_on?: string;
}

interface Content {
  hero?: { title: string; intro?: string };
  announcement?: string;
  about?: string;
  live?: Live;
  dispatch_days?: number[];
}

interface State {
  version: number;
  timezone: string;
  storefront: Content;
}

export class ContentInputError extends Error {
  constructor(readonly field: string, message: string) {
    super(`${field}: ${message}`);
  }
}

export class ContentConflict extends Error {
  constructor(readonly current: State) {
    super('Вміст вітрини змінився. Звірте правки зі збереженими даними.');
  }
}

function object(value: unknown, path: string, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ContentInputError(path, 'очікується об’єкт');
  }
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new ContentInputError(`${path}.${key}`, 'невідоме поле');
  }
  return value as Record<string, unknown>;
}

// Control characters (a tab and a line break are text) and the bidi
// embeddings, overrides and isolates, which would reorder what a buyer reads.
// eslint-disable-next-line no-control-regex -- finding these characters is the point
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;

function text(value: unknown, path: string, limit: number, multiline = false): string {
  if (typeof value !== 'string') throw new ContentInputError(path, 'вкажіть текст');
  const clean = value.replace(/\r\n?/g, '\n').trim();
  if (!multiline && /[\n\u2028\u2029]/u.test(clean)) throw new ContentInputError(path, 'вкажіть один рядок');
  if (HIDDEN.test(clean) || /[\ud800-\udfff]/u.test(clean)) throw new ContentInputError(path, 'некоректний символ');
  if ([...clean].length > limit) throw new ContentInputError(path, `до ${limit} символів`);
  return clean;
}

function handle(value: unknown, path: string): string {
  const nick = typeof value === 'string' ? value.replace(/^@/, '') : '';
  if (!isSocialHandle(nick, 'tiktok')) throw new ContentInputError(path, 'вкажіть нік TikTok без посилання чи пробілів');
  return nick;
}

function day(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 7) {
    throw new ContentInputError(path, 'день тижня від 1 до 7');
  }
  return value;
}

function list(value: unknown, path: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new ContentInputError(path, `очікується список до ${max} значень`);
  return value;
}

function unique(values: (string | number)[], path: string): void {
  if (new Set(values).size !== values.length) throw new ContentInputError(path, 'приберіть повтори');
}

function liveOf(value: unknown): Live {
  const raw = object(value, 'live', ['primary', 'backups', 'selected', 'weekly', 'cancelled_on']);
  const live: Live = {};
  if (raw.primary !== undefined) live.primary = handle(raw.primary, 'live.primary');
  if (raw.backups !== undefined) {
    const backups = list(raw.backups, 'live.backups', 2).map((b, i) => handle(b, `live.backups[${i}]`));
    unique([live.primary ?? '', ...backups].map(n => n.toLowerCase()), 'live.backups');
    if (backups.length) live.backups = backups;
  }
  if (raw.selected !== undefined) {
    const selected = handle(raw.selected, 'live.selected').toLowerCase();
    const match = live.backups?.find(n => n.toLowerCase() === selected);
    if (!match) throw new ContentInputError('live.selected', 'оберіть один із резервних акаунтів');
    live.selected = match;
  }
  if (raw.weekly !== undefined) {
    const weekly = list(raw.weekly, 'live.weekly', 7).map((entry, i) => {
      const path = `live.weekly[${i}]`;
      const slot = object(entry, path, ['day', 'time']);
      if (typeof slot.time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(slot.time)) {
        throw new ContentInputError(path + '.time', 'вкажіть час від 00:00 до 23:59');
      }
      return { day: day(slot.day, path + '.day'), time: slot.time };
    });
    unique(weekly.map(s => s.day), 'live.weekly');
    if (weekly.length) live.weekly = weekly.sort((a, b) => a.day - b.day);
  }
  if (raw.cancelled_on !== undefined) {
    if (typeof raw.cancelled_on !== 'string' || !isLocalDateString(raw.cancelled_on)) {
      throw new ContentInputError('live.cancelled_on', 'вкажіть календарну дату РРРР-ММ-ДД');
    }
    live.cancelled_on = raw.cancelled_on;
  }
  return live;
}

const sections = ['hero', 'announcement', 'about', 'live', 'dispatch_days'] as const;

function section(name: typeof sections[number], value: unknown): Content {
  if (value === null) return {};
  switch (name) {
    case 'hero': {
      const raw = object(value, name, ['title', 'intro']);
      const title = text(raw.title, 'hero.title', 80);
      if (!title) throw new ContentInputError('hero.title', 'вкажіть заголовок');
      const intro = raw.intro === undefined ? '' : text(raw.intro, 'hero.intro', 220);
      return { hero: intro ? { title, intro } : { title } };
    }
    case 'announcement':
    case 'about': {
      const clean = text(value, name, name === 'about' ? 2000 : 160, name === 'about');
      return clean ? { [name]: clean } : {};
    }
    case 'dispatch_days': {
      const days = list(value, name, 7).map((v, i) => day(v, `${name}[${i}]`));
      unique(days, name);
      return days.length ? { dispatch_days: days.sort((a, b) => a - b) } : {};
    }
    case 'live': {
      const live = liveOf(value);
      return Object.keys(live).length ? { live } : {};
    }
  }
}

// A bad stored section must not take the shop down or leak unknown fields.
function readContent(raw: unknown): Content {
  const result: Content = {};
  if (!raw || typeof raw !== 'object') return result;
  for (const key of sections) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue;
    try {
      Object.assign(result, section(key, (raw as Record<string, unknown>)[key]));
    } catch (error) {
      if (!(error instanceof ContentInputError)) throw error;
    }
  }
  return result;
}

export function publicStorefront(raw: unknown, profile: string | null, timezone: string, now = new Date()) {
  const { live, ...content } = readContent(raw);
  if (live?.cancelled_on) {
    try {
      if (live.cancelled_on < localDateString(timezone, now)) delete live.cancelled_on;
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      delete live.cancelled_on;
    }
  }
  if (!live || !Object.keys(live).length) {
    return Object.keys(content).length ? { ...content, timezone } : undefined;
  }
  const primary = live.primary ?? (profile && isSocialHandle(profile, 'tiktok') ? profile : null);
  const room = live.selected ?? primary;
  const seen = new Set([room?.toLowerCase()]);
  const alternatives: string[] = [];
  for (const nick of [primary, ...(live.backups ?? [])]) {
    if (!nick || seen.has(nick.toLowerCase())) continue;
    alternatives.push(nick);
    seen.add(nick.toLowerCase());
  }
  return {
    ...content, timezone,
    live: {
      room, alternatives,
      ...(live.weekly && { weekly: live.weekly }),
      ...(live.cancelled_on && { cancelled_on: live.cancelled_on }),
    },
  };
}

const SELECT_CONTENT = `SELECT s.timezone, o.storefront, o.storefront_version
  FROM pos_stores s LEFT JOIN pos_online_store o ON o.store_id = s.id WHERE s.id = $1`;

function state(row: Record<string, unknown>): State {
  return {
    timezone: String(row.timezone || 'Europe/Kyiv'),
    version: Number(row.storefront_version ?? 0),
    storefront: readContent(row.storefront),
  };
}

export async function getStorefrontContent(storeId: number): Promise<State> {
  const { rows } = await pool.query(SELECT_CONTENT, [storeId]);
  return state(rows[0]);
}

/**
 * The editor marks only the shop's today as «без ефіру». A later day could be
 * neither seen nor taken off there, so a write may name no day after tomorrow;
 * a past day is harmless (nobody is shown it) and a stored one is kept.
 */
function assertCancelDate(live: Live | undefined, current: State): void {
  const date = live?.cancelled_on;
  if (!date || date === current.storefront.live?.cancelled_on) return;
  let today: string;
  try {
    today = localDateString(current.timezone);
  } catch (error) {
    if (error instanceof RangeError) return;
    throw error;
  }
  const next = new Date(today + 'T00:00:00Z');
  next.setUTCDate(next.getUTCDate() + 1);
  if (date > next.toISOString().slice(0, 10)) {
    throw new ContentInputError('live.cancelled_on', 'скасувати ефір можна лише на сьогодні');
  }
}

export async function updateStorefrontContent(storeId: number, body: unknown): Promise<State> {
  const { version, changes } = object(body, 'body', ['version', 'changes']);
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0) {
    throw new ContentInputError('version', 'вкажіть цілу невід’ємну версію');
  }
  const patch = object(changes, 'changes', [...sections]);
  const keys = Object.keys(patch) as Array<typeof sections[number]>;
  if (!keys.length) throw new ContentInputError('changes', 'вкажіть зміни');
  const normalized: Content = {};
  for (const key of keys) Object.assign(normalized, section(key, patch[key]));

  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query('INSERT INTO pos_online_store (store_id) VALUES ($1) ON CONFLICT (store_id) DO NOTHING', [storeId]);
    const { rows } = await db.query(
      `SELECT s.timezone, o.storefront, o.storefront_version FROM pos_online_store o
       JOIN pos_stores s ON s.id = o.store_id WHERE o.store_id = $1 FOR UPDATE OF o`, [storeId]
    );
    const current = state(rows[0]);
    assertCancelDate(normalized.live, current);
    // Compare before checking the version: an acknowledgement can be lost.
    // A clear also removes a stored section that readContent skipped as invalid.
    const changed = keys.some(key => key in normalized
      ? !isDeepStrictEqual(normalized[key], current.storefront[key])
      : Object.prototype.hasOwnProperty.call(rows[0].storefront, key));
    if (changed) {
      if (version !== current.version) throw new ContentConflict(current);
      // Preserve untouched sections even if a newer writer knows more keys.
      await db.query(
        `UPDATE pos_online_store SET storefront = (storefront - $2::text[]) || $3::jsonb,
         storefront_version = storefront_version + 1, updated_at = NOW() WHERE store_id = $1`,
        [storeId, keys, JSON.stringify(normalized)]
      );
      current.version++;
      for (const key of keys) delete current.storefront[key];
      Object.assign(current.storefront, normalized);
    }
    await db.query('COMMIT');
    return current;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}
