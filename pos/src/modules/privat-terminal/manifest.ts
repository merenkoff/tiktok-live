// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Термінал ПриватБанку» — the desktop till sends the card sum to PrivatBank's
// Android terminal in «Касове суміщення» mode and files the sale on the bank's
// answer (TechDocs/POS_CARD_TERMINAL_PRIVATBANK.md).
//
// A module of its own, delivered like `debts`: one bank, one module (the
// owner's decision of 2026-12-11 — every bank a separate module through the
// same slot). A store opts in with an object entry in `pos_stores.module_remotes`;
// its presence IS the switch. Then each computer turns the terminal on and
// gives its address on «Обладнання», because the terminal sits beside a till,
// not beside a store.
//
// It has no page and no menu row. It lives in two host slots (platform 27):
//  - `hardware.Card` — the terminal's card on «Обладнання»;
//  - `checkout.cardTerminal` — the terminal itself for «Картка» and «Змішана»
//    on the payment screen. The host draws that exchange (the wait, the cancel,
//    the lost answer) for every bank alike; this module only talks to the
//    terminal and reads its answers.
// The network is the desktop shell's: the Tauri commands `privat_terminal` /
// `privat_terminal_interrupt` ship with a POS Release, reached through
// `privatTerminal` from `@pos/platform`. Desktop only — the web and the tablet
// have no sockets.

// Type-only import — erased at build time, so this does NOT pull the bundled
// registry (and every manifest alongside it) into the remote chunk.
import type { RemoteModuleDescriptor } from '@host/modules/registry';
import { lazyWithRetry } from '@host/modules/lazyWithRetry';
import { privatTerminalProvider } from './lib/privatTerminal';

export const PRIVAT_TERMINAL_MODULE_ID = 'privat-terminal';

const PrivatTerminalCard = lazyWithRetry(() => import('./components/PrivatTerminalCard'));

export const privatTerminalModule: RemoteModuleDescriptor = {
  id: PRIVAT_TERMINAL_MODULE_ID,
  title: 'Термінал ПриватБанку',
  shells: ['cashier'],
  alwaysEnabled: true,
  routes: [],
  nav: [],
  checkout: { cardTerminal: privatTerminalProvider },
  hardware: { Card: PrivatTerminalCard },
};
