// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/delivery/settings.service.ts — a store's own delivery accounts (track ДС, ДС1).
//
// One Nova Poshta key and one sender per STORE, encrypted, shared by the
// broadcast (`tiktok-live`) and the website (`online-store`). Before this the
// key lived in plain text in the LIVE side's `user_settings`, per TikTok
// account; it stays there as the fallback the broadcast reads for a store with
// no row here, and `copyLiveNovaPoshtaKeys()` moves an existing one over once.
//
// Rules that are easy to get backwards:
// - the key never leaves the server — views carry `secrets_set`, the address
//   directories are asked through this backend, never from a browser;
// - `api_key`: absent = keep, null/blank = clear, «***» (an old form echoing a
//   mask) = keep — the rule of `saveUserSettings`;
// - a store sees any of this only while it runs one of `DELIVERY_MODULES`;
// - the broadcast prefers the store's key and falls back to `user_settings`,
//   and a key that cannot be decrypted (a rotated `POS_SECRETS_KEY`) is a
//   fallback too, never a failed broadcast.

import { pool } from '../../db.js';
import { logger } from '../../logger.js';
import {
  decryptSecrets,
  encryptSecrets,
  isSecretsKeyConfigured,
} from '../core/secrets.js';
import { createNovaPoshtaClient, type NovaPoshtaClient } from '../../novaposhta.js';

export const DELIVERY_CARRIERS = ['novaposhta', 'ukrposhta'] as const;
export type DeliveryCarrier = (typeof DELIVERY_CARRIERS)[number];

/** The modules whose stores see «Доставка» (Д2): either one is enough. */
export const DELIVERY_MODULES = ['tiktok-live', 'online-store'] as const;

/** A refusal in the owner's words — 400. */
export class DeliveryInputError extends Error {}
/** The server has no `POS_SECRETS_KEY`, so a key cannot be stored — 503. */
export class DeliverySecretsUnavailableError extends Error {}

/** Who sends the parcels. Nova Poshta's own references plus the words shown. */
export interface NovaPoshtaSenderSettings {
  counterparty_ref?: string;
  contact_ref?: string;
  city_ref?: string;
  warehouse_ref?: string;
  name?: string;
  phone?: string;
  city_name?: string;
  warehouse_name?: string;
  /**
   * The store has a contract with Nova Poshta, so a waybill may carry
   * «Контроль оплати» (money straight to the account). Absent = no contract:
   * only «Грошовий переказ», which any account may send.
   */
  payment_control?: boolean;
}

export interface DeliverySettingsView {
  novaposhta: { secrets_set: boolean; sender: NovaPoshtaSenderSettings };
}

const REF_FIELDS = ['counterparty_ref', 'contact_ref', 'city_ref', 'warehouse_ref'] as const;
const TEXT_FIELDS = ['name', 'phone', 'city_name', 'warehouse_name'] as const;
const FLAG_FIELDS = ['payment_control'] as const;
const SENDER_FIELDS = new Set<string>([...REF_FIELDS, ...TEXT_FIELDS, ...FLAG_FIELDS]);
/** Nova Poshta's references are UUIDs. */
const REF_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MASK_PLACEHOLDER = '***';
const MAX_KEY_LENGTH = 200;
const MAX_TEXT_LENGTH = 200;

/** What a log may say about a failure: its words, never an object that might carry a request. */
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function aadProvider(carrier: DeliveryCarrier): string {
  return `delivery:${carrier}`;
}

function ownKey(obj: unknown, key: string): boolean {
  return !!obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, key);
}

/** Does this store run a module that ships parcels? */
export async function deliveryAvailable(storeId: number): Promise<boolean> {
  const { rows } = await pool.query(`SELECT module_remotes FROM pos_stores WHERE id = $1`, [storeId]);
  const remotes = rows[0]?.module_remotes;
  return DELIVERY_MODULES.some((id) => ownKey(remotes, id));
}

/**
 * Check a sender as the owner's form sends it. The whole object replaces the
 * stored one (a form that cleared a field must be able to say so); `null`
 * clears it. Every refusal is a sentence.
 */
export function normalizeSender(input: unknown): NovaPoshtaSenderSettings {
  if (input === null) return {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new DeliveryInputError('Відправник має бути об\'єктом.');
  }
  const out: NovaPoshtaSenderSettings = {};
  for (const [key, raw] of Object.entries(input as Record<string, unknown>)) {
    if (!SENDER_FIELDS.has(key)) {
      throw new DeliveryInputError(`Невідоме поле відправника: ${key}.`);
    }
    if (raw === null || raw === undefined || raw === '') continue;
    if ((FLAG_FIELDS as readonly string[]).includes(key)) {
      if (typeof raw !== 'boolean') throw new DeliveryInputError(`Поле відправника ${key} — так або ні.`);
      if (raw) (out as Record<string, boolean>)[key] = true;
      continue;
    }
    if (typeof raw !== 'string') {
      throw new DeliveryInputError(`Поле відправника ${key} має бути текстом.`);
    }
    const value = raw.trim();
    if (!value) continue;
    if ((REF_FIELDS as readonly string[]).includes(key) && !REF_RE.test(value)) {
      throw new DeliveryInputError(`Поле ${key} — це посилання Нової Пошти, а не довільний текст.`);
    }
    if (value.length > MAX_TEXT_LENGTH) {
      throw new DeliveryInputError(`Поле відправника ${key} задовге.`);
    }
    if (key === 'phone' && !/^\+?[\d\s()-]{9,20}$/.test(value)) {
      throw new DeliveryInputError('Телефон відправника — лише цифри, як у кабінеті Нової Пошти.');
    }
    (out as Record<string, string>)[key] = value;
  }
  return out;
}

/** `undefined` → keep, null/blank → clear, «***» → keep, else set. */
function keyPatch(value: unknown): { set: true; value: string | null } | null {
  if (value === undefined) return null;
  if (value === null) return { set: true, value: null };
  if (typeof value !== 'string') throw new DeliveryInputError('Ключ API має бути текстом.');
  const trimmed = value.trim();
  if (!trimmed) return { set: true, value: null };
  if (trimmed === MASK_PLACEHOLDER) return null;
  if (trimmed.length > MAX_KEY_LENGTH) throw new DeliveryInputError('Ключ API задовгий.');
  if (/\s/.test(trimmed)) throw new DeliveryInputError('У ключі API не буває пробілів.');
  return { set: true, value: trimmed };
}

interface StoredRow {
  secrets_encrypted: Buffer | null;
  sender: NovaPoshtaSenderSettings;
}

async function readRow(storeId: number, carrier: DeliveryCarrier): Promise<StoredRow | null> {
  const { rows } = await pool.query(
    `SELECT secrets_encrypted, sender FROM pos_delivery_settings WHERE store_id = $1 AND carrier = $2`,
    [storeId, carrier]
  );
  if (!rows[0]) return null;
  return {
    secrets_encrypted: rows[0].secrets_encrypted ?? null,
    sender: (rows[0].sender ?? {}) as NovaPoshtaSenderSettings,
  };
}

export async function getDeliveryView(storeId: number): Promise<DeliverySettingsView> {
  const np = await readRow(storeId, 'novaposhta');
  return {
    novaposhta: {
      secrets_set: Boolean(np?.secrets_encrypted),
      sender: np?.sender ?? {},
    },
  };
}

function encryptKey(storeId: number, carrier: DeliveryCarrier, key: string): Buffer {
  if (!isSecretsKeyConfigured()) {
    throw new DeliverySecretsUnavailableError(
      'Сервер не може зберегти ключ: не налаштовано шифрування (POS_SECRETS_KEY).'
    );
  }
  return encryptSecrets(storeId, aadProvider(carrier), { api_key: key });
}

/**
 * The owner's save. `api_key` follows {@link keyPatch}; `sender`, when present,
 * replaces the stored sender wholesale. Nothing is written for a body that
 * changes nothing.
 */
export async function saveNovaPoshta(
  storeId: number,
  body: { api_key?: unknown; sender?: unknown }
): Promise<DeliverySettingsView> {
  const key = keyPatch(body.api_key);
  const sender = body.sender === undefined ? undefined : normalizeSender(body.sender);
  if (!key && sender === undefined) return getDeliveryView(storeId);

  const encrypted = key?.value ? encryptKey(storeId, 'novaposhta', key.value) : null;
  await pool.query(
    `INSERT INTO pos_delivery_settings (store_id, carrier, secrets_encrypted, sender)
     VALUES ($1, 'novaposhta', $2, COALESCE($3::jsonb, '{}'::jsonb))
     ON CONFLICT (store_id, carrier) DO UPDATE SET
       secrets_encrypted = CASE WHEN $4 THEN EXCLUDED.secrets_encrypted
                                ELSE pos_delivery_settings.secrets_encrypted END,
       sender = CASE WHEN $3::jsonb IS NULL THEN pos_delivery_settings.sender
                     ELSE $3::jsonb END,
       updated_at = NOW()`,
    [storeId, encrypted, sender === undefined ? null : JSON.stringify(sender), key !== null]
  );
  // A key taken away here is taken away from the broadcast too: it falls back
  // to the LIVE user's own copy for a store without a key, and that copy is
  // the very key the boot moved here — a leaked key would go on working.
  if (key && key.value === null) await clearLiveNovaPoshtaKeys(storeId);
  return getDeliveryView(storeId);
}

/** The LIVE users this store broadcasts as — the bridge, `live_tiktok_username`. */
async function liveUsersOfStore(storeId: number): Promise<number[]> {
  if (!(await liveSchemaPresent())) return [];
  const { rows } = await pool.query(
    `SELECT u.id
       FROM pos_stores s
       JOIN users u ON u.tiktok_username = BTRIM(s.live_tiktok_username)
      WHERE s.id = $1`,
    [storeId]
  );
  return rows.map((r) => Number(r.id));
}

async function clearLiveNovaPoshtaKeys(storeId: number): Promise<void> {
  const users = await liveUsersOfStore(storeId);
  if (users.length === 0) return;
  await pool.query(`UPDATE user_settings SET novaposhta_api_key = NULL WHERE user_id = ANY($1::bigint[])`, [users]);
  logger.info('Delivery: the Nova Poshta key was cleared on the store and on its broadcast', { storeId, users: users.length });
}

/** The store's own key, or null — also when it cannot be decrypted. */
export async function novaPoshtaKey(storeId: number): Promise<string | null> {
  const row = await readRow(storeId, 'novaposhta');
  if (!row?.secrets_encrypted) return null;
  try {
    const secrets = decryptSecrets(storeId, aadProvider('novaposhta'), row.secrets_encrypted);
    return secrets.api_key?.trim() || null;
  } catch (error) {
    logger.warn('Delivery: the store\'s Nova Poshta key cannot be decrypted', { storeId, error: errorText(error) });
    return null;
  }
}

/** The store's Nova Poshta sender as saved, `{}` when none. */
export async function novaPoshtaSenderOf(storeId: number): Promise<NovaPoshtaSenderSettings> {
  return (await readRow(storeId, 'novaposhta'))?.sender ?? {};
}

/** A client on the store's own key, or null when the store has none. */
export async function novaPoshtaForStore(
  storeId: number,
  apiKey?: string | null
): Promise<NovaPoshtaClient | null> {
  const key = apiKey?.trim() || (await novaPoshtaKey(storeId));
  if (!key) return null;
  const sender = (await readRow(storeId, 'novaposhta'))?.sender ?? {};
  return createNovaPoshtaClient({
    novaposhta_api_key: key,
    novaposhta_merchant_name: sender.name ?? null,
  });
}

/** The store a LIVE user broadcasts for — the one bridge, `live_tiktok_username`. */
export async function storesOfLiveUser(userId: number): Promise<number[]> {
  if (!(await liveSchemaPresent())) return [];
  const { rows } = await pool.query(
    `SELECT s.id
       FROM pos_stores s
       JOIN users u ON u.tiktok_username = BTRIM(s.live_tiktok_username)
      WHERE u.id = $1
      ORDER BY s.id`,
    [userId]
  );
  return rows.map((r) => Number(r.id));
}

/**
 * The Nova Poshta credentials a broadcast runs on: the store's own key and
 * sender name where the store has them, else what `user_settings` holds.
 */
export async function liveNovaPoshtaCredentials(
  userId: number,
  fallback: { novaposhta_api_key?: string | null; novaposhta_merchant_name?: string | null }
): Promise<{ novaposhta_api_key: string | null; novaposhta_merchant_name: string | null }> {
  const fromUser = {
    novaposhta_api_key: fallback.novaposhta_api_key ?? null,
    novaposhta_merchant_name: fallback.novaposhta_merchant_name ?? null,
  };
  try {
    for (const storeId of await storesOfLiveUser(userId)) {
      const key = await novaPoshtaKey(storeId);
      if (!key) continue;
      const sender = (await readRow(storeId, 'novaposhta'))?.sender ?? {};
      return {
        novaposhta_api_key: key,
        novaposhta_merchant_name: sender.name ?? fromUser.novaposhta_merchant_name,
      };
    }
  } catch (error) {
    // The broadcast never fails because the store's copy could not be read.
    logger.warn('Delivery: falling back to the LIVE user\'s own Nova Poshta settings', { userId, error: errorText(error) });
  }
  return fromUser;
}

/**
 * Keep the stores' copy in step with an edit made on the broadcast's own
 * settings (`PUT /live/settings`) until ДС2 moves those fields to «Доставка».
 * Every store bridged to this LIVE user gets it — the broadcast reads the
 * first of them that has a key, so a copy in one store and a stale key in
 * another would be a stale broadcast. The name lands in `sender.name`,
 * leaving the rest of the sender alone.
 *
 * The broadcast prefers a store's key, so a copy that could NOT follow the
 * edit must not stay behind either: the store's key is then dropped, and the
 * broadcast falls back to the `user_settings` row that has just been saved.
 */
export async function mirrorLiveNovaPoshta(
  userId: number,
  sessionStoreId: number,
  patch: { novaposhta_api_key?: unknown; novaposhta_merchant_name?: unknown }
): Promise<void> {
  let stores: number[] = [sessionStoreId];
  try {
    stores = [...new Set([sessionStoreId, ...(await storesOfLiveUser(userId))])];
  } catch (error) {
    logger.warn('Delivery: the stores of a broadcast could not be read; mirroring to the session\'s store only', {
      userId,
      error: errorText(error),
    });
  }
  for (const storeId of stores) {
    try {
      await mirrorLiveNovaPoshtaOrThrow(storeId, patch);
    } catch (error) {
      // The broadcast's own save already happened; a store copy that could
      // not follow is dropped rather than left to win with the old key.
      logger.warn('Delivery: the store\'s Nova Poshta copy did not follow a LIVE settings edit', {
        storeId,
        error: errorText(error),
      });
      if (mirrorKeyPatch(patch.novaposhta_api_key)) await dropStoreKey(storeId);
    }
  }
}

/**
 * The key as `PUT /live/settings` carries it, read as leniently as
 * `saveUserSettings` reads it — the copy must follow what was saved there, not
 * refuse what the broadcast accepted: absent = keep, null/blank = clear,
 * «***» = keep, else the trimmed text.
 */
function mirrorKeyPatch(value: unknown): { set: true; value: string | null } | null {
  if (value === undefined) return null;
  if (value === null) return { set: true, value: null };
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return { set: true, value: null };
  if (trimmed === MASK_PLACEHOLDER) return null;
  return { set: true, value: trimmed };
}

/** The store's key goes; the broadcast falls back to the LIVE user's own. */
async function dropStoreKey(storeId: number): Promise<void> {
  try {
    await pool.query(
      `UPDATE pos_delivery_settings SET secrets_encrypted = NULL, updated_at = NOW()
        WHERE store_id = $1 AND carrier = 'novaposhta'`,
      [storeId]
    );
  } catch (error) {
    logger.error('Delivery: a stale Nova Poshta key could not be dropped from the store', {
      storeId,
      error: errorText(error),
    });
  }
}

async function mirrorLiveNovaPoshtaOrThrow(
  storeId: number,
  patch: { novaposhta_api_key?: unknown; novaposhta_merchant_name?: unknown }
): Promise<void> {
  const key = mirrorKeyPatch(patch.novaposhta_api_key);
  const nameGiven = patch.novaposhta_merchant_name !== undefined;
  if (!key && !nameGiven) return;
  if (key?.value && !isSecretsKeyConfigured()) {
    // No copy can be kept, and an older one must not win over the new key.
    logger.warn('Delivery: POS_SECRETS_KEY is not set, the store keeps no copy of the Nova Poshta key', { storeId });
    await dropStoreKey(storeId);
    return;
  }
  const rawName = patch.novaposhta_merchant_name;
  const name = typeof rawName === 'string' ? rawName.trim() : '';
  const encrypted = key?.value ? encryptKey(storeId, 'novaposhta', key.value) : null;
  await pool.query(
    `INSERT INTO pos_delivery_settings (store_id, carrier, secrets_encrypted, sender)
     VALUES ($1, 'novaposhta', $2,
             CASE WHEN $4 AND $3 <> '' THEN jsonb_build_object('name', $3::text) ELSE '{}'::jsonb END)
     ON CONFLICT (store_id, carrier) DO UPDATE SET
       secrets_encrypted = CASE WHEN $5 THEN EXCLUDED.secrets_encrypted
                                ELSE pos_delivery_settings.secrets_encrypted END,
       sender = CASE WHEN NOT $4 THEN pos_delivery_settings.sender
                     WHEN $3 = '' THEN pos_delivery_settings.sender - 'name'
                     ELSE pos_delivery_settings.sender || jsonb_build_object('name', $3::text) END,
       updated_at = NOW()`,
    [storeId, encrypted, name, nameGiven, key !== null]
  );
}

async function liveSchemaPresent(): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT to_regclass('users') IS NOT NULL AND to_regclass('user_settings') IS NOT NULL AS ok`
  );
  return rows[0]?.ok === true;
}

/**
 * Move every broadcast's Nova Poshta key onto its store once. Idempotent: a
 * store that already has its own row is left alone, and `user_settings` is
 * never changed. Returns how many stores got a key. `onlyStores` — these
 * stores only (a test on a shared database must not write into the others').
 */
export async function copyLiveNovaPoshtaKeys(onlyStores?: readonly number[]): Promise<number> {
  if (!isSecretsKeyConfigured()) return 0;
  if (!(await liveSchemaPresent())) return 0;
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (s.id) s.id AS store_id,
            us.novaposhta_api_key AS api_key,
            us.novaposhta_merchant_name AS merchant_name
       FROM pos_stores s
       JOIN users u ON u.tiktok_username = BTRIM(s.live_tiktok_username)
       JOIN user_settings us ON us.user_id = u.id
      WHERE NULLIF(BTRIM(us.novaposhta_api_key), '') IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM pos_delivery_settings d
                         WHERE d.store_id = s.id AND d.carrier = 'novaposhta')
        AND ($1::bigint[] IS NULL OR s.id = ANY($1::bigint[]))
      ORDER BY s.id, u.id`,
    [onlyStores ? [...onlyStores] : null]
  );
  let copied = 0;
  for (const row of rows) {
    const storeId = Number(row.store_id);
    const name = typeof row.merchant_name === 'string' ? row.merchant_name.trim() : '';
    const encrypted = encryptKey(storeId, 'novaposhta', String(row.api_key).trim());
    const result = await pool.query(
      `INSERT INTO pos_delivery_settings (store_id, carrier, secrets_encrypted, sender)
       VALUES ($1, 'novaposhta', $2, CASE WHEN $3 <> '' THEN jsonb_build_object('name', $3::text) ELSE '{}'::jsonb END)
       ON CONFLICT (store_id, carrier) DO NOTHING`,
      [storeId, encrypted, name]
    );
    copied += result.rowCount ?? 0;
  }
  if (copied > 0) logger.info('Delivery: Nova Poshta keys moved onto their stores', { copied });
  return copied;
}
