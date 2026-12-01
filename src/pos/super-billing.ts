// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/super-billing.ts — where a store stands with its tariff, in a word
// and in sentences (TechDocs/POS_SUPER_ADMIN_V2.md, phase СА8).
//
// Pure, like `super-health.ts`, and for the same reason: every answer carries
// the sentence that explains it, and the thresholds are named constants — a
// change is a code change with a test, never a setting.
//
// The ledger is kept by hand; what is COUNTED here is only whether a store
// uses more than its account says:
//   * `overdue` — the last paid day has passed;
//   * `tills`   — more devices at work than the tariff includes: desktop
//                 tills AND tablets or phones (the owner's decision Д19 of
//                 2026-12-01 — a waiter's tablet is a till of the store too),
//                 the tariff's own plus what its extras add (`pass`, Д20);
//   * `addon`   — a paid module is connected that is not on the account.
// None of it blocks, limits or slows anything (decision Д2). It is what the
// operator sees, and what a «натяк» to the store may be worded from.
//
// A free launch (Д21, 2026-12-01) is a flag on the account, not a tariff: the
// account carries the tariff the store goes on to, with its extras at their
// agreed prices, and while the launch runs nothing of it is charged — the
// extras are free like the till (Д22). `launch_until` is the last free day;
// none — its end is not known yet. When it passes the account is an ordinary
// one whose paid time ran to that day. A one-time extra taken during the
// launch is not charged then either: on the day the paid tariff starts the
// owner decides whether to pay for it once (Д22), and the ledger keeps it
// waiting for that decision until the operator writes it down (`settled`).

/**
 * The tariffs an account may be on. Prices are a month, in kopecks; `null` —
 * typed by the operator. The free launch is not one of them (Д21): it is a
 * flag on the account, whose tariff is what the store pays after it.
 */
export const BILLING_PLANS = [
  { id: 'external-prro', title: 'Каса + Checkbox', price_cents: 20_000 },
  { id: 'cashalot-prro', title: 'Каса + Cashalot', price_cents: 20_000 },
  { id: 'custom', title: 'Своя домовленість', price_cents: null },
] as const;

export type BillingPlanId = (typeof BILLING_PLANS)[number]['id'];

export function isBillingPlan(value: unknown): value is BillingPlanId {
  return typeof value === 'string' && BILLING_PLANS.some((p) => p.id === value);
}

/** Tariffs no account is put on any more, by the words they had: a journal row of the past still reads. */
const RETIRED_PLAN_TITLES: Readonly<Record<string, string>> = { launch: 'Період запуску' };

export function planTitle(id: string): string {
  return BILLING_PLANS.find((p) => p.id === id)?.title ?? RETIRED_PLAN_TITLES[id] ?? id;
}

export const ADDON_PERIODS = ['month', 'once'] as const;
export type AddonPeriod = (typeof ADDON_PERIODS)[number];

/**
 * Devices a tariff includes unless the account says otherwise (the site's
 * «до 4 кас»): desktop tills and tablets or phones together (Д19).
 */
export const DEFAULT_TILLS_INCLUDED = 4;
/**
 * Devices an extra on the account adds to the tariff (Д20, 2026-12-01): the
 * waiters' «Роздача» (`pass`) brings up to four more tills or tablets. A fact
 * about the product, like the tariffs — the site's `POS_ADDONS` says the same
 * number (`devices`), and a test holds the two together.
 */
export const ADDON_EXTRA_DEVICES: Readonly<Record<string, number>> = { pass: 4 };

/** What the extras on an account add to its devices. */
export function extraDevicesOf(addons: ReadonlyArray<{ module_id: string }>): number {
  return addons.reduce((sum, a) => sum + (ADDON_EXTRA_DEVICES[a.module_id] ?? 0), 0);
}

/** «Paid until» this close is worth a line on the overview. */
export const DUE_SOON_DAYS = 7;

/**
 * `untracked` no account is kept · `launch` the free launch runs (Д21) ·
 * `free` nothing to pay by the month · `undated` a price with no «paid until»
 * · `paid` · `due_soon` paid, the day is within a week · `overdue` the day has
 * passed.
 */
export type BillingState = 'untracked' | 'launch' | 'free' | 'undated' | 'paid' | 'due_soon' | 'overdue';

export interface BillingIssue {
  kind: 'overdue' | 'tills' | 'addon';
  /** What the operator reads. */
  text: string;
  /** The same fact as the STORE may be told it. */
  hint: string;
  module_id?: string;
}

export interface BillingAccount {
  plan: string;
  price_cents: number;
  tills_included: number;
  /** `YYYY-MM-DD`, the last paid day; null — no date is kept. */
  paid_until: string | null;
  /** The account began with a free launch (Д21). */
  launch_free?: boolean;
  /** `YYYY-MM-DD`, the launch's last free day; null — its end is not known yet. */
  launch_until?: string | null;
}

/** A one-time extra taken during the free launch, waiting for the owner's decision (Д22). */
export interface LaunchOnce {
  module_id: string;
  title: string;
  price_cents: number;
}

export interface StandingInput {
  account: BillingAccount | null;
  /**
   * The extras on the account; `title` names one in the operator's sentence.
   * `added_on` (`YYYY-MM-DD`) and `settled` tell a one-time extra taken during
   * the free launch, and whether the owner's decision on it is written down.
   */
  addons: ReadonlyArray<{
    module_id: string;
    price_cents: number;
    period: string;
    title?: string;
    added_on?: string | null;
    settled?: string | null;
  }>;
  /** Paid modules the store has connected: id and name. */
  connected: ReadonlyArray<{ module_id: string; title: string }>;
  /** Desktop tills seen at work lately. */
  tills: number;
  /** Tablets and phones (the waiter's PWA) seen at work lately — counted against the tariff too (Д19). */
  tablets: number;
  /** Today on the operator's calendar, `YYYY-MM-DD`. */
  today: string;
}

export interface Standing {
  state: BillingState;
  /** What a month of this account is charged now: 0 while the free launch runs. */
  monthly_cents: number;
  /** A month of the account once it is paid for: the tariff and the extras billed by the month. */
  recurring_cents: number;
  /**
   * Days of paid time left (0 — the last paid day is today); during the free
   * launch, days of it left; null — no date, or overdue.
   */
  days_left: number | null;
  /** The free launch has ended — its last free day is behind. */
  launch_over: boolean;
  /** One-time extras taken during the free launch with no decision written down (Д22). */
  launch_once: LaunchOnce[];
  /** Devices the account covers: the tariff's and what its extras add (Д20); 0 with no account. */
  devices_included: number;
  issues: BillingIssue[];
}

const DAY_MS = 86_400_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A calendar day as `YYYY-MM-DD` that really exists, or null. */
export function dayOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const m = DATE_RE.exec(value.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? m[0] : null;
}

const dayNumber = (day: string): number => {
  const m = DATE_RE.exec(day)!;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS;
};

/** Whole days from `from` to `to` (both `YYYY-MM-DD`); negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

/** `2026-11-30` → «30.11.2026». */
export function uaDay(day: string): string {
  const m = DATE_RE.exec(day);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : day;
}

function shiftDay(day: string, by: number): string {
  return new Date((dayNumber(day) + by) * DAY_MS).toISOString().slice(0, 10);
}

const plural = (n: number, one: string, few: string, many: string) => {
  const d = n % 10;
  const h = n % 100;
  if (d === 1 && h !== 11) return one;
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return few;
  return many;
};

/**
 * Where a store stands with its tariff. A store with no account is
 * `untracked` and has no issues at all: until the operator starts keeping its
 * account there is nothing to be over.
 */
export function standingOf(input: StandingInput): Standing {
  const { account } = input;
  if (!account) {
    return {
      state: 'untracked',
      monthly_cents: 0,
      recurring_cents: 0,
      days_left: null,
      launch_over: false,
      devices_included: 0,
      launch_once: [],
      issues: [],
    };
  }

  const recurring =
    account.price_cents + input.addons.filter((a) => a.period === 'month').reduce((sum, a) => sum + a.price_cents, 0);
  const issues: BillingIssue[] = [];
  let state: BillingState;
  let daysLeft: number | null = null;
  let monthly = recurring;

  const launchUntil = account.launch_free ? (account.launch_until ?? null) : null;
  const launchRuns = Boolean(account.launch_free) && (launchUntil === null || daysBetween(input.today, launchUntil) >= 0);
  const launchOver = Boolean(account.launch_free) && !launchRuns;
  // After the launch the paid time ran to its last day: a store that has paid
  // nothing since is late from the day after it, never «undated».
  const paidThrough =
    launchOver && launchUntil && (!account.paid_until || daysBetween(account.paid_until, launchUntil) > 0)
      ? launchUntil
      : account.paid_until;

  if (launchRuns) {
    state = 'launch';
    monthly = 0;
    daysLeft = launchUntil === null ? null : daysBetween(input.today, launchUntil);
  } else if (!paidThrough) {
    state = recurring > 0 ? 'undated' : 'free';
  } else {
    const left = daysBetween(input.today, paidThrough);
    if (left < 0) {
      state = 'overdue';
      const days = -left;
      const since = paidThrough === account.paid_until ? `оплачено до ${uaDay(paidThrough)}` : `безкоштовний запуск до ${uaDay(paidThrough)}`;
      issues.push({
        kind: 'overdue',
        text: `оплату прострочено на ${days} ${plural(days, 'день', 'дні', 'днів')} (${since})`,
        hint: `оплату прострочено з ${uaDay(shiftDay(paidThrough, 1))}`,
      });
    } else {
      daysLeft = left;
      state = left <= DUE_SOON_DAYS ? 'due_soon' : 'paid';
    }
  }

  const devices = input.tills + input.tablets;
  // The extras that add devices — «Роздача» brings four more (Д20) — widen
  // the tariff only while they are ON the account: a connected «Роздача» that
  // is not is its own issue below, and adds nothing.
  const adding = input.addons.filter((a) => (ADDON_EXTRA_DEVICES[a.module_id] ?? 0) > 0);
  const included = account.tills_included + extraDevicesOf(adding);
  const includedText =
    adding.length === 0
      ? String(included)
      : `${included} (${[String(account.tills_included), ...adding.map((a) => `${ADDON_EXTRA_DEVICES[a.module_id]} з «${a.title ?? a.module_id}»`)].join(' + ')})`;
  if (devices > included) {
    const parts = [
      input.tills > 0 ? `${input.tills} ${plural(input.tills, 'каса', 'каси', 'кас')}` : null,
      input.tablets > 0 ? `${input.tablets} ${plural(input.tablets, 'планшет', 'планшети', 'планшетів')}` : null,
    ].filter(Boolean).join(', ');
    issues.push({
      kind: 'tills',
      text: `пристроїв у роботі ${devices} (${parts}), у тарифі ${includedText}`,
      hint: `у роботі ${devices} ${plural(devices, 'пристрій', 'пристрої', 'пристроїв')} (${parts}), а тариф розрахований на ${included}`,
    });
  }

  const onAccount = new Set(input.addons.map((a) => a.module_id));
  for (const mod of input.connected) {
    if (onAccount.has(mod.module_id)) continue;
    issues.push({
      kind: 'addon',
      module_id: mod.module_id,
      text: `модуль «${mod.title}» підключено, а в тарифі його немає`,
      hint: `модуль «${mod.title}» не входить у тариф`,
    });
  }

  // A one-time extra taken while the launch ran (before its last day, or with
  // no last day yet) was free then; the owner decides on the paid tariff's day
  // whether to pay for it once (Д22). One the operator priced at nothing needs
  // no decision; one whose decision is written down is settled.
  const launchOnce: LaunchOnce[] = account.launch_free
    ? input.addons
        .filter(
          (a) =>
            a.period === 'once' &&
            a.price_cents > 0 &&
            !a.settled &&
            (launchUntil === null || !a.added_on || daysBetween(a.added_on, launchUntil) >= 0)
        )
        .map((a) => ({ module_id: a.module_id, title: a.title ?? a.module_id, price_cents: a.price_cents }))
    : [];

  return {
    state,
    monthly_cents: monthly,
    recurring_cents: recurring,
    days_left: daysLeft,
    launch_over: launchOver,
    devices_included: included,
    launch_once: launchOnce,
    issues,
  };
}

/** The longest text a store may be shown (the strip is one line of a till). */
export const STORE_NOTICE_MAX = 300;

const HINT_HEAD = 'Каса працює понад оплачений тариф: ';
const HINT_TAIL = '. Будь ласка, зв’яжіться з підтримкою.';

/**
 * A text the operator may send the store as it stands — a suggestion the
 * operator edits. It says only what the issues say; with none there is nothing
 * to suggest, and the answer is an empty string.
 */
export function suggestedNotice(issues: readonly BillingIssue[]): string {
  if (issues.length === 0) return '';
  const parts = issues.map((i) => i.hint);
  // Too many facts for one line: say the first ones, never cut a sentence.
  while (parts.length > 1 && HINT_HEAD.length + parts.join('; ').length + HINT_TAIL.length > STORE_NOTICE_MAX) parts.pop();
  return `${HINT_HEAD}${parts.join('; ')}${HINT_TAIL}`.slice(0, STORE_NOTICE_MAX);
}

/** An issue as a notice remembers it: `overdue`, `tills` or `addon:<module>`. */
export function issueKey(issue: Pick<BillingIssue, 'kind' | 'module_id'>): string {
  return issue.kind === 'addon' ? `addon:${issue.module_id ?? ''}` : issue.kind;
}

/**
 * Has a notice outlived what it was sent for? Only a notice sent BECAUSE of
 * issues can be — and only once none of the ones it named remain: one about
 * a late payment stays while that payment is still late, whatever else
 * changed. A notice sent with nothing to be over is the operator's own word.
 */
export function noticeOutlived(sentFor: readonly string[], issues: readonly BillingIssue[]): boolean {
  if (sentFor.length === 0) return false;
  const now = new Set(issues.map(issueKey));
  return !sentFor.some((key) => now.has(key));
}

/** One line for the overview: the issues, the first three. */
export function issuesLine(issues: readonly BillingIssue[]): string {
  const shown = issues.slice(0, 3).map((i) => i.text);
  const rest = issues.length - shown.length;
  return rest > 0 ? `${shown.join(' · ')} · і ще ${rest}` : shown.join(' · ');
}
