// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The password the super admin hands an owner (TechDocs/POS_SUPER_ADMIN_V2.md, СА5).

/** No 0/O, 1/l/I: the password is read out over the phone. */
const ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** The server's own floor for an owner's password (`MIN_OWNER_PASSWORD`). */
export const MIN_OWNER_PASSWORD = 10;

/** A password nobody has to invent: fourteen characters from the browser's own randomness. */
export function generatePassword(length = 14): string {
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (n) => ALPHABET[n % ALPHABET.length]).join('');
}
