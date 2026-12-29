// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com


// The broadcast desk's calls (track ЕФ, ЕФ3; server `src/pos/routes/live-desk.routes.ts`).
// Every refusal comes back as `{ error, code }` in Ukrainian — `deskError`
// turns whatever failed into the sentence the desk shows.

import { deskRequest } from './hostPlatform';
import type {
  LiveBroadcastSettings,
  LiveBroadcastSummary,
  LiveBuyerLink,
  LiveBuyerMarks,
  LiveBuyerRef,
  LiveCardOffer,
  LiveClaim,
  LiveDesk,
  LiveFindItem,
  LiveFrame,
  TillBuyerSpec,
  TillCartBuyer,
  TillCartLine,
  TillCartResult,
  TillCartSummary,
} from '../types';

/** HTTP status of an axios-shaped error, without importing axios into this chunk. */
export function deskStatus(error: unknown): number | null {
  const status = (error as { response?: { status?: unknown } })?.response?.status;
  return typeof status === 'number' ? status : null;
}

/** The server's own sentence, else a plain one. */
export function deskError(error: unknown, fallback = 'Не вдалося — спробуйте ще раз.'): string {
  const data = (error as { response?: { data?: { error?: unknown } } })?.response?.data;
  if (data && typeof data.error === 'string' && data.error.trim() !== '') return data.error;
  if (deskStatus(error) === null) return 'Немає зв’язку з сервером — перевірте інтернет.';
  return fallback;
}

export const deskApi = {
  read: () => deskRequest<LiveDesk>('get', '/live/desk'),
  /** One broadcast's desk — the review of a past one (ЕФ4). */
  readBroadcast: (broadcastId: number) => deskRequest<LiveDesk>('get', `/live/desk?broadcast_id=${broadcastId}`),
  /** The store's broadcasts, newest first (ЕФ4). */
  broadcasts: () =>
    deskRequest<{ broadcasts: LiveBroadcastSummary[] }>('get', '/live/broadcasts').then((r) => r.broadcasts),
  find: (q: string) =>
    deskRequest<{ items: LiveFindItem[] }>('get', `/live/frame/find?q=${encodeURIComponent(q)}`).then((r) => r.items),
  frame: (productId: number, code?: string | null) =>
    deskRequest<LiveFrame>(
      'get',
      `/live/frame/${productId}${code ? `?code=${encodeURIComponent(code)}` : ''}`
    ),
  chooseVariant: (claimId: number, variantId: number, quantity?: number) =>
    deskRequest<LiveClaim>('post', `/live/claims/${claimId}/variant`, {
      variant_id: variantId,
      ...(quantity ? { quantity } : {}),
    }),
  /**
   * The buyers' personal links to their cart (ЕФ5), made for whoever has none;
   * `given` — the desk is copying or sharing them now.
   */
  links: (buyerIds: readonly number[], given = false) =>
    deskRequest<{ links: LiveBuyerLink[] }>('post', '/live/buyers/links', { buyer_ids: buyerIds, given }).then(
      (r) => r.links
    ),
  /** ЕФ8: «лише після оплати», «заблокувати». */
  marks: (buyerId: number, marks: { first_paid?: boolean; blocked?: boolean }) =>
    deskRequest<LiveBuyerMarks>('post', `/live/buyers/${buyerId}/marks`, marks),
  /** ЕФ8: what is in the frame, for a «беру» without a code (only while the setting is on). */
  setFrame: (productId: number | null, code: string | null) =>
    deskRequest<{ live: boolean; product_id: number | null; code: string | null }>('put', '/live/frame', {
      product_id: productId,
      code,
    }),
  /** ЕФ8: the broadcast's settings (the owner's). */
  settings: () => deskRequest<LiveBroadcastSettings>('get', '/live/broadcast-settings'),
  saveSettings: (patch: Partial<LiveBroadcastSettings> | { paths: Partial<LiveBroadcastSettings['paths']> }) =>
    deskRequest<LiveBroadcastSettings>('put', '/live/broadcast-settings', patch),
  cancel: (claimId: number) => deskRequest<LiveClaim>('post', `/live/claims/${claimId}/cancel`),
  /** ЕФ9: goods came back — what is free of this variant holds for the oldest in its queue. */
  promoteWaitlist: (variantId: number) =>
    deskRequest<{ promoted: number; claim_ids: number[] }>('post', '/live/waitlist/promote', { variant_id: variantId }),
  /**
   * ЕФ10: «Відкласти для покупця» — goods held for a buyer found or made by
   * phone or nick. The same `client_uuid` again answers what the first did.
   */
  putAside: (body: { client_uuid: string; buyer: TillBuyerSpec; lines: TillCartLine[] }) =>
    deskRequest<TillCartResult>('post', '/live/carts', body),
  /** ЕФ10: «Кошики» — every buyer with something held or queued. */
  carts: () => deskRequest<{ carts: TillCartSummary[] }>('get', '/live/carts').then((r) => r.carts),
  /** «Кошики» with card payment as the carts offer it (ЕФ10-Г; null from an older server). */
  cartsView: () =>
    deskRequest<{ carts: TillCartSummary[]; card_payment?: LiveCardOffer | null }>('get', '/live/carts').then((r) => ({
      carts: r.carts,
      card: r.card_payment ?? null,
    })),
  /** ЕФ10, Е22: one unit's price for this buyer; null — the card's. */
  setPrice: (claimId: number, priceCents: number | null) =>
    deskRequest<LiveClaim>('post', `/live/claims/${claimId}/price`, { price_cents: priceCents }),
  /** ЕФ10, Е20: «Це той самий покупець» — `buyerId` joins `into`. */
  merge: (buyerId: number, into: number) =>
    deskRequest<{ buyer: TillCartBuyer }>('post', `/live/buyers/${buyerId}/merge`, { into }).then((r) => r.buyer),
  add: (buyer: LiveBuyerRef, variantId: number, comment?: string) =>
    deskRequest<LiveClaim>('post', '/live/claims', {
      ...buyer,
      variant_id: variantId,
      ...(comment ? { comment } : {}),
    }),
};
