// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/super-card.service.ts — «Огляд» and a store's 360 card for the super
// admin (TechDocs/POS_SUPER_ADMIN_V2.md, phase СА2).
//
// Everything here is READ and is counts and names, never a receipt, a guest's
// phone or a credential: the operator learns that a store has three ПРРО
// documents waiting, not what was sold in them. The health word and its reason
// come from `super-health.ts`; this file only gathers what that function and
// the two screens need.

import { pool } from '../db.js';
import { logger } from '../logger.js';
import { attentionDocSql } from './fiscal/ledger.js';
import { listStores, getStore, type SuperStoreRow } from './super.service.js';
import { leadOfStore } from '../crm/leads.service.js';
import { verticalOrDefault } from './verticals/index.js';
import { getDeviceAttention, getStoreDevices, type SuperDevice } from './super-devices.service.js';
import { getBillingAttention, type BillingSummary } from './super-billing.service.js';

/** One line of the overview's «потребують уваги». */
export interface AttentionItem {
  store_id: number;
  name: string;
  slug: string;
  /**
   * `health` — the store's own band; `fiscal` — ПРРО work stuck; `pin` — the
   * till's PIN login is locked; `devices` — tills that miss a module;
   * `billing` — the store is over its account (СА8); `tiktok` — its TikTok
   * account is named by a store of ANOTHER owner too (track ДС).
   */
  kind: 'health' | 'fiscal' | 'pin' | 'devices' | 'billing' | 'tiktok';
  tone: 'warn' | 'danger';
  text: string;
}

export interface SuperOverview {
  counts: {
    stores: number;
    by_status: Record<string, number>;
    /** Stores that are not demos, on pause or gone — the ones measured. */
    measured: number;
    sold_today: number;
    receipts_today: number;
    attention: number;
  };
  attention: AttentionItem[];
  /** Clients being connected, the longest-waiting first. */
  onboarding: Array<{ store_id: number; name: string; slug: string; days: number; reason: string }>;
  /** Other queues of the super admin with something waiting in them. */
  inbox: { leads_new: number; printer_reports: number };
  /** The ledger's sums (СА8); null — it could not be read, or the server keeps none. */
  billing: BillingSummary | null;
}

const plural = (n: number, one: string, few: string, many: string) => {
  const d = n % 10;
  const h = n % 100;
  if (d === 1 && h !== 11) return one;
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return few;
  return many;
};

/** «3 документи ПРРО не зареєстровано · 1 офлайн-сесія чекає власника». */
export function fiscalAttentionText(a: SuperStoreRow['fiscal_attention']): string | null {
  const parts: string[] = [];
  if (a.docs > 0) parts.push(`${a.docs} ${plural(a.docs, 'документ', 'документи', 'документів')} ПРРО не зареєстровано`);
  if (a.sessions > 0) parts.push(`${a.sessions} ${plural(a.sessions, 'офлайн-сесія чекає', 'офлайн-сесії чекають', 'офлайн-сесій чекають')} власника`);
  if (a.shifts > 0) parts.push(`зміна ПРРО з помилкою`);
  return parts.length ? parts.join(' · ') : null;
}

const TONE_RANK = { danger: 0, warn: 1 } as const;

/**
 * What needs the operator today, built from the stores as the list reads them.
 * Pure over the rows (`pinLocked` — the ids whose PIN login is locked now), so
 * the order and the wording are pinned by a test without a database.
 */
/**
 * A store whose TikTok account another owner's store names too — not one of
 * its own group. Both broadcast as one LIVE user and, since track ДС, ship on
 * one Nova Poshta key, so one of them may be using an account that is not
 * theirs. Stores of one group sharing an account are one owner, and say
 * nothing here (their page still shows it).
 */
export function tiktokClash(
  store: Pick<SuperStoreRow, 'live_tiktok_username'> & { tiktok_shared_with?: SuperStoreRow['tiktok_shared_with'] }
): string | null {
  const others = (store.tiktok_shared_with ?? []).filter((o) => !o.same_group);
  if (others.length === 0 || !store.live_tiktok_username) return null;
  const names = others.map((o) => `«${o.name}»`).join(', ');
  const account = store.live_tiktok_username.trim().replace(/^@/, '');
  return `TikTok @${account} також указано в ${names}: один ефір і один ключ Нової Пошти на магазини різних власників — перевірте, чий це акаунт`;
}

export function buildOverview(
  stores: readonly SuperStoreRow[],
  extra: {
    pinLocked?: ReadonlySet<number>;
    leadsNew?: number;
    printerReports?: number;
    /** Per store: tills it works on that do not load a module it runs (СА6). */
    devices?: ReadonlyMap<number, string>;
    /** The ledger: its sums, and per store what it is over (СА8). */
    billing?: { summary: BillingSummary; lines: ReadonlyMap<number, string> } | null;
  } = {}
): SuperOverview {
  const by_status: Record<string, number> = {};
  const attention: AttentionItem[] = [];
  let soldToday = 0;
  let receiptsToday = 0;
  let measured = 0;

  for (const s of stores) {
    by_status[s.status] = (by_status[s.status] ?? 0) + 1;
    const counted = s.status === 'live' || s.status === 'onboarding';
    if (!counted) continue;
    measured += 1;
    receiptsToday += s.activity.receipts_today;
    if (s.activity.receipts_today > 0) soldToday += 1;

    // A client being connected is in its own list below, not among the alarms.
    if (s.health.attention && s.health.band !== 'setup') {
      attention.push({
        store_id: s.id,
        name: s.name,
        slug: s.slug,
        kind: 'health',
        tone: s.health.tone === 'danger' ? 'danger' : 'warn',
        text: s.health.reason,
      });
    }
    const fiscal = fiscalAttentionText(s.fiscal_attention);
    if (fiscal) attention.push({ store_id: s.id, name: s.name, slug: s.slug, kind: 'fiscal', tone: 'danger', text: fiscal });
    if (extra.pinLocked?.has(s.id)) {
      attention.push({ store_id: s.id, name: s.name, slug: s.slug, kind: 'pin', tone: 'warn', text: 'вхід за PIN заблоковано після невдалих спроб' });
    }
    const tills = extra.devices?.get(s.id);
    if (tills) attention.push({ store_id: s.id, name: s.name, slug: s.slug, kind: 'devices', tone: 'warn', text: tills });
    const owed = extra.billing?.lines.get(s.id);
    if (owed) attention.push({ store_id: s.id, name: s.name, slug: s.slug, kind: 'billing', tone: 'warn', text: owed });
    const tiktok = tiktokClash(s);
    if (tiktok) attention.push({ store_id: s.id, name: s.name, slug: s.slug, kind: 'tiktok', tone: 'danger', text: tiktok });
  }

  attention.sort((a, b) => TONE_RANK[a.tone] - TONE_RANK[b.tone] || a.name.localeCompare(b.name, 'uk'));

  const onboarding = stores
    .filter((s) => s.status === 'onboarding' || (s.status === 'live' && s.health.band === 'setup'))
    .map((s) => ({
      store_id: s.id,
      name: s.name,
      slug: s.slug,
      days: Math.max(0, Math.floor((Date.now() - new Date(s.created_at).getTime()) / 86_400_000)),
      reason: s.health.reason,
    }))
    .sort((a, b) => b.days - a.days);

  return {
    counts: { stores: stores.length, by_status, measured, sold_today: soldToday, receipts_today: receiptsToday, attention: attention.length },
    attention,
    onboarding,
    inbox: { leads_new: extra.leadsNew ?? 0, printer_reports: extra.printerReports ?? 0 },
    billing: extra.billing?.summary ?? null,
  };
}

export async function getOverview(): Promise<SuperOverview> {
  const [stores, locked, leads, printers, devices, billing] = await Promise.all([
    listStores(),
    pool.query(`SELECT id FROM pos_stores WHERE pin_locked_until IS NOT NULL AND pin_locked_until > NOW()`),
    pool.query(`SELECT count(*)::int AS n FROM crm_leads WHERE status = 'new'`),
    // A report nobody has approved or thrown away: its driver has no approved profile.
    pool.query(
      `SELECT count(*)::int AS n FROM pos_printer_profile_reports r
        WHERE NOT EXISTS (SELECT 1 FROM pos_printer_profiles p WHERE p.driver = r.driver)`
    ),
    getDeviceAttention(),
    getBillingAttention(),
  ]);
  return buildOverview(stores, {
    pinLocked: new Set(locked.rows.map((r) => Number(r.id))),
    leadsNew: Number(leads.rows[0]?.n ?? 0),
    printerReports: Number(printers.rows[0]?.n ?? 0),
    devices,
    billing,
  });
}

/** One step of connecting a client: done or not, and what it shows for. */
export interface OnboardingStep {
  id: 'catalog' | 'staff' | 'printer' | 'fiscal' | 'first_sale' | 'steady';
  label: string;
  done: boolean;
  /** «42 товари», «перший продаж 3 листопада» — what the tick stands on. */
  detail: string | null;
  /** Not every shop needs it: a printer or a ПРРО is no failure when absent. */
  optional?: boolean;
}

export interface SuperStoreCard {
  store: SuperStoreRow;
  /** The site lead this store came from (migration 124): who and from where — never the phone. Null — none linked. */
  lead: { id: number; name: string | null; source: string } | null;
  timezone: string;
  /** The place's own public contacts, where the owner filled them in. */
  contacts: { phone: string | null; email: string | null; address: string | null };
  staff: Array<{
    id: number;
    name: string;
    role: string;
    /** The owner's login (often an e-mail) — never a seller's. */
    login: string | null;
    is_active: boolean;
    last_login_at: string | null;
    /**
     * The row is tied to its store group's person (СК1): its password is the
     * group's, so a new one opens every store of the group.
     */
    store_group_password: boolean;
  }>;
  /** The last 14 days on the store's calendar, oldest first, every day present. */
  days: Array<{ day: string; receipts: number; turnover_cents: number }>;
  fiscal: {
    enabled: boolean;
    provider: string | null;
    offline_mode: boolean;
    registers: number;
    /** The open shift of register 1, when there is one. */
    shift: { status: string; opened_at: string | null } | null;
    /** The newest documents that will not resolve themselves — what went wrong, not what was sold. */
    stuck: Array<{ doc_type: string; receipt_number: string | null; error: string | null; created_at: string; register_no: number }>;
  };
  /** Only for a place that cooks: the QR menu and what guests say. */
  guests: {
    menu_enabled: boolean;
    opens_7d: number;
    feedback_30d: number;
    /** Mean score of those 30 days to one decimal; null without feedback. */
    score_30d: number | null;
    low_unhandled: number;
  } | null;
  printers: Array<{ driver: string; prints: number; last_reported_at: string }>;
  /** The store's tills and tablets, the one seen last first (СА6); null — the registry could not be read. */
  devices: SuperDevice[] | null;
  pin_locked_until: string | null;
  onboarding: OnboardingStep[];
}

const iso = (value: unknown): string | null =>
  value == null ? null : value instanceof Date ? value.toISOString() : String(value);

const dayText = (value: string | null): string | null =>
  value ? new Date(value).toLocaleDateString('uk-UA', { day: 'numeric', month: 'long', timeZone: 'Europe/Kyiv' }) : null;

/** The checklist, pure over what the card already read. */
export function onboardingSteps(card: {
  store: SuperStoreRow;
  sellers: number;
  printers: number;
  activeDays14: number;
}): OnboardingStep[] {
  const { store } = card;
  const a = store.activity;
  return [
    {
      id: 'catalog',
      label: 'Каталог заповнено',
      done: a.products > 0,
      detail: a.products > 0 ? `${a.products} ${plural(a.products, 'товар', 'товари', 'товарів')}` : null,
    },
    {
      id: 'staff',
      label: 'Додано продавця',
      done: card.sellers > 0,
      detail: card.sellers > 0 ? `${card.sellers} крім власника` : 'поки лише власник',
      optional: true,
    },
    {
      id: 'printer',
      label: 'Каса друкує',
      done: card.printers > 0,
      detail: card.printers > 0 ? 'принтер надрукував перші документи' : 'комп’ютерна каса ще не звітувала про принтер',
      optional: true,
    },
    {
      id: 'fiscal',
      label: 'ПРРО підключено',
      done: store.fiscal.enabled,
      detail: store.fiscal.enabled ? store.fiscal.provider : store.fiscal.provider ? `${store.fiscal.provider} — вимкнено` : null,
      optional: true,
    },
    {
      id: 'first_sale',
      label: 'Перший продаж',
      done: a.first_sale_at !== null,
      detail: dayText(a.first_sale_at),
    },
    {
      id: 'steady',
      label: 'Продає регулярно',
      done: card.activeDays14 >= 7,
      detail: `${card.activeDays14} з останніх 14 днів із продажами`,
    },
  ];
}

export async function getStoreCard(storeId: number): Promise<SuperStoreCard | null> {
  const store = await getStore(storeId);
  if (!store) return null;

  const [base, staff, days, fiscal, registers, shift, stuck, printers] = await Promise.all([
    pool.query(
      `SELECT timezone, public_phone, public_email, public_address, public_menu_enabled, pin_locked_until
         FROM pos_stores WHERE id = $1`,
      [storeId]
    ),
    pool.query(
      `SELECT st.id, st.display_name, st.role, st.login, st.is_active, st.person_id,
              (SELECT max(se.created_at) FROM pos_sessions se
                WHERE se.staff_id = st.id AND se.support_session_id IS NULL) AS last_login_at
         FROM pos_staff st
        WHERE st.store_id = $1 AND st.service IS NULL
        ORDER BY (st.role = 'owner') DESC, st.is_active DESC, st.id`,
      [storeId]
    ),
    // Every one of the last 14 store-calendar days, a day without sales included.
    pool.query(
      `WITH span AS (
         SELECT generate_series(
                  (NOW() AT TIME ZONE s.timezone)::date - 13,
                  (NOW() AT TIME ZONE s.timezone)::date,
                  INTERVAL '1 day')::date AS day,
                s.timezone
           FROM pos_stores s WHERE s.id = $1
       )
       SELECT to_char(span.day, 'YYYY-MM-DD') AS day,
              count(sa.id)::int AS receipts,
              COALESCE(sum(sa.total_cents - sa.refunded_cents), 0)::bigint AS turnover_cents
         FROM span
         LEFT JOIN pos_sales sa
           ON sa.store_id = $1
          AND sa.status <> 'voided'
          AND sa.created_at >= NOW() - INTERVAL '16 days'
          AND (sa.created_at AT TIME ZONE span.timezone)::date = span.day
        GROUP BY span.day
        ORDER BY span.day`,
      [storeId]
    ),
    pool.query(`SELECT enabled, provider, offline_mode FROM pos_fiscal_settings WHERE store_id = $1`, [storeId]),
    pool.query(`SELECT count(*)::int AS n FROM pos_fiscal_registers WHERE store_id = $1 AND enabled`, [storeId]),
    pool.query(
      `SELECT status, opened_at FROM pos_fiscal_shifts
        WHERE store_id = $1 AND status IN ('opening', 'open', 'closing', 'error')
        ORDER BY id DESC LIMIT 1`,
      [storeId]
    ),
    pool.query(
      `SELECT r.doc_type, r.error_code, r.error_message, r.created_at, r.register_no,
              COALESCE(s.receipt_number, rf.refund_number) AS receipt_number
         FROM pos_fiscal_receipts r
         LEFT JOIN pos_sales s ON s.id = r.sale_id
         LEFT JOIN pos_refunds rf ON rf.id = r.refund_id
        WHERE r.store_id = $1
          AND ${attentionDocSql('r')}
        ORDER BY r.created_at DESC
        LIMIT 5`,
      [storeId]
    ),
    pool.query(
      `SELECT driver, prints, last_reported_at FROM pos_printer_profile_reports
        WHERE store_id = $1 ORDER BY last_reported_at DESC`,
      [storeId]
    ),
  ]);

  const row = base.rows[0] ?? {};
  const cooks = verticalOrDefault(store.vertical).kitchen === true;
  let guests: SuperStoreCard['guests'] = null;
  if (cooks) {
    const g = await pool.query(
      `SELECT (SELECT count(*)::int FROM pos_menu_opens o
                WHERE o.store_id = $1 AND o.opened_at >= NOW() - INTERVAL '7 days') AS opens_7d,
              (SELECT count(*)::int FROM pos_guest_feedback f
                WHERE f.store_id = $1 AND f.created_at >= NOW() - INTERVAL '30 days') AS feedback_30d,
              (SELECT round(avg(f.score)::numeric, 1) FROM pos_guest_feedback f
                WHERE f.store_id = $1 AND f.created_at >= NOW() - INTERVAL '30 days') AS score_30d,
              (SELECT count(*)::int FROM pos_guest_feedback f
                WHERE f.store_id = $1 AND f.score <= 3 AND f.handled_at IS NULL
                  AND f.created_at >= NOW() - INTERVAL '30 days') AS low_unhandled`,
      [storeId]
    );
    const r = g.rows[0] ?? {};
    guests = {
      menu_enabled: row.public_menu_enabled === true,
      opens_7d: Number(r.opens_7d ?? 0),
      feedback_30d: Number(r.feedback_30d ?? 0),
      score_30d: r.score_30d == null ? null : Number(r.score_30d),
      low_unhandled: Number(r.low_unhandled ?? 0),
    };
  }

  const staffRows = staff.rows.map((r) => ({
    id: Number(r.id),
    name: String(r.display_name),
    role: String(r.role),
    // A seller's login is theirs; the owner's is how support reaches the client.
    login: r.role === 'owner' ? ((r.login as string | null) ?? null) : null,
    is_active: r.is_active === true,
    last_login_at: iso(r.last_login_at),
    store_group_password: r.person_id != null,
  }));
  const dayRows = days.rows.map((r) => ({
    day: String(r.day),
    receipts: Number(r.receipts),
    turnover_cents: Number(r.turnover_cents),
  }));
  const fs = fiscal.rows[0];

  return {
    store,
    lead: await leadOfStore(storeId),
    // The card is the operator's first screen on a call: a registry that cannot
    // be read leaves this block out, never the card.
    devices: await getStoreDevices(storeId).catch((error) => {
      logger.warn('Super store card: the tills registry could not be read', { storeId, error: String(error) });
      return null;
    }),
    timezone: String(row.timezone ?? 'Europe/Kyiv'),
    contacts: {
      phone: (row.public_phone as string | null) ?? null,
      email: (row.public_email as string | null) ?? null,
      address: (row.public_address as string | null) ?? null,
    },
    staff: staffRows,
    days: dayRows,
    fiscal: {
      enabled: fs?.enabled === true,
      provider: (fs?.provider as string | null) ?? null,
      offline_mode: fs?.offline_mode === true,
      // Register 1 lives in the settings row; the table holds registers 2 and up.
      registers: (fs ? 1 : 0) + Number(registers.rows[0]?.n ?? 0),
      shift: shift.rows[0] ? { status: String(shift.rows[0].status), opened_at: iso(shift.rows[0].opened_at) } : null,
      stuck: stuck.rows.map((r) => ({
        doc_type: String(r.doc_type),
        receipt_number: (r.receipt_number as string | null) ?? null,
        error: ((r.error_message as string | null) ?? (r.error_code as string | null)) || null,
        created_at: iso(r.created_at) ?? '',
        register_no: Number(r.register_no ?? 1),
      })),
    },
    guests,
    printers: printers.rows.map((r) => ({
      driver: String(r.driver),
      prints: Number(r.prints),
      last_reported_at: iso(r.last_reported_at) ?? '',
    })),
    pin_locked_until: iso(row.pin_locked_until),
    onboarding: onboardingSteps({
      store,
      sellers: staffRows.filter((s) => s.role !== 'owner' && s.is_active).length,
      printers: printers.rows.length,
      activeDays14: dayRows.filter((d) => d.receipts > 0).length,
    }),
  };
}
