// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/acquiring/settings.service.ts — a store's card acquirer: its keys,
// the proof they work, and the switch (track ОП, phase ОП2-А; migration 151,
// TechDocs/POS_ONLINE_PAYMENT.md §15.1–§15.4).
//
// Rules that are easy to get backwards:
// - the keys never leave the server: the view says `secrets_set` and a masked
//   public key, and nothing here logs a key or an object that could hold one;
// - the keys are a PAIR: a save that names one names both, and «***» (a form
//   echoing the mask) keeps the stored pair;
// - `testing` is the server's word, from the keys: both `sandbox_…` is a test
//   pair, neither is a real one, one of each is refused — so a test key can
//   never pass for a real one;
// - new keys are unproved: `checked_at` is cleared and the switch goes off;
//   `enabled` can be set only on keys the acquirer accepted (`checkKeys`);
// - in the first version card payment does not run where the ПРРО works in
//   offline mode or the store has a second register (ОП-Д14): the switch is
//   refused, and a store that turns either on later simply stops offering it
//   (`blocked`) — the stored switch is not rewritten behind the owner's back.

import { pool } from '../../db.js';
import { decryptSecrets, encryptSecrets, isSecretsKeyConfigured, SECRETS_KEY_VERSION } from '../core/secrets.js';
import { activeRegisters } from '../fiscal/routing.js';
import { AcquiringError } from './errors.js';
import { liqpayProvider } from './providers/liqpay/index.js';
import type { AcquiringCredentials, AcquiringProvider, AcquiringProviderId } from './types.js';

/** The module whose key in `module_remotes` opens everything of track ОП. */
export const ONLINE_PAY_MODULE = 'online-pay';
/** …and the one it works on: the website's orders. */
const ONLINE_STORE_MODULE = 'online-store';

const PROVIDERS: Readonly<Record<AcquiringProviderId, AcquiringProvider>> = { liqpay: liqpayProvider };
const DEFAULT_PROVIDER: AcquiringProviderId = 'liqpay';

const SANDBOX_PREFIX = 'sandbox_';
const MASK_PLACEHOLDER = '***';
const MAX_KEY_LENGTH = 200;
const NOTE_MAX = 500;
const PROBE_TIMEOUT_MS = 15_000;

/** A refusal in the owner's words — 400. */
export class AcquiringInputError extends Error {}
/** The server has no `POS_SECRETS_KEY` (or cannot read a stored envelope) — 503. */
export class AcquiringSecretsUnavailableError extends Error {}
/** A refusal that is about the store's state, not the form — 409, with a code. */
export class AcquiringConflictError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
  }
}

/** Why card payment is not offered although it may be switched on. */
export type AcquiringBlock = 'prro_offline_mode' | 'second_register';

const BLOCK_WORDS: Readonly<Record<AcquiringBlock, string>> = {
  prro_offline_mode:
    'Оплата карткою на сайті поки не працює разом з офлайн-режимом ПРРО: чек онлайн-оплати реєструє сервер, а в офлайн-режимі — лише каса. Вимкніть офлайн-режим у налаштуваннях ПРРО.',
  second_register:
    'Оплата карткою на сайті поки не працює в магазині з другою касою: одне замовлення могло б стати двома чеками й двома платежами.',
};

/** The owner's note that the shop's MCC was checked for the state child payment cards (§3.2). */
export interface AcquiringPrograms {
  /** Four digits, as LiqPay's cabinet or the bank shows it. */
  mcc?: string;
  /** `YYYY-MM-DD` — the day the owner checked it. */
  mcc_checked_on?: string;
  note?: string;
}

export interface AcquiringSettingsView {
  provider: AcquiringProviderId;
  title: string;
  /** The owner's switch, as stored. */
  enabled: boolean;
  secrets_set: boolean;
  /** «sandbox_i…4f» — enough to recognise a pair, never enough to use it. */
  public_key: string | null;
  /** Both keys are `sandbox_…`: payments are LiqPay's test, no money, no receipt. */
  testing: boolean;
  /** The last time the acquirer accepted these keys; null = not proved. */
  checked_at: string | null;
  programs: AcquiringPrograms;
  /** Why card payment is not offered right now although switched on; null = nothing stops it. */
  blocked: { code: AcquiringBlock; text: string } | null;
  /** Switched on, proved, not blocked: the storefront offers card payment. */
  ready: boolean;
}

function ownKey(obj: unknown, key: string): boolean {
  return !!obj && typeof obj === 'object' && !Array.isArray(obj) && Object.prototype.hasOwnProperty.call(obj, key);
}

function aadProvider(provider: AcquiringProviderId): string {
  return `acquiring:${provider}`;
}

function providerOf(raw: unknown): AcquiringProviderId {
  return typeof raw === 'string' && ownKey(PROVIDERS, raw) ? (raw as AcquiringProviderId) : DEFAULT_PROVIDER;
}

/** Does this store run card payment on its website at all (both modules' keys)? */
export async function onlinePayConnected(storeId: number): Promise<boolean> {
  const { rows } = await pool.query(`SELECT module_remotes FROM pos_stores WHERE id = $1`, [storeId]);
  const remotes = rows[0]?.module_remotes;
  return ownKey(remotes, ONLINE_PAY_MODULE) && ownKey(remotes, ONLINE_STORE_MODULE);
}

/** «sandbox_i…4f», «i0…4f». */
export function maskPublicKey(key: string): string {
  const head = key.startsWith(SANDBOX_PREFIX) ? key.slice(0, SANDBOX_PREFIX.length + 1) : key.slice(0, 2);
  if (key.length <= head.length + 2) return `${head}…`;
  return `${head}…${key.slice(-2)}`;
}

/** Test pair, real pair, or a refusal for one of each. */
export function testingOfPair(publicKey: string, privateKey: string): boolean {
  const a = publicKey.startsWith(SANDBOX_PREFIX);
  const b = privateKey.startsWith(SANDBOX_PREFIX);
  if (a !== b) {
    throw new AcquiringInputError(
      'Ключі з різних пар: один тестовий (sandbox_…), другий справжній. Скопіюйте обидва з одного розділу кабінету LiqPay.'
    );
  }
  return a;
}

function cleanKey(raw: unknown, what: string): string {
  if (typeof raw !== 'string') throw new AcquiringInputError(`${what}: очікується текст.`);
  const key = raw.trim();
  if (!key) throw new AcquiringInputError(`${what}: порожній.`);
  if (key.length > MAX_KEY_LENGTH) throw new AcquiringInputError(`${what}: задовгий.`);
  if (/\s/.test(key)) throw new AcquiringInputError(`${what}: у ключі не буває пробілів.`);
  return key;
}

type KeysPatch = { kind: 'keep' } | { kind: 'clear' } | { kind: 'set'; publicKey: string; privateKey: string };

/**
 * `public_key` / `private_key` of a save: both absent or «***» = keep; both
 * null or blank = clear; both typed = replace; anything else is a refusal.
 */
export function keysPatch(body: { public_key?: unknown; private_key?: unknown }): KeysPatch {
  const kind = (value: unknown): 'keep' | 'clear' | 'set' => {
    if (value === undefined) return 'keep';
    if (value === null) return 'clear';
    if (typeof value === 'string' && value.trim() === MASK_PLACEHOLDER) return 'keep';
    if (typeof value === 'string' && value.trim() === '') return 'clear';
    return 'set';
  };
  const pub = kind(body.public_key);
  const priv = kind(body.private_key);
  if (pub === 'keep' && priv === 'keep') return { kind: 'keep' };
  if (pub === 'clear' && priv === 'clear') return { kind: 'clear' };
  if (pub === 'set' && priv === 'set') {
    return {
      kind: 'set',
      publicKey: cleanKey(body.public_key, 'Публічний ключ'),
      privateKey: cleanKey(body.private_key, 'Приватний ключ'),
    };
  }
  if (pub === 'clear' || priv === 'clear') {
    throw new AcquiringInputError('Ключі прибираються лише разом: очистьте обидва поля.');
  }
  throw new AcquiringInputError('Ключі — це пара: введіть і публічний, і приватний ключ.');
}

/** The owner's note of the MCC check, replaced wholesale; null clears it. */
export function normalizePrograms(raw: unknown): AcquiringPrograms {
  if (raw === null) return {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AcquiringInputError('Відмітка про MCC має бути об\'єктом.');
  }
  const out: AcquiringPrograms = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (value === null || value === undefined || value === '') continue;
    if (typeof value !== 'string') throw new AcquiringInputError(`Поле ${key}: очікується текст.`);
    const text = value.trim();
    if (!text) continue;
    if (key === 'mcc') {
      if (!/^\d{4}$/.test(text)) throw new AcquiringInputError('MCC — чотири цифри, як у кабінеті банку.');
      out.mcc = text;
    } else if (key === 'mcc_checked_on') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(`${text}T00:00:00Z`))) {
        throw new AcquiringInputError('Дата перевірки MCC — у форматі РРРР-ММ-ДД.');
      }
      out.mcc_checked_on = text;
    } else if (key === 'note') {
      if (text.length > NOTE_MAX) throw new AcquiringInputError(`Примітка: не довше ${NOTE_MAX} символів.`);
      out.note = text;
    } else {
      throw new AcquiringInputError(`Невідоме поле відмітки: ${key}.`);
    }
  }
  return out;
}

function readPrograms(raw: unknown): AcquiringPrograms {
  try {
    return normalizePrograms(raw ?? null);
  } catch {
    return {};
  }
}

interface StoredRow {
  provider: AcquiringProviderId;
  enabled: boolean;
  secrets: Buffer | null;
  testing: boolean;
  checked_at: Date | null;
  programs: AcquiringPrograms;
}

async function readRow(storeId: number): Promise<StoredRow | null> {
  const { rows } = await pool.query(
    `SELECT provider, enabled, secrets_encrypted, testing, checked_at, programs
     FROM pos_acquiring_settings WHERE store_id = $1`,
    [storeId]
  );
  const row = rows[0];
  if (!row) return null;
  return {
    provider: providerOf(row.provider),
    enabled: row.enabled === true,
    secrets: row.secrets_encrypted ?? null,
    testing: row.testing === true,
    checked_at: row.checked_at ?? null,
    programs: readPrograms(row.programs),
  };
}

/** What stops card payment in this store regardless of the switch (ОП-Д14). */
export async function acquiringBlock(storeId: number): Promise<AcquiringBlock | null> {
  const { rows } = await pool.query(
    `SELECT enabled, offline_mode FROM pos_fiscal_settings WHERE store_id = $1`,
    [storeId]
  );
  if (rows[0]?.enabled === true && rows[0]?.offline_mode === true) return 'prro_offline_mode';
  if ((await activeRegisters(pool, storeId)).size > 0) return 'second_register';
  return null;
}

function decrypt(storeId: number, row: StoredRow): { publicKey: string; privateKey: string } | null {
  if (!row.secrets) return null;
  let bag: Record<string, string>;
  try {
    bag = decryptSecrets(storeId, aadProvider(row.provider), row.secrets);
  } catch {
    // A rotated or missing POS_SECRETS_KEY: the keys are as good as absent.
    return null;
  }
  if (!bag.public_key || !bag.private_key) return null;
  return { publicKey: bag.public_key, privateKey: bag.private_key };
}

export async function getAcquiringView(storeId: number): Promise<AcquiringSettingsView> {
  const row = await readRow(storeId);
  const provider = row?.provider ?? DEFAULT_PROVIDER;
  const keys = row ? decrypt(storeId, row) : null;
  const block = await acquiringBlock(storeId);
  const enabled = row?.enabled === true;
  return {
    provider,
    title: PROVIDERS[provider].title,
    enabled,
    secrets_set: Boolean(row?.secrets),
    public_key: keys ? maskPublicKey(keys.publicKey) : null,
    testing: row?.testing === true,
    checked_at: row?.checked_at ? row.checked_at.toISOString() : null,
    programs: row?.programs ?? {},
    blocked: block ? { code: block, text: BLOCK_WORDS[block] } : null,
    ready: enabled && Boolean(keys) && Boolean(row?.checked_at) && !block,
  };
}

/**
 * The store's keys for a call to the acquirer, or null when card payment is
 * not ready there (no module, off, unproved, blocked, keys unreadable).
 */
export async function acquiringForStore(storeId: number): Promise<{
  provider: AcquiringProvider;
  creds: AcquiringCredentials;
  testing: boolean;
} | null> {
  if (!(await onlinePayConnected(storeId))) return null;
  const row = await readRow(storeId);
  if (!row?.enabled || !row.checked_at) return null;
  if (await acquiringBlock(storeId)) return null;
  const keys = decrypt(storeId, row);
  if (!keys) return null;
  return {
    provider: PROVIDERS[row.provider],
    creds: { public_key: keys.publicKey, private_key: keys.privateKey },
    testing: row.testing,
  };
}

/**
 * SQL that is true for a store `<alias>.id` where card payment on the website
 * is ready — switched on, keys proved, the module connected. The ПРРО blocks
 * (ОП-Д14) are read by `acquiringBlock`; a storefront that offers card
 * payment still refuses it at «Оплатити» when blocked.
 */
export function acquiringReadySql(storeAlias: string): string {
  return `(EXISTS (SELECT 1 FROM pos_acquiring_settings a
                   WHERE a.store_id = ${storeAlias}.id AND a.enabled
                     AND a.secrets_encrypted IS NOT NULL AND a.checked_at IS NOT NULL)
           AND (${storeAlias}.module_remotes ? '${ONLINE_PAY_MODULE}'))`;
}

function encryptPair(storeId: number, provider: AcquiringProviderId, publicKey: string, privateKey: string): Buffer {
  if (!isSecretsKeyConfigured()) {
    throw new AcquiringSecretsUnavailableError(
      'Сервер не може зберегти ключі: не налаштовано шифрування (POS_SECRETS_KEY).'
    );
  }
  return encryptSecrets(storeId, aadProvider(provider), { public_key: publicKey, private_key: privateKey });
}

export interface AcquiringPatch {
  public_key?: unknown;
  private_key?: unknown;
  enabled?: unknown;
  programs?: unknown;
}

/**
 * The owner's save. Absent fields keep what is stored; the whole save is
 * refused when one field is wrong. New keys are unproved, so they switch card
 * payment off until `checkKeys`; switching on needs proved keys and nothing
 * blocking it.
 */
export async function saveAcquiring(
  storeId: number,
  staffId: number,
  body: AcquiringPatch
): Promise<AcquiringSettingsView> {
  const keys = keysPatch(body);
  const programs = body.programs === undefined ? undefined : normalizePrograms(body.programs);
  if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
    throw new AcquiringInputError('Перемикач оплати: так або ні.');
  }
  const wantOn = body.enabled === true;

  const current = await readRow(storeId);
  const provider = current?.provider ?? DEFAULT_PROVIDER;
  let secrets: Buffer | null = current?.secrets ?? null;
  let testing = current?.testing ?? false;
  let checkedAt: Date | null = current?.checked_at ?? null;
  let enabled = body.enabled === undefined ? current?.enabled === true : wantOn;

  if (keys.kind === 'set') {
    testing = testingOfPair(keys.publicKey, keys.privateKey);
    const stored = current ? decrypt(storeId, current) : null;
    const same = stored?.publicKey === keys.publicKey && stored?.privateKey === keys.privateKey;
    if (!same) {
      secrets = encryptPair(storeId, provider, keys.publicKey, keys.privateKey);
      checkedAt = null;
      if (!wantOn) enabled = false;
    }
  } else if (keys.kind === 'clear') {
    secrets = null;
    testing = false;
    checkedAt = null;
    enabled = false;
  }

  if (wantOn) {
    if (!secrets) {
      throw new AcquiringConflictError('Спершу введіть ключі LiqPay.', 'keys_missing');
    }
    if (!checkedAt) {
      throw new AcquiringConflictError(
        'Спершу перевірте ключі: кнопка «Перевірити ключі» — тоді оплату можна ввімкнути.',
        'keys_unchecked'
      );
    }
    const block = await acquiringBlock(storeId);
    if (block) throw new AcquiringConflictError(BLOCK_WORDS[block], block);
  }

  if (keys.kind === 'keep' && programs === undefined && body.enabled === undefined) {
    return getAcquiringView(storeId);
  }

  await pool.query(
    `INSERT INTO pos_acquiring_settings
       (store_id, provider, enabled, secrets_encrypted, secrets_key_version, testing, checked_at, programs, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8::jsonb, '{}'::jsonb), $9)
     ON CONFLICT (store_id) DO UPDATE SET
       enabled = EXCLUDED.enabled,
       secrets_encrypted = EXCLUDED.secrets_encrypted,
       secrets_key_version = EXCLUDED.secrets_key_version,
       testing = EXCLUDED.testing,
       checked_at = EXCLUDED.checked_at,
       programs = COALESCE($8::jsonb, pos_acquiring_settings.programs),
       updated_by = EXCLUDED.updated_by,
       updated_at = NOW()`,
    [
      storeId,
      provider,
      enabled,
      secrets,
      secrets ? SECRETS_KEY_VERSION : null,
      testing,
      checkedAt,
      programs === undefined ? null : JSON.stringify(programs),
      staffId,
    ]
  );
  return getAcquiringView(storeId);
}

/**
 * Prove the stored keys against the acquirer (ОП1 `probe`: asks the status of
 * a payment nobody made — nothing is created). On success `checked_at` is now;
 * a refusal clears it and switches card payment off — keys the acquirer turned
 * down must not stay «ready».
 */
export async function checkKeys(storeId: number, staffId: number): Promise<AcquiringSettingsView> {
  const row = await readRow(storeId);
  if (!row?.secrets) throw new AcquiringConflictError('Спершу введіть ключі LiqPay.', 'keys_missing');
  const keys = decrypt(storeId, row);
  if (!keys) {
    throw new AcquiringSecretsUnavailableError(
      'Сервер не може прочитати збережені ключі. Введіть їх ще раз.'
    );
  }
  const provider = PROVIDERS[row.provider];
  try {
    await provider.probe(
      { public_key: keys.publicKey, private_key: keys.privateKey },
      AbortSignal.timeout(PROBE_TIMEOUT_MS)
    );
  } catch (error) {
    if (error instanceof AcquiringError && error.kind === 'auth_rejected') {
      await pool.query(
        `UPDATE pos_acquiring_settings
         SET checked_at = NULL, enabled = false, updated_by = $2, updated_at = NOW()
         WHERE store_id = $1`,
        [storeId, staffId]
      );
      throw new AcquiringConflictError(
        'LiqPay не прийняв ці ключі. Перевірте, що обидва скопійовано з одного магазину в кабінеті LiqPay.',
        'keys_rejected'
      );
    }
    throw error;
  }
  await pool.query(
    `UPDATE pos_acquiring_settings SET checked_at = NOW(), updated_by = $2, updated_at = NOW()
     WHERE store_id = $1`,
    [storeId, staffId]
  );
  return getAcquiringView(storeId);
}
