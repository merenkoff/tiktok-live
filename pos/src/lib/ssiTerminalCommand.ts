// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * The road to a card terminal running SSI's payment application — the two
 * Tauri commands of `src-tauri/src/hardware/ssi_terminal.rs`
 * (TechDocs/POS_CARD_TERMINAL_SSI.md): monobank, PUMB's Verifone X990 and
 * Newland 950, Pivdennyi, Ukreximbank, A-Bank's Android terminals.
 *
 * Host-owned like `privatTerminal`: the network is the desktop shell's, so it
 * ships only with a POS Release, while what the terminal's answers mean and the
 * screens around them are the online module `ssi-terminal`'s. Exported from
 * `@pos/platform` since platform 28.
 */

import { invoke } from '@tauri-apps/api/core';

/** One operation; Rust accepts exactly these (`TerminalOp`) and nothing else. */
export type SsiTerminalOp =
  | { op: 'ping' }
  | { op: 'info' }
  /** `merchant_id` only for a terminal with several merchants; null lets the till take the only one. */
  | { op: 'purchase'; amount_cents: number; merchant_id: string | null }
  | { op: 'last_result' };

/** One message of the SSI JSON protocol, as the terminal sent it. */
export interface SsiTerminalMessage {
  method?: string;
  error?: boolean;
  errorCode?: string;
  errorDescription?: string;
  /** `GetStatus` answers carry it beside `params`. */
  status?: string;
  params?: Record<string, unknown>;
}

/**
 * What the command answers. `sent: false` — nothing reached the terminal, so
 * nothing can have been charged; `sent: true` with no `response` — the request
 * left and the answer was lost, so the money MAY have been taken. `uid` is the
 * `transactionUid` the till gave the purchase; its result must carry the same.
 */
export interface SsiTerminalReply {
  sent: boolean;
  response: SsiTerminalMessage | null;
  error: string | null;
  uid: string | null;
  /** Amount saved with this uid by the till, independent of the terminal's answer. */
  asked_cents?: number | null;
}

/**
 * Send one operation to the terminal at `host:port` (an IP literal on the local
 * network — Rust refuses anything else before connecting). A purchase resolves
 * only when the terminal is done with it. Rejects only when the command
 * refused the request outright (a bad address, a web build).
 */
export function ssiTerminal(host: string, port: number, op: SsiTerminalOp): Promise<SsiTerminalReply> {
  return invoke<SsiTerminalReply>('ssi_terminal', { host, port, op });
}

/** Ask the terminal to stop the purchase while it still waits for the card or the PIN. */
export function ssiTerminalInterrupt(): Promise<void> {
  return invoke('ssi_terminal_interrupt');
}
