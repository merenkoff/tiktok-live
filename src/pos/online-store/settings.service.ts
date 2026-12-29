// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/online-store/settings.service.ts — the storefront's switch and words
// (track ІМ, phase ІМ2; migration 131).
//
// The online store is a module a store gets through `module_remotes` (the
// super admin ticks it), like `tiktok-live`; its server half is a core route
// group gated by that key. Three states, one answer to a stranger: a store
// that does not exist, one without the module, and one whose owner has not
// switched the storefront on all read as the same 404.

import { pool } from '../../db.js';
import { getAcquiringView, storefrontCard, type StorefrontCard } from '../acquiring/settings.service.js';

export const ONLINE_STORE_MODULE = 'online-store';

/** How a parcel reaches the buyer. `pickup` = from the shop itself. */
export const DELIVERY_METHODS = ['np_warehouse', 'np_postomat', 'pickup'] as const;
export type DeliveryMethod = (typeof DELIVERY_METHODS)[number];

/**
 * How the buyer pays (§7.2 of the plan, read in the ДПС's answers):
 *   cod_np                  — cash on delivery through Nova Poshta: the
 *                             seller's receipt before the parcel leaves;
 *   iban_bank               — a transfer to the shop's bank IBAN: no ПРРО;
 *   card_or_payment_account — to a card number or a non-bank IBAN: ПРРО;
 *   pay_on_pickup           — the buyer collects the order in the shop and
 *                             pays there, cash or card: an ordinary receipt at
 *                             the till when the goods are handed over (Д21).
 *                             Only with `pickup`, as `cod_np` is only by post.
 *   card_online             — by card on the acquirer's page right after the
 *                             order (track ОП): the receipt is registered by
 *                             our ПРРО as soon as the acquirer says the money
 *                             is the shop's (TechDocs/POS_ONLINE_PAYMENT.md
 *                             §5). Offered only while the store's acquirer
 *                             is ready (`storefrontOffersCard`).
 */
export const PAYMENT_METHODS = ['cod_np', 'iban_bank', 'card_or_payment_account', 'pay_on_pickup', 'card_online'] as const;
/** Paid when the goods are handed over — nothing to pay before, no details to show. */
export const PAID_ON_HANDOVER: readonly PaymentMethod[] = ['cod_np', 'pay_on_pickup'];
/** Paid by the buyer's own transfer — the storefront shows the owner's details (`prepay_details`). */
export const PAID_BY_TRANSFER: readonly PaymentMethod[] = ['iban_bank', 'card_or_payment_account'];
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const TEXT_KEYS = ['delivery', 'payment', 'returns'] as const;
const TEXT_MAX = 2000;
const TITLE_MAX = 120;
const PREPAY_MAX = 500;
const OFFER_MAX = 20000;
const SELLER_NAME_MAX = 160;
const SELLER_ADDRESS_MAX = 240;
export const HOLD_MIN_MINUTES = 60;
export const HOLD_MAX_MINUTES = 7 * 24 * 60;
export const HOLD_DEFAULT_MINUTES = 24 * 60;

export class OnlineStoreInputError extends Error {}

/** Who sells, as the storefront says it (migration 158). A field nobody filled in is absent. */
export interface ShopSeller {
  /** «ФОП Коваль Олена Іванівна», «ТОВ «Ромашка»». */
  name?: string;
  /** РНОКПП (10 digits) or ЄДРПОУ (8). */
  tax_id?: string;
  /** The seller's registered address, where it is not the shop's own. */
  address?: string;
}

export interface OnlineStoreSettings {
  enabled: boolean;
  title: string | null;
  texts: Partial<Record<(typeof TEXT_KEYS)[number], string>>;
  delivery_methods: DeliveryMethod[];
  payment_methods: PaymentMethod[];
  prepay_details: string | null;
  hold_minutes: number;
  seller: ShopSeller;
  /** The public offer, or null — the storefront has its page only while there is one. */
  offer: string | null;
  /** Show only goods with a photo and a description. */
  complete_only: boolean;
  /** The storefront's address on our domain (Д14), whatever the switch says. */
  store_code: string;
}

function ownKey(obj: unknown, key: string): boolean {
  return (
    obj !== null &&
    typeof obj === 'object' &&
    !Array.isArray(obj) &&
    Object.prototype.hasOwnProperty.call(obj, key)
  );
}

/** The store runs the module at all (its key in `module_remotes`). */
export async function onlineStoreConnected(storeId: number): Promise<boolean> {
  const { rows } = await pool.query(`SELECT module_remotes FROM pos_stores WHERE id = $1`, [storeId]);
  return ownKey(rows[0]?.module_remotes, ONLINE_STORE_MODULE);
}

function onlyKnown<T extends string>(raw: unknown, known: readonly T[]): T[] {
  if (!Array.isArray(raw)) return [];
  return known.filter((value) => raw.includes(value));
}

function readTexts(raw: unknown): OnlineStoreSettings['texts'] {
  const out: OnlineStoreSettings['texts'] = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const key of TEXT_KEYS) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value === 'string' && value.trim()) out[key] = value;
  }
  return out;
}

function readSeller(raw: unknown): ShopSeller {
  const out: ShopSeller = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const key of ['name', 'tax_id', 'address'] as const) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value === 'string' && value.trim()) out[key] = value.trim();
  }
  return out;
}

function toSettings(row: Record<string, unknown> | undefined, code: string): OnlineStoreSettings {
  return {
    enabled: row?.enabled === true,
    title: typeof row?.title === 'string' && row.title.trim() ? row.title : null,
    texts: readTexts(row?.texts),
    delivery_methods: row ? onlyKnown(row.delivery_methods, DELIVERY_METHODS) : ['np_warehouse'],
    payment_methods: row ? onlyKnown(row.payment_methods, PAYMENT_METHODS) : ['cod_np'],
    prepay_details:
      typeof row?.prepay_details === 'string' && row.prepay_details.trim() ? row.prepay_details : null,
    hold_minutes: row?.hold_minutes == null ? HOLD_DEFAULT_MINUTES : Number(row.hold_minutes),
    seller: readSeller(row?.seller),
    offer: typeof row?.offer === 'string' && row.offer.trim() ? row.offer : null,
    complete_only: row?.complete_only === true,
    store_code: code,
  };
}

export async function getOnlineStoreSettings(storeId: number): Promise<OnlineStoreSettings> {
  const { rows } = await pool.query(
    `SELECT s.slug, o.*
     FROM pos_stores s LEFT JOIN pos_online_store o ON o.store_id = s.id
     WHERE s.id = $1`,
    [storeId]
  );
  const row = rows[0];
  return toSettings(row?.store_id == null ? undefined : row, String(row?.slug ?? ''));
}

function cleanText(raw: unknown, max: number, what: string): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') throw new OnlineStoreInputError(`${what}: очікується текст.`);
  const text = raw.replace(/\r\n/g, '\n').trim();
  if (text.length > max) throw new OnlineStoreInputError(`${what}: не довше ${max} символів.`);
  return text || null;
}

/** The seller, replaced whole; null clears it. A number is a person's or a company's, never half typed. */
function cleanSeller(raw: unknown): ShopSeller {
  if (raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new OnlineStoreInputError('Продавець: очікується об\'єкт.');
  const body = raw as Record<string, unknown>;
  for (const key of Object.keys(body)) {
    if (!['name', 'tax_id', 'address'].includes(key)) throw new OnlineStoreInputError(`Продавець: невідоме поле ${key}.`);
  }
  const name = cleanText(body.name, SELLER_NAME_MAX, 'Продавець');
  const taxId = cleanText(body.tax_id, 20, 'Код продавця');
  const address = cleanText(body.address, SELLER_ADDRESS_MAX, 'Адреса продавця');
  if (taxId && !/^(\d{8}|\d{10})$/.test(taxId)) {
    throw new OnlineStoreInputError('Код продавця: 10 цифр РНОКПП або 8 цифр ЄДРПОУ.');
  }
  if (!name && (taxId || address)) throw new OnlineStoreInputError('Вкажіть, хто продавець: ФОП або назва компанії.');
  return { ...(name ? { name } : {}), ...(taxId ? { tax_id: taxId } : {}), ...(address ? { address } : {}) };
}

function cleanMethods<T extends string>(raw: unknown, known: readonly T[], what: string): T[] {
  if (!Array.isArray(raw)) throw new OnlineStoreInputError(`${what}: очікується список.`);
  for (const value of raw) {
    if (typeof value !== 'string' || !(known as readonly string[]).includes(value)) {
      throw new OnlineStoreInputError(`${what}: невідомий спосіб «${String(value)}».`);
    }
  }
  const chosen = known.filter((value) => raw.includes(value));
  if (chosen.length === 0) throw new OnlineStoreInputError(`${what}: оберіть хоча б один.`);
  return chosen;
}

export interface OnlineStorePatch {
  enabled?: unknown;
  title?: unknown;
  texts?: unknown;
  delivery_methods?: unknown;
  payment_methods?: unknown;
  prepay_details?: unknown;
  hold_minutes?: unknown;
  seller?: unknown;
  offer?: unknown;
  complete_only?: unknown;
}

/**
 * The owner's save. An absent field keeps what is stored; the whole patch is
 * refused when one field is wrong, so a half-saved form never happens.
 */
export async function updateOnlineStoreSettings(
  storeId: number,
  patch: OnlineStorePatch
): Promise<OnlineStoreSettings> {
  const current = await getOnlineStoreSettings(storeId);
  const next = { ...current };

  if (patch.enabled !== undefined) {
    if (typeof patch.enabled !== 'boolean') throw new OnlineStoreInputError('enabled: так або ні.');
    next.enabled = patch.enabled;
  }
  if (patch.title !== undefined) next.title = cleanText(patch.title, TITLE_MAX, 'Назва');
  if (patch.texts !== undefined) {
    if (!patch.texts || typeof patch.texts !== 'object' || Array.isArray(patch.texts)) {
      throw new OnlineStoreInputError('Тексти: очікується об\'єкт.');
    }
    const texts: OnlineStoreSettings['texts'] = {};
    for (const [key, value] of Object.entries(patch.texts as Record<string, unknown>)) {
      if (!(TEXT_KEYS as readonly string[]).includes(key)) {
        throw new OnlineStoreInputError(`Невідомий текст: ${key}.`);
      }
      const text = cleanText(value, TEXT_MAX, 'Текст');
      if (text) texts[key as (typeof TEXT_KEYS)[number]] = text;
    }
    next.texts = texts;
  }
  if (patch.delivery_methods !== undefined) {
    next.delivery_methods = cleanMethods(patch.delivery_methods, DELIVERY_METHODS, 'Доставка');
  }
  if (patch.payment_methods !== undefined) {
    next.payment_methods = cleanMethods(patch.payment_methods, PAYMENT_METHODS, 'Оплата');
  }
  if (patch.prepay_details !== undefined) {
    next.prepay_details = cleanText(patch.prepay_details, PREPAY_MAX, 'Реквізити');
  }
  if (patch.hold_minutes !== undefined) {
    const minutes = Number(patch.hold_minutes);
    if (!Number.isInteger(minutes) || minutes < HOLD_MIN_MINUTES || minutes > HOLD_MAX_MINUTES) {
      throw new OnlineStoreInputError('Резерв: від 1 години до 7 днів, у хвилинах.');
    }
    next.hold_minutes = minutes;
  }

  if (patch.seller !== undefined) next.seller = cleanSeller(patch.seller);
  if (patch.offer !== undefined) next.offer = cleanText(patch.offer, OFFER_MAX, 'Оферта');
  if (patch.complete_only !== undefined) {
    if (typeof patch.complete_only !== 'boolean') throw new OnlineStoreInputError('complete_only: так або ні.');
    next.complete_only = patch.complete_only;
  }

  if (next.payment_methods.includes('pay_on_pickup') && !next.delivery_methods.includes('pickup')) {
    throw new OnlineStoreInputError('«Оплата в магазині» — лише разом із самовивозом: увімкніть і його.');
  }
  // Card payment can leave the storefront without the owner touching this
  // page — the acquirer turns the keys down, the ПРРО goes into its offline mode, the
  // test keys are offered only to the test link — so it never counts as the
  // way a buyer pays: every delivery needs a way to pay that does not hang on
  // the acquirer, or one day the storefront offers none (review of #630).
  const steady = next.payment_methods.filter((m) => m !== 'card_online');
  const cardChosen = steady.length < next.payment_methods.length;
  if (cardChosen && steady.length === 0) {
    throw new OnlineStoreInputError(
      'Залиште ще один спосіб оплати, крім картки на сайті: оплата карткою може тимчасово зникнути (еквайр не прийняв ключі, ПРРО в офлайн-режимі), і тоді покупцю не буде чим платити.'
    );
  }
  // The other half: a buyer who chose Nova Poshta must have a way to pay that
  // is not «в магазині», or the storefront offers them none at all.
  if (next.delivery_methods.some((d) => d !== 'pickup') && !steady.some((m) => m !== 'pay_on_pickup')) {
    throw new OnlineStoreInputError(
      cardChosen
        ? 'Для доставки Новою Поштою потрібен ще один спосіб оплати, крім картки на сайті й «Оплата в магазині»: оплата карткою може тимчасово зникнути, і тоді покупцю не буде чим платити.'
        : 'Для доставки Новою Поштою потрібен ще один спосіб оплати, крім «Оплата в магазині».'
    );
  }

  // Card payment is offered only while the acquirer is ready; switching it ON
  // here asks that it is. One already chosen stays chosen when the acquirer is
  // off later — the storefront simply stops offering it — so an owner can
  // still save everything else.
  if (next.payment_methods.includes('card_online') && !current.payment_methods.includes('card_online')) {
    const acquiring = await getAcquiringView(storeId);
    if (!acquiring.ready) {
      throw new OnlineStoreInputError(
        acquiring.blocked?.text ??
          `Оплата карткою на сайті ще не підключена: введіть і перевірте ключі ${acquiring.title} та ввімкніть оплату.`
      );
    }
  }

  // A transfer is paid before the parcel leaves, so the buyer must be told
  // where to — said here rather than discovered by a buyer with nowhere to pay.
  const prepaid = next.payment_methods.some((m) => PAID_BY_TRANSFER.includes(m));
  if (next.enabled && prepaid && !next.prepay_details) {
    throw new OnlineStoreInputError(
      'Для оплати переказом вкажіть реквізити (IBAN або картку), які покупець побачить після замовлення.'
    );
  }

  await pool.query(
    `INSERT INTO pos_online_store
       (store_id, enabled, title, texts, delivery_methods, payment_methods, prepay_details, hold_minutes,
        seller, offer, complete_only)
     VALUES ($1, $2, $3, $4::jsonb, $5::text[], $6::text[], $7, $8, $9::jsonb, $10, $11)
     ON CONFLICT (store_id) DO UPDATE SET
       enabled = EXCLUDED.enabled,
       title = EXCLUDED.title,
       texts = EXCLUDED.texts,
       delivery_methods = EXCLUDED.delivery_methods,
       payment_methods = EXCLUDED.payment_methods,
       prepay_details = EXCLUDED.prepay_details,
       hold_minutes = EXCLUDED.hold_minutes,
       seller = EXCLUDED.seller,
       offer = EXCLUDED.offer,
       complete_only = EXCLUDED.complete_only,
       updated_at = NOW()`,
    [
      storeId,
      next.enabled,
      next.title,
      JSON.stringify(next.texts),
      next.delivery_methods,
      next.payment_methods,
      next.prepay_details,
      next.hold_minutes,
      JSON.stringify(next.seller),
      next.offer,
      next.complete_only,
    ]
  );
  return getOnlineStoreSettings(storeId);
}

/** What a storefront request resolves to: a store that sells online right now. */
export interface ShopStore {
  id: number;
  code: string;
  name: string;
  timezone: string;
  settings: OnlineStoreSettings;
  storefront: unknown;
  /**
   * Card payment as offered to this request (ОП4-А): null when it is not —
   * also when `card_online` is not among the store's methods.
   */
  card?: StorefrontCard | null;
}

const CODE_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/;

/**
 * The store behind `/public/shop/:key` (Д6/Д14: the store's code), or null —
 * the same null for no such store, no module and a storefront switched off.
 */
export async function findShopStore(rawKey: unknown, opts: { payTest?: unknown } = {}): Promise<ShopStore | null> {
  if (typeof rawKey !== 'string') return null;
  const key = rawKey.trim().toLowerCase();
  if (!CODE_RE.test(key)) return null;
  const { rows } = await pool.query(
    `SELECT s.id AS sid, s.slug, s.name, s.timezone, s.module_remotes, o.*
     FROM pos_stores s JOIN pos_online_store o ON o.store_id = s.id
     WHERE LOWER(s.slug) = $1 AND o.enabled`,
    [key]
  );
  const row = rows[0];
  if (!row || !ownKey(row.module_remotes, ONLINE_STORE_MODULE)) return null;
  const settings = toSettings(row, String(row.slug));
  // The storefront offers what can be paid NOW: card payment only while the
  // acquirer is ready and nothing blocks it — and on test keys only to whoever
  // brings the test link (ОП-Д18). The owner's stored list is not rewritten.
  const card = settings.payment_methods.includes('card_online')
    ? await storefrontCard(Number(row.sid), row.module_remotes, opts.payTest)
    : null;
  if (!card) settings.payment_methods = settings.payment_methods.filter((m) => m !== 'card_online');
  return {
    id: Number(row.sid),
    code: String(row.slug),
    name: String(row.name),
    timezone: String(row.timezone || 'Europe/Kyiv'),
    settings,
    storefront: row.storefront,
    card,
  };
}
