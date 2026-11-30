// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/super-login.ts — how many wrong passwords the super admin's door
// takes (TechDocs/POS_SUPER_ADMIN_V2.md, СА5; migration 122).
//
// The counter used to live in process memory, keyed by `request.ip`. Both were
// wrong on the server it runs on: a deploy handed out fresh attempts, and
// `request.ip` there is the proxy's — every caller shared one key, so five
// wrong passwords from anywhere closed the door for the operator too.
//
// Now it is a row per ADDRESS (`remoteIpOf`: `X-Real-IP` behind Railway's
// edge) in `pos_super_login_attempts`, on the ladder the tills' PIN uses
// (`pin-attempts.ts`): four misses are free, the fifth to ninth close the door
// for that address for 1, 5, 15, 30 and 60 minutes, the tenth for an hour,
// after which the count starts again. A right password clears the row.
//
// An attempt is judged under the row's lock, so a burst of parallel requests
// from one address is counted one by one and cannot all slip in before the
// first miss is written.
//
// What this does not stop is an attacker who changes address with every
// request — nothing keyed by address can. The password is twelve characters or
// more, and every refused login is in the journal for the operator to see.
//
// The address is a header. Railway's edge writes `X-Real-IP` itself, so there
// a caller cannot choose it; on a copy behind a proxy that passes the header
// through, a caller can — which gives them a fresh count per request (the case
// above) and lets them close the door for an address they name, never for
// everyone. A door that one stranger could close for all, the operator
// included, is what this replaced, and it is not coming back as a «global
// limit». What an unauthenticated caller CAN be kept from is filling the
// table: stale rows are pruned after every miss and the table is capped.

import { pool } from '../db.js';
import { lockMinutesAfterMiss, PIN_MAX_MISSES } from './pin-attempts.js';

/** A day without a miss and the count is forgotten. */
const FORGET_AFTER_MS = 24 * 60 * 60 * 1000;
/** More addresses than this and the oldest are forgotten — a flood must not fill the table. */
export const SUPER_LOGIN_ROWS_MAX = 5000;

export type SuperLoginOutcome =
  | { ok: true }
  /** A wrong password; `lockedUntil` when this miss closed the door. */
  | { ok: false; reason: 'wrong'; lockedUntil: Date | null }
  /** The door is closed for this address; the password was not looked at. */
  | { ok: false; reason: 'locked'; lockedUntil: Date };

/**
 * One login attempt from `ip`. `verify` is called only while the door is open
 * for that address, and under the row's lock.
 */
export async function attemptSuperLogin(ip: string, verify: () => boolean, now = new Date()): Promise<SuperLoginOutcome> {
  const key = ip || 'unknown';
  let outcome: SuperLoginOutcome;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`INSERT INTO pos_super_login_attempts (ip) VALUES ($1) ON CONFLICT (ip) DO NOTHING`, [key]);
    const row = (
      await client.query(
        `SELECT failed_count, locked_until, last_failed_at FROM pos_super_login_attempts WHERE ip = $1 FOR UPDATE`,
        [key]
      )
    ).rows[0];
    const lockedUntil = row.locked_until ? new Date(row.locked_until) : null;
    if (lockedUntil && lockedUntil > now) {
      await client.query('COMMIT');
      return { ok: false, reason: 'locked', lockedUntil };
    }
    if (verify()) {
      await client.query(`DELETE FROM pos_super_login_attempts WHERE ip = $1`, [key]);
      await client.query('COMMIT');
      return { ok: true };
    }
    const lastFailed = row.last_failed_at ? new Date(row.last_failed_at) : null;
    const stale = !lastFailed || now.getTime() - lastFailed.getTime() > FORGET_AFTER_MS;
    const miss = (stale ? 0 : Number(row.failed_count)) + 1;
    const minutes = lockMinutesAfterMiss(miss);
    const until = minutes === null ? null : new Date(now.getTime() + minutes * 60_000);
    await client.query(
      `UPDATE pos_super_login_attempts SET failed_count = $2, locked_until = $3, last_failed_at = $4 WHERE ip = $1`,
      // The last miss of the ladder starts the count again once its hour is out.
      [key, miss >= PIN_MAX_MISSES ? 0 : miss, until, now]
    );
    await client.query('COMMIT');
    outcome = { ok: false, reason: 'wrong', lockedUntil: until };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  // Housekeeping on the real clock, whatever clock judged the attempt; it never fails a login.
  await pruneSuperLoginAttempts().catch(() => undefined);
  return outcome;
}

/**
 * Forget the addresses that have been quiet for a day, and — past the cap —
 * the ones that missed longest ago. Rows another attempt holds are skipped
 * (`SKIP LOCKED`), so two misses never wait on each other here.
 */
export async function pruneSuperLoginAttempts(now = new Date(), max = SUPER_LOGIN_ROWS_MAX): Promise<void> {
  await pool.query(
    `DELETE FROM pos_super_login_attempts
      WHERE ip IN (
        SELECT ip FROM pos_super_login_attempts
         WHERE (last_failed_at IS NULL OR last_failed_at < $1)
           AND (locked_until IS NULL OR locked_until < $2)
           FOR UPDATE SKIP LOCKED)`,
    [new Date(now.getTime() - FORGET_AFTER_MS), now]
  );
  await pool.query(
    `DELETE FROM pos_super_login_attempts
      WHERE ip IN (
        SELECT ip FROM pos_super_login_attempts
         ORDER BY last_failed_at DESC NULLS LAST, ip
         OFFSET $1
           FOR UPDATE SKIP LOCKED)`,
    [max]
  );
}

/** Forget what one address did — for tests, which share one database. */
export async function forgetSuperLoginAttempts(ip: string): Promise<void> {
  await pool.query(`DELETE FROM pos_super_login_attempts WHERE ip = $1`, [ip]);
}
