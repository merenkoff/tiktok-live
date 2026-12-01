// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/fiscal/shifts.service.ts
//
// The ПРРО shift lifecycle: resolve a store's provider context, keep a session,
// and mirror the provider's shift into `pos_fiscal_shifts`.
//
// Direction of truth matters here and is easy to get backwards. **The provider
// owns the shift; our table is a mirror.** Вчасно's Device Manager can open a
// shift we know nothing about, and a shift can expire at the tax service while
// our row still says "open". Every read reconciles our row to what the provider
// reports, never the reverse. The row exists so the auto-close cron and the
// owner's reports have something to scan — not to decide anything.

import { pool } from '../../db.js';
import { logger } from '../../logger.js';
import { POS_API_VERSION } from '../version.js';
import { asFiscalError, FiscalError } from './errors.js';
// `ledger.ts`, not `fiscal.service.ts` — the orchestrator imports this module,
// so reaching back into it here would be a cycle. That is why the ledger is
// its own file.
import { abandonShiftDocs, PROVIDER_OFFLINE_RESET_CODE } from './ledger.js';
import { getProvider } from './providers/index.js';
import { registerKeyOf, registerNoOfKey } from './registers.js';
import * as runtime from './runtime.js';
import { refreshRequisites } from './requisites.js';
import {
  getFiscalCredentials,
  getFiscalSettings,
  listExtraRegisters,
} from './settings.service.js';
import type {
  FiscalCallCtx,
  FiscalCredentials,
  FiscalProvider,
  FiscalRegisterReset,
  FiscalReport,
  FiscalShiftClosed,
  FiscalShiftState,
  PosFiscalSettings,
} from './types.js';

/**
 * ПРРО caps a shift at 24h. We aim to close at 23:30 elapsed so a late cron
 * tick, a slow provider or a brief outage still lands inside the limit.
 */
export const SHIFT_MAX_AGE_MS = 23.5 * 60 * 60 * 1000;

/** Identifies this client to the provider (`X-Client-Name` / `-Version`). */
export const FISCAL_CLIENT_NAME = 'the-live-shop-pos';
export const FISCAL_CLIENT_VERSION = String(POS_API_VERSION);

/** Everything needed to talk to one store's provider. */
export interface FiscalContext {
  storeId: number;
  settings: PosFiscalSettings;
  creds: FiscalCredentials;
  provider: FiscalProvider;
  /** The store's register: 1 = `pos_fiscal_settings`, N ≥ 2 = `pos_fiscal_registers` (ДК1). */
  registerNo: number;
  /**
   * Its `cash_register_key`: register 1's `config.cashRegisterKey` or '',
   * register N's `r<N>` (`registers.ts`).
   */
  registerKey: string;
}

export interface PosFiscalShiftRow {
  id: number;
  store_id: number;
  provider: string;
  cash_register_key: string;
  provider_shift_id: string | null;
  status: 'opening' | 'open' | 'closing' | 'closed' | 'error';
  opened_at: Date | null;
  closed_at: Date | null;
  auto_close_due_at: Date | null;
  z_report_text: string | null;
}

/**
 * Resolve a store's fiscal context, or null when it does not fiscalise.
 *
 * Null is the normal answer for most stores, not an error — the caller treats
 * it as "skip fiscalisation entirely".
 */
export async function resolveContext(
  storeId: number,
  registerNo = 1
): Promise<FiscalContext | null> {
  const settings = await getFiscalSettings(storeId, registerNo);
  if (!settings?.enabled || !settings.provider) return null;

  const creds = await getFiscalCredentials(storeId, { registerNo });
  if (!creds) return null;

  return {
    storeId,
    registerNo,
    settings,
    creds,
    // Throws `not_configured` when no adapter is compiled in for the chosen
    // provider — loud, rather than falling through to an un-fiscalised sale.
    provider: getProvider(settings.provider),
    registerKey: registerKeyOf(registerNo, creds.config),
  };
}

/** A live session, signing in only when the cached one is missing or stale. */
export async function getSession(ctx: FiscalContext, signal: AbortSignal) {
  const cached = runtime.getCachedSession(ctx);
  if (cached) return cached;
  try {
    const session = await ctx.provider.signIn(ctx.creds, signal);
    runtime.setCachedSession(ctx, session);
    runtime.markProviderOk(ctx);
    return session;
  } catch (error) {
    runtime.invalidateSession(ctx);
    throw asFiscalError(error, 'Не вдалося увійти в ПРРО');
  }
}

export async function buildCallCtx(
  ctx: FiscalContext,
  signal: AbortSignal
): Promise<FiscalCallCtx> {
  return {
    storeId: ctx.storeId,
    creds: ctx.creds,
    session: await getSession(ctx, signal),
    clientName: FISCAL_CLIENT_NAME,
    clientVersion: FISCAL_CLIENT_VERSION,
    signal,
    textWidth: ctx.settings.receipt_width,
  };
}

/**
 * The provider's current shift, cached for {@link runtime.SHIFT_TTL_MS}.
 *
 * `force` skips the cache — used after any `shift_*` failure, where the cached
 * reading is exactly the thing that turned out to be wrong.
 */
export async function getShiftState(
  ctx: FiscalContext,
  signal: AbortSignal,
  opts: { force?: boolean } = {}
): Promise<FiscalShiftState | null> {
  if (!opts.force) {
    const cached = runtime.getCachedShift(ctx);
    if (cached) return cached;
  }
  const callCtx = await buildCallCtx(ctx, signal);
  try {
    const state = await ctx.provider.getShift(callCtx);
    runtime.setCachedShift(ctx, state);
    runtime.markProviderOk(ctx);
    if (state) await mirrorOpenShift(ctx, state, null);
    return state;
  } catch (error) {
    const fiscal = asFiscalError(error, 'Не вдалося отримати стан зміни ПРРО');
    if (fiscal.kind === 'auth_expired') runtime.invalidateSession(ctx);
    runtime.invalidateShift(ctx);
    throw fiscal;
  }
}

/**
 * Write the provider's open shift into our mirror.
 *
 * `ON CONFLICT` on the partial unique index (`status IN ('opening','open',
 * 'closing')`) is what keeps exactly one live row per register when two tills
 * reconcile at the same moment: the second one updates the first one's row
 * instead of failing.
 */
async function mirrorOpenShift(
  ctx: FiscalContext,
  state: FiscalShiftState,
  staffId: number | null
): Promise<PosFiscalShiftRow | null> {
  if (state.status !== 'open') return null;

  const openedAt = state.openedAt ? new Date(state.openedAt) : new Date();
  const autoCloseDueAt = state.autoCloseAt
    ? new Date(state.autoCloseAt)
    : new Date(openedAt.getTime() + SHIFT_MAX_AGE_MS);

  const result = await pool.query(
    `INSERT INTO pos_fiscal_shifts
       (store_id, provider, cash_register_key, provider_shift_id, status,
        opened_at, auto_close_due_at, opened_by_staff_id)
     VALUES ($1, $2, $3, $4, 'open', $5, $6, $7)
     ON CONFLICT (store_id, cash_register_key)
       WHERE status IN ('opening', 'open', 'closing')
     DO UPDATE SET
       provider_shift_id = EXCLUDED.provider_shift_id,
       status = 'open',
       opened_at = COALESCE(pos_fiscal_shifts.opened_at, EXCLUDED.opened_at),
       auto_close_due_at = EXCLUDED.auto_close_due_at,
       error_code = NULL,
       error_message = NULL,
       updated_at = NOW()
     RETURNING *`,
    [
      ctx.storeId,
      ctx.settings.provider,
      ctx.registerKey,
      state.providerShiftId,
      openedAt,
      autoCloseDueAt,
      staffId,
    ]
  );
  return result.rows[0] as PosFiscalShiftRow;
}

/** Mark our mirror closed. Provider-side closing has already happened. */
async function mirrorClosedShift(
  storeId: number,
  registerKey: string,
  closed: FiscalShiftClosed
): Promise<void> {
  await pool.query(
    `UPDATE pos_fiscal_shifts
     SET status = 'closed',
         closed_at = COALESCE($3::timestamptz, NOW()),
         z_report = $4::jsonb,
         z_report_text = $5,
         updated_at = NOW()
     WHERE store_id = $1 AND cash_register_key = $2
       AND status IN ('opening', 'open', 'closing')`,
    [
      storeId,
      registerKey,
      closed.closedAt,
      JSON.stringify(closed.zReport ?? null),
      closed.zReportText,
    ]
  );
}

/** Our mirror row for the currently live shift, if any. */
export async function getLiveShiftRow(
  storeId: number,
  registerKey: string
): Promise<PosFiscalShiftRow | null> {
  const result = await pool.query(
    `SELECT * FROM pos_fiscal_shifts
     WHERE store_id = $1 AND cash_register_key = $2
       AND status IN ('opening', 'open', 'closing')`,
    [storeId, registerKey]
  );
  return (result.rows[0] as PosFiscalShiftRow) ?? null;
}

/**
 * An open shift, opening one if the store allows it.
 *
 * Throws `shift_closed` when `auto_open_shift` is off — the cashier is then
 * told to open the shift explicitly, which is what a store that wants a
 * deliberate start-of-day expects.
 */
export async function ensureOpenShift(
  ctx: FiscalContext,
  signal: AbortSignal,
  staffId: number | null = null
): Promise<FiscalShiftState> {
  const current = await getShiftState(ctx, signal);
  if (current?.status === 'open') return current;

  if (!ctx.settings.auto_open_shift) {
    throw new FiscalError('Зміну ПРРО не відкрито', 'shift_closed');
  }
  return openShift(ctx, signal, staffId);
}

/**
 * Open a shift at the provider and mirror it.
 *
 * `autoCloseAt` is passed down because some providers (Checkbox) will close the
 * shift themselves at that time. Our cron stays as the backstop for the ones
 * that will not — belt and braces, since an over-24h shift is a compliance
 * problem, not a cosmetic one.
 */
export async function openShift(
  ctx: FiscalContext,
  signal: AbortSignal,
  staffId: number | null = null
): Promise<FiscalShiftState> {
  const callCtx = await buildCallCtx(ctx, signal);
  const autoCloseAt = new Date(Date.now() + SHIFT_MAX_AGE_MS);
  try {
    const state = await ctx.provider.openShift(callCtx, { autoCloseAt });
    runtime.setCachedShift(ctx, state);
    runtime.markProviderOk(ctx);
    await mirrorOpenShift(ctx, state, staffId);
    // The receipt header's requisites, kept fresh where we are online anyway.
    // Awaited, not fire-and-forget: the first receipt of the day must find
    // them cached, and this is the last online moment before it.
    await refreshRequisites(ctx, signal);
    return state;
  } catch (error) {
    const fiscal = asFiscalError(error, 'Не вдалося відкрити зміну ПРРО');
    if (fiscal.kind === 'auth_expired') runtime.invalidateSession(ctx);
    runtime.invalidateShift(ctx);
    throw fiscal;
  }
}

export async function closeShift(
  ctx: FiscalContext,
  signal: AbortSignal
): Promise<FiscalShiftClosed> {
  const callCtx = await buildCallCtx(ctx, signal);
  // Read the row BEFORE closing: `mirrorClosedShift` flips it out of the live
  // statuses, after which we could no longer find which shift to sweep.
  const liveRow = await getLiveShiftRow(ctx.storeId, ctx.registerKey);
  try {
    const closed = await ctx.provider.closeShift(callCtx);
    runtime.setCachedShift(ctx, null);
    runtime.markProviderOk(ctx);
    await mirrorClosedShift(ctx.storeId, ctx.registerKey, closed);
    await sweepShiftDocuments(liveRow);
    return closed;
  } catch (error) {
    const fiscal = asFiscalError(error, 'Не вдалося закрити зміну ПРРО');
    if (fiscal.kind === 'auth_expired') runtime.invalidateSession(ctx);
    runtime.invalidateShift(ctx);
    // The provider saying "there is no open shift" means our mirror is the
    // thing that is wrong. Reconcile it rather than leaving a ghost row the
    // cron will retry forever.
    if (fiscal.kind === 'shift_closed') {
      await pool.query(
        `UPDATE pos_fiscal_shifts
         SET status = 'closed', closed_at = NOW(), updated_at = NOW()
         WHERE store_id = $1 AND cash_register_key = $2
           AND status IN ('opening', 'open', 'closing')`,
        [ctx.storeId, ctx.registerKey]
      );
      // Same sweep on this exit: the shift is gone at the provider, so nothing
      // still attached to it can ever be registered against it.
      await sweepShiftDocuments(liveRow);
    }
    throw fiscal;
  }
}

/**
 * How far back a register's receipts may still sit in the PROVIDER's own
 * offline session (`provider_offline`): ДПС caps one offline session at 36 h,
 * so twice that is a safe bound for «may not have reached the tax office yet».
 */
export const PROVIDER_OFFLINE_RESET_WINDOW_HOURS = 72;

/** How long the reset's own call may take: `Cleanup` closes a shift, writes a Z-report and reads the state again. */
export const REGISTER_RESET_TIMEOUT_MS = 30_000;

/** The second look at the register after a reset without an answer. */
const RECONCILE_TIMEOUT_MS = 8_000;

const PROVIDER_OFFLINE_RESET_MESSAGE =
  'Стан ПРРО скинуто, поки цей чек був в офлайні провайдера — перевірте в його кабінеті, чи чек дійшов до податкової';

/** A receipt the provider registered in its own offline session (`mode = 'provider_offline'`). */
export interface ProviderOfflineDoc {
  id: number;
  receipt_number: string | null;
  fiscal_code: string | null;
  total_cents: number;
  created_at: string;
}

/**
 * The reset would delete receipts the provider still holds in its own offline
 * session — the owner must say they know before it is sent.
 */
export class RegisterResetNeedsOfflineConfirm extends Error {
  constructor(readonly documents: ProviderOfflineDoc[]) {
    super(`${documents.length} offline receipt(s) of the provider may be deleted by the reset`);
    this.name = 'RegisterResetNeedsOfflineConfirm';
  }
}

/** What `resetRegisterState` did, on top of the provider's own answer. */
export interface RegisterResetOutcome extends FiscalRegisterReset {
  /** `provider_offline` receipts marked for the owner to check at the provider. */
  offlineDocumentsMarked: number;
}

/**
 * This register's `provider_offline` receipts that may still be in the
 * provider's offline session: of the live shift, or recent — and not marked by
 * an earlier reset already.
 */
async function providerOfflineDocs(
  storeId: number,
  registerNo: number,
  liveShiftId: number | null
): Promise<ProviderOfflineDoc[]> {
  const result = await pool.query(
    `SELECT r.id, r.fiscal_code, r.total_cents, r.created_at,
            COALESCE(s.receipt_number, rf.refund_number) AS receipt_number
       FROM pos_fiscal_receipts r
       LEFT JOIN pos_sales s ON s.id = r.sale_id
       LEFT JOIN pos_refunds rf ON rf.id = r.refund_id
      WHERE r.store_id = $1 AND r.register_no = $2
        AND r.mode = 'provider_offline' AND r.status = 'done'
        AND r.error_code IS DISTINCT FROM $5
        AND (r.shift_id = $3 OR r.created_at > NOW() - make_interval(hours => $4))
      ORDER BY r.created_at`,
    [storeId, registerNo, liveShiftId, PROVIDER_OFFLINE_RESET_WINDOW_HOURS, PROVIDER_OFFLINE_RESET_CODE]
  );
  return result.rows.map((row) => ({
    id: Number(row.id),
    receipt_number: row.receipt_number == null ? null : String(row.receipt_number),
    fiscal_code: row.fiscal_code == null ? null : String(row.fiscal_code),
    total_cents: Number(row.total_cents),
    created_at: new Date(row.created_at).toISOString(),
  }));
}

/**
 * Put those receipts on the owner's worklist. Their status stays `done` — they
 * may well have reached the tax office before the reset; only the provider's
 * cabinet can say.
 */
async function markProviderOfflineDocs(docs: readonly ProviderOfflineDoc[]): Promise<number> {
  if (docs.length === 0) return 0;
  const result = await pool.query(
    `UPDATE pos_fiscal_receipts
        SET error_code = $2, error_message = $3, updated_at = NOW()
      WHERE id = ANY($1::bigint[]) AND status = 'done' AND mode = 'provider_offline'`,
    [docs.map((d) => d.id), PROVIDER_OFFLINE_RESET_CODE, PROVIDER_OFFLINE_RESET_MESSAGE]
  );
  return result.rowCount ?? 0;
}

/** Close our mirror of a shift the provider no longer has, and sweep what it never fiscalised. */
async function closeMirrorAfterReset(
  storeId: number,
  registerKey: string,
  liveRow: PosFiscalShiftRow | null,
  reset: Pick<FiscalRegisterReset, 'zReport' | 'zReportText' | 'raw'>
): Promise<void> {
  await mirrorClosedShift(storeId, registerKey, {
    providerShiftId: liveRow?.provider_shift_id ?? '',
    status: 'closed',
    openedAt: null,
    autoCloseAt: null,
    closedAt: null,
    zReport: reset.zReport,
    zReportText: reset.zReportText,
    raw: reset.raw,
  });
  await sweepShiftDocuments(liveRow);
}

/**
 * «Скинути стан ПРРО» — the provider forgets its own copy of the register and
 * reads it again from the tax office (`FiscalProvider.resetRegister`, Cashalot's
 * `Cleanup`). The cure for `InconsistentRegistrarState`, which the owner meets
 * when the same register was used on another device too.
 *
 * Works on a register that is not switched on yet — that is exactly when a
 * new client tries its keys — so it reads the credentials the way the
 * connection test does. Afterwards no shift is open at the provider: our
 * mirror is closed the same way `closeShift` closes it, and whatever the
 * closed shift never fiscalised is swept, because a document registered after
 * that Z-report would land in the wrong shift.
 *
 * Three guards around that:
 *  - a live server-held offline session refuses it, as a manual shift close
 *    does: a Z-report before the replay makes its receipts «after Z»;
 *  - the provider deletes the receipts it still holds in ITS offline session,
 *    which our ledger calls `done` — so a reset with such receipts in reach
 *    needs `confirmOffline` (`RegisterResetNeedsOfflineConfirm` otherwise),
 *    and afterwards they are marked for the owner to check at the provider;
 *  - an answer that never came (a timeout) may hide a reset that did happen:
 *    the register is read again, and a shift that is gone is closed in our
 *    mirror and swept exactly as on success, before the error goes back.
 */
export async function resetRegisterState(
  storeId: number,
  registerNo: number,
  signal: AbortSignal,
  opts: { confirmOffline?: boolean; staffId?: number | null } = {}
): Promise<RegisterResetOutcome> {
  const creds = await getFiscalCredentials(storeId, { requireEnabled: false, registerNo });
  if (!creds) {
    throw new FiscalError('Оберіть провайдера і збережіть дані доступу', 'not_configured');
  }
  const provider = getProvider(creds.provider);
  if (!provider.resetRegister) {
    throw new FiscalError(`${provider.title} не має команди скидання стану ПРРО`, 'not_configured', {
      providerCode: 'reset_unsupported',
    });
  }
  const registerKey = registerKeyOf(registerNo, creds.config);
  const live = await pool.query(
    `SELECT 1 FROM pos_fiscal_offline_sessions
      WHERE store_id = $1 AND cash_register_key = $2 AND status IN ('open', 'replaying')
      LIMIT 1`,
    [storeId, registerKey]
  );
  if (live.rows.length > 0) {
    throw new FiscalError(
      'Офлайн-чеки ПРРО ще не надіслано — скинути стан можна після синхронізації',
      'offline_session_open'
    );
  }
  const ref = { storeId, registerNo };
  const liveRow = await getLiveShiftRow(storeId, registerKey);
  const offlineDocs = await providerOfflineDocs(storeId, registerNo, liveRow ? Number(liveRow.id) : null);
  if (offlineDocs.length > 0 && !opts.confirmOffline) {
    throw new RegisterResetNeedsOfflineConfirm(offlineDocs);
  }

  let reset: FiscalRegisterReset;
  try {
    reset = await provider.resetRegister(creds, signal);
  } catch (error) {
    const fiscal = asFiscalError(error, 'Не вдалося скинути стан ПРРО');
    runtime.invalidateShift(ref);
    runtime.invalidateSession(ref);
    // Only an answer that never came is ambiguous; a provider's own refusal
    // (a code in its answer) means the reset did not happen.
    if (fiscal.kind === 'unavailable' || (fiscal.kind === 'unknown' && !fiscal.providerCode)) {
      await reconcileAfterFailedReset(storeId, registerNo, registerKey, liveRow, offlineDocs, opts);
    }
    throw fiscal;
  }
  // What we cached about this register is not to be trusted any more.
  runtime.invalidateShift(ref);
  runtime.invalidateSession(ref);
  runtime.markProviderOk(ref);
  await closeMirrorAfterReset(storeId, registerKey, liveRow, reset);
  const offlineDocumentsMarked = await markProviderOfflineDocs(offlineDocs);
  logger.warn('Fiscal register state reset by the owner', {
    storeId,
    registerNo,
    staffId: opts.staffId ?? null,
    provider: creds.provider,
    shiftClosed: reset.shiftClosed,
    hadLiveShift: Boolean(liveRow),
    offlineDocumentsMarked,
  });
  return { ...reset, offlineDocumentsMarked };
}

/**
 * A reset whose answer never came may have happened. Read the register again:
 * when it answers and has no shift, the shift our mirror holds is gone — close
 * it and sweep its documents, or the next shift would reuse the mirror row and
 * the retry would send them after the reset's Z-report. A register that still
 * does not answer is left as it is: nothing is known.
 */
async function reconcileAfterFailedReset(
  storeId: number,
  registerNo: number,
  registerKey: string,
  liveRow: PosFiscalShiftRow | null,
  offlineDocs: readonly ProviderOfflineDoc[],
  opts: { confirmOffline?: boolean; staffId?: number | null }
): Promise<void> {
  try {
    const creds = await getFiscalCredentials(storeId, { requireEnabled: false, registerNo });
    if (!creds) return;
    const probe = await getProvider(creds.provider).probe(creds, AbortSignal.timeout(RECONCILE_TIMEOUT_MS));
    if (!probe.ok || probe.shiftOpen) return;
    await closeMirrorAfterReset(storeId, registerKey, liveRow, { zReport: null, zReportText: null, raw: null });
    // The owner agreed to lose them; whether the reset ran or not, the
    // provider's cabinet is where they are checked now.
    const marked = opts.confirmOffline ? await markProviderOfflineDocs(offlineDocs) : 0;
    logger.warn('Fiscal register reset got no answer; the register has no shift, mirror closed', {
      storeId,
      registerNo,
      staffId: opts.staffId ?? null,
      hadLiveShift: Boolean(liveRow),
      offlineDocumentsMarked: marked,
    });
  } catch (error) {
    logger.warn('Fiscal register reset got no answer and the register could not be read again', {
      storeId,
      registerNo,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Abandon whatever the closing shift never managed to fiscalise.
 *
 * This is what bounds the retry window. A ПРРО receipt belongs to its shift and
 * the Z-report sums that shift's receipts, so a document registered after the
 * Z-report corrupts both reports. Failing to sweep is far worse than sweeping
 * something recoverable, so a failure here is logged, never rethrown — the
 * shift really did close, and the caller must be told that.
 */
async function sweepShiftDocuments(row: PosFiscalShiftRow | null): Promise<void> {
  if (!row) return;
  try {
    const abandoned = await abandonShiftDocs(Number(row.id));
    if (abandoned > 0) {
      logger.warn('Fiscal documents abandoned with their shift', {
        shiftId: Number(row.id),
        storeId: Number(row.store_id),
        abandoned,
      });
    }
  } catch (error) {
    logger.error('Failed to sweep fiscal documents of a closed shift', {
      shiftId: Number(row.id),
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function xReport(
  ctx: FiscalContext,
  signal: AbortSignal
): Promise<FiscalReport> {
  const callCtx = await buildCallCtx(ctx, signal);
  try {
    const report = await ctx.provider.xReport(callCtx);
    runtime.markProviderOk(ctx);
    return report;
  } catch (error) {
    const fiscal = asFiscalError(error, 'Не вдалося отримати X-звіт');
    if (fiscal.kind === 'auth_expired') runtime.invalidateSession(ctx);
    throw fiscal;
  }
}

export interface CloseDueShiftsResult {
  closed: number;
  failed: number;
}

/**
 * Close every shift past its 24h deadline.
 *
 * Claim-then-work, not work-inside-a-transaction: the row is flipped to
 * `'closing'` under `FOR UPDATE SKIP LOCKED` and committed immediately, and
 * only then does the provider call happen. Holding a transaction open across a
 * network call would keep a row lock for the provider's whole latency.
 *
 * `SKIP LOCKED` is load-bearing: Railway may run more than one replica, and
 * unlike `reconcileQrPayments` a double `closeShift` is **not** idempotent —
 * the second one would either fail or close a shift someone just opened.
 */
export async function closeDueShifts(
  opts: { limit?: number; signal?: AbortSignal; storeId?: number } = {}
): Promise<CloseDueShiftsResult> {
  const limit = opts.limit ?? 20;
  // `storeId` narrows the sweep to one store — for tests, which share a
  // database across workers; the cron sweeps every store.
  // A MATERIALIZED CTE rather than `WHERE id IN (… LIMIT $1)`, which a
  // nested-loop plan re-runs per row and so claims past the limit (see
  // `takeFreeCodes` in offline/pool.ts).
  const claimed = await pool.query(
    `WITH due AS MATERIALIZED (
       SELECT f.id FROM pos_fiscal_shifts f
       WHERE f.status = 'open' AND f.auto_close_due_at IS NOT NULL AND f.auto_close_due_at < NOW()
         AND ($2::bigint IS NULL OR f.store_id = $2::bigint)
         -- A Z-report sent before an offline session's receipts are replayed
         -- would make them "receipts after Z" (POS_FISCAL_OFFLINE.md §6).
         -- Such a shift waits; if the till never comes back, the session
         -- ends up stuck and the shift is closed by hand.
         AND NOT EXISTS (
           SELECT 1 FROM pos_fiscal_offline_sessions s
           WHERE s.store_id = f.store_id AND s.cash_register_key = f.cash_register_key
             AND s.status IN ('open', 'replaying')
         )
       ORDER BY f.auto_close_due_at ASC
       FOR UPDATE SKIP LOCKED
       LIMIT $1
     )
     UPDATE pos_fiscal_shifts sh SET status = 'closing', updated_at = NOW()
     FROM due
     WHERE sh.id = due.id
     RETURNING sh.*`,
    [limit, opts.storeId ?? null]
  );

  let closed = 0;
  let failed = 0;

  for (const row of claimed.rows as PosFiscalShiftRow[]) {
    const storeId = Number(row.store_id);
    const signal = opts.signal ?? AbortSignal.timeout(20_000);
    try {
      // The shift row knows only its key; `r<N>` is register N's (ДК1).
      const ctx = await resolveContext(storeId, registerNoOfKey(row.cash_register_key));
      if (!ctx) {
        // Fiscalisation was turned off while a shift was still open. Nothing
        // can close it at the provider any more; stop scanning it.
        await markShiftError(row.id, 'not_configured', 'Fiscalisation disabled');
        failed += 1;
        continue;
      }
      await closeShift(ctx, signal);
      closed += 1;
      logger.info('Fiscal shift auto-closed', { storeId, shiftId: Number(row.id) });
    } catch (error) {
      const fiscal = asFiscalError(error, 'Auto-close failed');
      if (fiscal.kind === 'shift_closed') {
        // The provider has no open shift, and `closeShift` has already marked
        // our row closed. Putting it back to 'open' below is what kept a ghost
        // shift retrying every five minutes for days (2026-11-20…24).
        closed += 1;
        logger.warn('Fiscal shift was already closed at the provider; mirror reconciled', {
          storeId,
          shiftId: Number(row.id),
        });
        continue;
      }
      failed += 1;
      // Back to 'open' so the next tick retries — except for a terminal cause,
      // which would just fail identically every five minutes.
      if (fiscal.kind === 'not_configured' || fiscal.kind === 'auth_rejected') {
        await markShiftError(row.id, fiscal.kind, fiscal.message);
      } else {
        await pool.query(
          `UPDATE pos_fiscal_shifts
           SET status = 'open', error_code = $2, error_message = $3, updated_at = NOW()
           WHERE id = $1`,
          [row.id, fiscal.kind, fiscal.message.slice(0, 500)]
        );
      }
      logger.error('Fiscal shift auto-close failed', {
        storeId,
        shiftId: Number(row.id),
        kind: fiscal.kind,
        message: fiscal.message,
      });
    }
  }

  return { closed, failed };
}

async function markShiftError(
  shiftId: number,
  code: string,
  message: string
): Promise<void> {
  await pool.query(
    `UPDATE pos_fiscal_shifts
     SET status = 'error', error_code = $2, error_message = $3, updated_at = NOW()
     WHERE id = $1`,
    [shiftId, code, message.slice(0, 500)]
  );
}

export interface FiscalStatus {
  enabled: boolean;
  provider: string | null;
  /** Credentials present and an adapter compiled in for the provider. */
  configured: boolean;
  auto_open_shift: boolean;
  shift: {
    status: 'open' | 'closed';
    provider_shift_id: string | null;
    opened_at: string | null;
    auto_close_due_at: string | null;
  } | null;
  /**
   * The store registers TEST documents (Cashalot `config.testing`): no fiscal
   * force, the till says so on its shift screen. Here rather than in the
   * settings view because the cashier cannot read that one.
   */
  testing: boolean;
  /** Set when the status could not be read; the UI shows it verbatim. */
  error: { code: string; message: string } | null;
  /** Which register this is (ДК1); 1 for every store with one. */
  register_no?: number;
  /** The owner's name for a register 2... */
  label?: string | null;
  /**
   * On register 1's status only, and only when the store has more: each
   * further register that is switched on, read the same way — so the till's
   * shift screen shows both shifts from one request.
   */
  registers?: FiscalStatus[];
}

/**
 * A cheap status summary for the till and the module's screens.
 *
 * Never throws: an unreachable provider is a *state* to display, not a failed
 * request. The one caller that must not proceed on a bad state is the checkout
 * pre-flight, and that one calls `ensureOpenShift` directly.
 */
export async function getStatus(
  storeId: number,
  signal: AbortSignal,
  registerNo = 1
): Promise<FiscalStatus> {
  const own = await registerStatus(storeId, signal, registerNo);
  if (registerNo !== 1) return own;
  const extra = (await listExtraRegisters(storeId)).filter((r) => r.enabled);
  if (extra.length === 0) return own;
  const registers = await Promise.all(
    extra.map((r) => registerStatus(storeId, signal, r.register_no))
  );
  return { ...own, registers };
}

async function registerStatus(
  storeId: number,
  signal: AbortSignal,
  registerNo: number
): Promise<FiscalStatus> {
  const settings = await getFiscalSettings(storeId, registerNo);
  const base: FiscalStatus = {
    enabled: Boolean(settings?.enabled),
    provider: settings?.provider ?? null,
    configured: false,
    auto_open_shift: settings?.auto_open_shift ?? true,
    shift: null,
    testing: settings?.config?.testing === true,
    error: null,
    ...(registerNo >= 2 ? { register_no: registerNo, label: settings?.label ?? null } : {}),
  };
  if (!base.enabled) return base;

  let ctx: FiscalContext | null = null;
  try {
    ctx = await resolveContext(storeId, registerNo);
  } catch (error) {
    const fiscal = asFiscalError(error, 'ПРРО не налаштовано');
    return { ...base, error: { code: fiscal.kind, message: fiscal.message } };
  }
  if (!ctx) {
    return { ...base, error: { code: 'not_configured', message: 'ПРРО не налаштовано' } };
  }

  base.configured = true;
  try {
    const state = await getShiftState(ctx, signal);
    return {
      ...base,
      shift: state
        ? {
            status: state.status,
            provider_shift_id: state.providerShiftId,
            opened_at: state.openedAt,
            auto_close_due_at: state.autoCloseAt,
          }
        : null,
    };
  } catch (error) {
    const fiscal = asFiscalError(error, 'Немає звʼязку з ПРРО');
    return { ...base, error: { code: fiscal.kind, message: fiscal.message } };
  }
}
