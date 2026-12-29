// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/live-air.ts — which TikTok accounts are broadcasting now, for the
// storefront's «Зараз ефір» (TechDocs/POS_LIVE_DESK.md §16.1).
//
// A `pos_live_broadcasts` row says more than «a broadcast is on»: it is the
// desk — comments become claims, «Мої резерви» and the bot give codes for the
// chat — so it is opened only for the one store that sells the account's
// broadcast from its catalogue (`catalogStoreForNickname`). A store with no
// «код продажу», or two stores on one account, broadcasts the old way (Ф14),
// and its site must still say that it does. That is all this register is for:
// the running LIVE sessions by the account they broadcast as. Nothing here
// opens a desk, and nobody is offered a code because of it.
//
// In process memory, like the sessions themselves (`sessionManager`): what a
// restarted server no longer reads, it no longer announces
// (TechDocs/POS_SINGLE_INSTANCE.md).

import { BROADCAST_MAX_MINUTES } from './live-hold.js';

const onAir = new Map<number, { account: string; since: number }>();

function accountOf(nickname: string | null | undefined): string {
  return typeof nickname === 'string' ? nickname.trim() : '';
}

/** A LIVE session started: its account is on the air until «Стоп» or the stream's end. */
export function goOnAir(liveSessionId: number, nickname: string | null | undefined, now = Date.now()): void {
  const account = accountOf(nickname);
  if (account) onAir.set(liveSessionId, { account, since: now });
}

/** «Стоп» or TikTok's own `streamEnd`; a session that is not on the air is no error. */
export function goOffAir(liveSessionId: number): void {
  onAir.delete(liveSessionId);
}

/** Is this account broadcasting — by a session under the desk's own 12-hour cap. */
export function isOnAir(nickname: string | null | undefined, now = Date.now()): boolean {
  const account = accountOf(nickname);
  if (!account) return false;
  for (const session of onAir.values()) {
    if (session.account === account && now - session.since < BROADCAST_MAX_MINUTES * 60_000) return true;
  }
  return false;
}

/** What a crashed server leaves behind: nothing (tests). */
export function forgetAirForTests(): void {
  onAir.clear();
}
