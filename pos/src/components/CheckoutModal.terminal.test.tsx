// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Картка» with a bank terminal (TechDocs/POS_CARD_TERMINAL_PRIVATBANK.md):
// the sum goes to the terminal, and the sale is filed only on its «approved» —
// never charged twice, never filed on a lost answer without the cashier's look.

import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CheckoutModal } from './CheckoutModal';
import type { CardTerminal, TerminalLastOperation, TerminalOutcome } from '../lib/cardTerminal';

function fakeTerminal(outcomes: TerminalOutcome[], last?: TerminalLastOperation) {
  let resolveNext: ((o: TerminalOutcome) => void) | null = null;
  const terminal: CardTerminal & { purchase: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn> } = {
    title: 'Термінал ПриватБанку',
    purchase: vi.fn(
      () =>
        new Promise<TerminalOutcome>((resolve) => {
          const next = outcomes.shift();
          if (next) resolve(next);
          else resolveNext = resolve;
        })
    ),
    cancel: vi.fn(async () => {
      resolveNext?.({ kind: 'cancelled' });
    }),
    lastOperation: vi.fn(async () => last ?? { error: 'нема' }),
  };
  return terminal;
}

function renderCard(terminal: CardTerminal, totalCents = 22_050) {
  const onConfirm = vi.fn();
  const view = render(
    <CheckoutModal totalCents={totalCents} loading={false} onClose={vi.fn()} onConfirm={onConfirm} cardTerminal={terminal} />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Картка' }));
  return { onConfirm, ...view };
}

const APPROVED: TerminalOutcome = {
  kind: 'approved',
  amountCents: 22_050,
  providerRef: 'privatbank:T1:42:999',
  summary: 'VISA 4731…9838 · код 123456',
};

describe('CheckoutModal with a card terminal', () => {
  it('sends the sum and files the sale with the terminal reference once approved', async () => {
    const terminal = fakeTerminal([APPROVED]);
    const { onConfirm } = renderCard(terminal);
    await act(async () => {
      fireEvent.click(screen.getByTestId('checkout-terminal-pay'));
    });
    expect(terminal.purchase).toHaveBeenCalledWith(22_050);
    expect(onConfirm).toHaveBeenCalledWith(
      [{ method: 'card', amount_cents: 22_050, provider_ref: 'privatbank:T1:42:999' }],
      { cashRounding: 0 }
    );
  });

  it('does not charge again when the sale itself failed after the approval', async () => {
    const terminal = fakeTerminal([APPROVED]);
    const { onConfirm } = renderCard(terminal);
    await act(async () => {
      fireEvent.click(screen.getByTestId('checkout-terminal-pay'));
    });
    expect(screen.getByTestId('checkout-terminal-pay')).toHaveTextContent('оплату 220,50 ₴ прийнято');
    await act(async () => {
      fireEvent.click(screen.getByTestId('checkout-terminal-pay'));
    });
    expect(terminal.purchase).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledTimes(2);
    // And the manual button is gone: the money is already in.
    expect(screen.queryByTestId('checkout-card-manual')).not.toBeInTheDocument();
  });

  it('says a decline and files nothing', async () => {
    const terminal = fakeTerminal([{ kind: 'declined', message: 'Недостатньо коштів' }]);
    const { onConfirm } = renderCard(terminal);
    await act(async () => {
      fireEvent.click(screen.getByTestId('checkout-terminal-pay'));
    });
    expect(screen.getByTestId('checkout-terminal-outcome')).toHaveTextContent('Оплату не проведено: Недостатньо коштів');
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('waits for the card with a cancel that reaches the terminal, and keeps the screen open', async () => {
    const terminal = fakeTerminal([]);
    const { onConfirm } = renderCard(terminal);
    await act(async () => {
      fireEvent.click(screen.getByTestId('checkout-terminal-pay'));
    });
    expect(screen.getByTestId('checkout-terminal-waiting')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Закрити' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Готівка' })).toBeDisabled();
    await act(async () => {
      fireEvent.click(screen.getByTestId('checkout-terminal-cancel'));
    });
    expect(terminal.cancel).toHaveBeenCalled();
    expect(screen.getByTestId('checkout-terminal-outcome')).toHaveTextContent('скасовано');
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('after a lost answer, files the sale only on the terminal’s own last operation', async () => {
    const terminal = fakeTerminal([{ kind: 'unknown', message: 'зв’язок обірвався' }], {
      approvedPurchase: true,
      amountCents: 22_050,
      summary: 'Оплата · 220,50 ₴ · схвалено',
      providerRef: 'privatbank:T1:43:1000',
    });
    const { onConfirm } = renderCard(terminal);
    await act(async () => {
      fireEvent.click(screen.getByTestId('checkout-terminal-pay'));
    });
    expect(screen.getByTestId('checkout-terminal-outcome')).toHaveTextContent('гроші могли списатися');
    expect(onConfirm).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByTestId('checkout-terminal-check-last'));
    });
    expect(screen.getByTestId('checkout-terminal-last')).toHaveTextContent('Оплата · 220,50 ₴ · схвалено');
    fireEvent.click(screen.getByTestId('checkout-terminal-accept-last'));
    expect(onConfirm).toHaveBeenCalledWith(
      [{ method: 'card', amount_cents: 22_050, provider_ref: 'privatbank:T1:43:1000' }],
      { cashRounding: 0 }
    );
  });

  it('does not offer a last operation of another sum as this payment', async () => {
    const terminal = fakeTerminal([{ kind: 'unknown', message: 'x' }], {
      approvedPurchase: true,
      amountCents: 5_000,
      summary: 'Оплата · 50,00 ₴',
      providerRef: 'privatbank:T1:41:1',
    });
    renderCard(terminal);
    await act(async () => {
      fireEvent.click(screen.getByTestId('checkout-terminal-pay'));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('checkout-terminal-check-last'));
    });
    expect(screen.queryByTestId('checkout-terminal-accept-last')).not.toBeInTheDocument();
    expect(screen.getByTestId('checkout-terminal-last')).toHaveTextContent('не списано');
  });

  it('keeps the manual confirmation for a payment run on the terminal by hand', () => {
    const { onConfirm } = renderCard(fakeTerminal([]));
    fireEvent.click(screen.getByTestId('checkout-card-manual'));
    expect(onConfirm).toHaveBeenCalledWith([{ method: 'card', amount_cents: 22_050 }], { cashRounding: 0 });
  });

  it('sends only the card part of a mixed payment', async () => {
    const terminal = fakeTerminal([
      { kind: 'approved', amountCents: 12_050, providerRef: 'privatbank:T1:44:7', summary: '' },
    ]);
    const onConfirm = vi.fn();
    render(
      <CheckoutModal totalCents={22_050} loading={false} onClose={vi.fn()} onConfirm={onConfirm} cardTerminal={terminal} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Змішана' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Готівка' }), { target: { value: '100' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Картка' }), { target: { value: '120.50' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Картка 120,50 ₴ на терміналі/ }));
    });
    expect(terminal.purchase).toHaveBeenCalledWith(12_050);
    expect(onConfirm).toHaveBeenCalledWith(
      [
        { method: 'cash', amount_cents: 10_000 },
        { method: 'card', amount_cents: 12_050, provider_ref: 'privatbank:T1:44:7' },
      ],
      { cashRounding: 0 }
    );
  });
});
