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
// - A phone is an OFFER. Nothing here writes a bill or a customer: the
//   waiter's screen puts the card on the bill through the bill's own PATCH
//   (or creates the card through the customer list) and then says so here.
//   A guest could type anybody's number — the waiter sees whose card it is.
// - The guest learns nothing about the store's customers: not whether the
//   number is known, not a name, not a discount. Their phone is told only
//   «passed to the waiter» / «the waiter added you», and sees its own number
//   masked to the last four digits (everyone at the table shares the QR).
// - One live offer per table (the partial unique index in 141). A second
//   number from the table replaces the first.
// - The phone is personal data given for this visit: `wipeGuestPhones`
//   deletes the rows after PHONE_KEEP_DAYS.

import { pool } from '../db.js';
import type { MenuTable } from './public-menu/menu.service.js';

export class GuestPhoneError extends Error {}
export class GuestPhoneNotFound extends GuestPhoneError {}
/** 409: the offer is no longer waiting (the guest took it back, or it expired). */
export class GuestPhoneConflict extends GuestPhoneError {}

/** How long a waiter's screen shows an offer nobody answered. A table sits longer than a call waits. */
export const PHONE_TTL_MINUTES = 180;
/** How long an offer, and the phone in it, is kept at all. */
export const PHONE_KEEP_DAYS = 2;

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
  /** The store's customer with this number, or null — none, or two that fit equally. */
  customer: GuestPhoneMatch | null;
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

/** Offers nobody answered in time stop being offers. Called wherever they are read. */
export async function expireStalePhones(storeId: number): Promise<void> {
  await pool.query(
    `UPDATE pos_guest_phones SET status = 'expired', updated_at = NOW()
      WHERE store_id = $1 AND status = 'pending' AND expires_at < NOW()`,
    [storeId]
  );
}

// ── the guest ───────────────────────────────────────────────────────

async function replaceLive(storeId: number, tableId: number, phone: string): Promise<Record<string, unknown> | null> {
  const updated = await pool.query(
    `UPDATE pos_guest_phones
        SET phone = $3, updated_at = NOW(), expires_at = NOW() + make_interval(mins => $4)
      WHERE store_id = $1 AND table_id = $2 AND status = 'pending'
      RETURNING *`,
    [storeId, tableId, phone, PHONE_TTL_MINUTES]
  );
  return updated.rows[0] ?? null;
}

/** A guest leaves a phone. A table's live offer takes the new number instead of a second row. */
export async function submitPhone(storeId: number, table: MenuTable, raw: unknown): Promise<GuestPhoneView> {
  const phone = normalizeGuestPhone(raw);
  await expireStalePhones(storeId);
  const replaced = await replaceLive(storeId, table.id, phone);
  if (replaced) return viewOf(replaced);
  try {
    const inserted = await pool.query(
      `INSERT INTO pos_guest_phones (store_id, table_id, phone, expires_at)
       VALUES ($1, $2, $3, NOW() + make_interval(mins => $4))
       RETURNING *`,
      [storeId, table.id, phone, PHONE_TTL_MINUTES]
    );
    return viewOf(inserted.rows[0]);
  } catch (error) {
    // Two phones at one table sending at once: the loser writes over the winner's row.
    if (typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505') {
      const won = await replaceLive(storeId, table.id, phone);
      if (won) return viewOf(won);
    }
    throw error;
  }
}

/** The table's latest offer from its last PHONE_TTL_MINUTES, or null. */
export async function getOwnPhone(storeId: number, table: MenuTable): Promise<GuestPhoneView | null> {
  await expireStalePhones(storeId);
  const result = await pool.query(
    `SELECT * FROM pos_guest_phones
      WHERE store_id = $1 AND table_id = $2 AND phone IS NOT NULL
        AND created_at > NOW() - make_interval(mins => $3)
      ORDER BY created_at DESC, id DESC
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
 * one card fits that way. An offer whose card is already on the table's bill
 * is left out: there is nothing to do.
 */
export async function listLivePhones(storeId: number, tableId?: number): Promise<LiveGuestPhone[]> {
  await expireStalePhones(storeId);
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
            AND (c.phone = g.phone OR (length(c.phone) >= 9 AND right(c.phone, 9) = right(g.phone, 9)))
          ORDER BY (c.phone = g.phone) DESC, c.id ASC
          LIMIT 1
       ) m ON TRUE
       LEFT JOIN LATERAL (
         SELECT id, customer_id FROM pos_bills
          WHERE store_id = g.store_id AND table_id = g.table_id AND status = 'open'
          ORDER BY id DESC
          LIMIT 1
       ) b ON TRUE
      WHERE g.store_id = $1 AND g.status = 'pending' AND g.phone IS NOT NULL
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
      bill_id: row.bill_id == null ? null : Number(row.bill_id),
    });
  }
  return live;
}

/**
 * The waiter put a card on the table's bill — the matched one, or one they
 * created with the guest's number. The bill itself was written by the bill's
 * PATCH; this closes the offer. Idempotent: a second tap answers `already`.
 * An offer the guest took back, or that expired, is a 409 the screen drops.
 */
export async function markPhoneLinked(input: {
  storeId: number;
  staffId: number;
  phoneId: number;
  customerId: unknown;
}): Promise<{ status: 'linked'; already: boolean }> {
  const customerId = Number(input.customerId);
  if (!Number.isInteger(customerId) || customerId <= 0) throw new GuestPhoneError('Вкажіть клієнта');
  const known = await pool.query(`SELECT 1 FROM pos_customers WHERE id = $1 AND store_id = $2`, [
    customerId,
    input.storeId,
  ]);
  if (known.rows.length === 0) throw new GuestPhoneNotFound('Клієнта не знайдено');
  const updated = await pool.query(
    `UPDATE pos_guest_phones
        SET status = 'linked', customer_id = $3, handled_at = NOW(), handled_by = $4, updated_at = NOW()
      WHERE store_id = $1 AND id = $2 AND status = 'pending'
      RETURNING id`,
    [input.storeId, input.phoneId, customerId, input.staffId]
  );
  if (updated.rows.length > 0) return { status: 'linked', already: false };
  const current = await pool.query(`SELECT status FROM pos_guest_phones WHERE store_id = $1 AND id = $2`, [
    input.storeId,
    input.phoneId,
  ]);
  if (current.rows.length === 0) throw new GuestPhoneNotFound('Номер не знайдено');
  const status = String(current.rows[0].status);
  if (status === 'linked') return { status: 'linked', already: true };
  throw new GuestPhoneConflict(
    status === 'cancelled' ? 'Гість забрав номер' : status === 'dismissed' ? 'Номер уже відкладено' : 'Номер застарів'
  );
}

/** «Не зараз». Idempotent, and quiet about an offer that is already gone. */
export async function dismissPhone(input: {
  storeId: number;
  staffId: number;
  phoneId: number;
}): Promise<{ dismissed: true }> {
  const updated = await pool.query(
    `UPDATE pos_guest_phones
        SET status = 'dismissed', handled_at = NOW(), handled_by = $3, updated_at = NOW()
      WHERE store_id = $1 AND id = $2 AND status = 'pending'
      RETURNING id`,
    [input.storeId, input.phoneId, input.staffId]
  );
  if (updated.rows.length === 0) {
    const current = await pool.query(`SELECT 1 FROM pos_guest_phones WHERE store_id = $1 AND id = $2`, [
      input.storeId,
      input.phoneId,
    ]);
    if (current.rows.length === 0) throw new GuestPhoneNotFound('Номер не знайдено');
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
