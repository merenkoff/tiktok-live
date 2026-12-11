// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * PrivatBank's card terminal on the desktop till — an Android smart terminal
 * (PAX, Newland, Castles) in «Касове суміщення» mode, reached over Wi-Fi/LAN by
 * the bank's JSON protocol (TechDocs/POS_CARD_TERMINAL_PRIVATBANK.md).
 *
 * The network is the desktop shell's (`src-tauri/src/hardware/privat_terminal.rs`,
 * reached through `privatTerminal` from `@pos/platform`), so it ships only with
 * a POS Release. This module keeps the setting, reads the terminal's answers
 * into the till's words and hands the payment screen a `CardTerminal` through
 * the host's `checkout.cardTerminal` slot.
 */

import {
  formatUah,
  getMeta,
  privatTerminal,
  privatTerminalInterrupt,
  setMeta,
  type CardTerminal,
  type PrivatTerminalMessage,
  type PrivatTerminalOp,
  type PrivatTerminalReply,
  type TerminalLastOperation,
  type TerminalOutcome,
} from '@pos/platform';

export const PRIVAT_TERMINAL_META_KEY = 'cardTerminalPrivat';
export const PRIVAT_DEFAULT_PORT = 2000;

/** Stored per computer — the terminal sits beside this till, not beside the store. */
export interface PrivatTerminalSettings {
  enabled: boolean;
  host: string;
  port: number;
}

export const EMPTY_PRIVAT_SETTINGS: PrivatTerminalSettings = { enabled: false, host: '', port: PRIVAT_DEFAULT_PORT };

export function normalizePrivatSettings(raw: unknown): PrivatTerminalSettings {
  if (!raw || typeof raw !== 'object') return EMPTY_PRIVAT_SETTINGS;
  const r = raw as Partial<PrivatTerminalSettings>;
  const port = Number(r.port);
  return {
    enabled: r.enabled === true,
    host: typeof r.host === 'string' ? r.host.trim() : '',
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : PRIVAT_DEFAULT_PORT,
  };
}

export async function loadPrivatSettings(): Promise<PrivatTerminalSettings> {
  return normalizePrivatSettings(await getMeta<unknown>(PRIVAT_TERMINAL_META_KEY));
}

export async function savePrivatSettings(settings: PrivatTerminalSettings): Promise<void> {
  await setMeta(PRIVAT_TERMINAL_META_KEY, normalizePrivatSettings(settings));
}

/** The same check Rust makes, so the form says it before any request. */
export function privatHostProblem(host: string): string | null {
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

/** What the Rust command answers (`@pos/platform`'s `PrivatTerminalReply`). */
export type PrivatReply = PrivatTerminalReply;
export type PrivatMessage = PrivatTerminalMessage;

function call(settings: PrivatTerminalSettings, op: PrivatTerminalOp): Promise<PrivatReply> {
  return privatTerminal(settings.host, settings.port, op);
}

function text(v: unknown): string {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
}

/** «220.50» / «220,50» → 22050; anything else null. */
export function amountCents(v: unknown): number | null {
  const s = text(v).trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

function description(m: PrivatMessage): string {
  return (m.errorDescription || m.errorDecsription || '').trim();
}

/** Codes ≥ 1000 the protocol names (clause 4), in the cashier's words. */
const LOCAL_CODES: Record<string, string> = {
  '1000': 'Термінал відмовив в операції',
  '1002': 'Картку відхилено',
  '1003': 'Журнал термінала заповнений — закрийте зміну (звіт) на терміналі',
  '1004': 'Немає зв’язку термінала з банком',
  '1005': 'У терміналі закінчився папір',
  '1006': 'Помилка ключів термінала — зверніться до банку',
  '1007': 'Не підключено зчитувач карток',
  '1008': 'Операцію вже завершено',
};

/** «PAX A920» — for «Перевірити зв'язок». */
export function terminalName(m: PrivatMessage | null): string | null {
  const vendor = text(m?.params?.vendor).trim();
  const model = text(m?.params?.model).trim();
  const name = [vendor, model].filter(Boolean).join(' ');
  return name || null;
}

/** What the till files on the card payment: enough to find it on the terminal again. */
export function providerRefOf(p: Record<string, unknown>): string {
  const parts = ['privatbank', text(p.terminalId), text(p.invoiceNumber), text(p.rrn)];
  return parts.join(':').slice(0, 120);
}

function cardSummary(p: Record<string, unknown>): string {
  const card = [text(p.paymentSystem) || text(p.issuerName), text(p.pan)].filter(Boolean).join(' ');
  const code = text(p.approvalCode);
  return [card, code ? `код ${code}` : ''].filter(Boolean).join(' · ');
}

/** The terminal's answer to a Purchase, read for the payment screen. */
export function classifyPurchase(reply: PrivatReply, askedCents: number): TerminalOutcome {
  if (!reply.sent) {
    // Rust's own refusal while another operation holds the terminal.
    if (reply.error?.includes('попередню')) return { kind: 'busy' };
    return { kind: 'unreachable', message: reply.error ?? 'Термінал недоступний' };
  }
  const m = reply.response;
  if (!m) {
    return {
      kind: 'unknown',
      message: reply.error ?? 'Термінал не відповів',
    };
  }
  const p = m.params ?? {};
  if (m.method === 'ServiceMessage') {
    const type = text(p.msgType);
    if (type === 'deviceBusy') return { kind: 'busy' };
    return { kind: 'declined', message: 'Термінал не підтримує оплату з каси — перевірте «Касове суміщення» в банку' };
  }
  const code = text(p.responseCode);
  if (code === '1001') return { kind: 'cancelled' };
  // RC 10 is a partial approval, sent with error false (clause 4).
  const approved = m.error !== true && (code === '0000' || code === '0010' || code === '10');
  if (!approved) {
    const message = LOCAL_CODES[code] ?? (description(m) || (code ? `Відмова, код ${code}` : 'Оплату не проведено'));
    return { kind: 'declined', message };
  }
  const took = amountCents(p.amount);
  // A partial approval that does not say how much it took is not «paid»: the
  // till would file the whole sum. Send the cashier to the terminal's last operation.
  if (took == null && code !== '0000') {
    return {
      kind: 'unknown',
      message: 'термінал схвалив лише частину суми й не назвав її',
    };
  }
  if (took != null && took !== askedCents) {
    return {
      kind: 'mismatch',
      amountCents: took,
      message: `Термінал провів ${formatUah(took)} замість ${formatUah(askedCents)} — скасуйте цю операцію на терміналі й проведіть знову`,
    };
  }
  return { kind: 'approved', amountCents: askedCents, providerRef: providerRefOf(p), summary: cardSummary(p) };
}

const TXN_TYPES: Record<string, string> = {
  '1': 'Оплата',
  '2': 'Повернення',
  '3': 'Скасування',
  '4': 'Часткове скасування',
  '5': 'Повернення',
};

/** The terminal's last receipt (GetReceiptInfo), read for «Перевірити останню операцію». */
export function readLastOperation(reply: PrivatReply): TerminalLastOperation | { error: string } {
  if (!reply.sent || !reply.response) return { error: reply.error ?? 'Термінал не відповів' };
  const m = reply.response;
  const p = m.params ?? {};
  if (m.method !== 'GetReceiptInfo') return { error: 'Термінал не відповів на запит чека' };
  const code = text(p.responseCode);
  if (m.error === true && Number(code) >= 1000) {
    return { error: LOCAL_CODES[code] ?? (description(m) || 'Термінал не знайшов останній чек') };
  }
  const amount = amountCents(p.amount);
  const type = text(p.txnType);
  const ok = code === '0000';
  const purchase = type === '1';
  const summary = [
    TXN_TYPES[type] ?? 'Операція',
    amount != null ? formatUah(amount) : '',
    [text(p.date), text(p.time)].filter(Boolean).join(' '),
    cardSummary(p),
    ok ? 'схвалено' : `не проведено${code ? ` (код ${code})` : ''}`,
  ]
    .filter(Boolean)
    .join(' · ');
  return {
    approvedPurchase: ok && purchase,
    amountCents: amount,
    summary,
    providerRef: ok && purchase ? providerRefOf(p) : null,
  };
}

/** «Перевірити зв'язок» on «Обладнання»: the name, or what went wrong. */
export async function checkPrivatTerminal(settings: PrivatTerminalSettings): Promise<{ ok: true; name: string | null } | { ok: false; message: string }> {
  try {
    const reply = await call(settings, { op: 'identify' });
    if (!reply.response) return { ok: false, message: reply.error ?? 'Термінал не відповів' };
    return { ok: true, name: terminalName(reply.response) };
  } catch (e) {
    return { ok: false, message: typeof e === 'string' ? e : String(e) };
  }
}

/** What tells one receipt of the terminal from another: its invoice number and RRN. */
function receiptKey(reply: PrivatReply): string | null {
  const p = reply.response?.method === 'GetReceiptInfo' ? reply.response.params : null;
  if (!reply.sent || !p) return null;
  const key = [text(p.terminalId), text(p.invoiceNumber), text(p.rrn)].join(':');
  return key === '::' ? null : key;
}

/**
 * The terminal's last receipt as it stood right before the latest Purchase was
 * sent, per terminal address — module-wide, because the payment screen asks for
 * a fresh `CardTerminal` every time it opens. `null`: the terminal could not
 * say (an empty journal, no answer), and nothing is claimed.
 */
const receiptBefore = new Map<string, string | null>();
const addressOf = (settings: PrivatTerminalSettings) => `${settings.host}:${settings.port}`;

export function privatCardTerminal(settings: PrivatTerminalSettings): CardTerminal {
  return {
    title: 'Термінал ПриватБанку',
    async purchase(amount) {
      try {
        // Remember what the terminal's last receipt is NOW: if the answer to this
        // purchase is lost, a «last operation» that is still this one is the
        // previous customer's — even for the same sum — and not this payment.
        // Not sent at all (no terminal there, or it is busy): the purchase would
        // meet the same wall, so say it now. A command that refuses outright
        // (a bad address) throws, and the catch below says «unreachable».
        const pre = await call(settings, { op: 'last_receipt', invoice: null });
        if (!pre.sent) return classifyPurchase(pre, amount);
        const before = receiptKey(pre);
        receiptBefore.set(addressOf(settings), before);
        return classifyPurchase(await call(settings, { op: 'purchase', amount_cents: amount }), amount);
      } catch (e) {
        // The command refused before anything left (a bad address).
        return { kind: 'unreachable', message: typeof e === 'string' ? e : String(e) };
      }
    },
    async cancel() {
      try {
        await privatTerminalInterrupt();
      } catch {
        // Nothing in flight — the purchase answer says what happened anyway.
      }
    },
    async lastOperation() {
      try {
        const reply = await call(settings, { op: 'last_receipt', invoice: null });
        const last = readLastOperation(reply);
        if ('error' in last) return last;
        const before = receiptBefore.get(addressOf(settings));
        const key = receiptKey(reply);
        return before && key ? { ...last, beforeThisAttempt: key === before } : last;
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
export async function privatTerminalProvider(): Promise<CardTerminal | null> {
  const settings = await loadPrivatSettings();
  return settings.enabled && !privatHostProblem(settings.host) ? privatCardTerminal(settings) : null;
}
