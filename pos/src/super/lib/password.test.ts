// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import { generatePassword, MIN_OWNER_PASSWORD } from './password';

describe('generatePassword', () => {
  it('is long enough for the server and has no character that reads as another over the phone', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i += 1) {
      const password = generatePassword();
      expect(password).toHaveLength(14);
      expect(password.length).toBeGreaterThanOrEqual(MIN_OWNER_PASSWORD);
      expect(password).toMatch(/^[a-km-np-zA-HJ-NP-Z2-9]+$/);
      seen.add(password);
    }
    // Two hundred passwords, two hundred different ones.
    expect(seen.size).toBe(200);
    expect(generatePassword(20)).toHaveLength(20);
  });
});
