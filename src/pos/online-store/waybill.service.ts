// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/online-store/waybill.service.ts — a Nova Poshta waybill (ТТН) made
// from an order's card (track ІМ, phase ІМ3-Б; migration 132,
// TechDocs/POS_ONLINE_STORE.md §11 «Що зроблено в ІМ3-Б»).
//
// A waybill on REFERENCES: the store's sender, contact person, city and
// warehouse from «Доставка» (ДС1), the order's city and warehouse as the buyer
// picked them, and the buyer made a recipient in the account's address book.
//
// Rules that are easy to get backwards:
//
// - **A waybill is a paid document, and a retry makes a second one.** The order
//   is marked `np_pending_at` before Nova Poshta is asked (a second tap or
//   another till gets a 409 rather than a second parcel), and a request that
//   got NO answer marks `np_uncertain_at`: the document may exist, so the next
//   one needs `confirm_retry` — the clerk's word that they looked in Nova
//   Poshta's cabinet. Only a refusal in Nova Poshta's own words (`refused`)
//   is known to have made nothing. The recipient's lookup before the save is
//   harmless to repeat and is never in doubt.
// - **No database lock is held while Nova Poshta thinks** (up to 60 s): the
//   mark is written and committed first, the answer written in a second
//   transaction.
// - **The money to collect is the receipt's**: a sold order's sale total with
//   its cash rounding, else the order's total — and the declared value may not
//   be below it (Nova Poshta's rule).
// - The sticker's address carries the store's key: the PDF is fetched here and
//   handed over as bytes, never as a link.

import { pool } from '../../db.js';
import { logger } from '../../logger.js';
import { NovaPoshtaRequestError, type NovaPoshtaClient } from '../../novaposhta.js';
import { novaPoshtaForStore, novaPoshtaSenderOf } from '../delivery/settings.service.js';
import {
  addEvent,
  conflict,
  getOnlineOrder,
  inTransaction,
  OnlineOrderError,
  readOrder,
  STATUS_WORDS,
  WAYBILL_PENDING_MS,
  orderNumberText,
  type OnlineOrder,
  type OrderStatus,
} from './orders.service.js';

const REF_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIVE: readonly OrderStatus[] = ['new', 'confirmed', 'packed'];
const NAME_MAX = 50;
const DESCRIPTION_MAX = 100;
export const MAX_SEATS = 10;
/** A parcel's seat (`CargoType: 'Parcel'`) — heavier is cargo, another service. */
export const MAX_KG_PER_SEAT = 30;
const MAX_SIDE_CM = 300;
/** Nova Poshta's smallest volume. */
const MIN_VOLUME_M3 = 0.0004;
/** Volumetric weight is the volume × 250 kg/m³: with no sizes given, a parcel no bigger than its weight. */
const VOLUMETRIC_KG_PER_M3 = 250;

export const COD_KINDS = ['none', 'money_transfer', 'payment_control'] as const;
export type CodKind = (typeof COD_KINDS)[number];

export interface WaybillRequest {
  first_name: string;
  last_name: string;
  middle_name: string;
  weight_kg: number;
  /** All three or none, whole centimetres. */
  size_cm: { length: number; width: number; height: number } | null;
  seats: number;
  description: string;
  payer: 'recipient' | 'sender';
  cod: CodKind;
  /** Whole hryvnias; null = the money to collect, rounded up. */
  declared_uah: number | null;
  confirm_retry: boolean;
}

function bad(message: string): OnlineOrderError {
  return new OnlineOrderError(message, 400, 'bad_waybill');
}

function name(raw: unknown, what: string, required: boolean): string {
  const value = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
  if (!value && required) throw bad(`Вкажіть ${what} отримувача.`);
  if (value.length > NAME_MAX) throw bad(`${what[0].toUpperCase()}${what.slice(1)} — до ${NAME_MAX} знаків.`);
  return value;
}

function positive(raw: unknown): number | null {
  const value = typeof raw === 'string' ? Number(raw.replace(',', '.')) : Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** The card's sheet as the server reads it — refused in words, never guessed. */
export function parseWaybillRequest(raw: unknown): WaybillRequest {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const seats = b.seats === undefined || b.seats === null || b.seats === '' ? 1 : Number(b.seats);
  if (!Number.isInteger(seats) || seats < 1 || seats > MAX_SEATS) throw bad(`Місць — від 1 до ${MAX_SEATS}.`);
  const weight = positive(b.weight_kg);
  if (weight === null || weight < 0.1) throw bad('Вага посилки — від 0,1 кг.');
  if (weight > MAX_KG_PER_SEAT * seats) {
    throw bad(`Посилка — до ${MAX_KG_PER_SEAT} кг на місце; важче — це вантаж, інша послуга Нової Пошти.`);
  }
  let size: WaybillRequest['size_cm'] = null;
  const s = (b.size_cm && typeof b.size_cm === 'object' ? b.size_cm : null) as Record<string, unknown> | null;
  if (s && (s.length != null || s.width != null || s.height != null)) {
    const sides = [s.length, s.width, s.height].map((v) => Number(v));
    if (sides.some((v) => !Number.isInteger(v) || v < 1 || v > MAX_SIDE_CM)) {
      throw bad(`Розміри — три цілі числа в сантиметрах, від 1 до ${MAX_SIDE_CM}.`);
    }
    size = { length: sides[0], width: sides[1], height: sides[2] };
  }
  const description = typeof b.description === 'string' ? b.description.trim().replace(/\s+/g, ' ') : '';
  if (!description) throw bad('Вкажіть, що в посилці (наприклад, «Одяг»).');
  if (description.length > DESCRIPTION_MAX) throw bad(`Опис вантажу — до ${DESCRIPTION_MAX} знаків.`);
  const payer = b.payer === 'sender' ? 'sender' : b.payer === undefined || b.payer === 'recipient' ? 'recipient' : null;
  if (!payer) throw bad('Доставку оплачує отримувач або відправник.');
  const cod = (b.cod ?? 'none') as CodKind;
  if (!(COD_KINDS as readonly string[]).includes(cod)) throw bad('Невідомий вид накладеного платежу.');
  let declared: number | null = null;
  if (b.declared_uah !== undefined && b.declared_uah !== null && b.declared_uah !== '') {
    declared = Number(b.declared_uah);
    if (!Number.isInteger(declared) || declared < 1 || declared > 1_000_000) {
      throw bad('Оголошена вартість — ціле число гривень від 1.');
    }
  }
  return {
    first_name: name(b.first_name, 'імʼя', true),
    last_name: name(b.last_name, 'прізвище', true),
    middle_name: name(b.middle_name, 'по батькові', false),
    weight_kg: weight,
    size_cm: size,
    seats,
    description,
    payer,
    cod,
    declared_uah: declared,
    confirm_retry: b.confirm_retry === true,
  };
}

/** «1500», «1500.5», «1500.55» — Nova Poshta's sums, no trailing zeros. */
export function uahText(cents: number): string {
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2).replace(/0$/, '');
}

function volumeOf(req: WaybillRequest): number {
  const volume = req.size_cm
    ? (req.size_cm.length * req.size_cm.width * req.size_cm.height) / 1_000_000
    : req.weight_kg / VOLUMETRIC_KG_PER_M3;
  return Math.max(MIN_VOLUME_M3, volume);
}

/** dd.mm.yyyy on the store's calendar — the day the parcel is handed in. */
async function handInDay(storeId: number): Promise<string> {
  const { rows } = await pool.query(`SELECT timezone FROM pos_stores WHERE id = $1`, [storeId]);
  const tz = typeof rows[0]?.timezone === 'string' && rows[0].timezone ? rows[0].timezone : 'Europe/Kyiv';
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric' })
    .formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('day')}.${get('month')}.${get('year')}`;
}

/** The money a buyer pays for the goods: the sale's, rounding included, else the order's. */
async function amountDueCents(row: Record<string, unknown>): Promise<number> {
  if (row.sale_id != null) {
    const { rows } = await pool.query(
      `SELECT total_cents, rounding_cents FROM pos_sales WHERE id = $1 AND status <> 'voided'`,
      [row.sale_id]
    );
    if (rows[0]) return Number(rows[0].total_cents) + Number(rows[0].rounding_cents ?? 0);
  }
  return Number(row.total_cents);
}

function pendingNow(row: Record<string, unknown>): boolean {
  return row.np_pending_at != null && Date.now() - new Date(String(row.np_pending_at)).getTime() < WAYBILL_PENDING_MS;
}

function refusalText(error: NovaPoshtaRequestError): string {
  const words = error.errors.filter(Boolean).join('; ');
  return words ? `Нова Пошта відмовила: ${words}` : 'Нова Пошта відмовила без пояснення.';
}

async function clientFor(storeId: number): Promise<NovaPoshtaClient> {
  const client = await novaPoshtaForStore(storeId);
  if (!client) {
    throw conflict('Додайте ключ API Нової Пошти на сторінці «Доставка» — без нього накладну не створити.', 'no_key');
  }
  return client;
}

/**
 * Make the order's waybill through Nova Poshta and write its number on the
 * order. Refused in words when the order, the sender or the address is not
 * ready; 502 with Nova Poshta's words when it refused; 504 when it did not
 * answer, the order then marked as in doubt.
 */
export async function createOrderWaybill(
  storeId: number,
  orderId: number,
  staffId: number,
  raw: unknown
): Promise<OnlineOrder> {
  const req = parseWaybillRequest(raw);
  const np = await clientFor(storeId);
  const sender = await novaPoshtaSenderOf(storeId);
  const senderReady =
    [sender.counterparty_ref, sender.contact_ref, sender.city_ref, sender.warehouse_ref].every(
      (ref) => typeof ref === 'string' && REF_RE.test(ref)
    ) && typeof sender.phone === 'string' && /^\d{10,12}$/.test(sender.phone.replace(/\D/g, ''));
  if (!senderReady) {
    throw conflict(
      'Оберіть відправника, контактну особу, місто й відділення відправлення на сторінці «Доставка».',
      'sender_incomplete'
    );
  }

  if (req.cod === 'payment_control' && sender.payment_control !== true) {
    throw conflict(
      '«Контроль оплати» — лише з договором з Новою Поштою. Відмітьте договір на сторінці «Доставка» або оберіть «Грошовий переказ».',
      'no_contract'
    );
  }

  // 1. Mark the order before anyone talks to Nova Poshta.
  const prepared = await inTransaction(async (client) => {
    const row = await readOrder(client, storeId, orderId, true);
    const status = row.status as OrderStatus;
    if (!LIVE.includes(status)) {
      throw conflict(`Замовлення ${STATUS_WORDS[status]} — накладна не створюється.`, 'closed');
    }
    const delivery = (row.delivery ?? {}) as Record<string, unknown>;
    if (delivery.method === 'pickup') throw conflict('Покупець забирає замовлення сам — накладна не потрібна.', 'pickup');
    const cityRef = String(delivery.city_ref ?? '');
    const warehouseRef = String(delivery.warehouse_ref ?? '');
    if (!REF_RE.test(cityRef) || !REF_RE.test(warehouseRef)) {
      throw conflict('У замовленні немає міста й відділення Нової Пошти.', 'no_address');
    }
    if (row.ttn) throw conflict(`У замовлення вже є ТТН ${row.ttn}.`, 'has_ttn');
    if (pendingNow(row)) {
      throw conflict('Накладну саме створюють у Новій Пошті — зачекайте хвилину.', 'waybill_in_progress');
    }
    const inDoubt = row.np_uncertain_at != null || row.np_pending_at != null;
    if (inDoubt && !req.confirm_retry) {
      throw conflict(
        'Минулого разу Нова Пошта не відповіла — накладна могла створитися. Перевірте в кабінеті Нової Пошти й, якщо її там немає, створіть ще раз.',
        'waybill_uncertain'
      );
    }
    await client.query(`UPDATE pos_online_orders SET np_pending_at = NOW() WHERE id = $1`, [orderId]);
    return {
      cityRef,
      warehouseRef,
      phone: String(row.buyer_phone),
      number: Number(row.number),
      due: await amountDueCents(row),
      payment: String(row.payment),
    };
  });

  const codCents = req.cod === 'none' ? 0 : prepared.due;
  const declared = req.declared_uah ?? Math.max(1, Math.ceil(prepared.due / 100));
  const clear = (sql: string, params: unknown[]) => pool.query(sql, params).catch((error) => {
    logger.error('Online order: the waybill mark could not be written', {
      orderId,
      error: error instanceof Error ? error.message : String(error),
    });
  });
  if (codCents > 0 && declared * 100 < codCents) {
    await clear(`UPDATE pos_online_orders SET np_pending_at = NULL WHERE id = $1`, [orderId]);
    throw bad(`Оголошена вартість не може бути меншою за накладений платіж (${uahText(codCents)} грн).`);
  }

  // The hand-in day is read before Nova Poshta is asked: a database hiccup
  // here must not mark the order «могла створитися» when nothing was sent.
  let date: string;
  try {
    date = await handInDay(storeId);
  } catch (error) {
    await clear(`UPDATE pos_online_orders SET np_pending_at = NULL WHERE id = $1`, [orderId]);
    throw error;
  }

  // 2. Nova Poshta — no transaction open.
  let saving = false;
  try {
    const recipient = await np.createRecipient({
      firstName: req.first_name,
      lastName: req.last_name,
      middleName: req.middle_name,
      phone: prepared.phone,
    });
    saving = true;
    const made = await np.createWaybill({
      sender: {
        counterpartyRef: sender.counterparty_ref!,
        contactRef: sender.contact_ref!,
        cityRef: sender.city_ref!,
        warehouseRef: sender.warehouse_ref!,
        phone: sender.phone!.replace(/\D/g, ''),
      },
      recipient: {
        counterpartyRef: recipient.ref,
        contactRef: recipient.contactRef,
        cityRef: prepared.cityRef,
        warehouseRef: prepared.warehouseRef,
        phone: prepared.phone,
      },
      payer: req.payer === 'sender' ? 'Sender' : 'Recipient',
      weightKg: req.weight_kg,
      volumeM3: volumeOf(req),
      seats: req.seats,
      description: req.description,
      declaredUah: declared,
      cod: codCents > 0 ? { kind: req.cod as 'money_transfer' | 'payment_control', amount: uahText(codCents) } : undefined,
      date,
      clientNumber: orderNumberText(prepared.number),
    });

    // 3. The number on the order. Should this write fail, the waybill exists
    // and is paid for: its number goes to the log, so it can be found and
    // typed in by hand rather than made a second time.
    await inTransaction(async (client) => {
      await client.query(
        `UPDATE pos_online_orders
         SET ttn = $2, np_document_ref = $3, np_pending_at = NULL, np_uncertain_at = NULL, updated_at = NOW()
         WHERE id = $1`,
        [orderId, made.number, made.ref]
      );
      await addEvent(client, storeId, orderId, 'waybill', staffId, {
        ttn: made.number,
        cost_uah: made.costUah,
        estimated_delivery: made.estimatedDelivery,
        cod_uah: codCents > 0 ? uahText(codCents) : null,
        cod_kind: codCents > 0 ? req.cod : null,
      });
    }).catch((error) => {
      logger.error('Online order: Nova Poshta made a waybill the order could not record', {
        storeId,
        orderId,
        ttn: made.number,
        ref: made.ref,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    });
    return getOnlineOrder(storeId, orderId);
  } catch (error) {
    if (error instanceof OnlineOrderError) throw error;
    const failure = error instanceof NovaPoshtaRequestError ? error : null;
    if (failure?.refused || !saving) {
      await clear(`UPDATE pos_online_orders SET np_pending_at = NULL WHERE id = $1`, [orderId]);
      if (failure?.refused) throw new OnlineOrderError(refusalText(failure), 502, 'np_refused');
      throw new OnlineOrderError('Нова Пошта не відповіла — накладну не створено. Спробуйте ще раз.', 504, 'np_no_answer');
    }
    await clear(`UPDATE pos_online_orders SET np_pending_at = NULL, np_uncertain_at = NOW() WHERE id = $1`, [orderId]);
    await addEvent(pool, storeId, orderId, 'waybill_unknown', staffId).catch(() => undefined);
    throw new OnlineOrderError(
      'Нова Пошта не відповіла — накладна могла створитися. Перевірте в кабінеті Нової Пошти, перш ніж створювати ще раз.',
      504,
      'waybill_uncertain'
    );
  }
}

/** Delete the waybill the API made, while the parcel has not left (`shipped`/`done` refuse). */
export async function deleteOrderWaybill(storeId: number, orderId: number, staffId: number): Promise<OnlineOrder> {
  const np = await clientFor(storeId);
  // 1. Mark the order before Nova Poshta is asked, as creating does: a second
  // tap (or a second till) meets «саме змінюють» instead of a second delete.
  const row = await inTransaction(async (client) => {
    const found = await readOrder(client, storeId, orderId, true);
    const status = found.status as OrderStatus;
    if (!found.np_document_ref) {
      throw conflict('Цю ТТН вписано вручну — видаліть її в кабінеті Нової Пошти.', 'not_api_waybill');
    }
    if (status === 'shipped' || status === 'done') {
      throw conflict(`Замовлення ${STATUS_WORDS[status]} — накладну вже не видалити.`, 'closed');
    }
    if (pendingNow(found)) throw conflict('Накладну саме змінюють — зачекайте хвилину.', 'waybill_in_progress');
    await client.query(`UPDATE pos_online_orders SET np_pending_at = NOW() WHERE id = $1`, [orderId]);
    return found;
  });
  const unmark = () =>
    pool.query(`UPDATE pos_online_orders SET np_pending_at = NULL WHERE id = $1`, [orderId]).catch((error) => {
      logger.error('Online order: the waybill mark could not be cleared', {
        orderId,
        error: error instanceof Error ? error.message : String(error),
      });
    });

  // 2. Nova Poshta — no transaction open.
  try {
    await np.deleteWaybill(String(row.np_document_ref));
  } catch (error) {
    await unmark();
    if (error instanceof NovaPoshtaRequestError && error.refused) {
      throw new OnlineOrderError(refusalText(error), 502, 'np_refused');
    }
    throw new OnlineOrderError(
      'Нова Пошта не відповіла — накладна могла видалитися. Перевірте в кабінеті Нової Пошти: якщо вона там є, спробуйте ще раз; якщо її немає — зітріть номер ТТН у картці замовлення.',
      504,
      'np_no_answer'
    );
  }

  // 3. Write it down; the mark goes with the number.
  await inTransaction(async (client) => {
    await client.query(
      `UPDATE pos_online_orders
       SET ttn = NULL, np_document_ref = NULL, np_uncertain_at = NULL, np_pending_at = NULL, updated_at = NOW()
       WHERE id = $1 AND store_id = $2 AND np_document_ref = $3`,
      [orderId, storeId, row.np_document_ref]
    );
    await addEvent(client, storeId, orderId, 'waybill_deleted', staffId, { ttn: row.ttn });
  }).catch(async (error) => {
    await unmark();
    logger.error('Online order: Nova Poshta deleted the waybill but the order was not updated', {
      orderId,
      ttn: row.ttn,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  });
  return getOnlineOrder(storeId, orderId);
}

/** The sticker of the order's waybill, 100×100 mm, as a PDF. */
export async function orderWaybillLabel(storeId: number, orderId: number): Promise<{ ttn: string; pdf: Buffer }> {
  const row = await readOrder(pool, storeId, orderId);
  if (!row.ttn) throw conflict('У замовлення ще немає ТТН.', 'no_ttn');
  const np = await clientFor(storeId);
  try {
    return { ttn: String(row.ttn), pdf: await np.waybillLabel(String(row.ttn)) };
  } catch {
    throw new OnlineOrderError(
      `Нова Пошта не дала наклейку для ТТН ${row.ttn} — надрукуйте її в кабінеті Нової Пошти.`,
      502,
      'np_no_label'
    );
  }
}
