// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Card terminals on the payment screen (platform 27,
// TechDocs/POS_MODULE_SLOTS.md «Платіжний термінал»): the contract a module's
// terminal fills for the host's `CheckoutModal`, and the host-owned road to
// PrivatBank's terminal — its Tauri commands ship with the desktop app, while
// the module that uses them ships on its own.

export type { CardTerminal, TerminalLastOperation, TerminalOutcome } from '../lib/cardTerminal';
export { privatTerminal, privatTerminalInterrupt } from '../lib/privatTerminalCommand';
export type { PrivatTerminalMessage, PrivatTerminalOp, PrivatTerminalReply } from '../lib/privatTerminalCommand';
