// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/acquiring/types.ts — the contract a card acquirer's adapter keeps
// (track ОП, phase ОП1; TechDocs/POS_ONLINE_PAYMENT.md §13).
//
// The buyer pays on the acquirer's own page: we never see or collect card
// data. An adapter does four things — says where to send the buyer and with
// what, reads the acquirer's server-to-server notification (refusing one it
// did not sign), asks for a payment's state, and returns money to the card it
// came from — plus a harmless probe for the owner's «Перевірити ключі».
//
// Money is whole kopecks everywhere above the adapter; the adapter alone
// speaks the acquirer's decimal strings. Nothing above the adapter reads an
// HTTP status or an acquirer's error code: it reads `AcquiringError.kind`,
// `AcquiringEvent.state` and `AcquiringEvent.decline`.

import type { DeclineKind } from './declines.js';

export type AcquiringProviderId = 'liqpay';

/** One credential field, for the generic «keys» form the module draws (ОП4). */
export interface AcquiringSecretKeySpec {
  key: string;
  label: string;
  kind: 'text' | 'password';
  hint?: string;
}

/** The decrypted credentials of one store, keyed by `AcquiringSecretKeySpec.key`. */
export type AcquiringCredentials = Readonly<Record<string, string | undefined>>;

export interface AcquiringCallCtx {
  creds: AcquiringCredentials;
  signal: AbortSignal;
}

/** One attempt to pay for an order. A new attempt gets a new `ref`. */
export interface AcquiringCheckoutInput {
  /** Our id of this attempt — LiqPay's `order_id`. Never reused (§13.1). */
  ref: string;
  amountCents: number;
  /** The words the buyer reads on the acquirer's page and in their statement. */
  description: string;
  /** Where the acquirer sends its server-to-server notification. */
  serverUrl: string;
  /** Where the buyer comes back to. */
  resultUrl: string;
  /** After this the acquirer refuses to complete the payment. */
  expiresAt?: Date | null;
}

/**
 * Where to send the buyer: a form the browser POSTs (ОП-Д11). `formOrigin` is
 * what the payment page adds to its CSP `form-action` — that page only.
 */
export interface AcquiringCheckout {
  method: 'POST';
  action: string;
  fields: Readonly<Record<string, string>>;
  formOrigin: string;
}

/**
 * Where a payment stands, as far as the buyer's money goes.
 *   pending  — not finished: being checked, waiting for 3-D Secure, or a state
 *              this adapter does not know (never guessed into money);
 *   paid     — the money is the shop's;
 *   failed   — no money moved; `decline` says why, in kinds, not codes
 *              (also on a `pending` card refusal the buyer may retry on the same page);
 *   reversed — the money went back to the card.
 */
export type AcquiringState = 'pending' | 'paid' | 'failed' | 'reversed';

export interface AcquiringEvent {
  /** Our `ref` of the attempt. */
  ref: string;
  providerPaymentId: string | null;
  state: AcquiringState;
  /** The acquirer's own word for the state, kept for the journal. */
  providerStatus: string;
  amountCents: number;
  currency: string;
  /** How much has gone back to the card so far, if the acquirer says. */
  refundedCents: number | null;
  rrn: string | null;
  authCode: string | null;
  /** «4242****4242» — only for the words «повернемо на картку …». */
  cardMask: string | null;
  payType: string | null;
  decline: DeclineKind | null;
  errorCode: string | null;
  /** The decoded notification or answer, as the acquirer sent it. */
  raw: Readonly<Record<string, unknown>>;
}

export interface AcquiringRefund {
  /** The acquirer's word for the refund (`reversed`, `success` …). */
  providerStatus: string;
  /**
   * LiqPay's `wait_amount`: true — the refund is covered by the shop's future
   * takings, false — taken from its account now; null — not said.
   */
  fromFutureTakings: boolean | null;
  raw: Readonly<Record<string, unknown>>;
}

export interface AcquiringProvider {
  readonly id: AcquiringProviderId;
  readonly title: string;
  readonly secretKeys: readonly AcquiringSecretKeySpec[];

  /** Pure: no network. Throws `not_configured` without keys, `rejected` on input it cannot send. */
  checkout(creds: AcquiringCredentials, input: AcquiringCheckoutInput): AcquiringCheckout;

  /**
   * The acquirer's notification, as the request body carried it. Throws
   * `auth_rejected` when it is not signed with this store's key — the caller
   * must then change nothing.
   */
  readNotification(creds: AcquiringCredentials, body: unknown): AcquiringEvent;

  /** The payment of attempt `ref`, or null when the acquirer has none. */
  status(ctx: AcquiringCallCtx, ref: string): Promise<AcquiringEvent | null>;

  /** Return `amountCents` of attempt `ref` to the card it was paid with. */
  refund(ctx: AcquiringCallCtx, ref: string, amountCents: number): Promise<AcquiringRefund>;

  /** Are the keys right? Resolves, or throws `auth_rejected` / `unavailable`. Changes nothing. */
  probe(creds: AcquiringCredentials, signal: AbortSignal): Promise<void>;
}
