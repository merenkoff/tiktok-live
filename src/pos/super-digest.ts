// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/super-digest.ts — the operator's morning list
// (TechDocs/POS_SUPER_ADMIN_V2.md, СА7).
//
// «Огляд» already says which shops sold nearly every day and have gone quiet
// (`super-health.ts`, the one red band). It says so to whoever opens the page.
// This sends the same list — the same sentences, nothing recomputed — to the
// operator's Telegram once a morning, so a shop that stopped on Friday is not
// found on Wednesday.
//
// No state: a shop is listed every morning while it is in the red, and leaves
// the list the way it leaves «Огляд» — it sells again, or its status changes.
// Names and the health sentence only; never a sum.

import { opsTelegramConfigured, sendOps, silentStoresMessage, superUrl } from '../crm/notify.js';
import { getOverview } from './super-card.service.js';

/** Send the list if there is one. Returns how many shops it named (0 — nothing sent). */
export async function sendSilentStoresDigest(): Promise<number> {
  if (!opsTelegramConfigured()) return 0;
  const overview = await getOverview();
  const silent = overview.attention
    .filter((item) => item.kind === 'health' && item.tone === 'danger')
    .map((item) => ({ name: item.name, text: item.text }));
  const text = silentStoresMessage(silent, superUrl(''));
  if (!text) return 0;
  const sent = await sendOps(text);
  return sent.ok ? silent.length : 0;
}
