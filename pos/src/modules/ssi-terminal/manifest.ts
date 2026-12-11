// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Термінал банку (SSI)» — the desktop till sends the card sum to a terminal
// running SSI's payment application and files the sale on the bank's answer
// (TechDocs/POS_CARD_TERMINAL_SSI.md). One protocol, several banks: monobank,
// PUMB (Verifone X990 / X990 Pro+, Newland 950), Pivdennyi, Ukreximbank,
// A-Bank's Android terminals.
//
// A module of its own, delivered like `privat-terminal`: one protocol, one
// module through the same slots (the owner's decision of 2026-12-11). A store
// opts in with an object entry in `pos_stores.module_remotes`; then each
// computer turns the terminal on and gives its address on «Обладнання»,
// because the terminal sits beside a till, not beside a store.
//
// No page, no menu row — two host slots (platform 27):
//  - `hardware.Card` — the terminal's card on «Обладнання»;
//  - `checkout.cardTerminal` — the terminal for «Картка» and «Змішана».
// The network is the desktop shell's: the Tauri commands `ssi_terminal` /
// `ssi_terminal_interrupt` ship with a POS Release (platform 28), reached
// through `ssiTerminal` from `@pos/platform`. Desktop only.

// Type-only import — erased at build time, so this does NOT pull the bundled
// registry (and every manifest alongside it) into the remote chunk.
import type { RemoteModuleDescriptor } from '@host/modules/registry';
import { lazyWithRetry } from '@host/modules/lazyWithRetry';
import { SSI_TERMINAL_TITLE, ssiTerminalProvider } from './lib/ssiTerminal';

export const SSI_TERMINAL_MODULE_ID = 'ssi-terminal';

const SsiTerminalCard = lazyWithRetry(() => import('./components/SsiTerminalCard'));

export const ssiTerminalModule: RemoteModuleDescriptor = {
  id: SSI_TERMINAL_MODULE_ID,
  title: SSI_TERMINAL_TITLE,
  shells: ['cashier'],
  alwaysEnabled: true,
  routes: [],
  nav: [],
  checkout: { cardTerminal: ssiTerminalProvider },
  hardware: { Card: SsiTerminalCard },
};
