// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Card terminals on the payment screen (platform 27,
// TechDocs/POS_MODULE_SLOTS.md «Платіжний термінал»): the contract a module's
// terminal fills for the host's `CheckoutModal`, and the host-owned roads to
// the terminals — PrivatBank's JSON protocol (27) and SSI's JSON protocol (28,
// monobank, PUMB, Pivdennyi, Ukreximbank, A-Bank). Their Tauri commands ship
// with the desktop app, while the modules that use them ship on their own.

export type { CardTerminal, TerminalLastOperation, TerminalOutcome } from '../lib/cardTerminal';
export { privatTerminal, privatTerminalInterrupt } from '../lib/privatTerminalCommand';
export type { PrivatTerminalMessage, PrivatTerminalOp, PrivatTerminalReply } from '../lib/privatTerminalCommand';
export { ssiTerminal, ssiTerminalInterrupt } from '../lib/ssiTerminalCommand';
export type { SsiTerminalMessage, SsiTerminalOp, SsiTerminalReply } from '../lib/ssiTerminalCommand';
