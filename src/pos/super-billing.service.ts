// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/super-billing.service.ts — the operator's ledger
// (TechDocs/POS_SUPER_ADMIN_V2.md, СА8; migration 127): a store's tariff with
// its agreed price, the paid extras on its account, the payments written down
// by hand, and where the store stands (`super-billing.ts`).
//
// Read and written by `/super` routes only. No store route imports this file,
// and nothing here is consulted by a sale, a login or a module: a store that
// is overdue or over its tariff works exactly as before (decision Д2). The one
// thing a store ever sees is the notice the operator chooses to send it
// (`store-notice.ts`).

import { pool } from '../db.js';
import { logger } from '../logger.js';
import { DEVICE_ACTIVE_DAYS } from './devices.service.js';
import { licenceNoticeShown } from './license/notice.js';
import { clearStoreNotice, listStoreNotices, type StoreNotice } from './store-notice.js';
import {
  ADDON_EXTRA_DEVICES,
  ADDON_PERIODS,
  BILLING_PLANS,
  DEFAULT_TILLS_INCLUDED,
  DUE_SOON_DAYS,
  dayOf,
  isBillingPlan,
  issuesLine,
  noticeOutlived,
  planTitle,
  standingOf,
  suggestedNotice,
  type AddonPeriod,
  type BillingIssue,
  type BillingState,
  type LaunchOnce,
} from './super-billing.js';

/** The calendar the operator's «paid until» is read on. */
export const BILLING_TZ = 'Europe/Kyiv';

export const PAYMENT_METHODS = ['transfer', 'card', 'cash', 'other'] as const;

const PRICE_MAX = 100_000_000; // a million hryvnias, in kopecks
const MODULE_ID_RE = /^[a-z][a-z0-9-]{1,63}$/;

export class BillingError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400
  ) {
    super(message);
    this.name = 'BillingError';
  }
}

export interface AddonPrice {
  module_id: string;
  title: string;
  price_cents: number;
  period: AddonPeriod;
  /** Devices the extra adds to the tariff while it is on the account (`pass`: 4, Д20). */
  extra_devices: number;
}

export interface BillingAddon extends AddonPrice {
  /** The store has the module connected today. */
  connected: boolean;
  /** The day it went onto the account (Kyiv), `YYYY-MM-DD`. */
  added_on: string;
  /** A one-time extra's single payment as the operator wrote it down: 'paid' | 'waived'; null — not decided (Д22). */
  settled: SettledOutcome | null;
}

export const SETTLED_OUTCOMES = ['paid', 'waived'] as const;
export type SettledOutcome = (typeof SETTLED_OUTCOMES)[number];

export interface BillingPayment {
  id: number;
  amount_cents: number;
  paid_on: string;
  paid_until: string | null;
  method: string | null;
  note: string | null;
  created_at: string;
}

export interface BillingRow {
  store_id: number;
  name: string;
  slug: string;
  status: string;
  /** A client that works or is being connected: counted in the sums and on the overview. */
  measured: boolean;
  account: {
    plan: string;
    plan_title: string;
    price_cents: number;
    tills_included: number;
    paid_until: string | null;
    /** The account began with a free launch: nothing is charged while it runs (Д21). */
    launch_free: boolean;
    /** The launch's last free day; null — its end is not known yet. */
    launch_until: string | null;
    note: string | null;
    created_at: string;
  } | null;
  addons: BillingAddon[];
  /** Paid modules the store has connected that are not on its account. */
  unbilled: AddonPrice[];
  usage: { tills: number; tablets: number };
  /** Devices the account covers: the tariff's and what its extras add (Д20); 0 with no account. */
  devices_included: number;
  state: BillingState;
  /** What a month is charged now: 0 while the free launch runs. */
  monthly_cents: number;
  /** A month of the account once it is paid for — what follows the free launch. */
  recurring_cents: number;
  days_left: number | null;
  /** The free launch has ended. */
  launch_over: boolean;
  /** One-time extras taken during the free launch with no decision written down (Д22). */
  launch_once: LaunchOnce[];
  issues: BillingIssue[];
  notice: StoreNotice | null;
  /** What the operator may send as it stands; empty with no issues. */
  suggested_notice: string;
}

export interface BillingSummary {
  /** A month of every measured store's account. */
  mrr_cents: number;
  tracked: number;
  untracked: number;
  paying: number;
  overdue: number;
  due_soon: number;
  /** Measured stores in their free launch (Д21). */
  launch: number;
  /** Of them, the ones whose launch ends within `DUE_SOON_DAYS`. */
  launch_ending: number;
  /** A month of those stores' accounts once their launch is over. */
  launch_recurring_cents: number;
  /** One-time extras taken during a launch that wait for the owner's decision (Д22). */
  launch_once: number;
  /** Over the tariff by devices or by an extra (an overdue store is counted in `overdue`). */
  over: number;
  notices: number;
  /** A notice hangs on a store that is over nothing. */
  stale_notices: number;
}

export interface BillingOverview {
  today: string;
  stores: BillingRow[];
  summary: BillingSummary;
  prices: AddonPrice[];
  plans: typeof BILLING_PLANS;
  defaults: { tills_included: number; due_soon_days: number; active_days: number };
  /**
   * This copy has no valid licence key and its own notice is due: that strip
   * is what every store sees, and the operator's notices wait behind it.
   */
  licence_notice: boolean;
}

export interface StoreBilling extends BillingRow {
  today: string;
  payments: BillingPayment[];
  prices: AddonPrice[];
  plans: typeof BILLING_PLANS;
  /** As on the overview: the copy's licence notice takes the strip, so this store's notice is not seen. */
  licence_notice: boolean;
}

// ── Reading ────────────────────────────────────────────────────────────────

const periodOf = (value: unknown): AddonPeriod => (value === 'once' ? 'once' : 'month');
const settledOf = (value: unknown): SettledOutcome | null =>
  (SETTLED_OUTCOMES as readonly unknown[]).includes(value) ? (value as SettledOutcome) : null;
const DAY = `'YYYY-MM-DD'`;

async function today(): Promise<string> {
  const result = await pool.query(`SELECT to_char((NOW() AT TIME ZONE $1)::date, ${DAY}) AS d`, [BILLING_TZ]);
  return String(result.rows[0].d);
}

async function moduleTitles(): Promise<Map<string, string>> {
  const result = await pool.query(`SELECT id, title FROM pos_module_catalog`);
  return new Map(result.rows.map((r) => [String(r.id), String(r.title)]));
}

export async function listAddonPrices(): Promise<AddonPrice[]> {
  const [prices, titles] = await Promise.all([
    pool.query(`SELECT module_id, price_cents, period FROM pos_billing_addon_prices ORDER BY module_id`),
    moduleTitles(),
  ]);
  return prices.rows.map((r) => ({
    module_id: String(r.module_id),
    title: titles.get(String(r.module_id)) ?? String(r.module_id),
    price_cents: Number(r.price_cents),
    period: periodOf(r.period),
    extra_devices: ADDON_EXTRA_DEVICES[String(r.module_id)] ?? 0,
  }));
}

function remoteIds(value: unknown): string[] {
  return value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value) : [];
}

/** Every store's row, or one store's. Pure arithmetic over six small reads. */
async function loadRows(storeId?: number): Promise<{ today: string; rows: BillingRow[]; prices: AddonPrice[] }> {
  const one = storeId === undefined ? '' : 'WHERE s.id = $1';
  const oneArg = storeId === undefined ? [] : [storeId];
  const by = (column: string) => (storeId === undefined ? '' : `WHERE ${column} = $1`);
  const [day, stores, accounts, addons, tills, prices, titles, notices] = await Promise.all([
    today(),
    pool.query(
      `SELECT s.id, s.name, s.slug, s.module_remotes, COALESCE(c.status, 'live') AS status
         FROM pos_stores s
         LEFT JOIN pos_super_store_cards c ON c.store_id = s.id
         ${one}
        ORDER BY s.id`,
      oneArg
    ),
    pool.query(
      `SELECT store_id, plan, price_cents, tills_included, to_char(paid_until, ${DAY}) AS paid_until,
              launch_free, to_char(launch_until, ${DAY}) AS launch_until, note, created_at
         FROM pos_store_billing ${by('store_id')}`,
      oneArg
    ),
    pool.query(
      `SELECT store_id, module_id, price_cents, period, settled,
              to_char((created_at AT TIME ZONE '${BILLING_TZ}')::date, ${DAY}) AS added_on
         FROM pos_store_billing_addons ${by('store_id')} ORDER BY module_id`,
      oneArg
    ),
    pool.query(
      `SELECT store_id,
              count(*) FILTER (WHERE shell = 'cashier')::int AS tills,
              count(*) FILTER (WHERE shell = 'tablet')::int AS tablets
         FROM pos_devices
        WHERE last_seen_at > NOW() - make_interval(days => ${DEVICE_ACTIVE_DAYS}) ${storeId === undefined ? '' : 'AND store_id = $1'}
        GROUP BY store_id`,
      oneArg
    ),
    listAddonPrices(),
    moduleTitles(),
    listStoreNotices(),
  ]);

  const accountOf = new Map(accounts.rows.map((r) => [Number(r.store_id), r]));
  const tillsOf = new Map(tills.rows.map((r) => [Number(r.store_id), { tills: Number(r.tills), tablets: Number(r.tablets) }]));
  const addonsOf = new Map<
    number,
    Array<{ module_id: string; price_cents: number; period: AddonPeriod; added_on: string; settled: SettledOutcome | null }>
  >();
  for (const r of addons.rows) {
    const list = addonsOf.get(Number(r.store_id)) ?? [];
    list.push({
      module_id: String(r.module_id),
      price_cents: Number(r.price_cents),
      period: periodOf(r.period),
      added_on: String(r.added_on),
      settled: settledOf(r.settled),
    });
    addonsOf.set(Number(r.store_id), list);
  }
  const titleOf = (id: string) => titles.get(id) ?? id;

  const rows = stores.rows.map((s): BillingRow => {
    const id = Number(s.id);
    const status = String(s.status);
    const acc = accountOf.get(id);
    const own = addonsOf.get(id) ?? [];
    const connectedIds = new Set(remoteIds(s.module_remotes));
    const connected = prices.filter((p) => connectedIds.has(p.module_id));
    const usage = tillsOf.get(id) ?? { tills: 0, tablets: 0 };
    const account = acc
      ? {
          plan: String(acc.plan),
          plan_title: planTitle(String(acc.plan)),
          price_cents: Number(acc.price_cents),
          tills_included: Number(acc.tills_included),
          paid_until: (acc.paid_until as string | null) ?? null,
          launch_free: acc.launch_free === true,
          launch_until: (acc.launch_until as string | null) ?? null,
          note: (acc.note as string | null) ?? null,
          created_at: new Date(acc.created_at).toISOString(),
        }
      : null;
    const standing = standingOf({
      account,
      addons: own.map((a) => ({ ...a, title: titleOf(a.module_id) })),
      connected: connected.map((p) => ({ module_id: p.module_id, title: p.title })),
      tills: usage.tills,
      tablets: usage.tablets,
      today: day,
    });
    const onAccount = new Set(own.map((a) => a.module_id));
    return {
      store_id: id,
      name: String(s.name),
      slug: String(s.slug),
      status,
      measured: status === 'live' || status === 'onboarding',
      account,
      addons: own.map((a) => ({
        ...a,
        title: titleOf(a.module_id),
        extra_devices: ADDON_EXTRA_DEVICES[a.module_id] ?? 0,
        connected: connectedIds.has(a.module_id),
      })),
      unbilled: account ? connected.filter((p) => !onAccount.has(p.module_id)) : [],
      usage,
      state: standing.state,
      monthly_cents: standing.monthly_cents,
      recurring_cents: standing.recurring_cents,
      days_left: standing.days_left,
      launch_over: standing.launch_over,
      launch_once: standing.launch_once,
      devices_included: standing.devices_included,
      issues: standing.issues,
      notice: notices.get(id) ?? null,
      suggested_notice: suggestedNotice(standing.issues),
    };
  });
  return { today: day, rows, prices };
}

/** The sums of the page and of the overview: measured stores only, except the notices, which hang wherever they hang. */
export function summarize(rows: readonly BillingRow[]): BillingSummary {
  const summary: BillingSummary = {
    mrr_cents: 0,
    tracked: 0,
    untracked: 0,
    paying: 0,
    overdue: 0,
    due_soon: 0,
    launch: 0,
    launch_ending: 0,
    launch_recurring_cents: 0,
    launch_once: 0,
    over: 0,
    notices: 0,
    stale_notices: 0,
  };
  for (const row of rows) {
    if (row.notice) {
      summary.notices += 1;
      if (row.issues.length === 0) summary.stale_notices += 1;
    }
    if (!row.measured) continue;
    if (!row.account) {
      summary.untracked += 1;
      continue;
    }
    summary.tracked += 1;
    summary.mrr_cents += row.monthly_cents;
    if (row.monthly_cents > 0) summary.paying += 1;
    if (row.state === 'overdue') summary.overdue += 1;
    if (row.state === 'due_soon') summary.due_soon += 1;
    if (row.state === 'launch') {
      summary.launch += 1;
      summary.launch_recurring_cents += row.recurring_cents;
      if (row.days_left !== null && row.days_left <= DUE_SOON_DAYS) summary.launch_ending += 1;
    }
    summary.launch_once += row.launch_once.length;
    if (row.issues.some((i) => i.kind !== 'overdue')) summary.over += 1;
  }
  return summary;
}

export async function getBillingOverview(): Promise<BillingOverview> {
  const [{ today: day, rows, prices }, licence] = await Promise.all([loadRows(), licenceNoticeShown()]);
  return {
    today: day,
    stores: rows,
    summary: summarize(rows),
    prices,
    plans: BILLING_PLANS,
    defaults: { tills_included: DEFAULT_TILLS_INCLUDED, due_soon_days: DUE_SOON_DAYS, active_days: DEVICE_ACTIVE_DAYS },
    licence_notice: licence,
  };
}

/**
 * For «Огляд»: the sums, and a line per measured store that is over its
 * account. Null when the ledger cannot be read — the overview never fails for it.
 */
export async function getBillingAttention(): Promise<{ summary: BillingSummary; lines: Map<number, string> } | null> {
  try {
    const { rows } = await loadRows();
    const lines = new Map<number, string>();
    for (const row of rows) if (row.measured && row.issues.length > 0) lines.set(row.store_id, issuesLine(row.issues));
    return { summary: summarize(rows), lines };
  } catch (error) {
    logger.warn('pos super billing: the overview cannot read the ledger', {
      error: error instanceof Error ? error.message : 'db_error',
    });
    return null;
  }
}

async function listPayments(storeId: number): Promise<BillingPayment[]> {
  const result = await pool.query(
    `SELECT id, amount_cents, to_char(paid_on, ${DAY}) AS paid_on, to_char(paid_until, ${DAY}) AS paid_until, method, note, created_at
       FROM pos_store_payments WHERE store_id = $1
      ORDER BY paid_on DESC, id DESC LIMIT 200`,
    [storeId]
  );
  return result.rows.map((r) => ({
    id: Number(r.id),
    amount_cents: Number(r.amount_cents),
    paid_on: String(r.paid_on),
    paid_until: (r.paid_until as string | null) ?? null,
    method: (r.method as string | null) ?? null,
    note: (r.note as string | null) ?? null,
    created_at: new Date(r.created_at).toISOString(),
  }));
}

export async function getStoreBilling(storeId: number): Promise<StoreBilling | null> {
  const { today: day, rows, prices } = await loadRows(storeId);
  const row = rows[0];
  if (!row) return null;
  const [payments, licence] = await Promise.all([listPayments(storeId), licenceNoticeShown()]);
  return { ...row, today: day, payments, prices, plans: BILLING_PLANS, licence_notice: licence };
}

// ── Writing ────────────────────────────────────────────────────────────────

function centsOf(value: unknown, what: string, min = 0): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > PRICE_MAX) {
    throw new BillingError(`${what} — ціле число копійок від ${min} до ${PRICE_MAX}`);
  }
  return value;
}

function noteOf(value: unknown, max: number): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new BillingError('Нотатка — текст');
  const text = value.trim();
  if (text.length > max) throw new BillingError(`Нотатка — до ${max} символів`);
  return text || null;
}

function optionalDay(value: unknown, what: string): string | null {
  if (value === null || value === '') return null;
  const day = dayOf(value);
  if (!day) throw new BillingError(`${what} — дата у вигляді РРРР-ММ-ДД`);
  return day;
}

async function assertStore(storeId: number): Promise<void> {
  const found = await pool.query(`SELECT 1 FROM pos_stores WHERE id = $1`, [storeId]);
  if (found.rows.length === 0) throw new BillingError('Магазину немає', 404);
}

async function assertAccount(storeId: number): Promise<void> {
  const found = await pool.query(`SELECT 1 FROM pos_store_billing WHERE store_id = $1`, [storeId]);
  if (found.rows.length === 0) throw new BillingError('Спершу почніть облік цього магазину: оберіть тариф', 409);
}

export interface BillingWrite extends StoreBilling {
  /** The notice was taken back because this write left the store over nothing. */
  notice_lifted: boolean;
}

/**
 * Run a write and answer the account as it stands after it. A notice sent
 * BECAUSE the store was over its account is taken back once the write leaves
 * none of the issues it was sent for — a payment written down, an extra added
 * — so a client who paid does not keep reading that they have not. A notice
 * sent with nothing to be over is the operator's own word and stays, and so
 * does one whose issue is still there. `liftNotice: false` — the write ends
 * the measuring itself («Припинити облік»), which says nothing about whether
 * the store paid.
 */
async function written(storeId: number, write: () => Promise<void>, opts: { liftNotice?: boolean } = {}): Promise<BillingWrite> {
  await write();
  let after = await getStoreBilling(storeId);
  if (!after) throw new BillingError('Магазину немає', 404);
  let lifted = false;
  if (opts.liftNotice !== false && after.notice && noticeOutlived(after.notice.issue_keys, after.issues)) {
    lifted = await clearStoreNotice(storeId);
    after = { ...after, notice: null };
  }
  return { ...after, notice_lifted: lifted };
}

export interface AccountInput {
  plan?: unknown;
  price_cents?: unknown;
  tills_included?: unknown;
  paid_until?: unknown;
  launch_free?: unknown;
  launch_until?: unknown;
  note?: unknown;
}

/**
 * The tariff a new account starts on when the request names none: the one the
 * site prints for the store's own ПРРО — «Каса + Cashalot» for a Cashalot
 * store, «Каса + Checkbox» otherwise.
 */
async function defaultPlan(storeId: number): Promise<string> {
  const found = await pool.query(`SELECT provider FROM pos_fiscal_settings WHERE store_id = $1`, [storeId]);
  return found.rows[0]?.provider === 'cashalot' ? 'cashalot-prro' : 'external-prro';
}

/**
 * Start keeping a store's account, or change it. An absent field keeps what is
 * stored; a new account takes the tariff's own price, the usual number of
 * tills and a free launch with no end date — the launch the site offers
 * everyone who connects now (Д21). The price is THIS store's: a later change
 * of the price list does not move it, and neither does a request that names
 * the tariff the store is already on — only another tariff brings its own price.
 */
export async function saveAccount(storeId: number, input: AccountInput): Promise<BillingWrite> {
  await assertStore(storeId);
  const current = (
    await pool.query(
      `SELECT plan, price_cents, tills_included, to_char(paid_until, ${DAY}) AS paid_until,
              launch_free, to_char(launch_until, ${DAY}) AS launch_until, note
         FROM pos_store_billing WHERE store_id = $1`,
      [storeId]
    )
  ).rows[0] as
    | {
        plan: string;
        price_cents: number;
        tills_included: number;
        paid_until: string | null;
        launch_free: boolean;
        launch_until: string | null;
        note: string | null;
      }
    | undefined;

  if (input.plan !== undefined && !isBillingPlan(input.plan)) {
    throw new BillingError(`Тариф — один із: ${BILLING_PLANS.map((p) => p.id).join(', ')}`);
  }
  const plan = (input.plan as string | undefined) ?? current?.plan ?? (await defaultPlan(storeId));
  const listed = BILLING_PLANS.find((p) => p.id === plan)?.price_cents ?? null;
  const price =
    input.price_cents !== undefined
      ? centsOf(input.price_cents, 'Ціна тарифу')
      : current && (input.plan === undefined || input.plan === current.plan)
        ? Number(current.price_cents)
        : (listed ?? Number(current?.price_cents ?? 0));
  let tills = Number(current?.tills_included ?? DEFAULT_TILLS_INCLUDED);
  if (input.tills_included !== undefined) {
    const n = input.tills_included;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 1000) throw new BillingError('Кас у тарифі — ціле число від 1 до 1000');
    tills = n;
  }
  const paidUntil = input.paid_until === undefined ? (current?.paid_until ?? null) : optionalDay(input.paid_until, '«Оплачено до»');
  if (input.launch_free !== undefined && typeof input.launch_free !== 'boolean') {
    throw new BillingError('«Безкоштовний запуск» — так або ні');
  }
  const launchFree = input.launch_free === undefined ? (current ? current.launch_free === true : true) : input.launch_free;
  // A day that cannot be read is refused even when it would not be kept.
  const typedUntil = input.launch_until === undefined ? undefined : optionalDay(input.launch_until, '«Безкоштовно до»');
  // With no free launch there is no last free day to keep.
  const launchUntil = !launchFree ? null : typedUntil === undefined ? (current?.launch_until ?? null) : typedUntil;
  const note = input.note === undefined ? (current?.note ?? null) : noteOf(input.note, 1000);

  return written(storeId, async () => {
    await pool.query(
      `INSERT INTO pos_store_billing (store_id, plan, price_cents, tills_included, paid_until, launch_free, launch_until, note)
       VALUES ($1, $2, $3, $4, $5::date, $6, $7::date, $8)
       ON CONFLICT (store_id) DO UPDATE
         SET plan = EXCLUDED.plan, price_cents = EXCLUDED.price_cents, tills_included = EXCLUDED.tills_included,
             paid_until = EXCLUDED.paid_until, launch_free = EXCLUDED.launch_free, launch_until = EXCLUDED.launch_until,
             note = EXCLUDED.note, updated_at = NOW()`,
      [storeId, plan, price, tills, paidUntil, launchFree, launchUntil, note]
    );
  });
}

/**
 * Stop keeping a store's account: the tariff and its extras go, the payments
 * stay — money that was taken is not forgotten with a mis-click. The store is
 * «облік не ведеться» again and is measured against nothing. A notice it was
 * shown stays: no longer measuring a store is not the store having paid, and
 * taking the notice back is the operator's own button.
 */
export async function stopAccount(storeId: number): Promise<BillingWrite> {
  await assertStore(storeId);
  return written(
    storeId,
    async () => {
      await pool.query(`DELETE FROM pos_store_billing_addons WHERE store_id = $1`, [storeId]);
      await pool.query(`DELETE FROM pos_store_billing WHERE store_id = $1`, [storeId]);
    },
    { liftNotice: false }
  );
}

function moduleIdOf(value: unknown): string {
  if (typeof value !== 'string' || !MODULE_ID_RE.test(value)) throw new BillingError('Невідомий модуль');
  return value;
}

/** Put a paid module on a store's account, at the price list's price unless another was agreed. */
export async function setStoreAddon(storeId: number, moduleIdRaw: unknown, input: { price_cents?: unknown; period?: unknown }): Promise<BillingWrite> {
  const moduleId = moduleIdOf(moduleIdRaw);
  await assertStore(storeId);
  await assertAccount(storeId);
  const listed = (await pool.query(`SELECT price_cents, period FROM pos_billing_addon_prices WHERE module_id = $1`, [moduleId])).rows[0];
  if (!listed && input.price_cents === undefined) {
    throw new BillingError('Цього модуля немає в прайсі допів — вкажіть ціну або додайте його до прайсу');
  }
  if (input.period !== undefined && !(ADDON_PERIODS as readonly unknown[]).includes(input.period)) {
    throw new BillingError('Період — «month» (щомісяця) або «once» (один раз)');
  }
  const price = input.price_cents === undefined ? Number(listed.price_cents) : centsOf(input.price_cents, 'Ціна допу');
  const period = input.period === undefined ? periodOf(listed?.period) : periodOf(input.period);
  return written(storeId, async () => {
    await pool.query(
      `INSERT INTO pos_store_billing_addons (store_id, module_id, price_cents, period)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (store_id, module_id) DO UPDATE SET price_cents = EXCLUDED.price_cents, period = EXCLUDED.period`,
      [storeId, moduleId, price, period]
    );
  });
}

export interface SettleInput {
  /** 'paid' — the owner pays for it once; 'waived' — not; null — take the decision back. */
  outcome?: unknown;
  /** For 'paid': the day the money came; today by default. */
  paid_on?: unknown;
  method?: unknown;
  note?: unknown;
}

/**
 * The owner's decision on a one-time extra (Д22): taken during the free launch,
 * it waits until the paid tariff's day for the owner to say whether they pay
 * for it once. 'paid' writes the payment down too — the extra's own price, one
 * payment that moves no «paid until» — in the same transaction, so a decision
 * never stands without its money or the money without its decision; 'waived'
 * writes nothing else; null takes the decision back and leaves any payment
 * where it is (deleting a payment is its own act). Any one-time extra may be
 * settled, not only one taken during a launch: the same scheme for every
 * single payment.
 */
export async function settleStoreAddon(storeId: number, moduleIdRaw: unknown, input: SettleInput): Promise<BillingWrite> {
  const moduleId = moduleIdOf(moduleIdRaw);
  await assertStore(storeId);
  await assertAccount(storeId);
  const outcome = input.outcome === null ? null : input.outcome;
  if (outcome !== null && !(SETTLED_OUTCOMES as readonly unknown[]).includes(outcome)) {
    throw new BillingError('Рішення — «paid» (заплатить), «waived» (не платить) або null (скасувати рішення)');
  }
  const paidOn = outcome === 'paid' && input.paid_on !== undefined && input.paid_on !== null ? optionalDay(input.paid_on, 'День оплати') : null;
  if (outcome === 'paid' && input.method !== undefined && input.method !== null && !(PAYMENT_METHODS as readonly unknown[]).includes(input.method)) {
    throw new BillingError(`Спосіб оплати — один із: ${PAYMENT_METHODS.join(', ')}`);
  }
  const note = outcome === 'paid' && input.note !== undefined ? noteOf(input.note, 300) : null;

  return written(storeId, async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const found = (
        await client.query(
          `SELECT price_cents, period, settled FROM pos_store_billing_addons WHERE store_id = $1 AND module_id = $2 FOR UPDATE`,
          [storeId, moduleId]
        )
      ).rows[0];
      if (!found) throw new BillingError('Цього допу немає на рахунку магазину', 404);
      if (found.period !== 'once') throw new BillingError('Рішення пишеться лише для разового допу; щомісячний оплачується разом із тарифом');
      if (outcome !== null && found.settled) {
        throw new BillingError(
          found.settled === 'paid' ? 'Цей доп уже позначено оплаченим' : 'Для цього допу вже записано, що власник не платить',
          409
        );
      }
      if (outcome === 'paid') {
        const title = (await moduleTitles()).get(moduleId) ?? moduleId;
        await client.query(
          `INSERT INTO pos_store_payments (store_id, amount_cents, paid_on, paid_until, paid_until_before, method, note)
           VALUES ($1, $2, COALESCE($3::date, (NOW() AT TIME ZONE '${BILLING_TZ}')::date), NULL, NULL, $4, $5)`,
          [storeId, Number(found.price_cents), paidOn, input.method ?? null, note ?? `«${title}» — разово`]
        );
      }
      await client.query(
        `UPDATE pos_store_billing_addons
            SET settled = $3, settled_at = CASE WHEN $3::varchar IS NULL THEN NULL ELSE NOW() END
          WHERE store_id = $1 AND module_id = $2`,
        [storeId, moduleId, outcome]
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  });
}

export async function removeStoreAddon(storeId: number, moduleIdRaw: unknown): Promise<BillingWrite> {
  const moduleId = moduleIdOf(moduleIdRaw);
  await assertStore(storeId);
  return written(storeId, async () => {
    await pool.query(`DELETE FROM pos_store_billing_addons WHERE store_id = $1 AND module_id = $2`, [storeId, moduleId]);
  });
}

export interface PaymentInput {
  amount_cents?: unknown;
  paid_on?: unknown;
  paid_until?: unknown;
  method?: unknown;
  note?: unknown;
}

/**
 * Write a payment down. With `paid_until` it also moves the account's last
 * paid day — in the same transaction, under the account's lock, remembering
 * the day it replaced so that deleting a mistyped payment can put it back.
 */
export async function addPayment(storeId: number, input: PaymentInput): Promise<BillingWrite & { payment_id: number }> {
  await assertStore(storeId);
  await assertAccount(storeId);
  const amount = centsOf(input.amount_cents, 'Сума платежу', 1);
  const day = await today();
  const paidOn = input.paid_on === undefined || input.paid_on === null || input.paid_on === '' ? day : optionalDay(input.paid_on, 'Дата платежу');
  if (!paidOn) throw new BillingError('Дата платежу — дата у вигляді РРРР-ММ-ДД');
  if (paidOn > day) throw new BillingError('Дата платежу не може бути в майбутньому');
  const paidUntil = input.paid_until === undefined ? null : optionalDay(input.paid_until, '«Оплачено до»');
  let method: string | null = null;
  if (input.method !== undefined && input.method !== null && input.method !== '') {
    if (!(PAYMENT_METHODS as readonly unknown[]).includes(input.method)) {
      throw new BillingError(`Спосіб оплати — один із: ${PAYMENT_METHODS.join(', ')}`);
    }
    method = input.method as string;
  }
  const note = noteOf(input.note, 300);

  let paymentId = 0;
  const result = await written(storeId, async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const account = await client.query(
        `SELECT to_char(paid_until, ${DAY}) AS paid_until FROM pos_store_billing WHERE store_id = $1 FOR UPDATE`,
        [storeId]
      );
      if (account.rows.length === 0) throw new BillingError('Спершу почніть облік цього магазину: оберіть тариф', 409);
      const inserted = await client.query(
        `INSERT INTO pos_store_payments (store_id, amount_cents, paid_on, paid_until, paid_until_before, method, note)
         VALUES ($1, $2, $3::date, $4::date, $5::date, $6, $7) RETURNING id`,
        [storeId, amount, paidOn, paidUntil, paidUntil ? account.rows[0].paid_until : null, method, note]
      );
      paymentId = Number(inserted.rows[0].id);
      if (paidUntil) {
        await client.query(`UPDATE pos_store_billing SET paid_until = $2::date, updated_at = NOW() WHERE store_id = $1`, [storeId, paidUntil]);
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  });
  return { ...result, payment_id: paymentId };
}

/**
 * Delete a payment written by mistake. The account's «paid until» goes back to
 * what it was before that payment only while it still shows the day the
 * payment gave it — a day set since (a later payment, the operator's own edit)
 * is left, and the answer says which it was.
 */
export async function deletePayment(
  storeId: number,
  paymentId: number
): Promise<BillingWrite & { paid_until_change: 'restored' | 'kept' | 'none' }> {
  await assertStore(storeId);
  let change: 'restored' | 'kept' | 'none' = 'none';
  const result = await written(storeId, async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const account = await client.query(
        `SELECT to_char(paid_until, ${DAY}) AS paid_until FROM pos_store_billing WHERE store_id = $1 FOR UPDATE`,
        [storeId]
      );
      const deleted = await client.query(
        `DELETE FROM pos_store_payments WHERE id = $1 AND store_id = $2
         RETURNING to_char(paid_until, ${DAY}) AS paid_until, to_char(paid_until_before, ${DAY}) AS paid_until_before`,
        [paymentId, storeId]
      );
      if (deleted.rows.length === 0) throw new BillingError('Такого платежу в цього магазину немає', 404);
      const gave = deleted.rows[0].paid_until as string | null;
      if (gave) {
        // The payment leaves the chain of days: the next one that moved the
        // day from where this one put it now remembers the day before this
        // one — so deleting that one later puts back a day that still stands,
        // never one a deleted payment gave.
        await client.query(
          `UPDATE pos_store_payments SET paid_until_before = $3::date
            WHERE id = (SELECT id FROM pos_store_payments
                         WHERE store_id = $1 AND id > $2 AND paid_until IS NOT NULL
                         ORDER BY id LIMIT 1)
              AND paid_until_before IS NOT DISTINCT FROM $4::date`,
          [storeId, paymentId, deleted.rows[0].paid_until_before, gave]
        );
        if (account.rows.length > 0 && account.rows[0].paid_until === gave) {
          await client.query(`UPDATE pos_store_billing SET paid_until = $2::date, updated_at = NOW() WHERE store_id = $1`, [
            storeId,
            deleted.rows[0].paid_until_before,
          ]);
          change = 'restored';
        } else {
          change = 'kept';
        }
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  });
  return { ...result, paid_until_change: change };
}

// ── The price list of extras ───────────────────────────────────────────────

/**
 * Make a module a paid extra, or change what it costs. Accounts that already
 * hold it keep their agreed price; an absent `period` keeps the stored one.
 */
export async function setAddonPrice(moduleIdRaw: unknown, input: { price_cents?: unknown; period?: unknown }): Promise<AddonPrice[]> {
  const moduleId = moduleIdOf(moduleIdRaw);
  const known = await pool.query(`SELECT 1 FROM pos_module_catalog WHERE id = $1`, [moduleId]);
  if (known.rows.length === 0) throw new BillingError('Такого модуля в каталозі немає', 404);
  const price = centsOf(input.price_cents, 'Ціна допу');
  if (input.period !== undefined && !(ADDON_PERIODS as readonly unknown[]).includes(input.period)) {
    throw new BillingError('Період — «month» (щомісяця) або «once» (один раз)');
  }
  // An absent period is the stored one — a new price for «Борги» must not make
  // a single payment monthly — or `month` for a module priced the first time.
  const period = input.period === undefined ? null : periodOf(input.period);
  await pool.query(
    `INSERT INTO pos_billing_addon_prices (module_id, price_cents, period)
     VALUES ($1, $2, COALESCE($3::varchar, 'month'))
     ON CONFLICT (module_id) DO UPDATE
       SET price_cents = EXCLUDED.price_cents,
           period = COALESCE($3::varchar, pos_billing_addon_prices.period),
           updated_at = NOW()`,
    [moduleId, price, period]
  );
  return listAddonPrices();
}

/** The module is no longer a paid extra: nobody is «over» for having it. Accounts that hold it keep it. */
export async function deleteAddonPrice(moduleIdRaw: unknown): Promise<AddonPrice[]> {
  const moduleId = moduleIdOf(moduleIdRaw);
  await pool.query(`DELETE FROM pos_billing_addon_prices WHERE module_id = $1`, [moduleId]);
  return listAddonPrices();
}
