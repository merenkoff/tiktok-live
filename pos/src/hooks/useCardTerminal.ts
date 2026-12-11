// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useState } from 'react';
import type { CardTerminal, TerminalLastOperation, TerminalOutcome } from '../lib/cardTerminal';
import { useModuleSlots } from '../modules/featureSlots';
import { reportModuleEvent } from '../modules/telemetry';

const SLOT = 'checkout.cardTerminal';

function message(e: unknown): string {
  if (typeof e === 'string') return e;
  if (e instanceof Error && e.message) return e.message;
  return 'Помилка модуля термінала';
}

/**
 * A module's terminal with its throws caught, so a bug in a module can never
 * leave the payment screen spinning. A `purchase` that throws is read as a lost
 * answer — the request may have left, so the money MAY have been taken — which
 * sends the cashier to the terminal's last operation rather than to a second
 * charge. The safe side of not knowing.
 */
export function guardCardTerminal(terminal: CardTerminal, moduleId: string): CardTerminal {
  const report = (error: unknown) => reportModuleEvent({ type: 'module_slot_error', slot: SLOT, moduleId, error });
  return {
    title: terminal.title,
    async purchase(amountCents): Promise<TerminalOutcome> {
      try {
        return await terminal.purchase(amountCents);
      } catch (e) {
        report(e);
        return { kind: 'unknown', message: message(e) };
      }
    },
    async cancel() {
      try {
        await terminal.cancel();
      } catch (e) {
        report(e);
      }
    },
    async lastOperation(): Promise<TerminalLastOperation | { error: string }> {
      try {
        return await terminal.lastOperation();
      } catch (e) {
        report(e);
        return { error: message(e) };
      }
    },
  };
}

/**
 * The bank terminal this till sends card sums to, or null — whichever module
 * in the `checkout.cardTerminal` slot (platform 27) answers one first, the
 * store's vertical first (TechDocs/POS_MODULE_SLOTS.md «Платіжний термінал»).
 * Asked each time the payment screen opens, so a change on «Обладнання»
 * applies to the next sale. No module, or none set up on this computer: null,
 * and the cashier confirms the card by hand as before.
 *
 * `resolving` is true from the moment the screen opens until the modules have
 * answered: the payment screen must not offer «confirm by hand» in that gap,
 * or a quick tap files a card sale the terminal never saw.
 */
export function useCardTerminal(open: boolean): { terminal: CardTerminal | null; resolving: boolean } {
  const providers = useModuleSlots(SLOT);
  const [terminal, setTerminal] = useState<CardTerminal | null>(null);
  const [resolved, setResolved] = useState(false);
  useEffect(() => {
    setResolved(false);
    if (!open || providers.length === 0) {
      setTerminal(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      let found: CardTerminal | null = null;
      for (const { value: provide, moduleId } of providers) {
        try {
          const answer = await provide();
          if (answer) {
            found = guardCardTerminal(answer, moduleId);
            break;
          }
        } catch (error) {
          reportModuleEvent({ type: 'module_slot_error', slot: SLOT, moduleId, error });
        }
      }
      if (cancelled) return;
      setTerminal(found);
      setResolved(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, providers]);
  return { terminal: open ? terminal : null, resolving: open && providers.length > 0 && !resolved };
}
