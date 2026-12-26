// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/online-name.ts — a product's own name for the website (migration
// 153, track ІМ, TechDocs/POS_ONLINE_STORE.md).
//
// A shop has two words for one thing. The sellers' — short, on the tiles, the
// receipts, the price tags and the broadcast desk — is `pos_products.name`. The
// buyer's — longer, written from the photo — is `online_name`, and only what a
// buyer of the website reads shows it: the storefront, the order page, the
// broadcast cart and the bot's messages about it.
//
// It is never required: an empty one means «the same as on the till», so a
// store that writes nothing here sees no change at all. The description has no
// such twin — a shop's «Опис» is read by its website alone.

import { oneLine } from './core/text.js';

/** A phone shows two lines of a card's name; nobody reads a longer one in a list. */
export const ONLINE_NAME_MAX = 160;

/** Thrown for a value the owner can fix; the routes answer it with a 400 and the message as is. */
export class OnlineNameError extends Error {}

/** The website's name as one line, or null for blank — the website then shows the till's name. */
export function normalizeOnlineName(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') throw new OnlineNameError('Назва для сайту має бути текстом');
  const text = oneLine(raw);
  if (text.length > ONLINE_NAME_MAX) {
    throw new OnlineNameError(`Назва для сайту задовга: не більше ${ONLINE_NAME_MAX} символів`);
  }
  return text || null;
}
