// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The `checkout.cardTerminal` slot (platform 27): the first module that
// answers a terminal wins, a module that throws is skipped, and a terminal
// that throws mid-sale reads as a lost answer, never as a refusal.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { CardTerminal } from '../lib/cardTerminal';
import { getModuleEventLog } from '../modules/telemetry';

const slots = vi.hoisted(() => ({ current: [] as { moduleId: string; value: () => Promise<CardTerminal | null> }[] }));
vi.mock('../modules/featureSlots', () => ({ useModuleSlots: () => slots.current }));

import { guardCardTerminal, useCardTerminal } from './useCardTerminal';

function terminal(title: string): CardTerminal {
  return {
    title,
    purchase: async (amountCents) => ({ kind: 'approved', amountCents, providerRef: '1', summary: 'ok' }),
    cancel: async () => {},
    lastOperation: async () => ({ approvedPurchase: false, amountCents: null, summary: '', providerRef: null }),
  };
}

afterEach(() => {
  slots.current = [];
});

describe('useCardTerminal', () => {
  it('gives null with no module, so the cashier confirms the card by hand', () => {
    const { result } = renderHook(() => useCardTerminal(true));
    expect(result.current).toEqual({ terminal: null, resolving: false });
  });

  it('takes the first module that has a terminal set up, skipping one that throws', async () => {
    const stable = [
      { moduleId: 'broken', value: async () => { throw new Error('bug'); } },
      { moduleId: 'none', value: async () => null },
      { moduleId: 'privat-terminal', value: async () => terminal('Термінал ПриватБанку') },
      { moduleId: 'later', value: async () => terminal('Інший') },
    ];
    slots.current = stable;
    const { result } = renderHook(() => useCardTerminal(true));
    // Until the modules answer, the payment screen is told to wait — not to offer «confirm by hand».
    expect(result.current).toEqual({ terminal: null, resolving: true });
    await waitFor(() => expect(result.current.terminal?.title).toBe('Термінал ПриватБанку'));
    expect(result.current.resolving).toBe(false);
    const event = getModuleEventLog().filter((e) => e.type === 'module_slot_error').at(-1);
    expect(event).toMatchObject({ slot: 'checkout.cardTerminal', moduleId: 'broken' });
  });

  it('asks nothing while the payment screen is closed', () => {
    const provide = vi.fn(async () => terminal('x'));
    slots.current = [{ moduleId: 'privat-terminal', value: provide }];
    const { result } = renderHook(() => useCardTerminal(false));
    expect(result.current).toEqual({ terminal: null, resolving: false });
    expect(provide).not.toHaveBeenCalled();
  });
});

describe('useCardTerminal with no terminal set up', () => {
  it('stops waiting once every module said it has none', async () => {
    slots.current = [{ moduleId: 'privat-terminal', value: async () => null }];
    const { result } = renderHook(() => useCardTerminal(true));
    expect(result.current.resolving).toBe(true);
    await waitFor(() => expect(result.current).toEqual({ terminal: null, resolving: false }));
  });
});

describe('guardCardTerminal', () => {
  it('reads a purchase that throws as a lost answer, so the till checks before charging again', async () => {
    const bad: CardTerminal = {
      title: 't',
      purchase: async () => { throw new Error('socket'); },
      cancel: async () => { throw new Error('gone'); },
      lastOperation: async () => { throw new Error('nope'); },
    };
    const safe = guardCardTerminal(bad, 'privat-terminal');
    expect(await safe.purchase(100)).toEqual({ kind: 'unknown', message: 'socket' });
    await expect(safe.cancel()).resolves.toBeUndefined();
    expect(await safe.lastOperation()).toEqual({ error: 'nope' });
  });
});
