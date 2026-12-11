// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Термінал Укрсиббанку» — the desktop till sends the card sum to UKRSIBBANK's
// Ingenico terminal over Ingenico's B-POS Light protocol and files the sale on
// the bank's answer (TechDocs/POS_CARD_TERMINAL_UKRSIBBANK.md).
//
// One bank, one module (the owner's decision of 2026-12-11), built like
// `privat-terminal`: a store opts in with an object entry in
// `pos_stores.module_remotes`, then each computer turns the terminal on and
// gives its address on «Обладнання». No page, no menu row — it lives in the
// host's `hardware.Card` and `checkout.cardTerminal` slots (platform 27).
//
// The network is the desktop shell's: the Tauri commands `bpos_terminal` /
// `bpos_terminal_interrupt` (platform 28) ship with a POS Release and are named
// after the protocol, so another bank's B-POS Light module reuses them and
// `lib/bposTerminal.ts`. Desktop only — the web and the tablet have no sockets.

// Type-only import — erased at build time, so this does NOT pull the bundled
// registry (and every manifest alongside it) into the remote chunk.
import type { RemoteModuleDescriptor } from '@host/modules/registry';
import { lazyWithRetry } from '@host/modules/lazyWithRetry';
import { ukrsibTerminalProvider } from './lib/ukrsib';

export const UKRSIB_TERMINAL_MODULE_ID = 'ukrsib-terminal';

const UkrsibTerminalCard = lazyWithRetry(() => import('./components/UkrsibTerminalCard'));

export const ukrsibTerminalModule: RemoteModuleDescriptor = {
  id: UKRSIB_TERMINAL_MODULE_ID,
  title: 'Термінал Укрсиббанку',
  shells: ['cashier'],
  alwaysEnabled: true,
  routes: [],
  nav: [],
  checkout: { cardTerminal: ukrsibTerminalProvider },
  hardware: { Card: UkrsibTerminalCard },
};
