// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com


// src/pos/live-hold.ts — when a broadcast's hold runs out (track ЕФ, phase
// ЕФ2, TechDocs/POS_LIVE_DESK.md §5.4; the owner's Ф13 and П6). Pure: the
// clock and the store's zone come in as arguments.
//
// While a broadcast is live a hold has no end. When it ends («Стоп» or
// TikTok's own `streamEnd`) every hold gets `end + hold_minutes`, and with the
// night pause on (the default, П6) the hours from 23:00 to 07:00 on the
// STORE's clock do not count: a hold that has 2 hours left at 22:30 runs
// 30 minutes to 23:00, sleeps, and ends at 08:30. A night that holds a clock
// change (Kyiv moves at 03:00/04:00, inside the night) is crossed by reading
// the wall clock again, never by adding a fixed number of minutes.

/** The night that does not count: [23:00, 07:00) on the store's clock. */
export const NIGHT_START_MIN = 23 * 60;
export const NIGHT_END_MIN = 7 * 60;
/** A broadcast nobody ended counts as ended this long after it began (§5.4). */
export const BROADCAST_MAX_MINUTES = 12 * 60;
/** How long a queue entry waits after its broadcast ended before it lapses. */
export const WAITLIST_DAYS = 7;

const MINUTE = 60_000;
const DAY_MIN = 24 * 60;

/** Minutes past local midnight of `at` in `timezone` (seconds dropped). */
export function localMinuteOfDay(at: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return (hour % 24) * 60 + minute;
}

function inNight(minute: number): boolean {
  return minute >= NIGHT_START_MIN || minute < NIGHT_END_MIN;
}

/** The next moment the wall clock reads `target` (minutes past midnight). */
function nextWallClock(at: Date, target: number, timezone: string): Date {
  let t = at.getTime();
  // Twice is enough to land on the minute across a clock change; the third
  // pass only confirms.
  for (let pass = 0; pass < 3; pass += 1) {
    const now = localMinuteOfDay(new Date(t), timezone);
    const ahead = (target - now + DAY_MIN) % DAY_MIN;
    if (ahead === 0) break;
    t += ahead * MINUTE;
  }
  return new Date(t);
}

export interface HoldRule {
  holdMinutes: number;
  nightPause: boolean;
  timezone: string;
}

/** When a hold that starts counting at `from` runs out. */
export function holdExpiry(from: Date, rule: HoldRule): Date {
  const total = Math.max(0, Math.round(rule.holdMinutes));
  if (!rule.nightPause) return new Date(from.getTime() + total * MINUTE);
  let left = total;
  let t = from;
  // A hold is at most 72 hours, so a few dozen turns at the very most.
  for (let turn = 0; turn < 64 && left > 0; turn += 1) {
    const minute = localMinuteOfDay(t, rule.timezone);
    if (inNight(minute)) {
      t = nextWallClock(t, NIGHT_END_MIN, rule.timezone);
      continue;
    }
    const toNight = NIGHT_START_MIN - minute;
    const step = Math.min(left, toNight);
    t = new Date(t.getTime() + step * MINUTE);
    left -= step;
  }
  return t;
}
