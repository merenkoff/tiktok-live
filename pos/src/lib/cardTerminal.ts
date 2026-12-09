// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * A bank card terminal the till sends the sum to (TechDocs/POS_CARD_TERMINAL_PRIVATBANK.md).
 * The payment screen knows only this shape; the first and so far only one is
 * PrivatBank's (`privatTerminal.ts`), reached from the desktop till.
 */

/** What one attempt to take a card payment ended with. */
export type TerminalOutcome =
  /** The bank approved exactly the sum asked. `providerRef` rides on the sale's card payment. */
  | { kind: 'approved'; amountCents: number; providerRef: string; summary: string }
  /** The bank or the card said no — nothing was charged. */
  | { kind: 'declined'; message: string }
  /** The cashier or the customer cancelled on the terminal. */
  | { kind: 'cancelled' }
  /** The terminal is busy with something else — nothing was sent. */
  | { kind: 'busy' }
  /** The request never reached the terminal — nothing can have been charged. */
  | { kind: 'unreachable'; message: string }
  /**
   * The request left and no answer came: the money MAY have been taken. The
   * till must look at the terminal's last operation before offering the card again.
   */
  | { kind: 'unknown'; message: string }
  /** The terminal approved another sum than asked (a partial approval). */
  | { kind: 'mismatch'; amountCents: number; message: string };

/** The terminal's last operation, read back after an answer was lost. */
export interface TerminalLastOperation {
  /** Approved purchase of `amountCents` — the one the till may file as paid. */
  approvedPurchase: boolean;
  amountCents: number | null;
  /** «Оплата 220,00 ₴ · 14:03 · Visa 4731…9838 · схвалено» — for the cashier to recognise it. */
  summary: string;
  providerRef: string | null;
}

export interface CardTerminal {
  /** «Термінал ПриватБанку» — on the button and in messages. */
  title: string;
  purchase(amountCents: number): Promise<TerminalOutcome>;
  /** Ask the terminal to stop waiting for the card. */
  cancel(): Promise<void>;
  lastOperation(): Promise<TerminalLastOperation | { error: string }>;
}
