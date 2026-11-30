// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import { countdown, secondsLeft, visitDeadline } from './supportVisit';

describe('a support visit’s clock', () => {
  it('counts whole seconds down to zero and never below', () => {
    const now = Date.parse('2026-11-30T12:00:00Z');
    expect(secondsLeft('2026-11-30T12:30:00Z', now)).toBe(1800);
    expect(secondsLeft('2026-11-30T12:00:00.400Z', now)).toBe(1);
    expect(secondsLeft('2026-11-30T11:59:00Z', now)).toBe(0);
    // A date that cannot be read is a visit that is over.
    expect(secondsLeft('never', now)).toBe(0);
  });

  it('ends on the server’s clock, not this device’s', () => {
    // The device's clock is five minutes slow: the server's `expires_at` would
    // show five minutes that no longer exist; `seconds_left` does not.
    const now = Date.parse('2026-11-30T12:00:00Z');
    const support = { expires_at: '2026-11-30T12:35:00Z', seconds_left: 1800 };
    expect(secondsLeft(visitDeadline(support, now), now)).toBe(1800);
    expect(secondsLeft(visitDeadline(support, now), now + 1800_000)).toBe(0);
    // An older server that sends no `seconds_left`.
    expect(visitDeadline({ expires_at: '2026-11-30T12:30:00Z' }, now)).toBe(Date.parse('2026-11-30T12:30:00Z'));
  });

  it('reads as minutes and seconds', () => {
    expect([1800, 1624, 61, 9, 0, -5].map(countdown)).toEqual(['30:00', '27:04', '1:01', '0:09', '0:00', '0:00']);
  });
});
