// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * A card terminal running SSI's payment application on the desktop till —
 * monobank, PUMB (Verifone X990 / X990 Pro+, Newland 950), Pivdennyi,
 * Ukreximbank, A-Bank's Android terminals — reached over Wi-Fi/LAN by SSI's
 * «ECR JSON» protocol (TechDocs/POS_CARD_TERMINAL_SSI.md).
 *
 * The network is the desktop shell's (`src-tauri/src/hardware/ssi_terminal.rs`,
 * reached through `ssiTerminal` from `@pos/platform`), so it ships only with a
 * POS Release. This module keeps the setting, reads the terminal's answers into
 * the till's words and hands the payment screen a `CardTerminal` through the
 * host's `checkout.cardTerminal` slot.
 */

import {
  formatUah,
  getMeta,
  setMeta,
  ssiTerminal,
  ssiTerminalInterrupt,
  type CardTerminal,
  type SsiTerminalMessage,
  type SsiTerminalOp,
  type SsiTerminalReply,
  type TerminalLastOperation,
  type TerminalOutcome,
} from '@pos/platform';

export const SSI_TERMINAL_META_KEY = 'cardTerminalSsi';
export const SSI_DEFAULT_PORT = 3000;
export const SSI_TERMINAL_TITLE = 'Термінал банку (SSI)';

/** Stored per computer — the terminal sits beside this till, not beside the store. */
export interface SsiTerminalSettings {
  enabled: boolean;
  host: string;
  port: number;
  /** Only for a terminal with several merchants; empty — the terminal's only one. */
  merchantId: string;
}

export const EMPTY_SSI_SETTINGS: SsiTerminalSettings = { enabled: false, host: '', port: SSI_DEFAULT_PORT, merchantId: '' };

export function normalizeSsiSettings(raw: unknown): SsiTerminalSettings {
  if (!raw || typeof raw !== 'object') return EMPTY_SSI_SETTINGS;
  const r = raw as Partial<SsiTerminalSettings>;
  const port = Number(r.port);
  const merchant = typeof r.merchantId === 'string' ? r.merchantId.trim() : '';
  return {
    enabled: r.enabled === true,
    host: typeof r.host === 'string' ? r.host.trim() : '',
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : SSI_DEFAULT_PORT,
    merchantId: merchantProblem(merchant) ? '' : merchant,
  };
}

export async function loadSsiSettings(): Promise<SsiTerminalSettings> {
  return normalizeSsiSettings(await getMeta<unknown>(SSI_TERMINAL_META_KEY));
}

export async function saveSsiSettings(settings: SsiTerminalSettings): Promise<void> {
  await setMeta(SSI_TERMINAL_META_KEY, normalizeSsiSettings(settings));
}

/** The same check Rust makes, so the form says it before any request. */
export function ssiHostProblem(host: string): string | null {
  const h = host.trim();
  if (!h) return 'Вкажіть IP-адресу термінала';
  const parts = h.split('.');
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p) || Number(p) > 255)) {
    return 'Вкажіть IP-адресу цифрами, наприклад 192.168.1.50';
  }
  const [a, b] = parts.map(Number);
  const local =
    a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
  return local ? null : 'Термінал має бути в локальній мережі (192.168.…, 10.…, 172.16–31.…)';
}

/** Rust's own rule for a merchant id; empty is fine (the terminal's only merchant). */
export function merchantProblem(id: string): string | null {
  const m = id.trim();
  if (!m) return null;
  return /^[A-Za-z0-9]{1,32}$/.test(m) ? null : 'Merchant ID — лише латинські літери й цифри';
}

function call(settings: SsiTerminalSettings, op: SsiTerminalOp): Promise<SsiTerminalReply> {
  return ssiTerminal(settings.host, settings.port, op);
}

function text(v: unknown): string {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
}

/** «24500» (kopecks, the protocol's minor units) → 24500; anything else null. */
export function minorUnits(v: unknown): number | null {
  const s = text(v).trim();
  return /^\d{1,12}$/.test(s) ? Number(s) : null;
}

/** The protocol's request-level error codes (clause 4.3.3), in the cashier's words. */
const ERROR_CODES: Record<string, string> = {
  E00: 'Термінал відмовив в операції',
  E01: 'Термінал не підтримує цю версію протоколу',
  E02: 'Термінал отримав пошкоджене повідомлення — спробуйте ще раз',
  E03: 'Термінал не зрозумів запит',
  E04: 'Терміналу бракує даних у запиті',
  E05: 'Термінал не підтримує оплату з каси — перевірте, чи банк увімкнув інтеграцію з касою',
  E07: 'Термінал не знає цього мерчанта — перевірте Merchant ID на «Обладнанні»',
  E08: 'Термінал уже не може перервати операцію',
  E09: 'Термінал відхилив формат запиту',
  E10: 'Немає зв’язку термінала з банком',
  E11: 'Помилка перевірки на терміналі',
  E12: 'Операцію скасовано',
  E13: 'Помилка MAC на терміналі — зверніться до банку',
  E14: 'Помилка ключів термінала — зверніться до банку',
  E15: 'Закрийте зміну (Z-звіт) на терміналі',
  E16: 'Помилка картки',
  E17: 'Помилка чипа картки',
  E18: 'У терміналі закінчився папір або несправний принтер',
  E19: 'Сума поза лімітом термінала',
  E21: 'Оплату не проведено',
};

/** `transactionResult` values (clause 4.3.2), in the cashier's words. */
const RESULT_TEXT: Record<string, string> = {
  FAILED: 'Оплату не проведено',
  TRY_AGAIN: 'Банк просить спробувати ще раз',
  TRY_AGAIN_PHONE: 'Банк просить спробувати ще раз (підтвердження на телефоні)',
  CARD_ERROR: 'Помилка картки',
  MESSAGE_ERROR: 'Помилка обміну з банком',
  NO_CONNECTION: 'Немає зв’язку термінала з банком',
  CONNECTION_ERROR: 'Помилка зв’язку термінала з банком',
  CONNECTION_TIMEOUT: 'Банк не відповів вчасно',
  INTERNAL_ERROR: 'Внутрішня помилка термінала',
  EMV_ERROR: 'Помилка чипа картки',
  INSUFFICIENT_BALANCE: 'Недостатньо коштів на картці',
  CARD_BLOCKED: 'Картку заблоковано',
  UNSUPPORTED_CARD: 'Картка не підтримується',
  DECLINED_ONLINE: 'Банк відхилив оплату',
  CARD_DECLINED_ONLINE: 'Картку відхилено',
  DECLINED_OFFLINE: 'Термінал відхилив оплату',
  FORCED_DECLINED_OFFLINE: 'Термінал відхилив оплату',
  KEY_ERROR: 'Помилка ключів термінала — зверніться до банку',
  BATCH_UPLOAD_NEEDED: 'Термінал просить вивантажити пакет операцій',
  BATCH_CLOSE_NEEDED: 'Закрийте зміну (Z-звіт) на терміналі',
  SIGNATURE_VERIFICATION_ERROR: 'Помилка перевірки підпису',
  PIN_ERROR: 'Невірний PIN',
  PRINTER_ERROR: 'Помилка принтера термінала',
};

const APPROVED = new Set(['APPROVED', 'APPROVED_ONLINE', 'APPROVED_OFFLINE']);
const CANCELLED = new Set(['CANCELLED', 'CANCELLED_BEFORE_START']);

/** «APPROVED-ONLINE» (the description's example) and «APPROVED_ONLINE» (its table) alike. */
export function verdictOf(p: Record<string, unknown>): string {
  return text(p.transactionResult).trim().toUpperCase().replace(/[-\s]/g, '_');
}

/** «Verifone X990» — for «Перевірити зв'язок». Linux and Android terminals answer differently. */
export function terminalName(m: SsiTerminalMessage | null): string | null {
  const p = m?.params ?? {};
  const model = p.terminalModel;
  if (typeof model === 'string' && model.trim()) return model.trim();
  if (model && typeof model === 'object') {
    const o = model as Record<string, unknown>;
    const name = [text(o.manufacturer || o.vendor), text(o.model || o.name)].filter(Boolean).join(' ').trim();
    if (name) return name;
  }
  return text(p.model).trim() || null;
}

/** What the till files on the card payment: enough to find it on the terminal again. */
export function providerRefOf(p: Record<string, unknown>): string {
  const parts = ['ssi', text(p.terminalId), text(p.invoiceNum), text(p.rrn)];
  return parts.join(':').slice(0, 120);
}

function cardSummary(p: Record<string, unknown>): string {
  const card = [text(p.binName) || text(p.bankName), text(p.pan)].filter(Boolean).join(' ');
  const code = text(p.authCode);
  return [card, code ? `код ${code}` : ''].filter(Boolean).join(' · ');
}

function errorText(m: SsiTerminalMessage): string {
  const code = text(m.errorCode);
  return ERROR_CODES[code] ?? (text(m.errorDescription).trim() || (code ? `Помилка термінала ${code}` : 'Оплату не проведено'));
}

function wrongAmount(took: number, asked: number): string {
  return `Термінал провів ${formatUah(took)} замість ${formatUah(asked)} — скасуйте цю операцію на терміналі й проведіть знову`;
}

const UNCONFIRMED_AMOUNT = 'Термінал не підтвердив суму оплати — перевірте операцію на терміналі';

/** The terminal's answer to a purchase — the refusal of the request, or its result — read for the payment screen. */
export function classifyPurchase(reply: SsiTerminalReply, askedCents: number): TerminalOutcome {
  if (!reply.sent) {
    if (reply.error === 'cancelled') return { kind: 'cancelled' };
    // Rust's own refusal while another operation holds the terminal.
    if (reply.error?.includes('попередню')) return { kind: 'busy' };
    return { kind: 'unreachable', message: reply.error ?? 'Термінал недоступний' };
  }
  const m = reply.response;
  if (!m) return { kind: 'unknown', message: reply.error ?? 'Термінал не відповів' };
  const code = text(m.errorCode);
  if (m.method !== 'GetLastResult') {
    // The purchase itself was refused before any card: nothing was charged…
    if (code === 'E06') return { kind: 'busy' };
    // …except «this transactionUid is already being processed».
    if (code === 'E22') return { kind: 'unknown', message: 'Термінал уже проводить цю оплату — перевірте останню операцію' };
    return { kind: 'declined', message: errorText(m) };
  }
  if (m.error === true) {
    // The purchase went; reading its result did not.
    return { kind: 'unknown', message: `Термінал не віддав результат оплати: ${errorText(m)}` };
  }
  const p = m.params ?? {};
  const uid = text(p.transactionUid);
  if (!reply.uid || uid !== reply.uid) {
    return { kind: 'unknown', message: 'Термінал показав іншу операцію — перевірте останню операцію' };
  }
  const verdict = verdictOf(p);
  if (CANCELLED.has(verdict)) return { kind: 'cancelled' };
  if (verdict === 'IN_PROGRESS' || !verdict) {
    return { kind: 'unknown', message: 'Термінал не сказав, чим закінчилась оплата — перевірте останню операцію' };
  }
  if (!APPROVED.has(verdict)) {
    const rc = text(p.responseCode);
    return { kind: 'declined', message: RESULT_TEXT[verdict] ?? (rc ? `Відмова, код ${rc}` : 'Оплату не проведено') };
  }
  const took = minorUnits(p.transAmount);
  if (took === null) return { kind: 'unknown', message: UNCONFIRMED_AMOUNT };
  if (took !== askedCents) {
    return { kind: 'mismatch', amountCents: took, message: wrongAmount(took, askedCents) };
  }
  return { kind: 'approved', amountCents: askedCents, providerRef: providerRefOf(p), summary: cardSummary(p) };
}

/**
 * The last purchase's result, read for «Перевірити останню операцію». With the
 * till's own `transactionUid` the terminal answers only an approved one
 * (`GetResultByUid`, clause 5.5.2) — empty means that purchase took nothing.
 */
export function readLastOperation(reply: SsiTerminalReply): TerminalLastOperation | { error: string } {
  if (!reply.sent || !reply.response) return { error: reply.error ?? 'Термінал не відповів' };
  const m = reply.response;
  if (m.error === true) {
    if (text(m.errorCode) === 'E20') return { error: 'На терміналі ще немає операцій' };
    return { error: errorText(m) };
  }
  const p = m.params ?? {};
  const uid = text(p.transactionUid);
  const byUid = Boolean(reply.uid);
  // Only an explicitly empty lookup means no charge. A different or missing
  // uid on a populated result must keep the checkout hold.
  if (byUid && p.transactionUid === '' && Object.values(p).every((v) => v === '' || v == null)) {
    return {
      approvedPurchase: false,
      amountCents: null,
      summary: 'Схваленої оплати цього продажу на терміналі немає — гроші не списано',
      providerRef: null,
    };
  }
  if (byUid && uid !== reply.uid) return { error: 'Термінал не підтвердив ідентифікатор цієї оплати' };
  const verdict = verdictOf(p);
  const amount = minorUnits(p.transAmount);
  const ok = APPROVED.has(verdict);
  if (byUid) {
    if (!ok) return { error: 'Термінал не підтвердив результат цієї оплати' };
    if (amount === null || reply.asked_cents == null) return { error: UNCONFIRMED_AMOUNT };
    if (amount !== reply.asked_cents) return { error: wrongAmount(amount, reply.asked_cents) };
  }
  const name = text(p.originalTrnName);
  const purchase = byUid || /purchase|оплат|покуп/i.test(name);
  const summary = [
    purchase ? 'Оплата' : name || 'Операція',
    amount != null ? formatUah(amount) : '',
    [text(p.date), text(p.time)].filter(Boolean).join(' '),
    cardSummary(p),
    ok ? 'схвалено' : `не проведено${verdict ? ` (${verdict})` : ''}`,
  ]
    .filter(Boolean)
    .join(' · ');
  return {
    approvedPurchase: ok && purchase,
    amountCents: amount,
    summary,
    providerRef: ok && purchase ? providerRefOf(p) : null,
    // Found by this purchase's own uid: it is this attempt, not the customer
    // before. Without a uid (the till restarted) the module cannot tell.
    ...(byUid ? { beforeThisAttempt: false } : {}),
  };
}

/** «Перевірити зв'язок» on «Обладнання»: the model, or what went wrong. */
export async function checkSsiTerminal(settings: SsiTerminalSettings): Promise<{ ok: true; name: string | null } | { ok: false; message: string }> {
  try {
    const reply = await call(settings, { op: 'info' });
    if (!reply.response) return { ok: false, message: reply.error ?? 'Термінал не відповів' };
    // Answered at all means it speaks the protocol; the model is a bonus.
    return { ok: true, name: reply.response.error === true ? null : terminalName(reply.response) };
  } catch (e) {
    return { ok: false, message: typeof e === 'string' ? e : String(e) };
  }
}

export function ssiCardTerminal(settings: SsiTerminalSettings): CardTerminal {
  return {
    title: SSI_TERMINAL_TITLE,
    async purchase(amount) {
      try {
        const op: SsiTerminalOp = { op: 'purchase', amount_cents: amount, merchant_id: settings.merchantId || null };
        return classifyPurchase(await call(settings, op), amount);
      } catch (e) {
        // The command refused before anything left (a bad address).
        return { kind: 'unreachable', message: typeof e === 'string' ? e : String(e) };
      }
    },
    async cancel() {
      try {
        await ssiTerminalInterrupt();
      } catch {
        // Nothing in flight — the purchase answer says what happened anyway.
      }
    },
    async lastOperation() {
      try {
        return readLastOperation(await call(settings, { op: 'last_result' }));
      } catch (e) {
        return { error: typeof e === 'string' ? e : String(e) };
      }
    },
  };
}

/**
 * The `checkout.cardTerminal` provider: the terminal set up on THIS computer's
 * «Обладнання», or null — switched off, no address, or an address Rust would
 * refuse. Asked each time the payment screen opens.
 */
export async function ssiTerminalProvider(): Promise<CardTerminal | null> {
  const settings = await loadSsiSettings();
  return settings.enabled && !ssiHostProblem(settings.host) ? ssiCardTerminal(settings) : null;
}

export type { SsiTerminalMessage, SsiTerminalReply };
