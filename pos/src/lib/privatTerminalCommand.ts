// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * The road to PrivatBank's card terminal — the two Tauri commands of
 * `src-tauri/src/hardware/privat_terminal.rs` (TechDocs/POS_CARD_TERMINAL_PRIVATBANK.md).
 *
 * Host-owned like `printSlip` and `printLabel`: the network is the desktop
 * shell's, so it ships only with a POS Release, while what the terminal's
 * answers mean and the screens around them are the online module
 * `privat-terminal`'s. A module reaching `invoke` itself would bundle a second
 * copy of the Tauri API and leave the `@pos/platform` contract, so it comes
 * here instead. Exported from `@pos/platform` since platform 27.
 */

import { invoke } from '@tauri-apps/api/core';

/** One operation; Rust accepts exactly these (`TerminalOp`) and nothing else. */
export type PrivatTerminalOp =
  | { op: 'ping' }
  | { op: 'identify' }
  | { op: 'purchase'; amount_cents: number }
  | { op: 'last_receipt'; invoice?: string | null };

/** One message of the bank's JSON protocol, as the terminal sent it. */
export interface PrivatTerminalMessage {
  method?: string;
  params?: Record<string, unknown>;
  error?: boolean;
  errorDescription?: string;
  /** The bank's own description misspells it in places. */
  errorDecsription?: string;
}

/**
 * What the command answers. `sent: false` — nothing reached the terminal, so
 * nothing can have been charged; `sent: true` with no `response` — the request
 * left and the answer was lost, so the money MAY have been taken.
 */
export interface PrivatTerminalReply {
  sent: boolean;
  response: PrivatTerminalMessage | null;
  error: string | null;
}

/**
 * Send one operation to the terminal at `host:port` (an IP literal on the local
 * network — Rust refuses anything else before connecting). Rejects only when
 * the command refused the request outright (a bad address, a web build).
 */
export function privatTerminal(host: string, port: number, op: PrivatTerminalOp): Promise<PrivatTerminalReply> {
  return invoke<PrivatTerminalReply>('privat_terminal', { host, port, op });
}

/** Ask the terminal to stop waiting for the card; the purchase then answers «1001». */
export function privatTerminalInterrupt(): Promise<void> {
  return invoke('privat_terminal_interrupt');
}
