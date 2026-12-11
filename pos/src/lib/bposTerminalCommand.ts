// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * The road to an Ingenico card terminal over Ingenico's «B-POS Light»
 * protocol — the two Tauri commands of `src-tauri/src/hardware/bpos_terminal.rs`
 * (TechDocs/POS_CARD_TERMINAL_UKRSIBBANK.md). Named after the protocol, not a
 * bank: UKRSIBBANK publishes its description, and any acquirer whose Ingenico
 * terminals run B-POS Light is reached the same way, each by a module of its own.
 *
 * Host-owned like `privatTerminal`: the network is the desktop shell's, so it
 * ships only with a POS Release. Exported from `@pos/platform` since platform 28.
 */

import { invoke } from '@tauri-apps/api/core';

/** One operation; Rust accepts exactly these (`BposOp`) and nothing else. */
export type BposTerminalOp =
  /** `REQ=ACQ` — the MIDs and TIDs on the terminal: the connection check. */
  | { op: 'acquirers' }
  /** `REQ=PUR;AMOUNT=<kopecks>` and, when approved for exactly that, `REQ=CON` at once. */
  | { op: 'purchase'; amount_cents: number };

/** One answer of the terminal: its `TAG=value` pairs (`RESP`, `RC`, `PAN`, `AUTH`, `RRN`, `INVOICE`…). */
export type BposFields = Record<string, string>;

/**
 * What the command answers. `sent: false` — nothing reached the terminal, so
 * nothing can have been charged; `sent: true` with no `response` — the request
 * left and the answer was lost, so the money MAY have been taken.
 * `confirmation` — the answer to `REQ=CON` after an approved purchase; an
 * approved `response` without it means the confirmation did not go through
 * (`error` says why) and the terminal will cancel the purchase by itself.
 */
export interface BposTerminalReply {
  sent: boolean;
  response: BposFields | null;
  confirmation: BposFields | null;
  error: string | null;
}

/**
 * Send one operation to the terminal at `host:port` (an IP literal on the local
 * network — Rust refuses anything else before connecting). Rejects only when
 * the command refused the request outright (a bad address, a web build).
 */
export function bposTerminal(host: string, port: number, op: BposTerminalOp): Promise<BposTerminalReply> {
  return invoke<BposTerminalReply>('bpos_terminal', { host, port, op });
}

/** Stop the wait for the card (EOT); the purchase then answers RC=1001. */
export function bposTerminalInterrupt(): Promise<void> {
  return invoke('bpos_terminal_interrupt');
}
