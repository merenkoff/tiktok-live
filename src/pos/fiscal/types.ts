// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/fiscal/types.ts
//
// Shared types for Ukrainian ПРРО fiscalisation. See TechDocs/prro/POS_FISCAL_PRRO.md.
//
// Split: per-store settings first, then the provider-facing contract. The
// contract is designed against all three providers rather than Checkbox — the
// reasoning for each choice is on the declaration it justifies.

/** Providers we intend to support. `checkbox` is the reference implementation. */
export const FISCAL_PROVIDER_IDS = ['checkbox', 'cashalot', 'vchasno', 'echeck'] as const;

export type FiscalProviderId = (typeof FISCAL_PROVIDER_IDS)[number];

export function isFiscalProviderId(value: unknown): value is FiscalProviderId {
  return typeof value === 'string' && (FISCAL_PROVIDER_IDS as readonly string[]).includes(value);
}

/**
 * v1 has exactly one stance when the fiscal server is unreachable: no sale.
 * The union is here so widening it later is a type error everywhere it matters,
 * not a silent behaviour change.
 */
export type FiscalFailMode = 'block';

/**
 * Which receipt the printer gets.
 *
 * `local` — our ESC/POS layout plus a fiscal block (number, date, tax QR).
 * `provider` — the provider's own pre-rendered text, fetched once at
 * fiscalisation time and stored on the ledger row; the till prints it verbatim
 * and falls back to `local` whenever the text could not be fetched.
 */
export type FiscalReceiptSource = 'local' | 'provider';

/** Characters per line the provider renders at: 32 = 58mm roll, 48 = 80mm. */
export type FiscalReceiptWidth = 32 | 48;
export const FISCAL_RECEIPT_WIDTHS: readonly FiscalReceiptWidth[] = [32, 48];

/** One tax rate as the provider lists it — the letter the receipt prints next to a line. */
export interface FiscalTaxRate {
  /**
   * The provider's own id of the rate, as a string — what
   * `pos_fiscal_settings.default_tax_code` / `product.fiscal_tax_code` hold,
   * so the till can find the letter for the code it sells under.
   */
  code: string;
  /** The letter on the receipt (рядок 11): «А», «Б», … */
  symbol: string;
  label: string;
  /** Percent, e.g. 20. */
  rate: number;
  no_vat: boolean;
  /**
   * The retail excise row (track ДК, ДК4): printed next to an excise line's
   * VAT letter and in the tax summary, never a line's own letter. Absent on
   * every VAT row and from a provider without one.
   */
  excise?: boolean;
  is_default: boolean;
}

/**
 * What the provider knows about the store that the receipt must carry
 * (Положення № 13, розділ II п. 2). Provider-neutral; every field nullable
 * because a provider may not expose it. Fetched online, cached in
 * `pos_fiscal_settings.requisites`, shipped to the till in the auth blob.
 */
export interface FiscalRequisites {
  /** Рядок 1 and 4/5: the legal entity. */
  organization: {
    name: string | null;
    edrpou: string | null;
    /** ІПН платника ПДВ when `is_vat`, otherwise the taxpayer number for «ІД». */
    tax_number: string | null;
    is_vat: boolean | null;
  };
  /** Рядки 2–3: the point of sale as registered (20-ОПП). */
  point: {
    name: string | null;
    address: string | null;
  };
  /** Рядок 34 (+ the register's own name/address, when they differ from the point's). */
  register: {
    fiscal_number: string | null;
    title: string | null;
    address: string | null;
  };
  taxes: FiscalTaxRate[];
}

/**
 * A `pos_fiscal_settings` row, secrets still encrypted — or, for register 2..
 * (`register_no`), a `pos_fiscal_registers` row read into the same shape, with
 * offline mode off and no holder (POS_DUAL_REGISTER.md §4.1).
 */
export interface PosFiscalSettings {
  store_id: number;
  /** 1 = `pos_fiscal_settings`; N ≥ 2 = `pos_fiscal_registers`. */
  register_no: number;
  /** The owner's name for a register 2.. («Бар · ФОП Петренко»); null for register 1. */
  label: string | null;
  enabled: boolean;
  provider: FiscalProviderId | null;
  config: Record<string, unknown>;
  secrets_encrypted: Buffer | null;
  secrets_key_version: number | null;
  default_tax_code: string | null;
  auto_open_shift: boolean;
  fail_mode: FiscalFailMode;
  receipt_source: FiscalReceiptSource;
  receipt_width: FiscalReceiptWidth;
  /**
   * Sell from a reserve of tax-office offline codes when the provider is
   * unreachable (TechDocs/prro/POS_FISCAL_OFFLINE.md). Only meaningful — and only
   * accepted — for a provider whose adapter declares `offline`.
   */
  offline_mode: boolean;
  /** How many free offline codes the refill cron keeps in the pool. */
  offline_codes_target: number;
  /**
   * ФН ПРРО as the provider reports it (`registerState().fiscalNumber`), cached
   * because offline there is nobody to ask — it is the `fn` of the tax-office
   * check link we build ourselves for an offline receipt (`taxUrl.ts`).
   */
  register_fiscal_number: string | null;
  /** The provider's view of the store, cached — see `FiscalRequisites`. */
  requisites: FiscalRequisites | null;
  requisites_fetched_at: Date | null;
  /**
   * The one till that currently owns this store's register (POS_FISCAL_OFFLINE.md
   * §3а). Null = free. Enforced only while `offline_mode` is on.
   */
  holder_device_id: string | null;
  holder_name: string | null;
  holder_since: Date | null;
  holder_last_seen_at: Date | null;
  /** A pending "hand the register to me" request from another till. */
  handover_device_id: string | null;
  handover_name: string | null;
  handover_requested_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export const OFFLINE_CODES_TARGET_MIN = 50;
export const OFFLINE_CODES_TARGET_MAX = 2000;
export const OFFLINE_CODES_TARGET_DEFAULT = 200;

/**
 * The wire shape — never carries secret material.
 *
 * `secrets_set` lists the credential keys that currently hold a value, the
 * generalisation of the `*_set: boolean` pattern in `toSettingsView`
 * (`src/users/settings.controller.ts`). It is a list rather than a fixed record
 * because which keys exist is the provider adapter's business (phase 2): the
 * settings form is generated from the adapter's declarative `secretKeys` and
 * marks each one set or unset by membership here.
 */
export interface FiscalSettingsView {
  enabled: boolean;
  provider: FiscalProviderId | null;
  config: Record<string, unknown>;
  secrets_set: string[];
  default_tax_code: string | null;
  auto_open_shift: boolean;
  fail_mode: FiscalFailMode;
  receipt_source: FiscalReceiptSource;
  receipt_width: FiscalReceiptWidth;
  offline_mode: boolean;
  offline_codes_target: number;
  /** Whether the chosen provider's adapter can work offline at all. */
  offline_capable: boolean;
  /**
   * Whether the adapter renders the provider's own receipt text
   * (`renderReceipt`). Without it `receipt_source = 'provider'` changes
   * nothing — the till falls back to our layout — so the host hides the choice.
   */
  receipt_text_capable: boolean;
  /** The provider's view of the store, as last fetched; null until the first online contact. */
  requisites: FiscalRequisites | null;
  requisites_fetched_at: string | null;
  updated_at: string | null;
  /** Which register this view is (1 unless a register 2.. was asked for). */
  register_no?: number;
  /** The owner's name for a register 2... */
  label?: string | null;
  /**
   * On register 1's view only: the store's further registers (ДК1), so one
   * read tells the owner's screen whether there is a «Каса 2» tab to draw.
   */
  extra_registers?: FiscalRegisterSummary[];
}

/** One further register of a store, as register 1's settings view lists it. */
export interface FiscalRegisterSummary {
  register_no: number;
  label: string | null;
  enabled: boolean;
  provider: FiscalProviderId;
  /** Credentials stored (some key set). */
  configured: boolean;
}

/**
 * Patch body for `PATCH /api/pos/fiscal/settings`.
 *
 * Secret semantics, matching the LIVE settings rule:
 *   - key absent, or an empty string → leave the stored value alone;
 *   - `null` → clear that credential;
 *   - non-empty string → set it.
 */
export interface FiscalSettingsPatch {
  enabled?: boolean;
  provider?: FiscalProviderId | null;
  config?: Record<string, unknown>;
  secrets?: Record<string, string | null>;
  default_tax_code?: string | null;
  auto_open_shift?: boolean;
  receipt_source?: FiscalReceiptSource;
  receipt_width?: FiscalReceiptWidth;
  offline_mode?: boolean;
  offline_codes_target?: number;
  /** Register 2.. only: the owner's name for it. */
  label?: string | null;
}

/** Everything an adapter needs to talk to a provider on a store's behalf. */
export interface FiscalCredentials {
  provider: FiscalProviderId;
  /** Non-secret, provider-shaped. */
  config: Readonly<Record<string, unknown>>;
  /** Decrypted credential bag. Never logged, never serialised to a response. */
  secrets: Readonly<Record<string, string>>;
}

// ── The provider contract ───────────────────────────────────────────────────

/**
 * An authenticated provider session — a Checkbox cashier JWT, a Вчасно device
 * token, whatever the adapter needs to carry between calls.
 *
 * Opaque on purpose, with a `meta` bag: Вчасно's local Device Manager base URL
 * belongs there, Checkbox's JWT in `token`. The orchestrator caches this and
 * never looks inside it.
 */
export interface FiscalSession {
  /**
   * An empty string means the provider has no session at all: Cashalot's WEB
   * API carries the credentials in every request, so its `signIn` only checks
   * them (TechDocs/prro/cashalot/POS_FISCAL_CASHALOT.md §4.2 п. 1). Nothing in
   * the generic layer reads `token`, only `expiresAt`.
   */
  token: string;
  expiresAt: Date | null;
  meta?: Record<string, unknown>;
}

/** One line of a fiscal document. */
export interface FiscalDocLine {
  name: string;
  /**
   * Thousandths of the unit the price is for — 1 pc = 1000.
   *
   * Thousandths is the common ПРРО convention (Checkbox happens to want exactly
   * this), so the contract carries it rather than baking one provider's ×1000
   * into every adapter. `pos_sale_items.quantity` stays an INTEGER count of
   * base units: a weighed line (migration 075) is grams at a price per
   * kilogram, so 350 g is `quantityMilli` 350 — no schema change was needed
   * here, only `price_per` on the line (TechDocs/grocery/G4_WEIGHED.md).
   */
  quantityMilli: number;
  /** Pre-discount price of one unit — per piece, or per kg/l on a weighed line. */
  unitPriceCents: number;
  /** Post-discount line total — what the customer actually pays for this line. */
  lineTotalCents: number;
  discountCents: number;
  /** Resolved `COALESCE(product.fiscal_tax_code, settings.default_tax_code)`. */
  taxCode: string | null;
  barcode: string | null;
  uktzed: string | null;
  /** Our sale-item id, so a return line can be traced back to what it undoes. */
  sourceLineRef: string | null;
  /**
   * An excise line (track ДК, ДК4): beer, alcohol — the store's excise rate is
   * added to its letters. Optional: a document stored before ДК4 has none,
   * and `retryOne` re-sends such payloads verbatim.
   */
  excise?: boolean;
  /**
   * The excise stamps of the goods on this line — one per bottle sold whole,
   * or the stamp of the bottle a first pour opened (ДК5). Optional, like
   * `excise`; an adapter that cannot carry them sends none.
   */
  exciseLabels?: string[];
  /**
   * The unit `quantityMilli` counts in — `pos_sale_items.unit` (`шт`, `г`,
   * `мл`). Optional: a document stored before contract v2 has none, and
   * `retryOne` re-sends such payloads verbatim, so an adapter must cope with
   * its absence (a ДПС provider then sends no unit fields at all). Checkbox
   * does not read it.
   */
  unit?: string;
}

export interface FiscalDocPayment {
  method: 'cash' | 'card' | 'qr';
  amountCents: number;
  providerRef?: string | null;
  /**
   * The means of payment (рядок 19) where `method` does not say it: a card the
   * buyer paid with on the store's website (track ОП, §16). Absent on every
   * other payment and every older stored payload — such a document is exactly
   * what it was.
   */
  means?: 'internet_acquiring';
}

/**
 * The cash part of the document was rounded (Постанова НБУ № 25, пп. 4 / 4-1;
 * TechDocs/POS_CASH_ROUNDING.md). Present only when the rounding is non-zero:
 * a document without it is exactly what it was before rounding existed.
 *
 * `totalCents` and the lines stay what the goods came to — the provider adds
 * the «Заокруглення» row itself; `amountCents` is ours, signed, kept so the
 * provider's own figure can be checked against it.
 */
export interface FiscalCashRounding {
  /** 10 = п. 4, 50 = п. 4-1. */
  step: 10 | 50;
  amountCents: number;
}

interface FiscalDocBase {
  /**
   * OUR idempotency key. The adapter MUST forward it as the provider's own
   * document id (Checkbox: `ReceiptSellPayload.id`, "Обов'язково вкажіть
   * унікальний UUID чеку"). This is what lets a timed-out retry come back as
   * `duplicate` instead of fiscalising the same sale twice.
   *
   * For a ДПС-format provider (Cashalot) it is the `UID` in the ROOT of the
   * request, by which the provider refuses a repeat (`DuplicatedRequestUid`)
   * — not `CHECKHEAD.UID`; there the adapter finds the existing document's
   * number itself for `existingProviderDocId`.
   */
  requestId: string;
  /** Our receipt number, e.g. `R-00042`. Informational for the provider. */
  ourNumber: string;
  cashierName: string;
}

export interface FiscalSaleDoc extends FiscalDocBase {
  kind: 'sale';
  lines: FiscalDocLine[];
  payments: FiscalDocPayment[];
  totalCents: number;
  discountCents: number;
  note?: string | null;
  /** For a provider-delivered electronic receipt, when the customer has one. */
  customerPhone?: string | null;
  /** Set when the cash part was rounded; absent on every older stored payload. */
  cashRounding?: FiscalCashRounding | null;
  /**
   * Set when the document belongs to a prepayment chain (a «внесок» toward
   * goods taken «під запис», TechDocs/grocery/G3_DEBTS.md §11 «Крок 2»). Only
   * a provider with `prepaymentChain` takes one; absent on every other
   * document, which is then exactly what it always was.
   */
  chain?: FiscalChainStep | null;
}

/**
 * One document of a prepayment chain: money toward goods, registered as
 * «чеки передплати» until the rest is paid by a «чек післяплати».
 *
 * The meaning of `lines` and `totalCents` is the same for both steps, and it
 * is what lets the adapter tell one document from the other:
 *   · `lines` are the chain's goods, each at what is still to be paid for it
 *     BEFORE this document — so their sum is what the chain is still owed;
 *   · `totalCents` is what this document pays: below that sum it is one more
 *     prepayment, equal to it it is the after-payment that closes the chain.
 * `payments` are what was handed over, exactly as for a sale (cash with its
 * rounding, `cashRounding`).
 */
export interface FiscalChainStep {
  /**
   * OUR number for the chain. The provider takes it as the chain's own
   * (Checkbox's `custom_relation_id` becomes `pre_payment_relation_id` —
   * sandbox run of 2026-10-25, answer 1), so it is known before any answer.
   */
  relationId: string;
  /**
   * `open` — the first prepayment: the chain is created for `lines`.
   * `pay` — a further document of an open chain: the provider takes the goods
   * from the chain, and must find exactly the sum of `lines` left to pay.
   */
  op: 'open' | 'pay';
}

export interface FiscalRefundDoc extends FiscalDocBase {
  kind: 'refund';
  lines: FiscalDocLine[];
  /** A cash refund pays out the sum AFTER rounding — `totalCents + cashRounding.amountCents`. */
  payments: FiscalDocPayment[];
  totalCents: number;
  discountCents: number;
  note?: string | null;
  customerPhone?: string | null;
  cashRounding?: FiscalCashRounding | null;
  /** Provider doc id of the sale being returned (Checkbox `related_receipt_id`). */
  relatedProviderDocId: string;
  relatedOurNumber: string;
}

/** Cash in/out — службове внесення / видача. Has no sale behind it. */
export interface FiscalServiceDoc extends FiscalDocBase {
  kind: 'service_in' | 'service_out';
  amountCents: number;
}

export type FiscalDoc = FiscalSaleDoc | FiscalRefundDoc | FiscalServiceDoc;

/** The normalised result every provider must produce. */
/**
 * One tax row of a registered document (`CHECKTAX`), as the paper prints it:
 * «ПДВ А 20 %» / «Акциз Г 5 %» and the sum (track ДК, ДК4). What the tax
 * office was told — the receipt prints it rather than its own arithmetic.
 */
export interface FiscalTaxLine {
  kind: 'vat' | 'excise';
  name: string;
  letter: string;
  /** Percent. */
  rate: number;
  amount_cents: number;
}

export interface FiscalResult {
  providerDocId: string;
  /** Фіскальний номер. */
  fiscalCode: string | null;
  /** ISO-8601. */
  fiscalDate: string | null;
  /** cabinet.tax.gov.ua verification link, when the provider gives one. */
  taxUrl: string | null;
  /** The string to encode as a QR — NOT an image. */
  qrPayload: string | null;
  vatCents: number | null;
  /**
   * Every tax row the document registered, where the adapter builds or reads
   * them (Cashalot); absent elsewhere (Checkbox), and then the paper falls
   * back to `vatCents` and its own letters.
   */
  taxRows?: FiscalTaxLine[];
  /**
   * The provider's own pre-rendered plain-text receipt, or null.
   *
   * Nullable because not every provider offers one; that is exactly the seam
   * that lets the print-source decision stay open until phase 8.
   */
  receiptText: string | null;
  /**
   * Контрольне число of an offline document — computed by the provider when
   * it accepts a `registerSaleOffline`, null for online documents. The till
   * cannot compute it itself (POS_FISCAL_OFFLINE.md, «Контрольне число»).
   */
  controlNumber: string | null;
  /**
   * The rounding the provider itself applied, in kopecks, when it reports one
   * (Checkbox `round_sum`). Optional: only compared against ours and logged,
   * never trusted over it — see `noteRoundingMismatch` in fiscal.service.ts.
   */
  roundingCents?: number | null;
  /**
   * `provider_offline`: the PROVIDER registered the document in its own
   * offline session (Cashalot does this by itself when the tax office is
   * down) — the fiscal number is final, the document reaches the tax office
   * later, and the paper must say «ОФЛАЙН». Absent means online; Checkbox never
   * sets it, because its offline documents are ours (`registerSaleOffline`)
   * and already carry `mode = 'offline'` on the ledger row.
   */
  mode?: FiscalResultMode;
  /** Stored verbatim in `pos_fiscal_receipts.response_payload` for support. */
  raw: unknown;
}

export type FiscalResultMode = 'online' | 'provider_offline';

/** What `normalizeConfig` is told besides the new config. */
export interface FiscalConfigContext {
  /** The config stored before this save, or null when the provider changes with it. */
  previous: Readonly<Record<string, unknown>> | null;
  /** Whether a shift is live for the store (`pos_fiscal_shifts` opening/open/closing). */
  shiftOpen: boolean;
  /**
   * Documents of the store still to be delivered — `pending`/`failed` rows
   * the retry cron will send again. A retry re-sends the STORED payload under
   * the CURRENT config, so a provider whose config decides what a document is
   * (Cashalot's `testing`) refuses that change while this is above zero.
   */
  pendingDocuments?: number;
}

export type FiscalShiftStatus = 'open' | 'closed';

export interface FiscalShiftState {
  providerShiftId: string;
  status: FiscalShiftStatus;
  openedAt: string | null;
  /** Provider-side auto-close deadline, when it supports one. */
  autoCloseAt: string | null;
  raw?: unknown;
}

export interface FiscalShiftClosed extends FiscalShiftState {
  status: 'closed';
  closedAt: string | null;
  zReport: unknown;
  zReportText: string | null;
}

export interface FiscalReport {
  text: string | null;
  raw: unknown;
}

/**
 * What resetting the provider's own copy of the register's state did
 * (`FiscalProvider.resetRegister`). A shift that was open at the tax office is
 * closed by it, with a Z-report when one was due.
 */
export interface FiscalRegisterReset {
  shiftClosed: boolean;
  zReport: unknown;
  zReportText: string | null;
  raw: unknown;
}

/** Cheap credential check for the settings screen's "Перевірити зʼєднання". */
export interface FiscalProbe {
  ok: boolean;
  cashierName: string | null;
  cashRegister: string | null;
  /** Provider's view of the shift, when the probe can see it without cost. */
  shiftOpen: boolean | null;
  message: string | null;
}

export type FiscalRenderFormat = 'text' | 'html' | 'png' | 'pdf' | 'xml' | 'qrcode';

export interface FiscalRendering {
  format: FiscalRenderFormat;
  contentType: string;
  /** Text formats come back as a string, binary ones as a Buffer. */
  body: string | Buffer;
}

/** Declares one credential field, so the settings form needs no per-provider UI. */
export interface FiscalSecretKeySpec {
  key: string;
  label: string;
  required: boolean;
  kind: 'text' | 'password' | 'file';
  hint?: string;
}

export interface FiscalCallCtx {
  storeId: number;
  creds: FiscalCredentials;
  session: FiscalSession;
  /** `X-Client-Name` / `X-Client-Version`, so providers can see who called. */
  clientName: string;
  clientVersion: string;
  /**
   * One deadline shared by the whole fiscal phase of a request.
   *
   * Non-optional deliberately: the till's axios client gives up at 15s, so a
   * server still working past that fiscalises a sale the cashier already saw
   * fail. Making this required means nobody can forget to pass it.
   */
  signal: AbortSignal;
  /**
   * Characters per line for a text render the provider makes for us (X/Z
   * reports): the store's `receipt_width`, so the report fits its roll when
   * printed. Optional; an adapter that cannot honour it ignores it.
   */
  textWidth?: number;
}

/**
 * What every ПРРО provider must implement.
 *
 * Shaped by three providers, not one. The calls a given provider cannot make
 * are expressed by an optional method (`renderReceipt`), not by a stub that
 * pretends.
 */
export interface FiscalProvider {
  readonly id: FiscalProviderId;
  readonly title: string;
  /** Drives a generic credentials form — no provider-specific UI code. */
  readonly secretKeys: readonly FiscalSecretKeySpec[];

  /** Never mutates anything; safe to call from a settings screen. */
  probe(creds: FiscalCredentials, signal: AbortSignal): Promise<FiscalProbe>;

  /**
   * What the receipt has to say about the store, as the provider knows it.
   *
   * A read; called while online (shift open, the pool refill, the owner's
   * connection test) and cached — offline nobody can be asked, and that is
   * exactly when the till prints from the cache.
   */
  fetchRequisites(ctx: FiscalCallCtx): Promise<FiscalRequisites>;

  signIn(creds: FiscalCredentials, signal: AbortSignal): Promise<FiscalSession>;
  signOut(ctx: FiscalCallCtx): Promise<void>;

  /**
   * The PROVIDER's view of the shift — the source of truth.
   *
   * The orchestrator reconciles `pos_fiscal_shifts` to this, never the reverse:
   * Вчасно's Device Manager can open a shift we know nothing about, and a
   * design that trusted our own table would desync permanently.
   */
  getShift(ctx: FiscalCallCtx): Promise<FiscalShiftState | null>;
  openShift(ctx: FiscalCallCtx, opts?: { autoCloseAt?: Date }): Promise<FiscalShiftState>;
  closeShift(ctx: FiscalCallCtx): Promise<FiscalShiftClosed>;
  xReport(ctx: FiscalCallCtx): Promise<FiscalReport>;

  registerSale(ctx: FiscalCallCtx, doc: FiscalSaleDoc): Promise<FiscalResult>;
  registerRefund(ctx: FiscalCallCtx, doc: FiscalRefundDoc): Promise<FiscalResult>;
  registerService(ctx: FiscalCallCtx, doc: FiscalServiceDoc): Promise<FiscalResult>;

  /**
   * Re-read a document we may or may not have successfully created.
   *
   * The recovery path for `duplicate`: the provider already has our
   * `requestId`, so we fetch what it made instead of sending it again.
   */
  fetchDocument(ctx: FiscalCallCtx, providerDocId: string): Promise<FiscalResult | null>;

  /**
   * Optional: check and normalise the provider's own `config` before the
   * owner's save is stored — e.g. Cashalot's tax table, which must not change
   * inside an open shift (TechDocs/prro/cashalot/POS_FISCAL_CASHALOT.md §4.2
   * п. 4). Called only when the save carries `config`; a throw becomes a 400
   * with the thrown message, so it must be written for the owner.
   */
  normalizeConfig?(
    next: Readonly<Record<string, unknown>>,
    ctx: FiscalConfigContext
  ): Record<string, unknown>;

  /**
   * Optional: throw away the provider's OWN copy of the register's state and
   * read it again from the tax office — Cashalot's `Cleanup`, the cure its
   * spec gives for `InconsistentRegistrarState` (the same register used on a
   * second device). Destructive at the provider: its unsent offline documents
   * are deleted and an open shift is closed. Takes the credentials like
   * `probe`, because a register that drifted may be one not switched on yet;
   * the owner calls it, never the orchestrator.
   */
  resetRegister?(creds: FiscalCredentials, signal: AbortSignal): Promise<FiscalRegisterReset>;

  /**
   * Optional: only some providers render receipts for us.
   *
   * `opts.width` is the character width for text renders — the store's
   * `receipt_width`. Adapters that cannot honour it ignore it.
   */
  renderReceipt?(
    ctx: FiscalCallCtx,
    providerDocId: string,
    format: FiscalRenderFormat,
    opts?: FiscalRenderOptions
  ): Promise<FiscalRendering | null>;

  /**
   * Optional: the provider supports the tax office's offline mode.
   *
   * Absent ⇒ the store's `offline_mode` cannot be switched on and the whole
   * offline machinery (code pool, register holder, replay) stays dormant for
   * it. Modelled on Checkbox's API; see TechDocs/prro/POS_FISCAL_OFFLINE.md §2.
   */
  readonly offline?: FiscalOfflineOps;

  /**
   * Optional: the provider keeps prepayment chains (Checkbox's
   * `/prepayment-receipts`, TechDocs/prro/checkbox/api/prepayment.md).
   *
   * Present ⇒ `registerSale` takes a document with `chain` and registers it as
   * a chain document; these are the reads and the return around it. Absent ⇒
   * a «внесок» in a store with this provider is refused before anything is
   * written (`prepay_needs_chain`), as it was before step 2.
   */
  readonly prepaymentChain?: FiscalPrepaymentChainOps;
}

// ── Prepayment chains ───────────────────────────────────────────────────────

/** A chain as the provider sees it. */
export interface FiscalChainState {
  relationId: string;
  /** `open` = partly paid; `paid` = the after-payment is in; `returned` = given back. */
  status: 'open' | 'paid' | 'returned';
  totalCents: number;
  paidCents: number;
  /** What the provider still expects — the sum an after-payment must bring. */
  leftCents: number;
  /** Provider ids of the chain's documents in order: the prepayments, then the after-payment. */
  documents: string[];
  /** Once returned: the provider id of each document → its return document. */
  returns: Record<string, string>;
  raw: unknown;
}

/** One return document of a returned chain and the chain document it undoes. */
export interface FiscalChainReturn {
  relatedProviderDocId: string;
  result: FiscalResult;
}

export interface FiscalPrepaymentChainOps {
  /** The chain under OUR number, or null when the provider has none. A read. */
  getChain(ctx: FiscalCallCtx, relationId: string): Promise<FiscalChainState | null>;
  /**
   * Return the WHOLE chain — the provider returns no part of one: one return
   * document per document of the chain, newest first. A chain that is
   * already returned answers with the returns it has.
   */
  returnChain(
    ctx: FiscalCallCtx,
    relationId: string,
    opts: { cashierName: string }
  ): Promise<FiscalChainReturn[]>;
}

export interface FiscalRenderOptions {
  width?: number;
}

// ── Offline capability ──────────────────────────────────────────────────────

/** What our side stamps on a document it registers offline. */
export interface OfflineStamp {
  /** An unused offline code from the pool — becomes the fiscal number. */
  fiscalCode: string;
  /** When the sale actually happened; must be ≥ the session's go-offline time. */
  fiscalDate: Date;
  /** Provider id of the previous document in the chain (sequence control). */
  previousDocId?: string;
}

/** One offline code as the provider hands it out. */
export interface OfflineCode {
  fiscalCode: string;
  serialId: number;
  createdAt: Date | null;
}

/** The provider's own view of its reserve (Checkbox `get-offline-codes-count`). */
export interface OfflineCodesCount {
  available: number;
  minimal: number;
  used: number;
  enough: boolean;
}

/** Whether the register is online, and whether *we* took it offline. */
export interface RegisterState {
  fiscalNumber: string;
  offline: boolean;
  /** `true` when the offline mode was entered by a `goOffline` call, not by the provider on a tax-office timeout. */
  manualOffline: boolean;
  raw?: unknown;
}

/**
 * `done` — the tax office answered and the codes are on the provider's side;
 * `timeout` — the request left, the tax office did not answer in time (codes may
 * still land later); `error` — nothing was requested.
 */
export type AskOfflineCodesStatus = 'done' | 'timeout' | 'error';

/**
 * The offline operations, in the order a session uses them:
 * `askOfflineCodes` + `getOfflineCodes` while online (refill), then
 * `goOffline` → `registerSaleOffline`… → `goOnline` on replay.
 */
export interface FiscalOfflineOps {
  registerState(ctx: FiscalCallCtx): Promise<RegisterState>;
  /** Consumes `fiscalCode`. `at` must be ≥ the last transaction the tax office received. */
  goOffline(ctx: FiscalCallCtx, at: Date, fiscalCode: string): Promise<{ transactionId: string | null }>;
  /** Asynchronous at the provider: poll `registerState` until `offline` is false. */
  goOnline(ctx: FiscalCallCtx): Promise<void>;
  /** Only works online. */
  askOfflineCodes(
    ctx: FiscalCallCtx,
    count: number
  ): Promise<{ status: AskOfflineCodesStatus; error: string | null }>;
  /** The provider's still-unused codes; works even while the tax office is down. */
  getOfflineCodes(ctx: FiscalCallCtx, count: number): Promise<OfflineCode[]>;
  offlineCodesCount(ctx: FiscalCallCtx): Promise<OfflineCodesCount>;
  registerSaleOffline(ctx: FiscalCallCtx, doc: FiscalSaleDoc, off: OfflineStamp): Promise<FiscalResult>;
  registerRefundOffline(
    ctx: FiscalCallCtx,
    doc: FiscalRefundDoc,
    off: OfflineStamp
  ): Promise<FiscalResult>;
}
