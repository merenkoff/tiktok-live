// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/guest-phones.service.ts — a guest at a table leaves their phone in
// the QR menu, and the waiter puts their customer card on the table's bill
// with one tap (TechDocs/POS_QR_MENU.md, phase Q11; migration 141). The
// customer on a bill is variant А of POS_TABLES.md §3.2 — this is how the
// guest helps the waiter find it.
//
// Two audiences, like `waiter-calls.service.ts`:
//
//   the GUEST (no login; the route has already checked the store token, the
//   owner's switch, the table and its key) — leave a phone, look, take it back;
//   the WAITER (`ensurePosAuth`) — what is waiting, «Привʼязати», «Не зараз».
//
// Rules that are easy to get wrong:
//
// - A phone is an OFFER. Nothing reaches a bill until a waiter taps
//   «Привʼязати»: `linkPhone` then puts the card on the table's bill (opening
//   it when the table is free) and closes the offer in ONE transaction, and
//   only while the offer still holds the number the waiter's screen showed.
//   A guest could type anybody's number — the waiter sees whose card it is.
// - The guest learns nothing about the store's customers: not whether the
//   number is known, not a name, not a discount. Their phone is told only
//   «passed to the waiter» / «the waiter added you», and sees its own number
//   masked to the last four digits (everyone at the table shares the QR).
// - One live offer per table (the partial unique index in 141). A second
//   number from the table replaces the first, in the same row — which is why
//   «Привʼязати» and «Не зараз» name the number they were shown.
// - An offer belongs to ONE visit. The table's bill closing ends it
//   (`OF_THIS_VISIT`): the next party at that table neither sees it on their
//   phone nor is offered on their bill. Nothing hooks the bill's many ways of
//   closing — `settlePhones` works it out wherever offers are read.
// - A QR is a photograph: sends are bounded per table (in memory — the API
//   runs one replica, TechDocs/POS_SINGLE_INSTANCE.md), and a number a waiter
//   has just put aside does not come straight back.
// - The phone is personal data given for this visit: `wipeGuestPhones`
//   deletes the rows, phone and all, after PHONE_KEEP_DAYS.

import { pool } from '../db.js';
import * as bills from './bills.service.js';
import type { MenuTable } from './public-menu/menu.service.js';

export class GuestPhoneError extends Error {}
export class GuestPhoneNotFound extends GuestPhoneError {}
/** 409: the offer is no longer what the screen showed (taken back, expired, another number by now). */
export class GuestPhoneConflict extends GuestPhoneError {}
/** 429: too many numbers from one table, or the number a waiter has just put aside. */
export class GuestPhoneTooMany extends GuestPhoneError {}

/** How long a waiter's screen shows an offer nobody answered. A table sits longer than a call waits. */
export const PHONE_TTL_MINUTES = 180;
/** How long an offer, and the phone in it, is kept at all. */
export const PHONE_KEEP_DAYS = 2;
/** How many numbers one table may send per window: a typo or two, a friend's card — not a script. */
export const PHONE_MAX_SENDS = 6;
export const PHONE_SEND_WINDOW_MS = 10 * 60 * 1000;
/** After «Не зараз» the SAME number is not offered again this long; another number is. */
export const PHONE_REDISMISS_MINUTES = 30;

const recentSends = new Map<string, number[]>();

/** Test seam: forget which table sent how often. */
export function resetGuestPhoneLimits(): void {
  recentSends.clear();
}

/** Count one send against the table's window; throws when it is already full. */
function takeSendSlot(storeId: number, tableId: number, now = Date.now()): void {
  const key = `${storeId}:${tableId}`;
  const fresh = (recentSends.get(key) ?? []).filter((at) => now - at < PHONE_SEND_WINDOW_MS);
  if (fresh.length >= PHONE_MAX_SENDS) {
    recentSends.set(key, fresh);
    throw new GuestPhoneTooMany('Забагато спроб із цього стола. Скажіть номер офіціанту.');
  }
  fresh.push(now);
  recentSends.set(key, fresh);
}

/**
 * «This offer is of the visit the table is having now»: no bill of its table
 * was closed (paid or cancelled) after the number was left. `g` is the offer.
 */
const OF_THIS_VISIT = `NOT EXISTS (
  SELECT 1 FROM pos_bills vb
   WHERE vb.store_id = g.store_id AND vb.table_id = g.table_id
     AND vb.status <> 'open' AND vb.closed_at > g.created_at)`;

/** A customer's phone `c` fits an offer's `g`: the same digits, or the same last nine (067… and +380 67…). */
const PHONE_FITS = `(c.phone = g.phone OR (length(c.phone) >= 9 AND right(c.phone, 9) = right(g.phone, 9)))`;

/**
 * What a row's `share_seq` becomes when it is linked (migration 142): its place
 * in the queue the people-share export reads — only for a row whose guest
 * carries the cookie of a store that shares. `row` is the table's name or alias
 * in that UPDATE.
 */
const shareSeq = (row: string): string => `CASE WHEN ${row}.guest_id IS NOT NULL THEN nextval('pos_guest_phone_share_seq') END`;

type PhoneStatus = 'pending' | 'linked' | 'dismissed' | 'expired' | 'cancelled';

/** What the guest's phone is told about its table's offer. */
export interface GuestPhoneView {
  status: PhoneStatus;
  /** «•••• 0123» — enough for the guest to see it is their number, no more. */
  masked: string;
  created_at: string;
}

/** A card the phone matched, as the waiter's screen names it. */
export interface GuestPhoneMatch {
  id: number;
  name: string;
  discount_percent: number;
}

/** A live offer, as a waiter's screen shows it. */
export interface LiveGuestPhone {
  id: number;
  table_id: number;
  table_name: string;
  hall_name: string;
  /** Digits, 380… for a Ukrainian number; the screen formats it. */
  phone: string;
  created_at: string;
  expires_at: string;
  /** The store's customer with this number, or null — none, or several that fit equally (`matches`). */
  customer: GuestPhoneMatch | null;
  /** How many of the store's cards fit the number. Above one with no `customer`: the waiter picks. */
  matches: number;
  /** The table's open bill, or null when the table is free. */
  bill_id: number | null;
}

/**
 * A phone as a guest types it — «067 555 01 23», «+38 (067) 555-01-23» — to
 * digits, a Ukrainian local number widened to 380…, the form the till stores
 * a customer's phone in. Anything that is not 10 to 15 digits is refused.
 */
export function normalizeGuestPhone(raw: unknown): string {
  if (typeof raw !== 'string') throw new GuestPhoneError('Вкажіть номер телефону');
  const text = raw.trim();
  if (text.length > 32 || !/^\+?[0-9()\-\s.]+$/.test(text)) {
    throw new GuestPhoneError('Номер — лише цифри, можна з «+», пробілами, дужками й дефісами');
  }
  let digits = text.replace(/\D/g, '');
  if (digits.length === 10 && digits.startsWith('0')) digits = `38${digits}`;
  else if (digits.length === 9) digits = `380${digits}`;
  if (digits.length < 10 || digits.length > 15) throw new GuestPhoneError('Номер не схожий на телефон — перевірте цифри');
  return digits;
}

function iso(value: unknown): string {
  return new Date(value as string).toISOString();
}

function maskOf(phone: unknown): string {
  const digits = typeof phone === 'string' ? phone : '';
  return digits.length >= 4 ? `•••• ${digits.slice(-4)}` : '••••';
}

function viewOf(row: Record<string, unknown>): GuestPhoneView {
  return { status: row.status as PhoneStatus, masked: maskOf(row.phone), created_at: iso(row.created_at) };
}

/**
 * Offers that stopped being offers, settled wherever they are read:
 *
 * - nobody answered in time, or the table's bill closed after the number was
 *   left — the visit is over, and the next party must not inherit it;
 * - the card with that number is already on the table's open bill (the waiter
 *   found it through «Клієнт» instead of the card): that IS «linked», and the
 *   guest's phone should say so.
 */
export async function settlePhones(storeId: number): Promise<void> {
  await pool.query(
    `UPDATE pos_guest_phones g SET status = 'expired', updated_at = NOW()
      WHERE g.store_id = $1 AND g.status = 'pending'
        AND (g.expires_at < NOW() OR NOT ${OF_THIS_VISIT})`,
    [storeId]
  );
  await pool.query(
    `UPDATE pos_guest_phones g
        SET status = 'linked', customer_id = b.customer_id, handled_at = NOW(), updated_at = NOW(),
            share_seq = ${shareSeq('g')}
       FROM pos_bills b
       JOIN pos_customers c ON c.id = b.customer_id AND c.store_id = b.store_id
      WHERE g.store_id = $1 AND g.status = 'pending'
        AND b.store_id = g.store_id AND b.table_id = g.table_id AND b.status = 'open'
        AND ${PHONE_FITS}`,
    [storeId]
  );
}

// ── the guest ───────────────────────────────────────────────────────

/** The people-share cookie a row may keep: a short plain id, or nothing. */
function guestIdOrNull(value: string | null | undefined): string | null {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : null;
}

async function replaceLive(
  storeId: number,
  tableId: number,
  phone: string,
  guestId: string | null
): Promise<Record<string, unknown> | null> {
  // The number AND whose browser typed it: another phone at the table writes
  // over both, so a cookie never stays beside a number it did not type.
  const updated = await pool.query(
    `UPDATE pos_guest_phones
        SET phone = $3, guest_id = $5, updated_at = NOW(), expires_at = NOW() + make_interval(mins => $4)
      WHERE store_id = $1 AND table_id = $2 AND status = 'pending'
      RETURNING *`,
    [storeId, tableId, phone, PHONE_TTL_MINUTES, guestId]
  );
  return updated.rows[0] ?? null;
}

/**
 * A guest leaves a phone. A table's live offer takes the new number instead of
 * a second row. Bounded per table, and the number a waiter put aside a moment
 * ago is not offered again — the guest is told to say it out loud instead.
 *
 * `guestId` is the browser's people-share cookie, given by the route only for
 * a store that shares its guests (migration 142): it is what lets the number
 * join that browser's record in the people base once a waiter links the card.
 */
export async function submitPhone(
  storeId: number,
  table: MenuTable,
  raw: unknown,
  guestId: string | null = null
): Promise<GuestPhoneView> {
  const phone = normalizeGuestPhone(raw);
  const guest = guestIdOrNull(guestId);
  takeSendSlot(storeId, table.id);
  await settlePhones(storeId);
  const aside = await pool.query(
    `SELECT 1 FROM pos_guest_phones g
      WHERE g.store_id = $1 AND g.table_id = $2 AND g.status = 'dismissed' AND g.phone = $3
        AND g.handled_at > NOW() - make_interval(mins => $4)
        AND ${OF_THIS_VISIT}
      LIMIT 1`,
    [storeId, table.id, phone, PHONE_REDISMISS_MINUTES]
  );
  if (aside.rows.length > 0) {
    throw new GuestPhoneTooMany('Офіціант уже бачив цей номер. Якщо картка потрібна — скажіть йому про це.');
  }
  const replaced = await replaceLive(storeId, table.id, phone, guest);
  if (replaced) return viewOf(replaced);
  try {
    const inserted = await pool.query(
      `INSERT INTO pos_guest_phones (store_id, table_id, phone, guest_id, expires_at)
       VALUES ($1, $2, $3, $5, NOW() + make_interval(mins => $4))
       RETURNING *`,
      [storeId, table.id, phone, PHONE_TTL_MINUTES, guest]
    );
    return viewOf(inserted.rows[0]);
  } catch (error) {
    // Two phones at one table sending at once: the loser writes over the winner's row.
    if (typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505') {
      const won = await replaceLive(storeId, table.id, phone, guest);
      if (won) return viewOf(won);
    }
    throw error;
  }
}

/**
 * What this visit's guests may see of their table's number: the live offer,
 * else the one a waiter linked, else the latest answered within
 * PHONE_TTL_MINUTES — never one from before the table's last bill closed. The
 * window is `updated_at`: a corrected number keeps its row, and a live offer
 * is shown however old its first digit is.
 */
export async function getOwnPhone(storeId: number, table: MenuTable): Promise<GuestPhoneView | null> {
  await settlePhones(storeId);
  const result = await pool.query(
    `SELECT g.* FROM pos_guest_phones g
      WHERE g.store_id = $1 AND g.table_id = $2
        AND (g.status = 'pending' OR g.updated_at > NOW() - make_interval(mins => $3))
        AND ${OF_THIS_VISIT}
      ORDER BY (g.status = 'pending') DESC, (g.status = 'linked') DESC, g.updated_at DESC, g.id DESC
      LIMIT 1`,
    [storeId, table.id, PHONE_TTL_MINUTES]
  );
  return result.rows.length > 0 ? viewOf(result.rows[0]) : null;
}

/** The guest takes the number back while nobody has answered. Taking back what is gone is fine. */
export async function cancelOwnPhone(storeId: number, table: MenuTable): Promise<{ cancelled: true }> {
  await pool.query(
    `UPDATE pos_guest_phones SET status = 'cancelled', updated_at = NOW()
      WHERE store_id = $1 AND table_id = $2 AND status = 'pending'`,
    [storeId, table.id]
  );
  return { cancelled: true };
}

// ── the waiter ──────────────────────────────────────────────────────

/**
 * Every live offer — one table's, or the whole store's — oldest first, each
 * with the card its number matches: the same digits, or the same last nine
 * (a card saved as 067… and a guest typing +380 67…), and only when exactly
 * one card fits that way; `matches` says how many do, so the screen can tell
 * «no such customer» from «several — pick one». An offer whose card is
 * already on the table's bill was closed by `settlePhones` a line earlier.
 */
export async function listLivePhones(storeId: number, tableId?: number): Promise<LiveGuestPhone[]> {
  await settlePhones(storeId);
  const result = await pool.query(
    `SELECT g.id, g.table_id, g.phone, g.created_at, g.expires_at, t.name AS table_name, h.name AS hall_name,
            m.id AS c_id, m.name AS c_name, m.discount_percent AS c_discount_percent, m.exact AS c_exact, m.fits AS c_fits,
            b.id AS bill_id, b.customer_id AS bill_customer_id
       FROM pos_guest_phones g
       JOIN pos_tables t ON t.id = g.table_id
       JOIN pos_halls h ON h.id = t.hall_id
       LEFT JOIN LATERAL (
         SELECT c.id, c.name, c.discount_percent, (c.phone = g.phone) AS exact, COUNT(*) OVER () AS fits
           FROM pos_customers c
          WHERE c.store_id = g.store_id
            AND ${PHONE_FITS}
          ORDER BY (c.phone = g.phone) DESC, c.id ASC
          LIMIT 1
       ) m ON TRUE
       LEFT JOIN LATERAL (
         SELECT id, customer_id FROM pos_bills
          WHERE store_id = g.store_id AND table_id = g.table_id AND status = 'open'
          ORDER BY id DESC
          LIMIT 1
       ) b ON TRUE
      WHERE g.store_id = $1 AND g.status = 'pending'
        AND ($2::bigint IS NULL OR g.table_id = $2)
      ORDER BY g.created_at ASC, g.id ASC`,
    [storeId, tableId ?? null]
  );
  const live: LiveGuestPhone[] = [];
  for (const row of result.rows) {
    const fits = row.c_id != null && (row.c_exact === true || Number(row.c_fits) === 1);
    const customer: GuestPhoneMatch | null = fits
      ? {
          id: Number(row.c_id),
          name: String(row.c_name),
          discount_percent: Math.min(100, Math.max(0, Math.round(Number(row.c_discount_percent ?? 0) || 0))),
        }
      : null;
    if (customer && row.bill_customer_id != null && Number(row.bill_customer_id) === customer.id) continue;
    live.push({
      id: Number(row.id),
      table_id: Number(row.table_id),
      table_name: String(row.table_name),
      hall_name: String(row.hall_name),
      phone: String(row.phone),
      created_at: iso(row.created_at),
      expires_at: iso(row.expires_at),
      customer,
      matches: row.c_id == null ? 0 : Number(row.c_fits),
      bill_id: row.bill_id == null ? null : Number(row.bill_id),
    });
  }
  return live;
}

/** The digits a waiter's screen showed, when it says so; null when the request names none. */
function shownPhone(raw: unknown): string | null {
  if (raw == null || raw === '') return null;
  return String(raw).replace(/\D/g, '');
}

const GONE_WORDS: Record<Exclude<PhoneStatus, 'pending' | 'linked'>, string> = {
  cancelled: 'Гість забрав номер',
  dismissed: 'Номер уже відкладено',
  expired: 'Номер застарів',
};
const CHANGED = 'Гість змінив номер — перевірте картку ще раз';

export interface LinkPhoneInput {
  storeId: number;
  staffId: number;
  phoneId: number;
  customerId: unknown;
  /** The number the waiter's card showed. A row that holds another by now is refused. */
  phone?: unknown;
}

/**
 * «Привʼязати»: the card goes on the table's bill — opened for it when the
 * table is free — and the offer closes, in ONE transaction, so a refusal
 * (the guest took the number back, typed another, the visit ended) leaves the
 * bill exactly as it was. Idempotent: a second tap with the same card answers
 * `already`. Returns the bill the card is on.
 */
export async function linkPhone(input: LinkPhoneInput): Promise<{ status: 'linked'; already: boolean; bill: bills.Bill }> {
  const customerId = Number(input.customerId);
  if (!Number.isInteger(customerId) || customerId <= 0) throw new GuestPhoneError('Вкажіть клієнта');
  const shown = shownPhone(input.phone);
  await settlePhones(input.storeId);

  const client = await pool.connect();
  let outcome: { billId: number; already: boolean };
  try {
    await client.query('BEGIN');
    const locked = await client.query(`SELECT * FROM pos_guest_phones WHERE store_id = $1 AND id = $2 FOR UPDATE`, [
      input.storeId,
      input.phoneId,
    ]);
    if (locked.rows.length === 0) throw new GuestPhoneNotFound('Номер не знайдено');
    const offer = locked.rows[0];
    const status = String(offer.status) as PhoneStatus;
    const known = await client.query(`SELECT 1 FROM pos_customers WHERE id = $1 AND store_id = $2`, [
      customerId,
      input.storeId,
    ]);
    if (known.rows.length === 0) throw new GuestPhoneNotFound('Клієнта не знайдено');

    if (status === 'linked') {
      // A second tap, or the card reached the bill through «Клієнт» first.
      if (offer.customer_id == null || Number(offer.customer_id) !== customerId) {
        throw new GuestPhoneConflict('Цей номер уже привʼязано до іншої картки');
      }
      const open = await client.query(
        `SELECT id FROM pos_bills WHERE store_id = $1 AND table_id = $2 AND status = 'open'`,
        [input.storeId, offer.table_id]
      );
      if (open.rows.length === 0) throw new GuestPhoneConflict('Рахунок стола вже закрито');
      outcome = { billId: Number(open.rows[0].id), already: true };
    } else {
      if (status !== 'pending') throw new GuestPhoneConflict(GONE_WORDS[status]);
      if (shown !== null && shown !== String(offer.phone)) throw new GuestPhoneConflict(CHANGED);
      const opened = await bills.openBillTx(client, {
        storeId: input.storeId,
        staffId: input.staffId,
        tableId: Number(offer.table_id),
        customerId,
      });
      if (!opened.created) {
        const put = await client.query(
          `UPDATE pos_bills SET customer_id = $3, updated_at = NOW()
            WHERE store_id = $1 AND id = $2 AND status = 'open'`,
          [input.storeId, opened.billId, customerId]
        );
        if (put.rowCount === 0) throw new GuestPhoneConflict('Рахунок стола вже закрито');
      }
      await client.query(
        `UPDATE pos_guest_phones
            SET status = 'linked', customer_id = $2, handled_at = NOW(), handled_by = $3, updated_at = NOW(),
                share_seq = ${shareSeq('pos_guest_phones')}
          WHERE id = $1`,
        [offer.id, customerId, input.staffId]
      );
      outcome = { billId: opened.billId, already: false };
    }
    await client.query('COMMIT');
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // The connection is gone; there is nothing left to roll back.
    }
    throw error;
  } finally {
    client.release();
  }
  return { status: 'linked', already: outcome.already, bill: await bills.getBill(input.storeId, outcome.billId) };
}

/**
 * «Не зараз». Idempotent, and quiet about an offer that is already gone — but
 * not about one that holds ANOTHER number by now: the waiter put aside the
 * number they saw, not the one the guest has just corrected it to.
 */
export async function dismissPhone(input: {
  storeId: number;
  staffId: number;
  phoneId: number;
  phone?: unknown;
}): Promise<{ dismissed: true }> {
  const shown = shownPhone(input.phone);
  const updated = await pool.query(
    `UPDATE pos_guest_phones
        SET status = 'dismissed', handled_at = NOW(), handled_by = $3, updated_at = NOW()
      WHERE store_id = $1 AND id = $2 AND status = 'pending' AND ($4::text IS NULL OR phone = $4)
      RETURNING id`,
    [input.storeId, input.phoneId, input.staffId, shown]
  );
  if (updated.rows.length === 0) {
    const current = await pool.query(`SELECT status, phone FROM pos_guest_phones WHERE store_id = $1 AND id = $2`, [
      input.storeId,
      input.phoneId,
    ]);
    if (current.rows.length === 0) throw new GuestPhoneNotFound('Номер не знайдено');
    if (String(current.rows[0].status) === 'pending' && shown !== null && shown !== String(current.rows[0].phone)) {
      throw new GuestPhoneConflict(CHANGED);
    }
  }
  return { dismissed: true };
}

// ── housekeeping ────────────────────────────────────────────────────

/** Delete offers older than `days`, phone and all. Returns how many rows went. */
export async function wipeGuestPhones(days = PHONE_KEEP_DAYS): Promise<number> {
  const result = await pool.query(
    `DELETE FROM pos_guest_phones WHERE created_at < NOW() - ($1::int * INTERVAL '1 day')`,
    [days]
  );
  return result.rowCount ?? 0;
}
