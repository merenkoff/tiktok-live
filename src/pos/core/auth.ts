// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/core/auth.ts

import type { FastifyRequest, FastifyReply } from 'fastify';
import { pool } from '../../db.js';
import type {
  FiscalPublicConfig,
  FiscalPublicRegister,
  PosAuthContext,
  PosRole,
} from '../types.js';
import { isFiscalProviderId } from '../fiscal/types.js';
import { isModuleEnabled } from './modules.js';
import { verticalOrDefault } from '../verticals/index.js';
import { feedbackMenuKey, feedbackUrl } from '../public-menu/urls.js';
import { MARKETER_FORBIDDEN, marketerMay, roleUnavailable, type StaffCapability } from './roles.js';
import { readBlockedSections, SECTION_CLOSED_MESSAGE, sectionClosed, sectionOfRoute } from './staffSections.js';
import { SUPPORT_DISPLAY_NAME, SUPPORT_FORBIDDEN, SUPPORT_JOURNAL_DOWN, supportMay } from './support.js';
import { superKeyId } from './superAuth.js';
// The journal of a support visit's writes (СА9) — written before each write.
import { beginSupportWrite } from '../super-audit.js';
import { noteDeviceSeen } from '../devices.service.js';

/** The feedback QR's address for the session's store, or null (see `urls.ts`). */
function feedbackUrlOf(row: Record<string, unknown>): string | null {
  const key = feedbackMenuKey({
    slug: row.store_slug,
    vertical: row.vertical,
    public_menu_enabled: row.public_menu_enabled,
    public_menu_token: row.public_menu_token,
    public_menu_slug_enabled: row.public_menu_slug_enabled,
    public_menu_feedback: row.public_menu_feedback,
  });
  return key ? feedbackUrl(key) : null;
}

const SESSION_TTL_HOURS = 24 * 14;

declare module 'fastify' {
  interface FastifyRequest {
    posAuth?: PosAuthContext;
  }
}

export function sessionExpiresAt(from = new Date()): Date {
  return new Date(from.getTime() + SESSION_TTL_HOURS * 60 * 60 * 1000);
}

export async function getAuthByToken(token: string): Promise<PosAuthContext | null> {
  const result = await pool.query(
    `SELECT
       s.id AS session_id,
       s.token,
       s.support_session_id,
       s.expires_at AS session_expires_at,
       sup.super_key_id,
       s.store_id,
       s.staff_id,
       st.role,
       st.display_name,
       st.blocked_sections,
       st.is_active AS staff_active,
       st.person_id,
       person.is_active AS person_active,
       store.store_group_id,
       store.name AS store_name,
       store.slug AS store_slug,
       store.currency,
       store.vertical,
       store.qr_payment_enabled,
       store.qr_payment_mode,
       store.qr_static_image_url,
       store.auto_print_receipt,
       store.refund_act_on_receipt_printer,
       store.florist_labour_bps,
       store.cash_rounding,
       store.age_check,
       store.attribution,
       store.public_menu_enabled,
       store.public_menu_token,
       store.public_menu_slug_enabled,
       store.public_menu_feedback,
       store.enabled_modules,
       store.module_remotes,
       store.nav_overrides,
       fs.enabled AS fiscal_enabled,
       fs.provider AS fiscal_provider,
       fs.offline_mode AS fiscal_offline_mode,
       fs.register_fiscal_number AS fiscal_register_number,
       fs.default_tax_code AS fiscal_default_tax_code,
       fs.requisites AS fiscal_requisites,
       (SELECT json_agg(json_build_object(
                  'register_no', r.register_no,
                  'label', r.label,
                  'register_fiscal_number', r.register_fiscal_number,
                  'default_tax_code', r.default_tax_code,
                  'requisites', r.requisites
                ) ORDER BY r.register_no)
          FROM pos_fiscal_registers r
          WHERE r.store_id = store.id AND r.enabled) AS fiscal_registers
     FROM pos_sessions s
     LEFT JOIN pos_support_sessions sup ON sup.id = s.support_session_id
     JOIN pos_staff st ON st.id = s.staff_id
     LEFT JOIN pos_people person ON person.id = st.person_id
     JOIN pos_stores store ON store.id = s.store_id
     LEFT JOIN pos_fiscal_settings fs ON fs.store_id = store.id
     WHERE s.token = $1 AND s.expires_at > NOW()`,
    [token]
  );

  if (result.rows.length === 0) return null;
  const row = result.rows[0];
  if (!row.staff_active) return null;
  // A store group's person switched off everywhere (СК5) loses every session —
  // the act deletes them; this is the belt to that, for a login that raced it.
  if (row.person_id != null && !row.person_active) return null;
  // A support visit (СА9) lives only while the super admin key that gave it
  // does: a rotated password ends every visit at once.
  if (row.support_session_id) {
    const key = superKeyId();
    if (!key || row.super_key_id !== key) return null;
  }

  return {
    sessionId: Number(row.session_id),
    storeId: Number(row.store_id),
    staffId: Number(row.staff_id),
    role: row.role as PosRole,
    // A support session (СА9) is the owner's in what it may read — and says
    // who it really is wherever the store keeps an author's name.
    displayName: row.support_session_id ? SUPPORT_DISPLAY_NAME : row.display_name,
    support: row.support_session_id
      ? { id: Number(row.support_session_id), expiresAt: new Date(row.session_expires_at) }
      : null,
    personId: row.person_id == null ? null : Number(row.person_id),
    storeGroupId: row.store_group_id == null ? null : Number(row.store_group_id),
    // The owner is never limited, whatever the column holds.
    blockedSections: row.role === 'owner' ? [] : readBlockedSections(row.blocked_sections),
    storeName: row.store_name,
    storeSlug: row.store_slug,
    currency: row.currency,
    vertical: verticalOrDefault(row.vertical as string | null).id,
    qrPayment: {
      enabled: row.qr_payment_enabled ?? false,
      mode: (row.qr_payment_mode as PosAuthContext['qrPayment']['mode']) ?? 'static',
      static_image_url: row.qr_static_image_url ?? null,
    },
    fiscal: {
      // A store with no `pos_fiscal_settings` row does not fiscalise.
      enabled: row.fiscal_enabled ?? false,
      provider: isFiscalProviderId(row.fiscal_provider) ? row.fiscal_provider : null,
      offline_mode: row.fiscal_offline_mode ?? false,
      register_fiscal_number: (row.fiscal_register_number as string | null) ?? null,
      default_tax_code: (row.fiscal_default_tax_code as string | null) ?? null,
      requisites: (row.fiscal_requisites as FiscalPublicConfig['requisites']) ?? null,
      // Only when there is one: every store with a single register keeps the
      // exact shape it had before ДК1.
      ...(Array.isArray(row.fiscal_registers) && row.fiscal_registers.length > 0
        ? { registers: row.fiscal_registers as FiscalPublicRegister[] }
        : {}),
    },
    autoPrintReceipt: row.auto_print_receipt ?? false,
    // The refund act on the receipt roll (migration 114): the desktop reads it
    // from the cached login, so it travels with it.
    refundActOnReceiptPrinter: row.refund_act_on_receipt_printer === true,
    // Rides with the login so the offline till prices a bouquet by the same
    // rule the server would have — cold-offline, the cached `pos_auth` blob
    // is the only place it could read this from.
    floristLabourBps: Number(row.florist_labour_bps ?? 0),
    // Same reason: a till that starts cold offline rounds the cash total by
    // what the cached login says, and must agree with the server at sync.
    cashRounding: Number(row.cash_rounding ?? 0),
    // Same again: a till offline asks the buyer's age by the cached login.
    ageCheck: row.age_check === true,
    // The Live Shop's attribution on the paper (migration 108): the desktop
    // prints offline too, so it reads the flag from the cached login.
    attribution: row.attribution === true,
    // The QR «Оцініть нас» the till prints on a receipt (F7). With the login
    // for the same reason again: a counter café's desktop prints its receipts
    // without a network, and the cached login is where it reads the address.
    feedbackUrl: feedbackUrlOf(row),
    enabledModules: (row.enabled_modules as string[] | null) ?? [],
    moduleRemotes:
      (row.module_remotes as PosAuthContext['moduleRemotes'] | null) ?? {},
    navOverrides: (row.nav_overrides as PosAuthContext['navOverrides'] | null) ?? {},
    token: row.token,
  };
}

function extractBearer(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  return header.slice(7).trim() || null;
}

/**
 * Who may pass a guard besides the roles it is written for. Only the marketer
 * needs naming (track МР): the owner passes every guard, the seller every
 * `ensurePosAuth`, and the marketer only a route that opens one of its
 * capabilities here — every other route answers it 403 (`core/roles.ts`).
 */
export interface GuardOptions {
  allow?: StaffCapability;
  /**
   * Skip the `X-POS-Store` check below. Only for signing out: a tab that still
   * shows the store it started with must be able to end the session it holds,
   * or that session would outlive the device's sign-out unseen.
   */
  anyStore?: boolean;
}

/** The header a web tab sends: the store it started with (СК2). */
const TAB_STORE_HEADER = 'x-pos-store';

export const STORE_SWITCHED_MESSAGE = 'Цю вкладку відкрито для іншого магазину — оновіть сторінку.';

/**
 * Does the request's tab think it works in another store than its session's?
 * The device's token is one for every tab (`localStorage`), so once the owner
 * switches store in one tab — or signs in to another store there — every other
 * tab would silently read and write the new store (TechDocs/POS_STORE_GROUPS.md,
 * СК2). A tab says which store it started with; a request without the header
 * (an older client, the desktop till, a script) is not judged at all.
 */
export function tabStoreMismatch(request: FastifyRequest, storeId: number): boolean {
  const raw = request.headers[TAB_STORE_HEADER];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined) return false;
  return value.trim() !== String(storeId);
}

export async function ensurePosAuth(
  request: FastifyRequest,
  reply: FastifyReply,
  opts: GuardOptions = {}
): Promise<PosAuthContext | null> {
  const token = extractBearer(request);
  if (!token) {
    await reply.code(401).send({ error: 'Unauthorized' });
    return null;
  }

  const auth = await getAuthByToken(token);
  if (!auth) {
    await reply.code(401).send({ error: 'Invalid or expired session' });
    return null;
  }

  // Before anything else is judged or journalled: a tab that started with
  // another store reads and writes nothing in this one (СК2).
  if (!opts.anyStore && tabStoreMismatch(request, auth.storeId)) {
    await reply.code(409).send({ error: STORE_SWITCHED_MESSAGE, code: 'store_switched' });
    return null;
  }

  if (auth.role === 'marketer') {
    const gone = roleUnavailable(auth);
    if (gone) {
      await reply.code(403).send({ error: gone, code: 'role_unavailable' });
      return null;
    }
    if (!marketerMay(opts.allow)) {
      await reply.code(403).send({ error: MARKETER_FORBIDDEN, code: 'role_forbidden' });
      return null;
    }
  }

  // The super admin in the owner's place (TechDocs/POS_SUPER_ADMIN_V2.md, СА9):
  // it reads what the owner reads and writes only what `core/support.ts` names.
  if (auth.support && !supportMay(request.method, request.routeOptions?.url)) {
    await reply.code(403).send({ error: SUPPORT_FORBIDDEN, code: 'support_forbidden' });
    return null;
  }
  // …and every write it makes is a row of the journal BEFORE it is made: a
  // write the journal cannot take is not made (`beginSupportWrite`).
  if (auth.support && !(await beginSupportWrite(request, auth))) {
    await reply.code(503).send({ error: SUPPORT_JOURNAL_DOWN, code: 'support_journal' });
    return null;
  }

  // A section the owner closed for this person (TechDocs/POS_STAFF_SECTIONS.md):
  // read off the route the request matched, so no route file names it.
  if (auth.blockedSections.length > 0) {
    const section = sectionOfRoute(request.method, request.routeOptions?.url);
    if (section && sectionClosed(auth.blockedSections, section)) {
      await reply.code(403).send({ error: SECTION_CLOSED_MESSAGE, code: 'section_closed', section });
      return null;
    }
  }

  // A desktop till names itself in every request (`X-POS-Device-ID`): note it
  // for the operator's registry of tills (СА6). Background, throttled, and
  // never a support visit — that is the operator's own browser.
  if (!auth.support) {
    noteDeviceSeen(auth.storeId, auth.staffId, request.headers['x-pos-device-id'], request.headers['x-pos-api-version']);
  }

  request.posAuth = auth;
  return auth;
}

/**
 * The owner — or the marketer, on a route that opened one of its
 * capabilities (`opts.allow`). A seller never passes.
 */
export async function ensurePosOwner(
  request: FastifyRequest,
  reply: FastifyReply,
  opts: GuardOptions = {}
): Promise<PosAuthContext | null> {
  const auth = await ensurePosAuth(request, reply, opts);
  if (!auth) return null;
  // A marketer is here only because `ensurePosAuth` found the route open to it.
  if (auth.role !== 'owner' && auth.role !== 'marketer') {
    await reply.code(403).send({ error: 'Owner access required' });
    return null;
  }
  return auth;
}

/**
 * Like {@link ensurePosAuth}/{@link ensurePosOwner}, but also 404s when the
 * store has not enabled `moduleId`. 404 (not 403) so a disabled module is
 * indistinguishable from a route that does not exist — we don't advertise the
 * module catalogue. Core modules always pass.
 */
export async function ensureModule(
  request: FastifyRequest,
  reply: FastifyReply,
  moduleId: string,
  opts: { owner?: boolean } & GuardOptions = {}
): Promise<PosAuthContext | null> {
  const guard = { allow: opts.allow };
  const auth = opts.owner
    ? await ensurePosOwner(request, reply, guard)
    : await ensurePosAuth(request, reply, guard);
  if (!auth) return null;
  if (!isModuleEnabled(auth.enabledModules, moduleId)) {
    await reply.code(404).send({ error: 'Not found' });
    return null;
  }
  return auth;
}
