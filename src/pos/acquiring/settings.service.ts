// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/acquiring/settings.service.ts — a store's card acquirer: its keys,
// the proof they work, and the switch (track ОП, phase ОП2-А; migration 151,
// TechDocs/POS_ONLINE_PAYMENT.md §15.1–§15.4, §15.9).
//
// Rules that are easy to get backwards:
// - the keys never leave the server: the view says `secrets_set` and a masked
//   public key, and nothing here logs a key or an object that could hold one;
// - the keys are a PAIR: a save that names one names both, and «***» (a form
//   echoing the mask) keeps the stored pair;
// - `testing` is the server's word, from the keys: both `sandbox_…` is a test
//   pair, neither is a real one, one of each is refused — so a test key can
//   never pass for a real one. A test pair is offered on the storefront ONLY to
//   whoever brings its test link (`test_token`, ОП-Д18): buyers never pay
//   LiqPay's test, where no money moves;
// - new keys are unproved: `checked_at` is cleared and the switch goes off —
//   a save that brings new keys and «on» together keeps the keys and says the
//   switch is off until they are checked;
// - a check proves the keys it SENT: it writes only while the stored envelope
//   is still the one it read, so keys saved during the check stay unproved;
// - a save reads and writes under one row lock, so it cannot write back a
//   switch or a proof that a check took away meanwhile;
// - the ПРРО's offline mode stops card payment unless the receipt is the
//   till's, at handover (`receipt_at`, ОП-Д19); a second register always stops
//   it (ОП-Д14). The switch is refused, and a store that turns either on later
//   simply stops offering it (`blocked`) — the stored switch is not rewritten
//   behind the owner's back;
// - the state child payment cards (ОП4-А, ОП-Д28) are a promise only the
//   shop's MCC can keep: `programs.child_cards` is accepted only with an MCC of
//   appendix 1 (`child-cards.ts`) and the day it was checked, the old
//   «пакунок малюка» cards only beside it and with the day the shop was
//   confirmed on their list. Neither day may be later than today on the
//   store's calendar: an answer nobody gave yet proves nothing. The note belongs to the contract with the bank,
//   not to the keys: new keys keep it. A switch whose MCC a later edition of
//   the appendix drops reads as off, its note kept.

import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import { pool } from '../../db.js';
import { decryptSecrets, encryptSecrets, isSecretsKeyConfigured, SECRETS_KEY_VERSION } from '../core/secrets.js';
import { readStoreClock } from '../core/storeClock.js';
import { activeRegisters } from '../fiscal/routing.js';
import { childCardList, childCardMcc, isChildCardMcc } from './child-cards.js';
import { AcquiringError } from './errors.js';
import { liqpayProvider } from './providers/liqpay/index.js';
import type { AcquiringCredentials, AcquiringProvider, AcquiringProviderId } from './types.js';

type Queryable = Pick<PoolClient, 'query'>;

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
/** The test link's secret: 18 random bytes, base64url — 24 characters. */
export const TEST_TOKEN_RE = /^[A-Za-z0-9_-]{24}$/;

/**
 * Where the fiscal receipt of a card payment is made (ОП-Д19):
 *   payment  — by the server, right after the acquirer says the money is the
 *              shop's (§15.3, the default);
 *   handover — by the till, when the order is handed over or shipped: the shop
 *              «Продати»s the order as today, the payment already taken. The
 *              one way card payment runs beside the ПРРО's offline mode.
 */
export const RECEIPT_AT = ['payment', 'handover'] as const;
export type ReceiptAt = (typeof RECEIPT_AT)[number];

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
    'ПРРО працює в офлайн-режимі: тоді чек одразу після оплати на сайті сервер зареєструвати не може — касу тримає пристрій. Оберіть «Чек — при відвантаженні в магазині» або вимкніть офлайн-режим у налаштуваннях ПРРО.',
  second_register:
    'Оплата карткою на сайті поки не працює в магазині з другою касою: одне замовлення могло б стати двома чеками й двома платежами.',
};

/**
 * The owner's note that the shop's MCC was checked for the state child payment
 * cards (§3.2), and the two switches that note opens (§3.3, ОП-Д28).
 */
export interface AcquiringPrograms {
  /** Four digits, as LiqPay's cabinet or the bank shows it. */
  mcc?: string;
  /** `YYYY-MM-DD` — the day the owner checked it. */
  mcc_checked_on?: string;
  note?: string;
  /** «Приймаємо картки дитячих виплат» — only with an MCC of appendix 1 and its day. */
  child_cards?: true;
  /** «Старі картки «Пакунок малюка»» — only beside `child_cards`, with `old_packet_listed_on`. */
  old_packet?: true;
  /** `YYYY-MM-DD` — the day the bank said the shop was on the old cards' list of 31.12.2025. */
  old_packet_listed_on?: string;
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
  /**
   * With a test pair only: the secret of the test link — the storefront offers
   * card payment to whoever opens it with `?pay_test=<token>`, to nobody else.
   */
  test_token: string | null;
  /** The last time the acquirer accepted these keys; null = not proved. */
  checked_at: string | null;
  /** Where the fiscal receipt of a card payment is made (ОП-Д19). */
  receipt_at: ReceiptAt;
  programs: AcquiringPrograms;
  /** Appendix 1 as this server reads it: what the owner chooses the MCC from (ОП-Д29). */
  child_card_list: ReturnType<typeof childCardList>;
  /** Why card payment is not offered right now although switched on; null = nothing stops it. */
  blocked: { code: AcquiringBlock; text: string } | null;
  /** Switched on, proved, not blocked, the module connected: the storefront offers card payment. */
  ready: boolean;
  /** A word about what this save did that the owner did not ask for (keys saved, payment off). */
  notice?: string;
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

function receiptAtOf(raw: unknown): ReceiptAt {
  return raw === 'handover' ? 'handover' : 'payment';
}

function newTestToken(): string {
  return crypto.randomBytes(18).toString('base64url');
}

function sameToken(stored: string | null, given: unknown): boolean {
  if (!stored || typeof given !== 'string' || !TEST_TOKEN_RE.test(given)) return false;
  const a = Buffer.from(stored);
  const b = Buffer.from(given);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Does this store run card payment on its website at all (both modules' keys)? */
export async function onlinePayConnected(storeId: number): Promise<boolean> {
  const { rows } = await pool.query(`SELECT module_remotes FROM pos_stores WHERE id = $1`, [storeId]);
  return remotesConnect(rows[0]?.module_remotes);
}

function remotesConnect(remotes: unknown): boolean {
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

/** A `YYYY-MM-DD` that is a day of the calendar (no 31 February). */
function isCalendarDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const time = Date.parse(`${text}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === text;
}

const SWITCHES = ['child_cards', 'old_packet'] as const;

/**
 * The owner's note of the MCC check and its switches, replaced wholesale; null
 * clears it. A switch is written only as `true`: off is its absence.
 *
 * `today` (`YYYY-MM-DD` on the store's calendar) is what a save passes: a check
 * dated later than it has not happened yet and is refused. Reading a stored
 * note passes none — its days were judged when it was saved.
 */
export function normalizePrograms(raw: unknown, today?: string): AcquiringPrograms {
  if (raw === null) return {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AcquiringInputError('Відмітка про MCC має бути об\'єктом.');
  }
  const out: AcquiringPrograms = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (value === null || value === undefined || value === '') continue;
    if ((SWITCHES as readonly string[]).includes(key)) {
      if (typeof value !== 'boolean') throw new AcquiringInputError(`Перемикач ${key}: так або ні.`);
      if (value) out[key as (typeof SWITCHES)[number]] = true;
      continue;
    }
    if (typeof value !== 'string') throw new AcquiringInputError(`Поле ${key}: очікується текст.`);
    const text = value.trim();
    if (!text) continue;
    if (key === 'mcc') {
      if (!/^\d{4}$/.test(text)) throw new AcquiringInputError('MCC — чотири цифри, як у кабінеті банку.');
      out.mcc = text;
    } else if (key === 'mcc_checked_on') {
      if (!isCalendarDay(text)) {
        throw new AcquiringInputError('Дата перевірки MCC — справжній день у форматі РРРР-ММ-ДД.');
      }
      if (today !== undefined && text > today) {
        throw new AcquiringInputError(
          'Дата перевірки MCC ще не настала. Вкажіть день, коли банк назвав MCC магазину, — сьогоднішній або раніший.'
        );
      }
      out.mcc_checked_on = text;
    } else if (key === 'old_packet_listed_on') {
      if (!isCalendarDay(text)) {
        throw new AcquiringInputError('Дата відповіді про перелік — справжній день у форматі РРРР-ММ-ДД.');
      }
      if (today !== undefined && text > today) {
        throw new AcquiringInputError(
          'Дата відповіді про перелік ще не настала. Вкажіть день, коли надійшла відповідь, — сьогоднішній або раніший.'
        );
      }
      out.old_packet_listed_on = text;
    } else if (key === 'note') {
      if (text.length > NOTE_MAX) throw new AcquiringInputError(`Примітка: не довше ${NOTE_MAX} символів.`);
      out.note = text;
    } else {
      throw new AcquiringInputError(`Невідоме поле відмітки: ${key}.`);
    }
  }
  if (out.child_cards) {
    if (!out.mcc) {
      throw new AcquiringInputError(
        'Щоб приймати картки дитячих виплат, оберіть MCC магазину зі списку додатка 1 до Порядку № 1751 — той, що встановив банк-еквайр (для LiqPay — ПриватБанк), — і вкажіть, коли його перевірили.'
      );
    }
    if (!isChildCardMcc(out.mcc)) {
      throw new AcquiringInputError(
        `MCC ${out.mcc} немає в додатку 1 до Порядку № 1751: картки дитячих виплат у магазині з ним не пройдуть. Дізнайтеся в банку-еквайра (для LiqPay — у ПриватБанку), який MCC стоїть у магазину; якщо він інший, попросіть установити код зі списку.`
      );
    }
    if (!out.mcc_checked_on) {
      throw new AcquiringInputError(
        `Вкажіть дату, коли перевірили MCC ${out.mcc} «${childCardMcc(out.mcc)!.title}» у банку: без неї картки дитячих виплат не вмикаються.`
      );
    }
  }
  if (out.old_packet) {
    if (!out.child_cards) {
      throw new AcquiringInputError(
        'Старі картки «Пакунок малюка» вмикаються лише разом із картками дитячих виплат.'
      );
    }
    if (!out.old_packet_listed_on) {
      throw new AcquiringInputError(
        'Старі картки «Пакунок малюка» платять лише в магазинах, внесених до переліку до 31.12.2025. Вкажіть дату, коли банк підтвердив, що магазин у ньому.'
      );
    }
  }
  return out;
}

/**
 * The stored note as it stands under THIS edition of appendix 1: a switch its
 * rules no longer carry (the MCC left the list) reads as off and the rest of
 * the note stays; a note that cannot be read at all reads as none.
 */
function readPrograms(raw: unknown): AcquiringPrograms {
  try {
    return normalizePrograms(raw ?? null);
  } catch {
    // fall through: try the note without its switches
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const note: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
  delete note.child_cards;
  delete note.old_packet;
  try {
    return normalizePrograms(note);
  } catch {
    return {};
  }
}

interface StoredRow {
  provider: AcquiringProviderId;
  enabled: boolean;
  secrets: Buffer | null;
  testing: boolean;
  testToken: string | null;
  checked_at: Date | null;
  receiptAt: ReceiptAt;
  programs: AcquiringPrograms;
}

const ROW_COLUMNS = `provider, enabled, secrets_encrypted, testing, test_token, checked_at, receipt_at, programs`;

function toRow(row: Record<string, unknown> | undefined): StoredRow | null {
  if (!row) return null;
  return {
    provider: providerOf(row.provider),
    enabled: row.enabled === true,
    secrets: (row.secrets_encrypted as Buffer | null) ?? null,
    testing: row.testing === true,
    testToken: typeof row.test_token === 'string' ? row.test_token : null,
    checked_at: (row.checked_at as Date | null) ?? null,
    receiptAt: receiptAtOf(row.receipt_at),
    programs: readPrograms(row.programs),
  };
}

async function readRow(db: Queryable, storeId: number, lock = false): Promise<StoredRow | null> {
  const { rows } = await db.query(
    `SELECT ${ROW_COLUMNS} FROM pos_acquiring_settings WHERE store_id = $1${lock ? ' FOR UPDATE' : ''}`,
    [storeId]
  );
  return toRow(rows[0]);
}

/**
 * What stops card payment in this store regardless of the switch: the ПРРО's
 * offline mode unless the receipt is the till's at handover (ОП-Д19), and a
 * second register always (ОП-Д14). `receiptAt` is the setting to judge by —
 * the stored one when not given (a save judges the one it is about to write).
 */
export async function acquiringBlock(
  storeId: number,
  receiptAt?: ReceiptAt,
  db: Queryable = pool
): Promise<AcquiringBlock | null> {
  const { rows } = await db.query(
    `SELECT f.enabled, f.offline_mode, a.receipt_at
       FROM (SELECT $1::bigint AS store_id) s
       LEFT JOIN pos_fiscal_settings f ON f.store_id = s.store_id
       LEFT JOIN pos_acquiring_settings a ON a.store_id = s.store_id`,
    [storeId]
  );
  const at = receiptAt ?? receiptAtOf(rows[0]?.receipt_at);
  if (rows[0]?.enabled === true && rows[0]?.offline_mode === true && at !== 'handover') return 'prro_offline_mode';
  if ((await activeRegisters(db, storeId)).size > 0) return 'second_register';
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
  const row = await readRow(pool, storeId);
  const provider = row?.provider ?? DEFAULT_PROVIDER;
  const keys = row ? decrypt(storeId, row) : null;
  const block = await acquiringBlock(storeId);
  const connected = await onlinePayConnected(storeId);
  const enabled = row?.enabled === true;
  const testing = row?.testing === true;
  return {
    provider,
    title: PROVIDERS[provider].title,
    enabled,
    secrets_set: Boolean(row?.secrets),
    public_key: keys ? maskPublicKey(keys.publicKey) : null,
    testing,
    test_token: testing && keys ? (row?.testToken ?? null) : null,
    checked_at: row?.checked_at ? row.checked_at.toISOString() : null,
    receipt_at: row?.receiptAt ?? 'payment',
    programs: row?.programs ?? {},
    child_card_list: childCardList(),
    blocked: block ? { code: block, text: BLOCK_WORDS[block] } : null,
    ready: connected && enabled && Boolean(keys) && Boolean(row?.checked_at) && !block,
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
  receiptAt: ReceiptAt;
} | null> {
  if (!(await onlinePayConnected(storeId))) return null;
  const row = await readRow(pool, storeId);
  if (!row?.enabled || !row.checked_at) return null;
  if (await acquiringBlock(storeId, row.receiptAt)) return null;
  const keys = decrypt(storeId, row);
  if (!keys) return null;
  return {
    provider: PROVIDERS[row.provider],
    creds: { public_key: keys.publicKey, private_key: keys.privateKey },
    testing: row.testing,
    receiptAt: row.receiptAt,
  };
}

/**
 * The store's stored keys and settings whatever the switch says, or null when
 * there are none it can read. For what the acquirer says about a payment
 * ALREADY made (its notification, a status read): switching card payment off
 * stops new payments, never the record of one the buyer finished.
 */
export async function storedAcquiring(storeId: number): Promise<{
  provider: AcquiringProvider;
  creds: AcquiringCredentials;
  receiptAt: ReceiptAt;
} | null> {
  const row = await readRow(pool, storeId);
  if (!row) return null;
  const keys = decrypt(storeId, row);
  if (!keys) return null;
  return {
    provider: PROVIDERS[row.provider],
    creds: { public_key: keys.publicKey, private_key: keys.privateKey },
    receiptAt: row.receiptAt,
  };
}

/**
 * Does the storefront offer card payment to THIS request? Only while card
 * payment is ready — switched on, keys proved and readable, the modules
 * connected, nothing blocking it (`acquiringBlock`, the same rule as the
 * owner's `ready`) — and, on a test pair, only to a request that brings the
 * store's test link (`payTest`, ОП-Д18): buyers never see LiqPay's test.
 */
export async function storefrontOffersCard(
  storeId: number,
  moduleRemotes: unknown,
  payTest?: unknown
): Promise<boolean> {
  return (await storefrontCard(storeId, moduleRemotes, payTest)) !== null;
}

/** What the storefront may say about card payment, when it offers it at all. */
export interface StorefrontCard {
  /** The state child payment cards: the owner's switch, on an MCC of appendix 1 (ОП-Д28). */
  child_cards: boolean;
  /** The old «пакунок малюка» cards: only beside `child_cards`. */
  old_packet: boolean;
}

/**
 * `storefrontOffersCard` with what the storefront may promise beside it (ОП4-А):
 * null when card payment is not offered to this request; else the child
 * payment cards' switches as they stand under this edition of appendix 1.
 */
export async function storefrontCard(
  storeId: number,
  moduleRemotes: unknown,
  payTest?: unknown
): Promise<StorefrontCard | null> {
  if (!remotesConnect(moduleRemotes)) return null;
  const row = await readRow(pool, storeId);
  if (!row?.enabled || !row.checked_at || !row.secrets) return null;
  if (row.testing && !sameToken(row.testToken, payTest)) return null;
  if (await acquiringBlock(storeId, row.receiptAt)) return null;
  if (decrypt(storeId, row) === null) return null;
  const childCards = row.programs.child_cards === true;
  return { child_cards: childCards, old_packet: childCards && row.programs.old_packet === true };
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
  receipt_at?: unknown;
  programs?: unknown;
}

const KEYS_SAVED_OFF =
  'Нові ключі збережено. Оплату вимкнено, доки їх не перевірено: натисніть «Перевірити ключі», потім увімкніть оплату.';

/**
 * The owner's save. Absent fields keep what is stored; the whole save is
 * refused when one field is wrong. New keys are unproved, so they switch card
 * payment off until `checkKeys` — also when the same save asked for «on»: the
 * keys are kept and `notice` says so. Switching on needs proved keys and
 * nothing blocking it. Read and written under one row lock.
 */
export async function saveAcquiring(
  storeId: number,
  staffId: number,
  body: AcquiringPatch
): Promise<AcquiringSettingsView> {
  const keys = keysPatch(body);
  const programs =
    body.programs === undefined
      ? undefined
      : normalizePrograms(body.programs, (await readStoreClock(storeId)).today);
  if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
    throw new AcquiringInputError('Перемикач оплати: так або ні.');
  }
  if (body.receipt_at !== undefined && !(RECEIPT_AT as readonly unknown[]).includes(body.receipt_at)) {
    throw new AcquiringInputError('Коли чек: «payment» (одразу після оплати) або «handover» (при відвантаженні).');
  }
  if (keys.kind === 'keep' && programs === undefined && body.enabled === undefined && body.receipt_at === undefined) {
    return getAcquiringView(storeId);
  }

  let notice: string | undefined;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // The row exists for the lock; a refusal below rolls it back with the rest.
    await client.query(
      `INSERT INTO pos_acquiring_settings (store_id) VALUES ($1) ON CONFLICT (store_id) DO NOTHING`,
      [storeId]
    );
    const current = await readRow(client, storeId, true);
    const provider = current?.provider ?? DEFAULT_PROVIDER;
    let secrets: Buffer | null = current?.secrets ?? null;
    let testing = current?.testing ?? false;
    let testToken: string | null = current?.testToken ?? null;
    let checkedAt: Date | null = current?.checked_at ?? null;
    let enabled = body.enabled === undefined ? current?.enabled === true : body.enabled === true;
    const receiptAt: ReceiptAt = body.receipt_at === undefined ? (current?.receiptAt ?? 'payment') : receiptAtOf(body.receipt_at);
    let keysChanged = false;

    if (keys.kind === 'set') {
      const pairTesting = testingOfPair(keys.publicKey, keys.privateKey);
      const stored = current ? decrypt(storeId, current) : null;
      const same = stored?.publicKey === keys.publicKey && stored?.privateKey === keys.privateKey;
      if (!same) {
        secrets = encryptPair(storeId, provider, keys.publicKey, keys.privateKey);
        testing = pairTesting;
        // A new test pair gets a new test link; real keys have none.
        testToken = pairTesting ? newTestToken() : null;
        checkedAt = null;
        keysChanged = true;
        // Say it whenever payment was on or asked to be: the switch moves without the owner touching it.
        if (enabled) notice = KEYS_SAVED_OFF;
        enabled = false;
      }
    } else if (keys.kind === 'clear') {
      secrets = null;
      testing = false;
      testToken = null;
      checkedAt = null;
      enabled = false;
    }
    if (testing && !testToken) testToken = newTestToken();

    // «On» asked for, or kept, with keys that cannot carry it: refuse — except
    // that new keys switch off by themselves above, and that is not a refusal.
    if (body.enabled === true && !keysChanged) {
      if (!secrets) {
        throw new AcquiringConflictError('Спершу введіть ключі LiqPay.', 'keys_missing');
      }
      if (!checkedAt) {
        throw new AcquiringConflictError(
          'Спершу перевірте ключі: кнопка «Перевірити ключі» — тоді оплату можна ввімкнути.',
          'keys_unchecked'
        );
      }
      const block = await acquiringBlock(storeId, receiptAt, client);
      if (block) throw new AcquiringConflictError(BLOCK_WORDS[block], block);
    }

    await client.query(
      `UPDATE pos_acquiring_settings SET
         provider = $2, enabled = $3, secrets_encrypted = $4, secrets_key_version = $5,
         testing = $6, test_token = $7, checked_at = $8, receipt_at = $9,
         programs = COALESCE($10::jsonb, programs), updated_by = $11, updated_at = NOW()
       WHERE store_id = $1`,
      [
        storeId,
        provider,
        enabled,
        secrets,
        secrets ? SECRETS_KEY_VERSION : null,
        testing,
        testToken,
        checkedAt,
        receiptAt,
        programs === undefined ? null : JSON.stringify(programs),
        staffId,
      ]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  const view = await getAcquiringView(storeId);
  return notice ? { ...view, notice } : view;
}

const KEYS_CHANGED_WORDS = 'Ключі змінилися, поки йшла перевірка. Натисніть «Перевірити ключі» ще раз.';

/**
 * Prove the stored keys against the acquirer (ОП1 `probe`: asks the status of
 * a payment nobody made — nothing is created). On success `checked_at` is now;
 * a refusal clears it and switches card payment off — keys the acquirer turned
 * down must not stay «ready». Either is written only while the stored envelope
 * is still the one probed: keys saved during the check are answered with 409
 * `keys_changed` and stay as their save left them.
 */
export async function checkKeys(storeId: number, staffId: number): Promise<AcquiringSettingsView> {
  const row = await readRow(pool, storeId);
  if (!row?.secrets) throw new AcquiringConflictError('Спершу введіть ключі LiqPay.', 'keys_missing');
  const keys = decrypt(storeId, row);
  if (!keys) {
    throw new AcquiringSecretsUnavailableError(
      'Сервер не може прочитати збережені ключі. Введіть їх ще раз.'
    );
  }
  const probed = row.secrets;
  const provider = PROVIDERS[row.provider];
  try {
    await provider.probe(
      { public_key: keys.publicKey, private_key: keys.privateKey },
      AbortSignal.timeout(PROBE_TIMEOUT_MS)
    );
  } catch (error) {
    if (error instanceof AcquiringError && error.kind === 'auth_rejected') {
      const rejected = await pool.query(
        `UPDATE pos_acquiring_settings
         SET checked_at = NULL, enabled = false, updated_by = $2, updated_at = NOW()
         WHERE store_id = $1 AND secrets_encrypted = $3`,
        [storeId, staffId, probed]
      );
      if (rejected.rowCount === 0) throw new AcquiringConflictError(KEYS_CHANGED_WORDS, 'keys_changed');
      throw new AcquiringConflictError(
        'LiqPay не прийняв ці ключі. Перевірте, що обидва скопійовано з одного магазину в кабінеті LiqPay.',
        'keys_rejected'
      );
    }
    throw error;
  }
  const proved = await pool.query(
    `UPDATE pos_acquiring_settings SET checked_at = NOW(), updated_by = $2, updated_at = NOW()
     WHERE store_id = $1 AND secrets_encrypted = $3`,
    [storeId, staffId, probed]
  );
  if (proved.rowCount === 0) throw new AcquiringConflictError(KEYS_CHANGED_WORDS, 'keys_changed');
  return getAcquiringView(storeId);
}
