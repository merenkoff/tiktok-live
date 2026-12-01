// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/store-notice.ts — the operator's «натяк» to ONE store
// (TechDocs/POS_SUPER_ADMIN_V2.md, СА8; migration 127).
//
// The operator of this deployment may tell a store one line of text — that it
// uses more than its tariff covers, that a payment is late. The store's own
// screens show it as the strip that cannot be closed, the very strip a copy
// without a licence key shows (`license/notice.ts`): the text travels in the
// same field of the session answer, `store.license_notice`, so every shell
// that draws the one draws the other, tills already released included, and a
// till that starts without a network shows what its last login carried.
//
// A NOTICE, never a lever — the rule of the licence notice, kept here word for
// word: nothing in this file blocks, slows or switches off anything, and a
// store with a notice sells exactly as a store without one.
//
// It is also the only thing of the operator's ledger a store session reads:
// `pos_store_notices` holds the text meant for the store and nothing else, so
// the tariff, the payments and the operator's note about a client stay out of
// every query a login makes.

import { pool } from '../db.js';
import { logger } from '../logger.js';
import { cleanNoticeText, type LicenseNotice } from './license/notice.js';
import { STORE_NOTICE_MAX } from './super-billing.js';
import type { PosRole } from './types.js';

export const NOTICE_AUDIENCES = ['owner', 'staff'] as const;
/** `owner` — only the owner's sessions; `staff` — everybody who signs in to the store. */
export type NoticeAudience = (typeof NOTICE_AUDIENCES)[number];

export interface StoreNotice {
  text: string;
  audience: NoticeAudience;
  /**
   * What the store was over when it was sent (`issueKey`): a ledger write that
   * leaves none of them takes the notice back by itself. Empty — the
   * operator's own word, which stays until the operator takes it back.
   */
  issue_keys: string[];
  created_at: string;
}

export class StoreNoticeError extends Error {}

const audienceOf = (value: unknown): NoticeAudience => (value === 'staff' ? 'staff' : 'owner');
const keysOf = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);

function noticeOf(row: Record<string, unknown>): StoreNotice {
  return {
    text: String(row.text),
    audience: audienceOf(row.audience),
    issue_keys: keysOf(row.issue_keys),
    created_at: new Date(row.created_at as string).toISOString(),
  };
}

/** Does a session of this role see a notice meant for this audience? Pure. */
export function noticeVisibleTo(audience: NoticeAudience, role: PosRole): boolean {
  return audience === 'staff' || role === 'owner';
}

/**
 * What a session answer carries for the strip, or null. One primary-key read,
 * and best-effort like the licence counter beside it: a failure is logged and
 * the session simply opens with no strip — a notice never keeps anybody out.
 */
export async function storeNoticeFor(storeId: number, role: PosRole): Promise<LicenseNotice | null> {
  try {
    const result = await pool.query(`SELECT text, audience FROM pos_store_notices WHERE store_id = $1`, [storeId]);
    const row = result.rows[0] as { text: string; audience: string } | undefined;
    if (!row || !noticeVisibleTo(audienceOf(row.audience), role)) return null;
    const text = cleanNoticeText(row.text);
    return text ? { text } : null;
  } catch (error) {
    logger.warn('pos store notice: cannot read', { storeId, error: error instanceof Error ? error.message : 'db_error' });
    return null;
  }
}

export async function getStoreNotice(storeId: number): Promise<StoreNotice | null> {
  const result = await pool.query(`SELECT text, audience, issue_keys, created_at FROM pos_store_notices WHERE store_id = $1`, [storeId]);
  const row = result.rows[0];
  return row ? noticeOf(row) : null;
}

/** Every store's notice, by store. */
export async function listStoreNotices(): Promise<Map<number, StoreNotice>> {
  const result = await pool.query(`SELECT store_id, text, audience, issue_keys, created_at FROM pos_store_notices`);
  const out = new Map<number, StoreNotice>();
  for (const row of result.rows) out.set(Number(row.store_id), noticeOf(row));
  return out;
}

/**
 * Say it to the store, or say it differently. One paragraph of plain text:
 * cut of control characters here and escaped again by whoever draws it. The
 * day it was first said is kept when only the wording changes, and so is who
 * sees it when the request does not say. `issueKeys` — what the store is over
 * as it is said (the caller reads the ledger); every send says it anew.
 */
export async function setStoreNotice(
  storeId: number,
  input: { text?: unknown; audience?: unknown },
  issueKeys: readonly string[] = []
): Promise<StoreNotice> {
  const text = cleanNoticeText(input.text);
  if (!text) throw new StoreNoticeError('Напишіть текст, який побачить магазин');
  if (typeof input.text === 'string' && input.text.trim().length > STORE_NOTICE_MAX) {
    throw new StoreNoticeError(`Текст — до ${STORE_NOTICE_MAX} символів: смуга на касі — один рядок`);
  }
  if (input.audience !== undefined && !(NOTICE_AUDIENCES as readonly unknown[]).includes(input.audience)) {
    throw new StoreNoticeError('Кому показати — «owner» (власник) або «staff» (усі співробітники)');
  }
  // An absent audience is the stored one, or the owner for a new notice.
  const audience = input.audience === undefined ? null : audienceOf(input.audience);
  await pool.query(
    `INSERT INTO pos_store_notices (store_id, text, audience, issue_keys)
     VALUES ($1, $2, COALESCE($3::varchar, 'owner'), $4::text[])
     ON CONFLICT (store_id) DO UPDATE
       SET text = EXCLUDED.text,
           audience = COALESCE($3::varchar, pos_store_notices.audience),
           issue_keys = EXCLUDED.issue_keys`,
    [storeId, text, audience, [...issueKeys]]
  );
  const saved = await getStoreNotice(storeId);
  if (!saved) throw new Error(`store notice ${storeId} vanished after it was written`);
  return saved;
}

/** Take it back. Answers whether there was one. */
export async function clearStoreNotice(storeId: number): Promise<boolean> {
  const result = await pool.query(`DELETE FROM pos_store_notices WHERE store_id = $1`, [storeId]);
  return (result.rowCount ?? 0) > 0;
}
