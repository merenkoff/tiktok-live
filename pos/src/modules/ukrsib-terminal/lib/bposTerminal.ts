// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * An Ingenico card terminal over Ingenico's «B-POS Light» protocol, version
 * 1.10 (TechDocs/POS_CARD_TERMINAL_UKRSIBBANK.md) — the part that does not
 * depend on the bank. The network is the desktop shell's
 * (`src-tauri/src/hardware/bpos_terminal.rs`, reached through `bposTerminal`
 * from `@pos/platform`); this file keeps the setting, reads the terminal's
 * answers into the till's words and builds the `CardTerminal` the payment
 * screen gets through the `checkout.cardTerminal` slot.
 *
 * Everything takes a `BposBank`: UKRSIBBANK is the first (`./ukrsib.ts`).
 * Another acquirer whose Ingenico terminals run B-POS Light — ПУМБ's DESK
 * 2600 / AXIUM DX8000 are said to — is a module of its own with this file and
 * its own `BposBank`, once the bank confirms the protocol.
 */

import {
  bposTerminal,
  bposTerminalInterrupt,
  formatUah,
  getMeta,
  setMeta,
  type BposFields,
  type BposTerminalOp,
  type BposTerminalReply,
  type CardTerminal,
  type TerminalLastOperation,
  type TerminalOutcome,
} from '@pos/platform';

/** The bank a module talks to through the same protocol. */
export interface BposBank {
  /** «Термінал Укрсиббанку» — on the payment button and in messages. */
  title: string;
  /** Dexie `meta` key of this computer's setting. */
  metaKey: string;
  /** First part of the card payment's `provider_ref`. */
  refPrefix: string;
}

/** One of the two ports in UKRSIBBANK's instruction (the other is 2100). */
export const BPOS_DEFAULT_PORT = 2000;

/** Stored per computer — the terminal sits beside this till, not beside the store. */
export interface BposTerminalSettings {
  enabled: boolean;
  host: string;
  port: number;
}

export const EMPTY_BPOS_SETTINGS: BposTerminalSettings = { enabled: false, host: '', port: BPOS_DEFAULT_PORT };

export function normalizeBposSettings(raw: unknown): BposTerminalSettings {
  if (!raw || typeof raw !== 'object') return EMPTY_BPOS_SETTINGS;
  const r = raw as Partial<BposTerminalSettings>;
  const port = Number(r.port);
  return {
    enabled: r.enabled === true,
    host: typeof r.host === 'string' ? r.host.trim() : '',
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : BPOS_DEFAULT_PORT,
  };
}

export async function loadBposSettings(bank: BposBank): Promise<BposTerminalSettings> {
  return normalizeBposSettings(await getMeta<unknown>(bank.metaKey));
}

export async function saveBposSettings(bank: BposBank, settings: BposTerminalSettings): Promise<void> {
  await setMeta(bank.metaKey, normalizeBposSettings(settings));
}

/** The same check Rust makes, so the form says it before any request. */
export function bposHostProblem(host: string): string | null {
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

function call(settings: BposTerminalSettings, op: BposTerminalOp): Promise<BposTerminalReply> {
  return bposTerminal(settings.host, settings.port, op);
}

function field(f: BposFields | null | undefined, tag: string): string {
  const v = f?.[tag];
  return typeof v === 'string' ? v.trim() : '';
}

/** `RC=0000` → 0; missing or not a number → null. */
export function rcOf(f: BposFields | null | undefined): number | null {
  const v = field(f, 'RC');
  return /^\d+$/.test(v) ? Number(v) : null;
}

/** RC ≥ 1000 are the terminal's own (clause 3 of the description); the one it names. */
const TERMINAL_CODES: Record<number, string> = {
  1001: 'Оплату скасовано',
};

/** What the till files on the card payment: enough to find it on the terminal again. */
export function providerRefOf(bank: BposBank, f: BposFields): string {
  const parts = [bank.refPrefix, field(f, 'TID'), field(f, 'INVOICE'), field(f, 'RRN') || field(f, 'AUTH')];
  return parts.join(':').slice(0, 120);
}

function cardSummary(f: BposFields): string {
  const card = [field(f, 'PAYSYS'), field(f, 'PAN')].filter(Boolean).join(' ');
  const code = field(f, 'AUTH');
  return [card, code ? `код ${code}` : ''].filter(Boolean).join(' · ');
}

/** The terminal's answer to a purchase (and its confirmation), read for the payment screen. */
export function classifyBposPurchase(bank: BposBank, reply: BposTerminalReply, askedCents: number): TerminalOutcome {
  if (!reply.sent) {
    // Rust's own refusal while another operation holds the terminal.
    if (reply.error?.includes('попередню')) return { kind: 'busy' };
    return { kind: 'unreachable', message: reply.error ?? 'Термінал недоступний' };
  }
  const r = reply.response;
  if (!r) return { kind: 'unknown', message: reply.error ?? 'Термінал не відповів' };
  const rc = rcOf(r);
  if (rc === 1001) return { kind: 'cancelled' };
  if (rc !== 0) {
    const message =
      rc == null
        ? 'Термінал не повідомив результат'
        : (TERMINAL_CODES[rc] ?? (rc >= 1000 ? `Термінал відмовив, код ${rc}` : `Відмова банку, код ${rc}`));
    return { kind: 'declined', message };
  }
  const took = field(r, 'AMOUNT');
  if (/^\d+$/.test(took) && Number(took) !== askedCents) {
    // Rust did not confirm it, so the terminal cancels it by itself.
    return {
      kind: 'mismatch',
      amountCents: Number(took),
      message: `Термінал провів ${formatUah(Number(took))} замість ${formatUah(askedCents)} — каса цю операцію не підтвердила, термінал скасує її сам; перевірте чек скасування й проведіть знову`,
    };
  }
  const c = reply.confirmation;
  if (!c) {
    return {
      kind: 'unknown',
      message: `${reply.error ?? 'підтвердження оплати не дійшло'}; без нього термінал скасовує оплату сам`,
    };
  }
  const crc = rcOf(c);
  if (crc !== 0) {
    return {
      kind: 'unknown',
      message: `термінал не прийняв підтвердження оплати${crc != null ? ` (код ${crc})` : ''}`,
    };
  }
  return { kind: 'approved', amountCents: askedCents, providerRef: providerRefOf(bank, r), summary: cardSummary(r) };
}

/**
 * B-POS Light has no request for the last receipt, so after a lost answer the
 * till cannot read it back: the cashier looks at the terminal's own slip.
 */
export const NO_LAST_OPERATION =
  'Термінал за цим протоколом не віддає останню операцію. Подивіться чек термінала: якщо там схвалена оплата на цю суму без скасування — підтвердіть оплату вручну, інакше проведіть ще раз.';

/** «TID 12123123» — for «Перевірити зв'язок». */
export function terminalIds(r: BposFields | null): string | null {
  const tid = field(r, 'TID');
  return tid ? `TID ${tid.split(',').filter(Boolean).join(', ')}` : null;
}

/** «Перевірити зв'язок» on «Обладнання»: the terminal's TIDs, or what went wrong. */
export async function checkBposTerminal(
  settings: BposTerminalSettings
): Promise<{ ok: true; name: string | null } | { ok: false; message: string }> {
  try {
    const reply = await call(settings, { op: 'acquirers' });
    if (!reply.response) return { ok: false, message: reply.error ?? 'Термінал не відповів' };
    const rc = rcOf(reply.response);
    if (rc !== 0) return { ok: false, message: `термінал відповів кодом ${rc ?? '—'}` };
    return { ok: true, name: terminalIds(reply.response) };
  } catch (e) {
    return { ok: false, message: typeof e === 'string' ? e : String(e) };
  }
}

export function bposCardTerminal(bank: BposBank, settings: BposTerminalSettings): CardTerminal {
  return {
    title: bank.title,
    async purchase(amount) {
      try {
        return classifyBposPurchase(bank, await call(settings, { op: 'purchase', amount_cents: amount }), amount);
      } catch (e) {
        // The command refused before anything left (a bad address).
        return { kind: 'unreachable', message: typeof e === 'string' ? e : String(e) };
      }
    },
    async cancel() {
      try {
        await bposTerminalInterrupt();
      } catch {
        // Nothing in flight — the purchase answer says what happened anyway.
      }
    },
    lastOperation(): Promise<TerminalLastOperation | { error: string }> {
      return Promise.resolve({ error: NO_LAST_OPERATION });
    },
  };
}

/**
 * A bank's `checkout.cardTerminal` provider: the terminal set up on THIS
 * computer's «Обладнання», or null — switched off, no address, or an address
 * Rust would refuse. Asked each time the payment screen opens.
 */
export function bposTerminalProvider(bank: BposBank): () => Promise<CardTerminal | null> {
  return async () => {
    const settings = await loadBposSettings(bank);
    return settings.enabled && !bposHostProblem(settings.host) ? bposCardTerminal(bank, settings) : null;
  };
}
