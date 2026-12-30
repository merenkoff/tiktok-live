// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Invariants of the `ssi-terminal` module, which arrives over the wire and
// so is invisible to the registry tests.

import { describe, expect, it } from 'vitest';
import { ssiTerminalModule } from './manifest';
import { CORE_MODULE_IDS, DEFAULT_ENABLED_MODULE_IDS } from '@host/modules/constants';
import { MODULES } from '@host/modules/registry';
import { resolveModuleSlots } from '@host/modules/featureSlots';

describe('ssi-terminal manifest', () => {
  it('is its own online module — not bundled, not a vertical', () => {
    expect(ssiTerminalModule.id).toBe('ssi-terminal');
    expect(ssiTerminalModule.id.startsWith('vertical-')).toBe(false);
    expect(MODULES.some((m) => m.id === ssiTerminalModule.id)).toBe(false);
    expect([...CORE_MODULE_IDS, ...DEFAULT_ENABLED_MODULE_IDS]).not.toContain(ssiTerminalModule.id);
    expect(ssiTerminalModule.alwaysEnabled).toBe(true);
  });

  it('runs on the desktop till only — the network to the terminal is the desktop shell’s', () => {
    expect(ssiTerminalModule.shells).toEqual(['cashier']);
  });

  it('has no page of its own: a card on «Обладнання» and the terminal on the payment screen', () => {
    expect(ssiTerminalModule.routes).toEqual([]);
    expect(ssiTerminalModule.nav).toEqual([]);
    expect(typeof ssiTerminalModule.checkout?.cardTerminal).toBe('function');
    expect(ssiTerminalModule.checkout?.Action).toBeUndefined();
    expect(ssiTerminalModule.hardware?.Card).toBeDefined();
  });

  it('fills the two slots for a seller on the desktop and nowhere else', () => {
    const ctx = { vertical: 'clothing', shell: 'cashier' as const, role: 'seller' as const, enabled: new Set<never>() };
    expect(resolveModuleSlots('checkout.cardTerminal', ctx, [ssiTerminalModule]).map((s) => s.moduleId)).toEqual([
      'ssi-terminal',
    ]);
    expect(resolveModuleSlots('hardware.Card', ctx, [ssiTerminalModule])).toHaveLength(1);
    expect(resolveModuleSlots('checkout.cardTerminal', { ...ctx, shell: 'web' }, [ssiTerminalModule])).toEqual([]);
    expect(resolveModuleSlots('checkout.cardTerminal', { ...ctx, shell: 'tablet' }, [ssiTerminalModule])).toEqual([]);
  });
});
