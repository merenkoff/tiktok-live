// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The operator's ledger in words (TechDocs/POS_SUPER_ADMIN_V2.md, СА8): what
// «Білінг», a store's own tab and «Огляд» say about a tariff, a payment and a
// store that uses more than it pays for. One place, because all three must
// call the same state the same thing. Pure: the server judges where a store
// stands (`state`, `issues`) and words the issues; this formats money and
// days, sorts the list into views and proposes the day a payment pays until.

import type {
  SuperAddonPeriod,
  SuperBillingRow,
  SuperBillingState,
  SuperBillingSummary,
  SuperNoticeAudience,
} from '../superApi';
import type { PillTone } from '../ui/Pill';

const NBSP = String.fromCharCode(160);

/** 20000 → «200 ₴», 12350 → «123,50 ₴», 1250000 → «12 500 ₴». */
export function uah(cents: number): string {
  const sign = cents < 0 ? '−' : '';
  const abs = Math.abs(Math.round(cents));
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  const rest = abs % 100;
  return `${sign}${whole}${rest ? `,${String(rest).padStart(2, '0')}` : ''}${NBSP}₴`;
}

/** What the operator typed as hryvnias → kopecks; null when it is not a sum. */
export function parseUah(text: string): number | null {
  const clean = text.replace(/[\s₴]/g, '').replace(',', '.');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}

/** Kopecks as the text of an input: «200», «123,50». */
export function uahInput(cents: number): string {
  const rest = cents % 100;
  return rest ? `${Math.floor(cents / 100)},${String(rest).padStart(2, '0')}` : String(cents / 100);
}

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `2026-11-30` → «30.11.2026». */
export function uaDay(day: string): string {
  const m = DAY_RE.exec(day);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : day;
}

const iso = (date: Date): string => date.toISOString().slice(0, 10);

/**
 * A calendar day `months` later, never spilling into the month after:
 * 31 January + 1 month is the last day of February.
 */
export function addMonths(day: string, months: number): string {
  const m = DAY_RE.exec(day);
  if (!m) return day;
  const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  const target = new Date(Date.UTC(y, mo + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return iso(target);
}

/** The calendar day `by` days from `day`. */
function shiftDay(day: string, by: number): string {
  const m = DAY_RE.exec(day)!;
  return iso(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + by)));
}

/**
 * The day a payment for `months` months pays until — a proposal the operator
 * may retype. The paid time starts on its first day and ends the day before
 * the same date `months` later. An account that has a paid day goes on from
 * the day AFTER it, late or not, so a client who pays a week late does not get
 * that week free; an account with none starts today. Counting from the first
 * day, not from the last paid one, is what keeps a month whole: paid until
 * 30 November, a month runs to 31 December, and a day clamped to the 28th of
 * February never sticks to the months after it.
 */
export function nextPaidUntil(paidUntil: string | null, today: string, months: number): string {
  if (!DAY_RE.test(paidUntil ?? today)) return paidUntil ?? today;
  const first = paidUntil ? shiftDay(paidUntil, 1) : today;
  return shiftDay(addMonths(first, months), -1);
}

const plural = (n: number, one: string, few: string, many: string): string => {
  const d = n % 10;
  const t = n % 100;
  if (d === 1 && t !== 11) return one;
  return d >= 2 && d <= 4 && (t < 12 || t > 14) ? few : many;
};

export const daysWord = (n: number): string => `${n} ${plural(n, 'день', 'дні', 'днів')}`;

export const STATE_WORD: Record<SuperBillingState, string> = {
  untracked: 'облік не ведеться',
  launch: 'безкоштовний запуск',
  free: 'безкоштовно',
  undated: 'дату не вказано',
  paid: 'оплачено',
  due_soon: 'спливає',
  overdue: 'прострочено',
};

export const STATE_TONE: Record<SuperBillingState, PillTone> = {
  untracked: 'neutral',
  launch: 'info',
  free: 'neutral',
  undated: 'info',
  paid: 'ok',
  due_soon: 'warn',
  overdue: 'danger',
};

/**
 * The day the account runs to, in words: «до 31.12.2026 · ще 30 днів», «до
 * 30.11.2026», «сьогодні останній день», «—». During the free launch it is the
 * launch's last day, and «без дати кінця» while that is not known.
 */
export function paidUntilText(row: Pick<SuperBillingRow, 'account' | 'days_left' | 'state'>): string {
  const launch = row.state === 'launch';
  const day = launch ? row.account?.launch_until : row.account?.paid_until;
  if (!day) return launch ? 'без дати кінця' : '—';
  if (row.days_left === null) return `до ${uaDay(day)}`;
  if (row.days_left === 0) return `до ${uaDay(day)} · сьогодні останній день`;
  return `до ${uaDay(day)} · ще ${daysWord(row.days_left)}`;
}

/** The free launch ends within a week: worth a word with the client about money (Д21). */
export const launchEndsSoon = (row: Pick<SuperBillingRow, 'state' | 'days_left'>): boolean =>
  row.state === 'launch' && row.days_left !== null && row.days_left <= 7;

/** A month of the account once it is paid for; an older server says only what is charged now. */
export const recurringOf = (row: Pick<SuperBillingRow, 'monthly_cents' | 'recurring_cents'>): number =>
  row.recurring_cents ?? row.monthly_cents;

/**
 * The last day the account is paid through: «paid until», or the free launch's
 * last day when that is later — a store is late from the day after its launch,
 * and its first paid month starts then (Д21).
 */
export function paidThroughOf(account: SuperBillingRow['account']): string | null {
  if (!account) return null;
  const launchUntil = account.launch_free ? (account.launch_until ?? null) : null;
  const paid = account.paid_until ?? null;
  if (!launchUntil) return paid;
  return !paid || launchUntil > paid ? launchUntil : paid;
}

export const PERIOD_WORD: Record<SuperAddonPeriod, string> = { month: 'на місяць', once: 'один раз' };

/** «150 ₴ на місяць», «400 ₴ один раз», «безкоштовно» for an extra priced at nothing for this store. */
export const addonPriceText = (addon: { price_cents: number; period: SuperAddonPeriod }): string =>
  addon.price_cents === 0 ? 'безкоштовно' : `${uah(addon.price_cents)} ${PERIOD_WORD[addon.period]}`;

/** «+4 пристрої до тарифу» for an extra that widens the tariff («Роздача»), else nothing. */
export function extraDevicesText(addon: { extra_devices?: number }): string | null {
  const n = addon.extra_devices ?? 0;
  return n > 0 ? `+${n} ${plural(n, 'пристрій', 'пристрої', 'пристроїв')} до тарифу` : null;
}

/** The devices an account covers: what the server says, or the tariff's own on an older server. */
export function devicesIncluded(row: Pick<SuperBillingRow, 'account' | 'devices_included'>): number {
  return row.devices_included ?? row.account?.tills_included ?? 0;
}

export const AUDIENCE_WORD: Record<SuperNoticeAudience, string> = {
  owner: 'бачить лише власник',
  staff: 'бачать усі співробітники',
};

export const PAYMENT_METHODS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'transfer', label: 'Переказ на рахунок' },
  { value: 'card', label: 'Картка' },
  { value: 'cash', label: 'Готівка' },
  { value: 'other', label: 'Інше' },
];

export const methodWord = (method: string | null): string =>
  PAYMENT_METHODS.find((m) => m.value === method)?.label.toLowerCase() ?? '';

// ── The list's views ───────────────────────────────────────────────────────

export const BILLING_VIEWS = [
  { value: 'clients', label: 'Клієнти' },
  { value: 'attention', label: 'Понад оплачене' },
  { value: 'overdue', label: 'Прострочено' },
  { value: 'due_soon', label: 'Спливає' },
  { value: 'launch', label: 'Запуск' },
  { value: 'notices', label: 'З натяком' },
  { value: 'untracked', label: 'Без обліку' },
  { value: 'all', label: 'Усі магазини' },
] as const;

export type BillingView = (typeof BILLING_VIEWS)[number]['value'];

export function isBillingView(value: unknown): value is BillingView {
  return typeof value === 'string' && BILLING_VIEWS.some((v) => v.value === value);
}

/**
 * Which stores a view shows. «Клієнти» — the stores that work or are being
 * connected, plus any other with an account or a notice (a demo the operator
 * bills, a store on pause that is still told something) — so nothing the
 * ledger holds is ever hidden by a status.
 */
export function inView(row: SuperBillingRow, view: BillingView): boolean {
  switch (view) {
    case 'all':
      return true;
    case 'clients':
      return row.measured || row.account !== null || row.notice !== null;
    case 'attention':
      return row.issues.length > 0;
    case 'overdue':
      return row.state === 'overdue';
    case 'due_soon':
      // A free launch about to end is a talk about money too (Д21).
      return row.state === 'due_soon' || launchEndsSoon(row);
    case 'launch':
      return row.state === 'launch';
    case 'notices':
      return row.notice !== null;
    case 'untracked':
      return row.measured && row.account === null;
  }
}

export function viewCounts(rows: readonly SuperBillingRow[]): Record<BillingView, number> {
  const counts = {} as Record<BillingView, number>;
  for (const v of BILLING_VIEWS) counts[v.value] = rows.filter((r) => inView(r, v.value)).length;
  return counts;
}

const RANK: Record<SuperBillingState, number> = { overdue: 0, due_soon: 1, undated: 2, launch: 3, paid: 4, free: 5, untracked: 6 };

/** The view's rows: what needs the operator first, then by name; `query` — a name, a code or `#id`. */
export function billingLines(rows: readonly SuperBillingRow[], view: BillingView, query: string): SuperBillingRow[] {
  const q = query.trim().toLowerCase();
  const hit = (r: SuperBillingRow) =>
    !q || r.name.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q) || `#${r.store_id}` === q;
  return rows
    .filter((r) => inView(r, view) && hit(r))
    .sort(
      (a, b) =>
        Number(b.issues.length > 0) - Number(a.issues.length > 0) ||
        RANK[a.state] - RANK[b.state] ||
        a.name.localeCompare(b.name, 'uk')
    );
}

/** A notice that hangs on a store which is over nothing: worth taking back. */
export const noticeIsStale = (row: Pick<SuperBillingRow, 'notice' | 'issues'>): boolean =>
  row.notice !== null && row.issues.length === 0;

/** «Огляд» in one line: «MRR 1 400 ₴ · прострочено 2 · спливає за тиждень 1 · понад тариф 1». */
export function summaryLine(summary: SuperBillingSummary): string {
  const parts = [`${uah(summary.mrr_cents)} на місяць`];
  if (summary.overdue > 0) parts.push(`прострочено: ${summary.overdue}`);
  if (summary.due_soon > 0) parts.push(`спливає за тиждень: ${summary.due_soon}`);
  if (summary.launch) {
    const after = summary.launch_recurring_cents ? ` (після — ще ${uah(summary.launch_recurring_cents)} на місяць)` : '';
    parts.push(`на запуску: ${summary.launch}${after}`);
  }
  if (summary.launch_ending) parts.push(`запуск закінчується за тиждень: ${summary.launch_ending}`);
  if (summary.launch_once) parts.push(`разові допи на рішення: ${summary.launch_once}`);
  if (summary.over > 0) parts.push(`понад тариф: ${summary.over}`);
  if (summary.notices > 0) parts.push(`з натяком: ${summary.notices}`);
  return parts.join(' · ');
}

/** What taking a notice back by itself is said as, after a write. */
export const NOTICE_LIFTED = 'Перевищень більше немає — натяк магазину знято.';

// ── The tariff form's draft ────────────────────────────────────────────────

/** The «Тариф» form as typed: text, so a price can be typed digit by digit. */
export interface AccountDraft {
  plan: string;
  price: string;
  tills: string;
  paidUntil: string;
  /** The free launch (Д21): 'yes' or ''. Text like the rest, so the draft's rules stay one rule. */
  launchFree: string;
  /** Its last free day, `YYYY-MM-DD`; '' — not known yet. */
  launchUntil: string;
  note: string;
}

export const ACCOUNT_FIELD_WORD: Record<keyof AccountDraft, string> = {
  plan: 'Тариф',
  price: 'Ціна',
  tills: 'Пристроїв у тарифі',
  paidUntil: 'Оплачено до',
  launchFree: 'Безкоштовний запуск',
  launchUntil: 'Безкоштовно до',
  note: 'Нотатка',
};

const ACCOUNT_FIELDS = Object.keys(ACCOUNT_FIELD_WORD) as Array<keyof AccountDraft>;

/**
 * The form as the stored account fills it. A store with no account starts in
 * a free launch with no end date, on the tariff it goes on to — `plan` and its
 * price, chosen by the caller from the store's own ПРРО (Д21).
 */
export function accountDraftOf(
  account: SuperBillingRow['account'],
  start: { plan: string; price_cents: number; tills: number } = { plan: 'external-prro', price_cents: 20_000, tills: 4 }
): AccountDraft {
  return {
    plan: account?.plan ?? start.plan,
    price: uahInput(account?.price_cents ?? start.price_cents),
    tills: String(account?.tills_included ?? start.tills),
    paidUntil: account?.paid_until ?? '',
    launchFree: (account ? account.launch_free === true : true) ? 'yes' : '',
    launchUntil: account?.launch_until ?? '',
    note: account?.note ?? '',
  };
}

/** The same value, however it is typed: «200» and «200,00» are one price, « 4 » and «4» one number. */
function sameValue(field: keyof AccountDraft, a: string, b: string): boolean {
  if (field === 'price') {
    const [x, y] = [parseUah(a), parseUah(b)];
    return x !== null && y !== null ? x === y : a.trim() === b.trim();
  }
  return a.trim() === b.trim();
}

/**
 * The stored account changed under the form — a payment moved «оплачено до»,
 * another tab saved. A field the operator has not touched follows the stored
 * one; a field they typed keeps their typing, because throwing it away
 * without a word is the one thing the form must not do. `conflicts` — typed
 * fields whose stored value changed to something else meanwhile: saving
 * writes the typed value over it, and the form says so.
 */
export function rebaseAccountDraft(
  draft: AccountDraft,
  base: AccountDraft,
  stored: AccountDraft
): { draft: AccountDraft; conflicts: Array<keyof AccountDraft> } {
  const next = { ...draft };
  const conflicts: Array<keyof AccountDraft> = [];
  for (const field of ACCOUNT_FIELDS) {
    if (sameValue(field, draft[field], base[field])) {
      next[field] = stored[field];
    } else if (!sameValue(field, stored[field], base[field]) && !sameValue(field, stored[field], draft[field])) {
      conflicts.push(field);
    }
  }
  return { draft: next, conflicts };
}
