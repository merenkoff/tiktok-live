// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/acquiring/errors.ts — why a call to a card acquirer failed, in the
// kinds every caller branches on (track ОП, TechDocs/POS_ONLINE_PAYMENT.md §13).
// The shape of `fiscal/errors.ts`: one class, a discriminated `kind`.
//
// A failed call is not a declined payment. A buyer's card being refused is a
// payment that exists and FAILED — `AcquiringEvent.state === 'failed'` with a
// `decline`; these kinds are about our request itself.
//
//   not_configured — the store has no keys, or not both.
//   auth_rejected  — the acquirer says the key or the signature is wrong; or a
//                    notification is not signed with this store's key.
//   rejected       — the acquirer validated the request and refused it, and
//                    NOTHING WAS CREATED OR MOVED (a refund refused is no
//                    refund). When unsure, an adapter says `unknown`.
//   duplicate_ref  — the acquirer already has an attempt with this `ref`.
//   unavailable    — network, timeout, abort or a 5xx: the same call later.
//   unknown        — an answer we cannot read. May have happened — ask
//                    `status` before acting as if it did not.

export type AcquiringErrorKind =
  | 'not_configured'
  | 'auth_rejected'
  | 'rejected'
  | 'duplicate_ref'
  | 'unavailable'
  | 'unknown';

export class AcquiringError extends Error {
  constructor(
    message: string,
    readonly kind: AcquiringErrorKind,
    readonly providerCode: string | null = null,
    readonly raw: unknown = null
  ) {
    super(message);
    this.name = 'AcquiringError';
  }
}
