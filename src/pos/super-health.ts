// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/super-health.ts — how a store is doing, in a word and a reason
// (TechDocs/POS_SUPER_ADMIN_V2.md, phase СА2).
//
// Pure, and deliberately small. The rules are here in code and every answer
// carries the sentence that explains it, because a score nobody can explain —
// or one whose formula somebody edits in a settings screen — is worse than no
// score: the operator stops believing it the first time it is wrong.
//
// A store is measured against ITSELF (its own last four weeks), never against
// the others: a kiosk with six receipts a day and a restaurant with two
// hundred are both «as usual». Sign-ins are not counted at all — a till that
// is opened every morning and sells nothing is a habit, not a healthy client.

export const STORE_STATUSES = ['demo', 'onboarding', 'live', 'paused', 'left'] as const;
export type StoreStatus = (typeof STORE_STATUSES)[number];

export function isStoreStatus(value: unknown): value is StoreStatus {
  return typeof value === 'string' && (STORE_STATUSES as readonly string[]).includes(value);
}

/**
 * `ok` sells as it usually does · `cooling` sells less, or has been quiet for
 * days · `cliff` sold nearly every day and stopped · `cold` quiet for weeks ·
 * `dormant` quiet for over a month · `setup` has not sold yet · `off` is not
 * measured (a demo, a store on pause, one that left).
 */
export type HealthBand = 'ok' | 'cooling' | 'cliff' | 'cold' | 'dormant' | 'setup' | 'off';
export type HealthTone = 'ok' | 'warn' | 'danger' | 'neutral';

export interface HealthInput {
  status: StoreStatus;
  /** Whole days since the store was opened, on the store's calendar. */
  daysSinceCreated: number;
  /** Whole days since the last sale that was not voided, on the store's calendar; null — never sold. */
  daysSilent: number | null;
  /** Receipts of the last 7 days. */
  receipts7d: number;
  /** Receipts of the 28 days before those. */
  receiptsPrev28d: number;
}

export interface StoreHealth {
  band: HealthBand;
  tone: HealthTone;
  /** The sentence the operator reads: why this band. */
  reason: string;
  /** Worth a look today — the store belongs on the overview's list. */
  attention: boolean;
}

/** A store that has not sold a fortnight after it was opened is stuck, not «new». */
export const SETUP_STUCK_DAYS = 14;
/** Fewer receipts than this in four weeks is too little to call anything «usual». */
export const BASELINE_MIN_RECEIPTS = 12;
/** This many receipts in four weeks means the store sells nearly every day. */
export const DAILY_SELLER_RECEIPTS = 20;
/** A week below this share of the usual one is «cooling». */
export const COOLING_SHARE = 0.5;

const OFF_REASON: Record<'demo' | 'paused' | 'left', string> = {
  demo: 'демо — не оцінюється',
  paused: 'на паузі',
  left: 'пішов від нас',
};

const days = (n: number) => `${n} дн.`;

export function storeHealth(input: HealthInput): StoreHealth {
  if (input.status === 'demo' || input.status === 'paused' || input.status === 'left') {
    return { band: 'off', tone: 'neutral', reason: OFF_REASON[input.status], attention: false };
  }

  if (input.daysSilent === null) {
    const stuck = input.daysSinceCreated > SETUP_STUCK_DAYS;
    return {
      band: 'setup',
      tone: stuck ? 'warn' : 'neutral',
      reason:
        input.daysSinceCreated <= 0
          ? 'відкрито сьогодні, ще не продавав'
          : `ще не продавав · відкрито ${days(input.daysSinceCreated)} тому`,
      attention: stuck,
    };
  }

  const silent = input.daysSilent;
  // «Sold nearly every day and stopped» is the one signal worth red: yesterday
  // may be a day off, three days running is not.
  if (silent >= 3 && silent <= 30 && input.receiptsPrev28d >= DAILY_SELLER_RECEIPTS) {
    return { band: 'cliff', tone: 'danger', reason: `продавав щодня й мовчить ${days(silent)}`, attention: true };
  }
  if (silent > 30) {
    return { band: 'dormant', tone: 'neutral', reason: `не продає понад місяць (${days(silent)})`, attention: false };
  }
  if (silent > 7) {
    return { band: 'cold', tone: 'warn', reason: `не продає ${days(silent)}`, attention: true };
  }
  if (silent >= 3) {
    return { band: 'cooling', tone: 'warn', reason: `не продає ${days(silent)}`, attention: true };
  }

  // Sold in the last two days: is this week like the store's own usual week?
  const usualWeek = input.receiptsPrev28d / 4;
  if (input.receiptsPrev28d >= BASELINE_MIN_RECEIPTS && input.receipts7d < usualWeek * COOLING_SHARE) {
    return {
      band: 'cooling',
      tone: 'warn',
      reason: `за тиждень ${input.receipts7d} чеків проти звичних ${Math.round(usualWeek)}`,
      attention: true,
    };
  }
  return {
    band: 'ok',
    tone: 'ok',
    reason:
      input.receiptsPrev28d >= BASELINE_MIN_RECEIPTS
        ? `продає як зазвичай · ${input.receipts7d} чеків за тиждень`
        : `продає · ${input.receipts7d} чеків за тиждень`,
    attention: false,
  };
}
