// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/fiscal/providers/checkbox/client.ts
//
// Raw HTTP transport for api.checkbox.in.ua. No FiscalError classification
// here — that is `./errors.ts`'s job, kept separate so this file stays a
// faithful, boring mirror of the wire protocol. Response types are narrow: only
// the fields an adapter method actually reads, not Checkbox's full schema (see
// src/__tests__/fixtures/checkbox/ for the full captured shapes).
//
// `signal` is always the caller's shared AbortSignal (never a fresh
// AbortSignal.timeout() of our own, unlike qr.service.ts) — see poll.ts's
// header comment for why.

const BASE_URL = 'https://api.checkbox.in.ua/api/v1';

export class CheckboxApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    readonly body: unknown
  ) {
    super(`Checkbox API ${status}${code ? ` (${code})` : ''}`);
    this.name = 'CheckboxApiError';
  }
}

interface RequestOpts {
  method: 'GET' | 'POST';
  path: string;
  signal: AbortSignal;
  licenseKey: string;
  clientName: string;
  clientVersion: string;
  token?: string;
  body?: unknown;
}

async function request<T>(opts: RequestOpts): Promise<T | null> {
  const res = await fetch(`${BASE_URL}${opts.path}`, {
    method: opts.method,
    headers: {
      'content-type': 'application/json',
      'x-license-key': opts.licenseKey,
      'x-client-name': opts.clientName,
      'x-client-version': opts.clientVersion,
      ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal,
  });
  // Some GETs (current shift, when none is open) legitimately answer 200 with
  // a bare `null` body — not an error, and not absent either.
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const code =
      json && typeof json === 'object' && 'code' in json
        ? String((json as { code: unknown }).code)
        : null;
    throw new CheckboxApiError(res.status, code, json);
  }
  return json as T | null;
}

// ── Response shapes — narrowed to what an adapter method reads ─────────────

export interface CheckboxCashierMe {
  full_name: string;
  organization?: { title?: string | null } | null;
}

export interface CheckboxShift {
  id: string;
  status: string;
  opened_at: string | null;
}

export interface CheckboxZReportRef {
  id: string;
  fiscal_code: string | null;
}

export interface CheckboxShiftShort {
  id: string;
  status: string;
  opened_at: string | null;
  closed_at: string | null;
  initial_transaction: { response_error_message?: string | null } | null;
  closing_transaction: { response_error_message?: string | null } | null;
  z_report: CheckboxZReportRef | null;
}

export interface CheckboxReceipt {
  id: string;
  status: 'CREATED' | 'DONE' | 'ERROR' | 'CANCELLATION' | 'CANCELLED';
  fiscal_code: string | null;
  fiscal_date: string | null;
  tax_url: string | null;
  /** Offline documents only — Checkbox computes it on `sell-offline`. */
  control_number?: string | null;
  is_created_offline?: boolean;
  is_sent_dps?: boolean;
  transaction: { id?: string; response_error_message?: string | null } | null;
  /**
   * `ReceiptModel` money fields, kopecks. Typed only as far as we read them:
   * `round_sum` is compared with our own rounding (its sign is not documented
   * — TechDocs/POS_CASH_ROUNDING.md, open question 2).
   */
  total_sum?: number | null;
  total_payment?: number | null;
  total_rest?: number | null;
  round_sum?: number | null;
  rounding_mode?: CheckboxRoundingMode | null;
  /**
   * Set on every receipt of a prepayment chain — the chain's number, which is
   * our own `custom_relation_id` (sandbox run of 2026-10-25, answer 1).
   */
  pre_payment_relation_id?: string | null;
  /** On a return receipt: the receipt it returns — how a chain's returns are told apart. */
  related_receipt_id?: string | null;
}

export interface CheckboxReport {
  id: string;
}

// ── Request payload shapes — built by payload.ts ────────────────────────────

export interface CheckboxGoodPayload {
  code: string;
  name: string;
  price: number;
  barcode?: string;
  uktzed?: string;
  tax?: number[];
  /** «Цифрове значення штрихового коду акцизної марки», one per stamp (ДК4). */
  excise_barcodes?: string[];
}

export interface CheckboxDiscountPayload {
  type: 'DISCOUNT';
  mode: 'VALUE';
  /** Same minor-unit (kopecks) convention as everything else — confirmed live. */
  value: number;
}

export interface CheckboxGoodItemPayload {
  good: CheckboxGoodPayload;
  quantity: number;
  discounts?: CheckboxDiscountPayload[];
  is_return?: boolean;
}

export interface CheckboxCashPayment {
  type: 'CASH';
  value: number;
}

export interface CheckboxCardPayment {
  type: 'CASHLESS';
  value: number;
  /**
   * The means of payment, from the closed list in `CardPaymentPayload.label`
   * (OpenAPI 2.106.4). Absent, Checkbox writes «Картка».
   */
  label?: 'Інтернет еквайринг';
}

export type CheckboxPayment = CheckboxCashPayment | CheckboxCardPayment;

/**
 * `RoundingModeEnum` (OpenAPI 2.106.4): «`ROUND_10` - заокруглення до 10
 * копійок (як було з полем rounding), `ROUND_50` - заокруглення до 50 копійок
 * (за правилами з 01.10.2025)». Replaces the deprecated boolean `rounding`.
 */
export type CheckboxRoundingMode = 'ROUND_10' | 'ROUND_50';

export interface CheckboxSellPayload {
  id: string;
  cashier_name?: string;
  goods: CheckboxGoodItemPayload[];
  payments: CheckboxPayment[];
  related_receipt_id?: string;
  rounding_mode?: CheckboxRoundingMode;
}

export interface CheckboxServicePayload {
  id: string;
  payment: CheckboxCashPayment;
}

// ── Prepayment chains (TechDocs/prro/checkbox/api/prepayment.md) ────────────

/**
 * `POST /prepayment-receipts` — opens a chain for these goods with a part of
 * their sum. On the receipt the goods are the real ones, with their prices
 * and discounts, and a `PRE_PAYMENT` discount «Залишок до сплати» brings it
 * down to the paid sum — not the wiki's one line «Передплата за замовленням
 * #N» (sandbox run of 2026-10-25). `payments` must stay below the goods'
 * total (`prepayment.sum_equals_total_sum`).
 */
export interface CheckboxPrepaymentPayload {
  id: string;
  cashier_name?: string;
  goods: CheckboxGoodItemPayload[];
  payments: CheckboxPayment[];
  rounding_mode?: CheckboxRoundingMode;
  /** 10..256 characters; a repeat is refused with `prepayment.relation_id_not_unique`. */
  custom_relation_id?: string;
}

/**
 * `POST /prepayment-receipts/{relation_id}` — «Створення додаткових чеків
 * передплати та чека післяплати» (OpenAPI 2.106.4). The sum decides which
 * (sandbox run of 2026-10-25, answers 2–4): below `left_to_pay` it is one
 * more prepayment; at or above it, the after-payment that closes the chain,
 * with change for the cash above it — and cash rounded under `rounding_mode`
 * closes it as a sale's does.
 */
export interface CheckboxChainPaymentPayload {
  id: string;
  cashier_name?: string;
  payments: CheckboxPayment[];
  rounding_mode?: CheckboxRoundingMode;
}

/** `POST /prepayment-receipts/{relation_id}/return` — always the WHOLE chain. */
export interface CheckboxChainReturnPayload {
  cashier_name?: string;
  rounding_mode?: CheckboxRoundingMode;
}

/** `PrePaymentReceiptStatus`. */
export type CheckboxPrepaymentStatus = 'PARTIAL_PAID' | 'FULL_PAID' | 'CANCELLED' | 'PARTIAL_CANCELLED';

/**
 * `GET /prepayment-receipts/{relation_id}` — `PrePaymentReceiptInfo`, narrowed.
 *
 * `receipt_chain` holds the ids (`receipts_chain`, beside it, the same
 * receipts in full). After a return `returned_receipts` stays EMPTY and
 * `paid_sum`/`left_to_pay` do not change; what says which return undid which
 * receipt is `returned_receipts_mapping` (sandbox run of 2026-10-25, answer 9).
 */
export interface CheckboxPrepaymentRelation {
  id: string;
  relation_id: string;
  paid_sum: number;
  total_sum: number;
  left_to_pay?: number | null;
  pre_payment_status: CheckboxPrepaymentStatus;
  receipt_chain: {
    pre_payment_receipts: string[];
    after_payment_receipt?: string | null;
    returned_receipts?: string[] | null;
    /** The id of each returned receipt → the id of its return receipt. */
    returned_receipts_mapping?: Record<string, string> | null;
  };
}

/** `POST /receipts/sell-offline` = `sell` + the two stamp fields (+ chain control). */
export interface CheckboxSellOfflinePayload extends CheckboxSellPayload {
  fiscal_code: string;
  /** ISO 8601 with offset — the moment the sale actually happened. */
  fiscal_date: string;
  previous_receipt_id?: string;
}

// ── Offline mode (TechDocs/prro/checkbox/api/cash-register.md) ──────────────────

/** `GET /cash-registers/info` — the offline fields plus what the receipt header prints. */
export interface CheckboxCashRegisterInfo {
  id: string;
  fiscal_number: string;
  offline_mode: boolean;
  /** `true` when *we* took it offline (`go-offline`), not a tax-office timeout. */
  stay_offline: boolean;
  has_shift?: boolean;
  title?: string | null;
  address?: string | null;
}

/** `GET /cash-registers/{id}` — narrowed to the legal entity and the point of sale. */
export interface CheckboxCashRegisterDetailed {
  id: string;
  fiscal_number: string;
  address?: string | null;
  branch?: {
    name?: string | null;
    address?: string | null;
    organization?: {
      title?: string | null;
      edrpou?: string | null;
      tax_number?: string | null;
      is_vat?: boolean | null;
    } | null;
  } | null;
}

/** One row of `GET /tax`. */
export interface CheckboxTax {
  code: number;
  label: string;
  symbol: string;
  rate: number;
  no_vat?: boolean;
  is_default?: boolean;
}

export interface CheckboxOfflineCode {
  fiscal_code: string;
  serial_id: number;
  cash_register_id?: string;
  created_at?: string | null;
}

export interface CheckboxOfflineCodesCount {
  available?: number;
  minimal?: number;
  default?: number;
  used?: number;
  enough_offline_codes: boolean;
}

/**
 * `ask-offline-codes?sync=true` answers `DONE` (the tax office got the
 * request), `TIMEOUT` (it did not answer in time), `ERROR`; `sync=false` would
 * answer a bare `OK` that only means "sent". We always ask synchronously.
 */
export interface CheckboxAskOfflineCodesResponse {
  status: 'DONE' | 'TIMEOUT' | 'ERROR' | 'OK' | string;
  error?: string | null;
}

export type CheckboxRenderFormat = 'text' | 'html' | 'png' | 'pdf' | 'xml' | 'qrcode';

interface AuthedOpts {
  token: string;
  licenseKey: string;
  signal: AbortSignal;
  clientName: string;
  clientVersion: string;
}

// ── Wire calls ───────────────────────────────────────────────────────────

export async function signInPinCode(
  licenseKey: string,
  pinCode: string,
  signal: AbortSignal,
  clientName: string,
  clientVersion: string
): Promise<{ access_token: string }> {
  const result = await request<{ access_token: string }>({
    method: 'POST',
    path: '/cashier/signinPinCode',
    signal,
    licenseKey,
    clientName,
    clientVersion,
    body: { pin_code: pinCode },
  });
  if (!result) throw new CheckboxApiError(502, null, result);
  return result;
}

export async function signOutRequest(opts: AuthedOpts): Promise<void> {
  await request({ method: 'POST', path: '/cashier/signout', ...opts });
}

export async function getMe(opts: AuthedOpts): Promise<CheckboxCashierMe> {
  const result = await request<CheckboxCashierMe>({ method: 'GET', path: '/cashier/me', ...opts });
  if (!result) throw new CheckboxApiError(502, null, result);
  return result;
}

export async function getCurrentShift(opts: AuthedOpts): Promise<CheckboxShift | null> {
  return request<CheckboxShift>({ method: 'GET', path: '/cashier/shift', ...opts });
}

export async function openShiftRequest(
  opts: AuthedOpts,
  autoCloseAt?: Date
): Promise<CheckboxShift> {
  const result = await request<CheckboxShift>({
    method: 'POST',
    path: '/shifts',
    ...opts,
    body: autoCloseAt ? { auto_close_at: autoCloseAt.toISOString() } : {},
  });
  if (!result) throw new CheckboxApiError(502, null, result);
  return result;
}

export async function getShiftShort(opts: AuthedOpts, shiftId: string): Promise<CheckboxShiftShort> {
  const result = await request<CheckboxShiftShort>({
    method: 'GET',
    path: `/shifts/short/${shiftId}`,
    ...opts,
  });
  if (!result) throw new CheckboxApiError(502, null, result);
  return result;
}

export async function closeShiftRequest(opts: AuthedOpts): Promise<void> {
  await request({ method: 'POST', path: '/shifts/close', ...opts, body: {} });
}

export async function sellReceipt(
  opts: AuthedOpts,
  payload: CheckboxSellPayload
): Promise<CheckboxReceipt> {
  const result = await request<CheckboxReceipt>({
    method: 'POST',
    path: '/receipts/sell',
    ...opts,
    body: payload,
  });
  if (!result) throw new CheckboxApiError(502, null, result);
  return result;
}

export async function serviceReceipt(
  opts: AuthedOpts,
  payload: CheckboxServicePayload
): Promise<CheckboxReceipt> {
  const result = await request<CheckboxReceipt>({
    method: 'POST',
    path: '/receipts/service',
    ...opts,
    body: payload,
  });
  if (!result) throw new CheckboxApiError(502, null, result);
  return result;
}

export async function sellReceiptOffline(
  opts: AuthedOpts,
  payload: CheckboxSellOfflinePayload
): Promise<CheckboxReceipt> {
  const result = await request<CheckboxReceipt>({
    method: 'POST',
    path: '/receipts/sell-offline',
    ...opts,
    body: payload,
  });
  if (!result) throw new CheckboxApiError(502, null, result);
  return result;
}

export async function prepaymentReceipt(
  opts: AuthedOpts,
  payload: CheckboxPrepaymentPayload
): Promise<CheckboxReceipt> {
  const result = await request<CheckboxReceipt>({
    method: 'POST',
    path: '/prepayment-receipts',
    ...opts,
    body: payload,
  });
  if (!result) throw new CheckboxApiError(502, null, result);
  return result;
}

export async function prepaymentChainReceipt(
  opts: AuthedOpts,
  relationId: string,
  payload: CheckboxChainPaymentPayload
): Promise<CheckboxReceipt> {
  const result = await request<CheckboxReceipt>({
    method: 'POST',
    path: `/prepayment-receipts/${encodeURIComponent(relationId)}`,
    ...opts,
    body: payload,
  });
  if (!result) throw new CheckboxApiError(502, null, result);
  return result;
}

export async function getPrepaymentRelation(
  opts: AuthedOpts,
  relationId: string
): Promise<CheckboxPrepaymentRelation | null> {
  try {
    return await request<CheckboxPrepaymentRelation>({
      method: 'GET',
      path: `/prepayment-receipts/${encodeURIComponent(relationId)}`,
      ...opts,
    });
  } catch (error) {
    if (error instanceof CheckboxApiError && error.status === 404) return null;
    throw error;
  }
}

/** One return receipt per receipt of the chain — never a part of it. */
export async function returnPrepaymentChain(
  opts: AuthedOpts,
  relationId: string,
  payload: CheckboxChainReturnPayload = {}
): Promise<CheckboxReceipt[]> {
  const result = await request<CheckboxReceipt[]>({
    method: 'POST',
    path: `/prepayment-receipts/${encodeURIComponent(relationId)}/return`,
    ...opts,
    body: payload,
  });
  return Array.isArray(result) ? result : [];
}

export async function getCashRegisterInfo(opts: AuthedOpts): Promise<CheckboxCashRegisterInfo> {
  const result = await request<CheckboxCashRegisterInfo>({
    method: 'GET',
    path: '/cash-registers/info',
    ...opts,
  });
  if (!result) throw new CheckboxApiError(502, null, result);
  return result;
}

export async function getCashRegisterDetailed(
  opts: AuthedOpts,
  cashRegisterId: string
): Promise<CheckboxCashRegisterDetailed> {
  const result = await request<CheckboxCashRegisterDetailed>({
    method: 'GET',
    path: `/cash-registers/${encodeURIComponent(cashRegisterId)}`,
    ...opts,
  });
  if (!result) throw new CheckboxApiError(502, null, result);
  return result;
}

export async function getTaxes(opts: AuthedOpts): Promise<CheckboxTax[]> {
  const result = await request<CheckboxTax[]>({ method: 'GET', path: '/tax', ...opts });
  return Array.isArray(result) ? result : [];
}

export async function goOfflineRequest(
  opts: AuthedOpts,
  body: { go_offline_date: string; fiscal_code: string }
): Promise<{ status: string; id?: string | null }> {
  const result = await request<{ status: string; id?: string | null }>({
    method: 'POST',
    path: '/cash-registers/go-offline',
    ...opts,
    body,
  });
  return result ?? { status: 'ok', id: null };
}

export async function goOnlineRequest(opts: AuthedOpts): Promise<{ status: string }> {
  const result = await request<{ status: string }>({
    method: 'POST',
    path: '/cash-registers/go-online',
    ...opts,
    body: {},
  });
  return result ?? { status: 'ok' };
}

export async function askOfflineCodesRequest(
  opts: AuthedOpts,
  count: number
): Promise<CheckboxAskOfflineCodesResponse> {
  const result = await request<CheckboxAskOfflineCodesResponse>({
    method: 'GET',
    path: `/cash-registers/ask-offline-codes?count=${count}&sync=true`,
    ...opts,
  });
  if (!result) throw new CheckboxApiError(502, null, result);
  return result;
}

export async function getOfflineCodesRequest(
  opts: AuthedOpts,
  count: number
): Promise<CheckboxOfflineCode[]> {
  const result = await request<CheckboxOfflineCode[]>({
    method: 'GET',
    path: `/cash-registers/get-offline-codes?count=${count}`,
    ...opts,
  });
  return Array.isArray(result) ? result : [];
}

export async function getOfflineCodesCountRequest(
  opts: AuthedOpts
): Promise<CheckboxOfflineCodesCount> {
  const result = await request<CheckboxOfflineCodesCount>({
    method: 'GET',
    path: '/cash-registers/get-offline-codes-count',
    ...opts,
  });
  if (!result) throw new CheckboxApiError(502, null, result);
  return result;
}

export async function getReceipt(opts: AuthedOpts, receiptId: string): Promise<CheckboxReceipt | null> {
  try {
    return await request<CheckboxReceipt>({ method: 'GET', path: `/receipts/${receiptId}`, ...opts });
  } catch (error) {
    if (error instanceof CheckboxApiError && error.status === 404) return null;
    throw error;
  }
}

/**
 * `width` — characters per line for the text render (Checkbox: 10..250,
 * default 42). Sent only when given, so non-text formats keep the plain URL.
 */
export async function getReceiptRendering(
  opts: AuthedOpts,
  receiptId: string,
  format: CheckboxRenderFormat,
  render: { width?: number } = {}
): Promise<{ contentType: string; body: string | Buffer } | null> {
  const query = render.width ? `?width=${Math.trunc(render.width)}` : '';
  const res = await fetch(`${BASE_URL}/receipts/${receiptId}/${format}${query}`, {
    method: 'GET',
    headers: {
      'x-license-key': opts.licenseKey,
      'x-client-name': opts.clientName,
      'x-client-version': opts.clientVersion,
      authorization: `Bearer ${opts.token}`,
    },
    signal: opts.signal,
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new CheckboxApiError(res.status, null, await res.text().catch(() => null));
  const contentType = res.headers.get('content-type') ?? 'application/octet-stream';
  const isBinary = format === 'png' || format === 'pdf';
  const body = isBinary ? Buffer.from(await res.arrayBuffer()) : await res.text();
  return { contentType, body };
}

export async function createXReport(opts: AuthedOpts): Promise<CheckboxReport> {
  const result = await request<CheckboxReport>({ method: 'POST', path: '/reports', ...opts, body: {} });
  if (!result) throw new CheckboxApiError(502, null, result);
  return result;
}

/**
 * `width` — characters per line (Checkbox: 10..250, its default 42, which
 * wraps on a 58 mm roll of 32). Absent = Checkbox's default.
 */
export async function getReportText(opts: AuthedOpts, reportId: string, width?: number): Promise<string> {
  const query = width ? `?width=${Math.min(250, Math.max(10, Math.trunc(width)))}` : '';
  const res = await fetch(`${BASE_URL}/reports/${reportId}/text${query}`, {
    method: 'GET',
    headers: {
      'x-license-key': opts.licenseKey,
      'x-client-name': opts.clientName,
      'x-client-version': opts.clientVersion,
      authorization: `Bearer ${opts.token}`,
    },
    signal: opts.signal,
  });
  if (!res.ok) throw new CheckboxApiError(res.status, null, await res.text().catch(() => null));
  return res.text();
}
