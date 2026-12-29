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
// Acquirers differ in how the buyer gets to their page (`by`):
//   form — we sign a form ourselves, with no network, and the browser POSTs it
//          (LiqPay). The same attempt may be signed again with a new deadline.
//   page — the acquirer opens a page for one payment when asked, and names its
//          address and its own id (plata by mono). That page has one deadline,
//          and everything asked later is asked by the acquirer's id.
//
// Money is whole kopecks everywhere above the adapter; the adapter alone
// speaks the acquirer's decimal strings. Nothing above the adapter reads an
// HTTP status or an acquirer's error code: it reads `AcquiringError.kind`,
// `AcquiringEvent.state` and `AcquiringEvent.decline`.

import type { DeclineKind } from './declines.js';

export type AcquiringProviderId = 'liqpay' | 'mono';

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
  /** Our id of this attempt — LiqPay's `order_id`, mono's `reference`. Never reused (§13.1). */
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

/** The page an acquirer opened for one attempt (`by: 'page'`): the buyer just goes there. */
export interface AcquiringPage {
  url: string;
  /** The acquirer's id of the payment: without it neither its state nor a refund can be asked. */
  providerPaymentId: string;
}

/** What an unverified notification says it is about. Finds the attempt, proves nothing. */
export interface AcquiringClaim {
  ref: string;
  providerStatus: string | null;
  /** Whose keys the message names (`keyId`), when the acquirer says so in the message. */
  keyId: string | null;
  /** The decoded message, for the journal. */
  raw: Readonly<Record<string, unknown>>;
}

/**
 * Where a payment stands, as far as the buyer's money goes.
 *   created  — the acquirer's page is open and nobody has paid on it yet;
 *   pending  — not finished: being checked, waiting for 3-D Secure, or a state
 *              this adapter does not know (never guessed into money);
 *   paid     — the money is the shop's;
 *   failed   — no money moved; `decline` says why, in kinds, not codes
 *              (also on a `pending` card refusal the buyer may retry on the same page);
 *   reversed — the money went back to the card.
 */
export type AcquiringState = 'created' | 'pending' | 'paid' | 'failed' | 'reversed';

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

/** How the shop's own words name an acquirer (`order-payment.ts`, `settings.service.ts`). */
export interface AcquirerWords {
  /** «ключі LiqPay» / «токен plata by mono» — what the owner enters. */
  keys: string;
  /** «LiqPay повідомив» — who told us. */
  told: string;
  /** «в LiqPay» — whom we asked. */
  asked: string;
  /** «у кабінеті LiqPay» — where the owner looks at a payment and returns money. */
  cabinet: string;
}

interface AcquiringProviderBase {
  readonly id: AcquiringProviderId;
  readonly title: string;
  readonly words: AcquirerWords;
  readonly secretKeys: readonly AcquiringSecretKeySpec[];
  /**
   * The acquirer's keys do not say whether they are test ones, so the owner
   * must: a test payment taken for a real one would give goods away.
   */
  readonly asksTesting: boolean;

  /**
   * Which keys these are — kept on every attempt, compared, never used to call.
   * Not a secret: an id the acquirer publishes, or a fingerprint of the secret.
   */
  keyId(creds: AcquiringCredentials): string;

  /** What an unverified notification claims to be about; null when it cannot be read. */
  claim(message: unknown): AcquiringClaim | null;

  /**
   * The acquirer's notification, as its route read the request. Throws
   * `auth_rejected` when it is not signed for this store — the caller must
   * then change nothing — and `unavailable` when that cannot be told now.
   */
  readNotification(
    creds: AcquiringCredentials,
    message: unknown,
    signal: AbortSignal
  ): AcquiringEvent | Promise<AcquiringEvent>;

  /**
   * The payment of attempt `ref`, or null when the acquirer has none.
   * `paymentId` is the acquirer's own id, where the attempt has one.
   */
  status(ctx: AcquiringCallCtx, ref: string, paymentId?: string | null): Promise<AcquiringEvent | null>;

  /** Return `amountCents` of attempt `ref` to the card it was paid with. */
  refund(ctx: AcquiringCallCtx, ref: string, amountCents: number, paymentId?: string | null): Promise<AcquiringRefund>;

  /** Are the keys right? Resolves, or throws `auth_rejected` / `unavailable`. Changes nothing. */
  probe(creds: AcquiringCredentials, signal: AbortSignal): Promise<void>;
}

/** The buyer's browser POSTs a form we sign. */
export interface FormAcquiringProvider extends AcquiringProviderBase {
  readonly by: 'form';
  /** Pure: no network. Throws `not_configured` without keys, `rejected` on input it cannot send. */
  checkout(creds: AcquiringCredentials, input: AcquiringCheckoutInput): AcquiringCheckout;
}

/** The acquirer opens a page for the payment. */
export interface PageAcquiringProvider extends AcquiringProviderBase {
  readonly by: 'page';
  /** Open the page of attempt `input.ref`. A call that failed handed out no address, so nobody can pay by it. */
  openPage(ctx: AcquiringCallCtx, input: AcquiringCheckoutInput): Promise<AcquiringPage>;
  /** Close an unpaid page. False — the acquirer refused: a payment on it has begun, or it is closed already. */
  closePage(ctx: AcquiringCallCtx, paymentId: string): Promise<boolean>;
}

export type AcquiringProvider = FormAcquiringProvider | PageAcquiringProvider;
