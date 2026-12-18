// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/auth.service.ts

import { pool } from '../db.js';
import { logger } from '../logger.js';
import {
  generateSessionToken,
  hashPin,
  isValidPin,
  normalizePin,
  verifyPassword,
  verifyPin,
} from './core/crypto.js';
import { getAuthByToken, sessionExpiresAt } from './core/auth.js';
import { effectiveEnabledModules } from './core/modules.js';
import { getVertical, publicConfigOf, verticalOffersRole, verticalOrDefault } from './verticals/index.js';
import { ROLE_UNAVAILABLE } from './core/roles.js';
import { SUPPORT_SESSION_MINUTES } from './core/support.js';
import { insertAudit } from './super-audit.js';
import { normalizeBlockedSections, readBlockedSections, StaffSectionsError } from './core/staffSections.js';
import { clearPinMisses, reservePinAttempt, type PinLock } from './pin-attempts.js';
import { moduleRemotesForTill } from './license/moduleToken.js';
import { launchNoticeNow, noteClientLaunch, type LicenseNotice } from './license/notice.js';
import { storeNoticeFor } from './store-notice.js';
import type { VerticalPublicConfig } from './verticals/types.js';
import type {
  FiscalPublicConfig,
  ModuleRemoteEntry,
  NavOverrides,
  PosAuthContext,
  PosRole,
  QrPaymentPublicConfig,
} from './types.js';

type DbClient = { query: typeof pool.query };

/**
 * A staff row's PIN hash as PIN login reads it (СК5): the row's own, or — for
 * a row tied to a store group's person — the person's while the person is
 * active. Needs `pos_staff st LEFT JOIN pos_people p ON p.id = st.person_id`.
 * A CASE and never COALESCE: a tied row's own column is always NULL
 * (`pos_staff_person_no_own_pin`), and a reader that forgot the person must
 * let nobody in rather than fall back to anything.
 */
export const ROW_PIN_SQL = `CASE WHEN st.person_id IS NULL THEN st.pin_hash WHEN p.is_active THEN p.pin_hash END`;

/** What a till says when two people of the store share a PIN and one of them is a store group's person. */
export const PIN_SHARED_HERE = 'Цей PIN має ще хтось у цьому магазині. Попросіть власника дати вам інший PIN.';

/**
 * The stores the owner of a store group may switch between (СК2,
 * TechDocs/POS_STORE_GROUPS.md): the group's stores where their person has an
 * active owner row, the session's own among them. Names, codes and the type of
 * business — the cabinet calls the list «Мої заклади» or «Мої магазини» by it.
 */
export interface StoreGroupInfo {
  id: number;
  name: string;
  stores: Array<{ id: number; name: string; slug: string; vertical: string }>;
}

export interface AuthResponse {
  token: string;
  expires_at: string;
  /**
   * Present only on a support session — the super admin in the owner's place
   * (TechDocs/POS_SUPER_ADMIN_V2.md, СА9). The client draws its strip and its
   * countdown from it; every other session has no such key at all.
   */
  support?: { expires_at: string; seconds_left: number };
  /**
   * The owner's stores of a store group (СК2), or null — every seller, an owner
   * of a store outside any group, and a support visit, which stays in the one
   * store it was opened for.
   */
  store_group: StoreGroupInfo | null;
  staff: {
    id: number;
    display_name: string;
    role: PosRole;
    /** The till's sections closed for this person (module ids); always [] for the owner. */
    blocked_sections: string[];
  };
  store: {
    id: number;
    name: string;
    slug: string;
    currency: string;
    /**
     * The store's sales vertical: its product attribute schema, its units and
     * the id of the module that supplies the sell screen's catalog.
     *
     * It travels with the login for the same reason the module set does — the
     * desktop cashier rebuilds its whole session from the cached `pos_auth`
     * when it starts cold offline, and a till that forgets what it sells shows
     * the wrong catalog and the wrong product fields.
     */
    vertical: VerticalPublicConfig;
    qr_payment: QrPaymentPublicConfig;
    /**
     * Whether this store fiscalises (ПРРО), and with whom — no credentials.
     * The desktop cashier reads this out of its cached `pos_auth` to refuse an
     * offline sale for a fiscalising store, so it has to travel with the login.
     */
    fiscal: FiscalPublicConfig;
    auto_print_receipt: boolean;
    /** The refund act on the desktop's receipt printer, not A4 (migration 114). */
    refund_act_on_receipt_printer: boolean;
    /**
     * Assembly charge on a composite, in basis points. Travels with the login
     * for the same reason as `fiscal`: cold-offline, the cached `pos_auth` is
     * the only place the till can read it, and a bouquet it prices without it
     * would disagree with the server once the sale syncs.
     */
    florist_labour_bps: number;
    /**
     * Cash totals rounded to 0 (off), 10 or 50 kopecks (НБУ № 25, migration
     * 071). With the login for the same reason as `florist_labour_bps`: the
     * offline till shows and prints the rounded sum the server will file.
     */
    cash_rounding: number;
    /** Ask «Покупцю є 18 років?» once per receipt with excise goods (migration 102). */
    age_check: boolean;
    /**
     * The Live Shop's attribution: the till prints «Каса: The Live Shop» /
     * «the-live.shop» as the last lines of its receipts, pre-bills and slips
     * and a small «the-live.shop» under a price tag. Only the super admin
     * switches it (migration 108).
     */
    attribution: boolean;
    /**
     * The guest menu's feedback sheet — what the till prints as the QR
     * «Оцініть нас» at the bottom of a receipt (phase F7). Null unless the
     * menu is published, the owner takes feedback and the store has a kitchen.
     * With the login because the receipt is printed offline too; the owner's
     * switch reaches a till at its next login.
     */
    feedback_url: string | null;
    /** Effective toggleable module ids (empty stored set resolves to the defaults). */
    enabled_modules: string[];
    /**
     * Per-store module-remote map. A string value overrides a bundled module's
     * code (web, roadmap #9); an object value declares a new online-only module
     * for the desktop cashier (roadmap #13 Part C).
     */
    module_remotes: Record<string, string | ModuleRemoteEntry>;
    /** The product editor can offer multiple photos even before the first card exists. */
    product_gallery?: true;
    /**
     * Per-store menu appearance (label/icon/order per nav entry). It travels
     * with the login for the same reason the module set does: the desktop
     * cashier rebuilds its whole session from the cached `pos_auth` when it
     * starts cold offline, and a menu that reverts to factory labels there is
     * exactly the moment the cashier needs it not to.
     */
    nav_overrides: NavOverrides;
    /**
     * The store pours from bottles opened by their excise stamp (track ДК,
     * ДК5): some active variant has `bottle_ml`. Draws «Пляшки» on the till
     * rail and in the owner's sidebar; read at login and at `/me`.
     */
    bottles: boolean;
    /**
     * The store cooks for a linked cafe (track РК, TechDocs/POS_REMOTE_KITCHEN.md):
     * some live link names it as the kitchen. The desktop asks the remote
     * kitchen's printer queue only then, so a till in any other store does not
     * poll it every five seconds; read at login and at `/me`.
     */
    remote_kitchen: boolean;
    /**
     * What this COPY tells every user of the POS when it runs without a valid
     * licence key and has served more client launches than its threshold
     * (TechDocs/POS_LICENSING.md, phase 2G) — a strip that cannot be closed and
     * blocks nothing. Null for a copy with a valid key, and until the
     * threshold. It is about the installation, not the store; it travels here
     * because the till rebuilds its whole session from the cached answer when
     * it starts without a network.
     *
     * Since СА8 the same field carries the operator's own notice to THIS store
     * (`store-notice.ts`) when the copy has none of its own to show: one line
     * of text, the same strip, and just as unable to block anything.
     */
    license_notice: LicenseNotice | null;
  };
}

/** Does this store pour from stamped bottles (ДК5)? One indexed probe, at login only. */
async function storeHasBottles(storeId: number): Promise<boolean> {
  const result = await pool.query(
    `SELECT 1 FROM pos_variants WHERE store_id = $1 AND bottle_ml IS NOT NULL AND is_active LIMIT 1`,
    [storeId]
  );
  return result.rows.length > 0;
}

/** Is this store the kitchen of a live link (РК)? One indexed probe, at login only. */
async function storeIsRemoteKitchen(storeId: number): Promise<boolean> {
  const result = await pool.query(
    `SELECT 1 FROM pos_kitchen_links WHERE kitchen_store_id = $1 AND status <> 'revoked' LIMIT 1`,
    [storeId]
  );
  return result.rows.length > 0;
}

async function createSession(storeId: number, staffId: number): Promise<AuthResponse> {
  const token = generateSessionToken();
  const expiresAt = sessionExpiresAt();

  await pool.query(
    `INSERT INTO pos_sessions (store_id, staff_id, token, expires_at)
     VALUES ($1, $2, $3, $4)`,
    [storeId, staffId, token, expiresAt]
  );

  const auth = await getAuthByToken(token);
  if (!auth) {
    throw new Error('Failed to create session');
  }

  return sessionAnswer(
    auth,
    expiresAt,
    // A sign-in is a client launch: counted while the copy has no valid key.
    // The copy's own notice comes first; otherwise the operator's word to this
    // store, if there is one (СА8) — the same strip, one line of text.
    (await noteClientLaunch()) ?? (await storeNoticeFor(storeId, auth.role))
  );
}

/** Everything a session answer reads besides the session itself. */
async function sessionAnswer(
  auth: PosAuthContext,
  expiresAt: Date,
  licenseNotice: LicenseNotice | null
): Promise<AuthResponse> {
  return toAuthResponse(
    auth,
    expiresAt,
    { bottles: await storeHasBottles(auth.storeId), remoteKitchen: await storeIsRemoteKitchen(auth.storeId) },
    await moduleRemotesForTill(auth.moduleRemotes),
    licenseNotice,
    await storeGroupOf(auth)
  );
}

/**
 * The stores a group owner's session may switch to (СК2): the group's stores
 * where the person has an active owner row, ordered by name. Null for every
 * session that is not a tied owner's, and for a support visit.
 */
async function storeGroupOf(auth: PosAuthContext): Promise<StoreGroupInfo | null> {
  if (auth.personId == null || auth.role !== 'owner' || auth.support) return null;
  const result = await pool.query(
    `SELECT g.id AS group_id, g.name AS group_name, s.id, s.name, s.slug, s.vertical
       FROM pos_people p
       JOIN pos_store_groups g ON g.id = p.store_group_id
       JOIN pos_staff st ON st.person_id = p.id AND st.role = 'owner' AND st.is_active
       JOIN pos_stores s ON s.id = st.store_id AND s.store_group_id = p.store_group_id
      WHERE p.id = $1 AND p.is_active
      ORDER BY lower(s.name), s.id`,
    [auth.personId]
  );
  if (result.rows.length === 0) return null;
  const first = result.rows[0];
  return {
    id: Number(first.group_id),
    name: String(first.group_name),
    stores: result.rows.map((row) => ({
      id: Number(row.id),
      name: String(row.name),
      slug: String(row.slug),
      vertical: verticalOrDefault(row.vertical as string | null).id,
    })),
  };
}

/** What `POST /auth/switch` answers (СК2). */
export type SwitchOutcome =
  | { kind: 'ok'; auth: AuthResponse }
  /** Not a store this person may switch to — one answer for every reason. */
  | { kind: 'not_found' }
  /** The session was already given up — another tab switched with the same token. */
  | { kind: 'gone' };

/**
 * Move a group owner's session to another store of the group (СК2,
 * TechDocs/POS_STORE_GROUPS.md §4): the one new act of trust across stores.
 * The target must be a store of the person's group where they have an active
 * owner row; the old token is deleted (one browser, one token) and the new
 * session keeps its `expires_at`, so switching never extends a session without
 * a password. Not a client launch: nothing is counted. The person is read
 * before the row — the order the super admin's group acts lock in — so a store
 * leaving the group meanwhile is either waited for or not found.
 */
export async function switchOwnerStore(auth: PosAuthContext, targetStoreId: number): Promise<SwitchOutcome> {
  if (auth.personId == null || auth.role !== 'owner' || auth.support) return { kind: 'not_found' };
  if (targetStoreId === auth.storeId) {
    return { kind: 'ok', auth: await sessionAnswer(auth, await sessionEnd(auth), await noticeWithoutLaunch(auth)) };
  }

  const token = generateSessionToken();
  let expiresAt: Date;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const person = await client.query(
      `SELECT store_group_id FROM pos_people WHERE id = $1 AND is_active FOR SHARE`,
      [auth.personId]
    );
    if (person.rows.length === 0) {
      await client.query('ROLLBACK');
      return { kind: 'not_found' };
    }
    const row = await client.query(
      `SELECT st.id
         FROM pos_staff st
         JOIN pos_stores s ON s.id = st.store_id
        WHERE st.person_id = $1 AND st.store_id = $2 AND st.role = 'owner' AND st.is_active
          AND s.store_group_id = $3
        FOR SHARE OF st`,
      [auth.personId, targetStoreId, person.rows[0].store_group_id]
    );
    if (row.rows.length === 0) {
      await client.query('ROLLBACK');
      return { kind: 'not_found' };
    }
    const old = await client.query(
      `DELETE FROM pos_sessions WHERE token = $1 AND support_session_id IS NULL RETURNING expires_at`,
      [auth.token]
    );
    if (old.rows.length === 0) {
      await client.query('ROLLBACK');
      return { kind: 'gone' };
    }
    expiresAt = new Date(old.rows[0].expires_at);
    await client.query(
      `INSERT INTO pos_sessions (store_id, staff_id, token, expires_at) VALUES ($1, $2, $3, $4)`,
      [targetStoreId, row.rows[0].id, token, expiresAt]
    );
    await client.query(`UPDATE pos_people SET last_store_id = $2 WHERE id = $1`, [auth.personId, targetStoreId]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  const next = await getAuthByToken(token);
  if (!next) throw new Error('Failed to switch store');
  logger.info('POS owner switched store', {
    personId: auth.personId,
    fromStoreId: auth.storeId,
    toStoreId: targetStoreId,
  });
  return { kind: 'ok', auth: await sessionAnswer(next, expiresAt, await noticeWithoutLaunch(next)) };
}

/** When the session behind `auth` ends — what `/me` and a no-op switch answer. */
async function sessionEnd(auth: PosAuthContext): Promise<Date> {
  const result = await pool.query(`SELECT expires_at FROM pos_sessions WHERE token = $1`, [auth.token]);
  return result.rows[0]?.expires_at ? new Date(result.rows[0].expires_at) : sessionExpiresAt();
}

/** The strip a session answer carries when it is not a client launch. */
async function noticeWithoutLaunch(auth: PosAuthContext): Promise<LicenseNotice | null> {
  return (await launchNoticeNow()) ?? (await storeNoticeFor(auth.storeId, auth.role));
}

/** What the journal's `support.start` row says, written with the visit itself. */
export interface SupportStartJournal {
  reason: string;
  login: string | null;
  ip: string | null;
  /** A fingerprint of the super token that asked (`sessionOf`). */
  session: string | null;
  /** The super token's own end: a visit never outlives the login that gave it. */
  superExpiresAt: Date | null;
  /** `superKeyId()` now — the visit stops answering once it is not the current one. */
  superKeyId: string;
}

/**
 * A session of the store's owner for the super admin (СА9): thirty minutes at
 * most and never past the super login that asked for it, never extended,
 * marked by `support_session_id` so every request knows what it is
 * (`core/support.ts` says what it may write). The caller has already checked
 * that `staffId` is an active owner of `storeId`. The journal's `support.start`
 * row is written in the SAME transaction: a visit the journal could not take
 * is never given.
 */
export async function createSupportSession(
  storeId: number,
  staffId: number,
  journal: SupportStartJournal
): Promise<{ auth: AuthResponse; supportId: number }> {
  const token = generateSessionToken();
  const expiresAt = new Date(
    Math.min(Date.now() + SUPPORT_SESSION_MINUTES * 60_000, journal.superExpiresAt?.getTime() ?? Number.POSITIVE_INFINITY)
  );
  const client = await pool.connect();
  let supportId: number;
  try {
    await client.query('BEGIN');
    const visit = await client.query(
      `INSERT INTO pos_support_sessions (store_id, staff_id, expires_at, super_key_id)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [storeId, staffId, expiresAt, journal.superKeyId]
    );
    supportId = Number(visit.rows[0].id);
    await client.query(
      `INSERT INTO pos_sessions (store_id, staff_id, token, expires_at, support_session_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [storeId, staffId, token, expiresAt, supportId]
    );
    await insertAudit(
      {
        action: 'support.start',
        store_ids: [storeId],
        details: {
          params: { id: String(storeId), staffId: String(staffId) },
          staff_id: staffId,
          login: journal.login,
          support_id: supportId,
          expires_at: expiresAt.toISOString(),
        },
        reason: journal.reason.trim().slice(0, 500),
        ip: journal.ip,
        session: journal.session,
      },
      client
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  const auth = await getAuthByToken(token);
  if (!auth) throw new Error('Failed to create support session');
  return {
    supportId,
    // Not a client's launch: the operator opening a cabinet is not counted.
    auth: await sessionAnswer(auth, expiresAt, null),
  };
}

/**
 * `moduleRemotes` is the store's map as a till should receive it: bare module
 * URLs of the licence server carry this copy's delivery token
 * (`moduleRemotesForTill`, POS_OPENCORE.md §8) — the stored map never does.
 */
function toAuthResponse(
  auth: PosAuthContext,
  expiresAt: Date,
  facts: { bottles: boolean; remoteKitchen: boolean },
  moduleRemotes: AuthResponse['store']['module_remotes'],
  licenseNotice: LicenseNotice | null,
  storeGroup: StoreGroupInfo | null
): AuthResponse {
  return {
    token: auth.token,
    expires_at: expiresAt.toISOString(),
    store_group: storeGroup,
    // The strip counts down from `seconds_left` — the server's clock, not the
    // operator's, which may be minutes off.
    ...(auth.support
      ? {
          support: {
            expires_at: auth.support.expiresAt.toISOString(),
            seconds_left: Math.max(0, Math.ceil((auth.support.expiresAt.getTime() - Date.now()) / 1000)),
          },
        }
      : {}),
    staff: {
      id: auth.staffId,
      display_name: auth.displayName,
      role: auth.role,
      blocked_sections: auth.blockedSections,
    },
    store: {
      id: auth.storeId,
      name: auth.storeName,
      slug: auth.storeSlug,
      currency: auth.currency,
      vertical: publicConfigOf(getVertical(auth.vertical)),
      qr_payment: auth.qrPayment,
      fiscal: auth.fiscal,
      auto_print_receipt: auth.autoPrintReceipt,
      refund_act_on_receipt_printer: auth.refundActOnReceiptPrinter,
      florist_labour_bps: auth.floristLabourBps,
      cash_rounding: auth.cashRounding,
      age_check: auth.ageCheck,
      attribution: auth.attribution,
      feedback_url: auth.feedbackUrl,
      enabled_modules: effectiveEnabledModules(auth.enabledModules),
      module_remotes: moduleRemotes,
      ...(Object.prototype.hasOwnProperty.call(moduleRemotes, 'online-store') ? { product_gallery: true as const } : {}),
      nav_overrides: auth.navOverrides,
      bottles: facts.bottles,
      remote_kitchen: facts.remoteKitchen,
      license_notice: licenseNotice,
    },
  };
}

/**
 * A login is unique per store, not across stores (`idx_pos_staff_store_login`),
 * so one email can own several shops. The store code picks which one; without
 * it — a till built before the login form asked for the code — every owner row
 * with that login is tried oldest first, which is the store the bare
 * `rows[0]` used to land on, except that a wrong guess no longer fails a
 * password that is right for another of the rows.
 *
 * A row tied to a person of a store group (migration 128,
 * TechDocs/POS_STORE_GROUPS.md) is found by the PERSON's login and checked
 * against the person's password — the row keeps none of its own, so the CASE
 * below never falls back to it: a row whose person is gone or switched off
 * lets nobody in. Without a store code such a person lands in the store they
 * last entered, and otherwise in one of the group's stores before a row that
 * left the group: a store taken out of it keeps the person's login and a copy
 * of the hash, and may by now be someone else's (sold).
 *
 * Every tied row carries the SAME hash — the person's — so a wrong password is
 * compared once per distinct hash, never once per store (`firstVerified`): the
 * owner's login is unauthenticated and unlimited, and a group of fifty stores
 * must not turn one guess into fifty bcrypt rounds.
 */
export async function loginOwner(
  login: string,
  password: string,
  storeSlug?: string | null
): Promise<AuthResponse | null> {
  const normalized = login.trim().toLowerCase();
  const slug = storeSlug?.trim().toLowerCase() || null;
  const result = await pool.query(
    `SELECT st.id, st.store_id, st.person_id,
            CASE WHEN st.person_id IS NULL THEN st.password_hash
                 WHEN p.is_active THEN p.password_hash
            END AS hash
     FROM pos_staff st
     JOIN pos_stores store ON store.id = st.store_id
     LEFT JOIN pos_people p ON p.id = st.person_id
     WHERE st.role = 'owner'
       AND st.is_active = TRUE
       AND lower(CASE WHEN st.person_id IS NULL THEN st.login ELSE p.login END) = $1
       AND ($2::text IS NULL OR lower(store.slug) = $2)
     ORDER BY (p.last_store_id IS NOT NULL AND p.last_store_id = st.store_id) DESC,
              (st.person_id IS NOT NULL) DESC,
              st.id`,
    [normalized, slug]
  );

  type Candidate = { id: string; store_id: string; person_id: string | null; hash: string | null };
  const staff = await firstVerified(result.rows as Candidate[], password);
  if (staff) {
    if (staff.person_id != null) {
      await pool.query(`UPDATE pos_people SET last_store_id = $2 WHERE id = $1`, [staff.person_id, staff.store_id]);
    }
    logger.info('POS owner login', {
      staffId: staff.id,
      storeId: staff.store_id,
      byStoreCode: slug !== null,
      storeGroup: staff.person_id != null,
    });
    return createSession(Number(staff.store_id), Number(staff.id));
  }
  return null;
}

/**
 * The first row, in the given order, whose hash the password opens — each
 * distinct hash compared at most once, so rows sharing one (a store group's
 * tied rows, a row that left the group with a copy) cost one bcrypt between
 * them. A row with no hash is skipped.
 */
export async function firstVerified<T extends { hash: string | null }>(
  rows: readonly T[],
  password: string,
  verify: (password: string, hash: string) => Promise<boolean> = verifyPassword
): Promise<T | null> {
  const checked = new Map<string, boolean>();
  for (const row of rows) {
    if (!row.hash) continue;
    let ok = checked.get(row.hash);
    if (ok === undefined) {
      ok = await verify(password, row.hash);
      checked.set(row.hash, ok);
    }
    if (ok) return row;
  }
  return null;
}

/**
 * One PIN login, as the route answers it: a session, a wrong PIN (with the
 * lock that miss earned, if any — misses 5 and on close PIN login for a while,
 * `pin-attempts.ts`), or a refusal because PIN login is closed right now.
 *
 * An unknown store and a malformed PIN are `invalid` with no lock and count
 * nothing: there is no store to count against, and no PIN was compared.
 */
export type PinLoginOutcome =
  | { kind: 'ok'; auth: AuthResponse }
  /**
   * The PIN was right, but it cannot open the till: the role cannot work here
   * (a marketer outside a café, М3), or two people of the store share it and
   * one of them is a store group's person (СК5).
   */
  | { kind: 'refused'; error: string; code: 'role_unavailable' | 'pin_shared' }
  | { kind: 'invalid'; lock: PinLock | null }
  | { kind: 'locked'; lock: PinLock };

export async function attemptPinLogin(storeSlug: string, pin: string): Promise<PinLoginOutcome> {
  const slug = storeSlug.trim().toLowerCase();
  const normalizedPin = normalizePin(pin);
  if (!isValidPin(normalizedPin)) return { kind: 'invalid', lock: null };

  const storeResult = await pool.query(`SELECT id, vertical FROM pos_stores WHERE slug = $1`, [slug]);
  if (storeResult.rows.length === 0) return { kind: 'invalid', lock: null };
  const storeId = Number(storeResult.rows[0].id);
  const vertical = storeResult.rows[0].vertical as string | null;

  const reservation = await reservePinAttempt(storeId);
  if (!reservation.ok) return { kind: 'locked', lock: reservation.lock };

  const staffResult = await pool.query(
    // Oldest first: two people who still share a PIN from before it had to be
    // unique (track МР) always resolve to the same one, never at random. A row
    // tied to a person of a store group (СК5) is opened by the person's PIN.
    `SELECT st.id, st.role, st.person_id, st.pin_unchecked, ${ROW_PIN_SQL} AS pin_hash
       FROM pos_staff st
       LEFT JOIN pos_people p ON p.id = st.person_id
      WHERE st.store_id = $1 AND st.is_active = TRUE AND ${ROW_PIN_SQL} IS NOT NULL
      ORDER BY st.id`,
    [storeId]
  );
  type PinRow = { id: string; role: string; person_id: string | null; pin_unchecked: boolean; pin_hash: string };
  const rows = staffResult.rows as PinRow[];
  // Guarded: a person's row, or a row that kept a copy of a person's PIN when
  // it stopped being theirs («Відʼєднати», a store leaving the group) and has
  // not yet proved that PIN is its alone here.
  const guarded = (row: PinRow) => row.person_id != null || row.pin_unchecked === true;
  // A person's PIN reaches stores where nobody typed it — a store joining the
  // group, a person switched back on, the owner's PIN moved by migration 148 —
  // so in a store with such a row a PIN is not taken at its first match: two
  // people opened by one PIN, one of them a person's, is a refusal in words,
  // never a login as whoever came first.
  const anyTied = rows.some(guarded);
  let staff: PinRow | null = null;
  for (const row of rows) {
    if (!(await verifyPin(normalizedPin, row.pin_hash))) continue;
    if (!staff) {
      staff = row;
      if (!anyTied) break;
      continue;
    }
    if (guarded(staff) || guarded(row)) {
      logger.warn('POS PIN login refused: two people of the store share the PIN', {
        storeId,
        staffIds: [staff.id, row.id],
      });
      // The PIN was right: it is no wrong guess, and two people who can only
      // be told to see the owner must not close PIN login for the whole store.
      await clearPinMisses(storeId);
      return { kind: 'refused', error: PIN_SHARED_HERE, code: 'pin_shared' };
    }
  }

  if (staff) {
    await clearPinMisses(storeId);
    // Every row was compared and this one alone matched: its copied PIN is its own here.
    if (staff.pin_unchecked) {
      await pool.query(`UPDATE pos_staff SET pin_unchecked = FALSE WHERE id = $1`, [staff.id]);
    }
    if (!verticalOffersRole(vertical, String(staff.role))) {
      logger.warn('POS PIN login refused: the store no longer offers the role', {
        staffId: staff.id,
        storeId,
        role: staff.role,
      });
      return { kind: 'refused', error: ROLE_UNAVAILABLE, code: 'role_unavailable' };
    }
    logger.info('POS PIN login', { staffId: staff.id, storeId, person: staff.person_id != null });
    return { kind: 'ok', auth: await createSession(storeId, Number(staff.id)) };
  }

  if (reservation.lockIfMissed) {
    logger.warn('POS PIN login: wrong PIN, PIN login closed for a while', {
      storeId,
      miss: reservation.miss,
      until: reservation.lockIfMissed.until.toISOString(),
    });
  }
  return { kind: 'invalid', lock: reservation.lockIfMissed };
}

export class PinLoginLocked extends Error {
  constructor(readonly lock: PinLock) {
    super('PIN login is closed for this store');
  }
}

/**
 * The session for a store code and PIN, or null for a wrong one. Throws
 * `PinLoginLocked` while PIN login is closed (see `attemptPinLogin`).
 */
export async function loginWithPin(storeSlug: string, pin: string): Promise<AuthResponse | null> {
  const outcome = await attemptPinLogin(storeSlug, pin);
  if (outcome.kind === 'locked') throw new PinLoginLocked(outcome.lock);
  return outcome.kind === 'ok' ? outcome.auth : null;
}

export async function logout(token: string): Promise<void> {
  // A support visit that was ended by hand says so; one that ran out does not.
  await pool.query(
    `UPDATE pos_support_sessions SET ended_at = NOW()
      WHERE ended_at IS NULL
        AND id = (SELECT support_session_id FROM pos_sessions WHERE token = $1)`,
    [token]
  );
  await pool.query(`DELETE FROM pos_sessions WHERE token = $1`, [token]);
}

export async function me(auth: PosAuthContext): Promise<AuthResponse> {
  return sessionAnswer(
    auth,
    await sessionEnd(auth),
    // The app restoring its session when it opens is a client launch too —
    // unless it is the operator's own visit.
    auth.support ? null : (await noteClientLaunch()) ?? (await storeNoticeFor(auth.storeId, auth.role))
  );
}

/**
 * Who gave a staff member their current PIN (СА9): a support visit marks it,
 * so logins with it are journalled for a day (`journalSupportPinLogin`); a PIN
 * the store's own people set clears the mark.
 */
export async function notePinAuthor(storeId: number, staffId: number, supportId: number | null): Promise<void> {
  await pool.query(
    `UPDATE pos_staff
        SET pin_support_session_id = $3,
            pin_support_set_at = CASE WHEN $3::bigint IS NULL THEN NULL ELSE NOW() END
      WHERE id = $1 AND store_id = $2`,
    [staffId, storeId, supportId]
  );
}

/**
 * A store group's person, as the owner's «Співробітники» shows a row tied to
 * one (СК5): whether the person works at all, and the stores where they have
 * an active row — where their one PIN opens a till — by name.
 */
export interface StaffPerson {
  id: number;
  is_active: boolean;
  stores: Array<{ id: number; name: string }>;
  /** Whether any of the person's rows, on or off, is a marketer's — their PIN is six digits then. */
  marketer: boolean;
}

/**
 * `has_pin` is «a PIN is set», not «it opens a till now»: a person switched off
 * everywhere still has theirs, and `person.is_active` beside it says they
 * cannot log in.
 */
export async function listStaff(storeId: number) {
  const result = await pool.query(
    `SELECT st.id, st.store_id, st.role, st.display_name, st.login, st.is_active, st.created_at,
            st.blocked_sections, st.person_id, p.is_active AS person_active,
            EXISTS (SELECT 1 FROM pos_staff m WHERE m.person_id = st.person_id AND m.role = 'marketer') AS person_marketer,
            (CASE WHEN st.person_id IS NULL THEN st.pin_hash ELSE p.pin_hash END) IS NOT NULL AS has_pin
     FROM pos_staff st
     LEFT JOIN pos_people p ON p.id = st.person_id
     WHERE st.store_id = $1 AND st.service IS NULL
     ORDER BY CASE st.role WHEN 'owner' THEN 0 WHEN 'seller' THEN 1 ELSE 2 END, st.display_name ASC`,
    [storeId]
  );
  const personIds = [...new Set(result.rows.filter((r) => r.person_id != null).map((r) => Number(r.person_id)))];
  const stores = await storesOfPeople(pool, personIds);
  return result.rows.map((row) => ({
    id: Number(row.id),
    store_id: Number(row.store_id),
    role: row.role as PosRole,
    display_name: row.display_name,
    login: row.login,
    is_active: row.is_active,
    has_pin: Boolean(row.has_pin),
    blocked_sections: row.role === 'owner' ? [] : readBlockedSections(row.blocked_sections),
    created_at: row.created_at,
    person:
      row.person_id == null
        ? null
        : ({
            id: Number(row.person_id),
            is_active: Boolean(row.person_active),
            stores: stores.get(Number(row.person_id)) ?? [],
            marketer: Boolean(row.person_marketer),
          } satisfies StaffPerson),
  }));
}

/**
 * The till's sections closed for one person (TechDocs/POS_STAFF_SECTIONS.md).
 * The owner's own row is refused: the owner is never limited. Takes effect on
 * that person's next request — the server reads the list on every one.
 */
export async function setStaffSections(storeId: number, staffId: number, value: unknown): Promise<string[]> {
  let blocked: string[];
  try {
    blocked = normalizeBlockedSections(value);
  } catch (error) {
    if (error instanceof StaffSectionsError) throw new StaffError(error.message);
    throw error;
  }
  const staff = await pool.query(`SELECT role FROM pos_staff WHERE id = $1 AND store_id = $2 AND service IS NULL`, [staffId, storeId]);
  if (staff.rows.length === 0) throw new StaffError('Співробітника не знайдено', 404);
  if (staff.rows[0].role === 'owner') throw new StaffError('Власнику каса відкрита вся');
  await pool.query(
    `UPDATE pos_staff SET blocked_sections = $1, updated_at = NOW() WHERE id = $2 AND store_id = $3`,
    [blocked, staffId, storeId]
  );
  return blocked;
}

/** A staff write refused in the owner's words, with the status the route answers. */
export class StaffError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409 = 400
  ) {
    super(message);
    this.name = 'StaffError';
  }
}

/** The roles an owner gives on «Співробітники»: never a second owner. */
export type StaffRole = Exclude<PosRole, 'owner'>;

export function isStaffRole(value: unknown): value is StaffRole {
  return value === 'seller' || value === 'marketer';
}

/**
 * A PIN as this role must have it. A marketer's opens the cabinet, not a till,
 * so it is six digits (track МР, М2); a seller's stays four to six.
 */
export function pinForRole(pin: string, role: PosRole): string {
  const normalized = normalizePin(pin);
  if (role === 'marketer') {
    if (!/^\d{6}$/.test(normalized)) throw new StaffError('PIN маркетолога — 6 цифр: він відкриває кабінет');
    return normalized;
  }
  if (!isValidPin(normalized)) throw new StaffError('PIN must be 4-6 digits');
  return normalized;
}

/**
 * Refuse a PIN another active person already has in any of these stores. The
 * PIN is what says who logs in (`attemptPinLogin`), so two people sharing one
 * would log in as whichever row came first — and a seller's PIN opening a
 * marketer's cabinet, or the other way round, is not a coin toss we can allow.
 * Compared against every row's PIN as login reads it, a store group person's
 * included (СК5); `except` is the very person being given the PIN — their own
 * rows, or the rows about to become theirs. Each distinct hash is compared
 * once: every row of one person carries the same.
 */
export async function assertPinFree(
  db: DbClient,
  storeIds: readonly number[],
  pin: string,
  except: { staffIds?: readonly number[]; personId?: number | null } = {}
): Promise<void> {
  if (storeIds.length === 0) return;
  const others = await db.query(
    `SELECT s.name AS store_name, ${ROW_PIN_SQL} AS pin_hash
       FROM pos_staff st
       JOIN pos_stores s ON s.id = st.store_id
       LEFT JOIN pos_people p ON p.id = st.person_id
      WHERE st.store_id = ANY($1::bigint[]) AND st.is_active = TRUE AND ${ROW_PIN_SQL} IS NOT NULL
        AND NOT (st.id = ANY($2::bigint[]))
        AND ($3::bigint IS NULL OR st.person_id IS DISTINCT FROM $3::bigint)
      ORDER BY lower(s.name), st.id`,
    [[...storeIds], [...(except.staffIds ?? [])], except.personId ?? null]
  );
  const free = new Set<string>();
  for (const row of others.rows as Array<{ store_name: string; pin_hash: string }>) {
    if (free.has(row.pin_hash)) continue;
    if (await verifyPin(pin, row.pin_hash)) {
      throw new StaffError(
        storeIds.length > 1
          ? `Такий PIN уже має інший співробітник у «${row.store_name}» — оберіть інший`
          : 'Такий PIN уже має інший співробітник — оберіть інший',
        409
      );
    }
    free.add(row.pin_hash);
  }
}

/** Refuse a role the store's vertical does not offer (only the café has a marketer). */
export async function assertRoleOffered(storeId: number, role: StaffRole, db: DbClient = pool): Promise<void> {
  const store = await db.query(`SELECT vertical FROM pos_stores WHERE id = $1`, [storeId]);
  if (!verticalOffersRole(store.rows[0]?.vertical as string | null, role)) {
    throw new StaffError('Роль «Маркетолог» є лише в кафе й ресторані');
  }
}

/** A new seller or marketer, with a PIN no one else in the store has. */
export async function createStaff(
  storeId: number,
  input: { displayName: string; pin: string; role?: unknown }
): Promise<{ id: number; role: StaffRole }> {
  const role = input.role === undefined || input.role === null ? 'seller' : input.role;
  if (!isStaffRole(role)) throw new StaffError('Роль — продавець або маркетолог');
  await assertRoleOffered(storeId, role);
  const pin = pinForRole(input.pin, role);
  await assertPinFree(pool, [storeId], pin);
  const pinHash = await hashPin(pin);
  const result = await pool.query(
    `INSERT INTO pos_staff (store_id, role, display_name, pin_hash)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [storeId, role, input.displayName.trim(), pinHash]
  );
  return { id: Number(result.rows[0].id), role };
}

export async function createSeller(
  storeId: number,
  displayName: string,
  pin: string
): Promise<{ id: number }> {
  const created = await createStaff(storeId, { displayName, pin, role: 'seller' });
  return { id: created.id };
}

// ── A store group's person (СК5, TechDocs/POS_STORE_GROUPS.md) ──────────────

/**
 * What the owner of one store hears when they try to change the PIN of a
 * person who works in other stores of a group they do not own — or a support
 * visit tries it: the PIN opens those stores too.
 */
export const PERSON_PIN_OWNER_ONLY =
  'PIN цієї людини спільний для кількох магазинів — змінити його може лише власник усіх цих магазинів';

/** The answer to a PIN write: the stores a person's one PIN opens, or null for a store's own row. */
export interface StaffPinResult {
  shared_stores: Array<{ id: number; name: string }> | null;
}

/** The stores where each person has an active row — where their PIN opens a till — by name. */
export async function storesOfPeople(
  db: DbClient,
  personIds: readonly number[]
): Promise<Map<number, Array<{ id: number; name: string }>>> {
  const out = new Map<number, Array<{ id: number; name: string }>>();
  if (personIds.length === 0) return out;
  const result = await db.query(
    `SELECT st.person_id, s.id, s.name
       FROM pos_staff st
       JOIN pos_stores s ON s.id = st.store_id
      WHERE st.person_id = ANY($1::bigint[]) AND st.is_active
      ORDER BY lower(s.name), s.id`,
    [[...personIds]]
  );
  for (const row of result.rows) {
    const list = out.get(Number(row.person_id)) ?? [];
    list.push({ id: Number(row.id), name: String(row.name) });
    out.set(Number(row.person_id), list);
  }
  return out;
}

/**
 * May this session change a person's PIN, or anything else that reaches all of
 * their stores? Only the owner of the person's group in their own session:
 * never a support visit, which is one store's, and never a co-owner of one
 * store who is not the group's.
 */
export async function mayEditPerson(db: DbClient, actor: PosAuthContext | undefined, personId: number): Promise<boolean> {
  if (!actor || actor.support || actor.role !== 'owner' || actor.personId == null) return false;
  const result = await db.query(
    `SELECT 1 FROM pos_people o
       JOIN pos_people p ON p.store_group_id = o.store_group_id
      WHERE o.id = $1 AND o.is_group_owner AND o.is_active AND p.id = $2`,
    [actor.personId, personId]
  );
  return result.rows.length > 0;
}

/**
 * The role a person's PIN must suit: a marketer's six digits when any of their
 * rows — but `exceptStaffId`, whose role is about to change — is a marketer's,
 * else `role`. A row that is switched off counts too: switching it back on
 * checks no PIN, and a stored hash cannot say how long the PIN is.
 */
export async function personPinRole(
  db: DbClient,
  personId: number,
  role: PosRole,
  exceptStaffId: number | null = null
): Promise<PosRole> {
  if (role === 'marketer') return role;
  const marketer = await db.query(
    `SELECT 1 FROM pos_staff
      WHERE person_id = $1 AND role = 'marketer' AND ($2::bigint IS NULL OR id <> $2::bigint)
      LIMIT 1`,
    [personId, exceptStaffId]
  );
  return marketer.rows.length ? 'marketer' : role;
}

/**
 * Give a person a PIN, inside the caller's transaction, which has locked the
 * person. The PIN opens every store where they have an active row, so it is
 * checked free in each — `alsoStoreIds` too, the stores of rows about to
 * become theirs — and `exceptStaffIds` are those rows. The caller reopens PIN
 * login in the stores it returns, once committed (`reopenPinLogin`).
 */
export async function givePersonPinTx(
  client: DbClient,
  personId: number,
  pin: string,
  opts: { alsoStoreIds?: readonly number[]; exceptStaffIds?: readonly number[] } = {}
): Promise<Array<{ id: number; name: string }>> {
  const active = (await storesOfPeople(client, [personId])).get(personId) ?? [];
  const storeIds = [...new Set([...active.map((s) => s.id), ...(opts.alsoStoreIds ?? [])])];
  await assertPinFree(client, storeIds, pin, { personId, staffIds: opts.exceptStaffIds });
  const hash = await hashPin(pin);
  await client.query(`UPDATE pos_people SET pin_hash = $2, updated_at = NOW() WHERE id = $1`, [personId, hash]);
  return active;
}

/** The owner's rule for a new PIN, in every store it reaches: PIN login opens again. */
export async function reopenPinLogin(storeIds: readonly number[]): Promise<void> {
  for (const id of new Set(storeIds)) await clearPinMisses(id);
}

/** A person's PIN, checked against a stored hash — does the typed PIN stay what it was? */
export async function personPinMatches(db: DbClient, personId: number, pin: string): Promise<boolean> {
  const result = await db.query(`SELECT pin_hash FROM pos_people WHERE id = $1`, [personId]);
  const hash = result.rows[0]?.pin_hash as string | null | undefined;
  return hash ? verifyPin(pin, hash) : false;
}

/** A store's own row's PIN, checked against its stored hash. */
export async function rowPinMatches(db: DbClient, staffId: number, pin: string): Promise<boolean> {
  const result = await db.query(`SELECT pin_hash FROM pos_staff WHERE id = $1`, [staffId]);
  const hash = result.rows[0]?.pin_hash as string | null | undefined;
  return hash ? verifyPin(pin, hash) : false;
}

/**
 * A person's PIN from one store's «Співробітники» — or from the group's page
 * «Люди»: the person's, checked in every store it opens.
 */
export async function setPersonPin(
  personId: number,
  pin: string,
  role: PosRole,
  actor: PosAuthContext | undefined,
  exceptStaffId: number | null = null
): Promise<Array<{ id: number; name: string }>> {
  if (!(await mayEditPerson(pool, actor, personId))) throw new StaffError(PERSON_PIN_OWNER_ONLY, 403);
  const normalized = pinForRole(pin, await personPinRole(pool, personId, role, exceptStaffId));
  const stores = await inTransaction(async (client) => {
    const person = await client.query(`SELECT id FROM pos_people WHERE id = $1 FOR UPDATE`, [personId]);
    if (person.rows.length === 0) throw new StaffError('Співробітника не знайдено', 404);
    return givePersonPinTx(client, personId, normalized);
  });
  await reopenPinLogin(stores.map((s) => s.id));
  return stores;
}

async function inTransaction<T>(work: (client: DbClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await work(client);
    await client.query('COMMIT');
    return out;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * A new PIN for a staff row. A row tied to a store group's person (СК5) has
 * no PIN of its own: the person's changes, in every store where they work,
 * and the answer names those stores.
 */
export async function setStaffPin(
  storeId: number,
  staffId: number,
  pin: string,
  actor?: PosAuthContext
): Promise<StaffPinResult> {
  const staff = await pool.query(`SELECT role, person_id FROM pos_staff WHERE id = $1 AND store_id = $2 AND service IS NULL`, [
    staffId,
    storeId,
  ]);
  const role = (staff.rows[0]?.role as PosRole | undefined) ?? 'seller';
  // Same order as before: a bad PIN is refused before an unknown person is.
  const normalized = pinForRole(pin, role);
  if (staff.rows.length === 0) {
    throw new Error('Staff not found');
  }
  if (staff.rows[0].person_id != null) {
    const stores = await setPersonPin(Number(staff.rows[0].person_id), normalized, role, actor);
    return { shared_stores: stores };
  }
  await assertPinFree(pool, [storeId], normalized, { staffIds: [staffId] });
  const pinHash = await hashPin(normalized);
  await pool.query(
    `UPDATE pos_staff
     SET pin_hash = $1, pin_unchecked = FALSE, updated_at = NOW()
     WHERE id = $2 AND store_id = $3`,
    [pinHash, staffId, storeId]
  );
  // The owner's rule: a new PIN for anyone reopens PIN login, like «Розблокувати».
  await clearPinMisses(storeId);
  return { shared_stores: null };
}

/**
 * Make a seller a marketer or the other way round (track МР, М9). Becoming a
 * marketer takes a new six-digit PIN in the same call — the stored hash cannot
 * say how long the old one is. Every session of that person ends: a till
 * logged in as a seller must not carry on as someone else. The role is the
 * store's; a store group person's PIN given with it is the person's (СК5).
 */
export async function setStaffRole(
  storeId: number,
  staffId: number,
  input: { role: unknown; pin?: unknown },
  actor?: PosAuthContext
): Promise<{ id: number; role: StaffRole; shared_stores: StaffPinResult['shared_stores'] }> {
  if (!isStaffRole(input.role)) throw new StaffError('Роль — продавець або маркетолог');
  const role = input.role;
  const staff = await pool.query(`SELECT role, person_id FROM pos_staff WHERE id = $1 AND store_id = $2 AND service IS NULL`, [
    staffId,
    storeId,
  ]);
  if (staff.rows.length === 0) throw new StaffError('Співробітника не знайдено', 404);
  const before = staff.rows[0].role as PosRole;
  const personId = staff.rows[0].person_id == null ? null : Number(staff.rows[0].person_id);
  if (before === 'owner') throw new StaffError('Роль власника не змінюється');
  await assertRoleOffered(storeId, role);
  const pinGiven = typeof input.pin === 'string' && input.pin.trim() !== '';
  if (role === 'marketer' && before !== 'marketer' && !pinGiven) {
    throw new StaffError('Маркетологу потрібен новий PIN із 6 цифр');
  }
  let pinHash: string | null = null;
  let shared: StaffPinResult['shared_stores'] = null;
  if (pinGiven && personId != null) {
    // The person's PIN, at the length every one of their rows needs — this one
    // counted with its new role — and the role, in ONE transaction: a PIN that
    // changed in every store beside a role that did not would be half an act.
    if (!(await mayEditPerson(pool, actor, personId))) throw new StaffError(PERSON_PIN_OWNER_ONLY, 403);
    const pin = pinForRole(input.pin as string, await personPinRole(pool, personId, role, staffId));
    shared = await inTransaction(async (client) => {
      const person = await client.query(`SELECT id FROM pos_people WHERE id = $1 FOR UPDATE`, [personId]);
      if (person.rows.length === 0) throw new StaffError('Співробітника не знайдено', 404);
      const stores = await givePersonPinTx(client, personId, pin);
      await client.query(`UPDATE pos_staff SET role = $1, updated_at = NOW() WHERE id = $2 AND store_id = $3`, [
        role,
        staffId,
        storeId,
      ]);
      if (before !== role) await client.query(`DELETE FROM pos_sessions WHERE staff_id = $1`, [staffId]);
      return stores;
    });
    await reopenPinLogin(shared.map((s) => s.id));
    return { id: staffId, role, shared_stores: shared };
  } else if (pinGiven) {
    const pin = pinForRole(input.pin as string, role);
    await assertPinFree(pool, [storeId], pin, { staffIds: [staffId] });
    pinHash = await hashPin(pin);
  }
  await pool.query(
    `UPDATE pos_staff
     SET role = $1, pin_hash = COALESCE($2, pin_hash),
         pin_unchecked = CASE WHEN $2::text IS NULL THEN pin_unchecked ELSE FALSE END, updated_at = NOW()
     WHERE id = $3 AND store_id = $4`,
    [role, pinHash, staffId, storeId]
  );
  if (before !== role) await pool.query(`DELETE FROM pos_sessions WHERE staff_id = $1`, [staffId]);
  if (pinHash) await clearPinMisses(storeId);
  return { id: staffId, role, shared_stores: shared };
}

/**
 * Switch one row on or off — «більше не працює тут» for a store group's person
 * (СК5): their other stores are untouched. A person the group's owner switched
 * off everywhere is switched back on only there, on «Люди».
 */
export async function setStaffActive(
  storeId: number,
  staffId: number,
  isActive: boolean
): Promise<void> {
  const row = await pool.query(
    `SELECT st.person_id, p.is_active AS person_active
       FROM pos_staff st
       LEFT JOIN pos_people p ON p.id = st.person_id
      WHERE st.id = $1 AND st.store_id = $2 AND st.role <> 'owner' AND st.service IS NULL`,
    [staffId, storeId]
  );
  if (row.rows.length === 0) {
    throw new Error('Seller not found');
  }
  if (isActive && row.rows[0].person_id != null && !row.rows[0].person_active) {
    throw new StaffError(
      'Цю людину вимкнено в усіх магазинах — увімкнути її може власник усіх цих магазинів',
      409
    );
  }
  await pool.query(
    `UPDATE pos_staff
     SET is_active = $1, updated_at = NOW()
     WHERE id = $2 AND store_id = $3 AND role <> 'owner'`,
    [isActive, staffId, storeId]
  );
  if (!isActive) {
    await pool.query(`DELETE FROM pos_sessions WHERE staff_id = $1`, [staffId]);
  }
}
