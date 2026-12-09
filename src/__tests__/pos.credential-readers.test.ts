// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.credential-readers.test.ts — who may touch a password or a
// PIN hash (TechDocs/POS_STORE_GROUPS.md, СК1 and СК5).
//
// Since migration 128 a store owner's row tied to a group's person keeps no
// password: the person's is the one that counts. A reader that forgets that
// reads NULL and lets nobody in — the safe way to be wrong — but a WRITER that
// forgets it would hand a tied row a password of its own (the CHECK refuses),
// and a new place that compares hashes would never learn about the person. So
// the files that name either column are held to this list: a new one fails
// here, and whoever adds it reads the doc before adding it below.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const ALLOWED = [
  // Logins, the owner's staff screen (who has a PIN), PIN uniqueness.
  'pos/auth.service.ts',
  // «Новий магазин» and the owner's password reset (СА5) — both know a tied row.
  'pos/super.service.ts',
  // The groups themselves: tying moves the password to the person, untying back.
  'pos/store-groups.service.ts',
  // One person in several stores (СК5): tying a seller's row moves its PIN to
  // the person, «Відʼєднати» gives it back; the PIN itself is checked and
  // written by auth.service.ts.
  'pos/store-group-people.service.ts',
  // The local demo seed.
  'pos/seed.ts',
  // The row's type.
  'pos/types.ts',
];

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === '__tests__' || name === 'node_modules') continue;
      out.push(...sources(full));
    } else if (name.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

describe('password and PIN hashes', () => {
  it('are named only by the files that know about a store group’s person', () => {
    const naming = sources(SRC)
      .filter((file) => /\b(password_hash|pin_hash)\b/.test(readFileSync(file, 'utf8')))
      .map((file) => path.relative(SRC, file).split(path.sep).join('/'))
      .sort();
    expect(naming).toEqual([...ALLOWED].sort());
  });
});
