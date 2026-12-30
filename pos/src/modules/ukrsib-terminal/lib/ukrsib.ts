// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

/**
 * UKRSIBBANK's Ingenico terminal (TechDocs/POS_CARD_TERMINAL_UKRSIBBANK.md):
 * the bank's half of the B-POS Light module — its name, its setting key and
 * the prefix its card payments are filed under.
 */

import { bposTerminalProvider, type BposBank } from './bposTerminal';

export const UKRSIB_BANK: BposBank = {
  title: 'Термінал Укрсиббанку',
  metaKey: 'cardTerminalUkrsib',
  refPrefix: 'ukrsibbank',
};

export const ukrsibTerminalProvider = bposTerminalProvider(UKRSIB_BANK);
