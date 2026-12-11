// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Картка» with a bank terminal (TechDocs/POS_CARD_TERMINAL_PRIVATBANK.md):
// the sum goes to the terminal, and the sale is filed only on its «approved» —
// never charged twice, never filed on a lost answer without the cashier's look.

import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CheckoutModal, type TerminalHold } from './CheckoutModal';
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

  it('offers nothing else until a lost answer is cleared up', async () => {
    const terminal = fakeTerminal([{ kind: 'unknown', message: 'x' }], {
      approvedPurchase: true,
      amountCents: 5_000,
      summary: 'Оплата · 50,00 ₴',
      providerRef: 'privatbank:T1:41:1',
    });
    const { onConfirm } = renderCard(terminal);
    await act(async () => {
      fireEvent.click(screen.getByTestId('checkout-terminal-pay'));
    });
    // No second request, no «by hand», no cash on top of money that may be gone.
    expect(screen.getByTestId('checkout-terminal-pay')).toBeDisabled();
    expect(screen.queryByTestId('checkout-card-manual')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Готівка' }));
    expect(screen.getByTestId('checkout-terminal-unclear')).toHaveTextContent('не з’ясована');
    expect(screen.getByTestId('checkout-cash-submit')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Картка' }));
    // The terminal's last operation is another sale's: the card may be asked again.
    await act(async () => {
      fireEvent.click(screen.getByTestId('checkout-terminal-check-last'));
    });
    expect(screen.getByTestId('checkout-terminal-pay')).toBeEnabled();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(terminal.purchase).toHaveBeenCalledTimes(1);
  });

  it('does not take the previous customer’s payment of the same sum for this one', async () => {
    const terminal = fakeTerminal([{ kind: 'unknown', message: 'x' }], {
      approvedPurchase: true,
      amountCents: 22_050,
      summary: 'Оплата · 220,50 ₴ · схвалено',
      providerRef: 'privatbank:T1:41:1',
      beforeThisAttempt: true,
    });
    const { onConfirm } = renderCard(terminal);
    await act(async () => {
      fireEvent.click(screen.getByTestId('checkout-terminal-pay'));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('checkout-terminal-check-last'));
    });
    expect(screen.queryByTestId('checkout-terminal-accept-last')).not.toBeInTheDocument();
    expect(screen.getByTestId('checkout-terminal-last')).toHaveTextContent('попередня операція');
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('lets the cashier say the matching operation is another one', async () => {
    const terminal = fakeTerminal([{ kind: 'unknown', message: 'x' }], {
      approvedPurchase: true,
      amountCents: 22_050,
      summary: 'Оплата · 220,50 ₴ · схвалено',
      providerRef: 'privatbank:T1:41:1',
    });
    const { onConfirm } = renderCard(terminal);
    await act(async () => {
      fireEvent.click(screen.getByTestId('checkout-terminal-pay'));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('checkout-terminal-check-last'));
    });
    expect(screen.getByTestId('checkout-terminal-pay')).toBeDisabled();
    fireEvent.click(screen.getByTestId('checkout-terminal-not-this'));
    expect(screen.getByTestId('checkout-terminal-pay')).toBeEnabled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('when the last operation cannot be read, waits for the cashier’s own look at the terminal', async () => {
    const terminal = fakeTerminal([{ kind: 'unknown', message: 'x' }]);
    renderCard(terminal);
    await act(async () => {
      fireEvent.click(screen.getByTestId('checkout-terminal-pay'));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('checkout-terminal-check-last'));
    });
    expect(screen.getByTestId('checkout-terminal-pay')).toBeDisabled();
    fireEvent.click(screen.getByTestId('checkout-terminal-not-paid'));
    expect(screen.getByTestId('checkout-terminal-pay')).toBeEnabled();
  });

  it('keeps an approved payment across a closed payment screen, and never asks the card twice', async () => {
    // The sell screen keeps what the terminal took: the payment screen closes for an
    // excise stamp or a refused receipt while the sale is still unfinished.
    let hold: TerminalHold | null = null;
    const onTerminalHold = vi.fn((next: TerminalHold | null) => {
      hold = next;
    });
    const terminal = fakeTerminal([APPROVED]);
    const first = render(
      <CheckoutModal
        totalCents={22_050}
        loading={false}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        cardTerminal={terminal}
        terminalHold={hold}
        onTerminalHold={onTerminalHold}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Картка' }));
    await act(async () => {
      fireEvent.click(screen.getByTestId('checkout-terminal-pay'));
    });
    expect(hold).toMatchObject({ kind: 'paid', amountCents: 22_050, providerRef: 'privatbank:T1:42:999' });
    first.unmount();

    const onConfirm = vi.fn();
    render(
      <CheckoutModal
        totalCents={22_050}
        loading={false}
        onClose={vi.fn()}
        onConfirm={onConfirm}
        cardTerminal={terminal}
        terminalHold={hold}
        onTerminalHold={onTerminalHold}
      />
    );
    // It opens on the card, says the money is in, and cash is not offered on top.
    expect(screen.getByTestId('checkout-terminal-held')).toHaveTextContent('вже прийнято 220,50 ₴');
    expect(screen.getByTestId('checkout-terminal-pay')).toHaveTextContent('оплату 220,50 ₴ прийнято');
    await act(async () => {
      fireEvent.click(screen.getByTestId('checkout-terminal-pay'));
    });
    expect(terminal.purchase).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith(
      [{ method: 'card', amount_cents: 22_050, provider_ref: 'privatbank:T1:42:999' }],
      { cashRounding: 0 }
    );
    fireEvent.click(screen.getByRole('button', { name: 'Готівка' }));
    expect(screen.getByTestId('checkout-cash-submit')).toBeDisabled();
  });

  it('does not charge a new sum on top of an approved one; the cashier cancels it on the terminal first', async () => {
    const terminal = fakeTerminal([]);
    function Held() {
      const [hold, setHold] = useState<TerminalHold | null>({
        kind: 'paid',
        amountCents: 22_050,
        providerRef: 'privatbank:T1:42:999',
        summary: '',
      });
      return (
        <CheckoutModal
          totalCents={30_000}
          loading={false}
          onClose={vi.fn()}
          onConfirm={vi.fn()}
          cardTerminal={terminal}
          terminalHold={hold}
          onTerminalHold={setHold}
        />
      );
    }
    render(<Held />);
    expect(screen.getByTestId('checkout-terminal-held')).toHaveTextContent('Сума до сплати тепер 300,00 ₴');
    fireEvent.click(screen.getByRole('button', { name: 'Картка' }));
    expect(screen.getByTestId('checkout-terminal-pay')).toBeDisabled();
    // Forgotten only on the second tap.
    fireEvent.click(screen.getByTestId('checkout-terminal-forget'));
    expect(screen.getByTestId('checkout-terminal-held')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('checkout-terminal-forget'));
    expect(screen.queryByTestId('checkout-terminal-held')).not.toBeInTheDocument();
    expect(screen.getByTestId('checkout-terminal-pay')).toBeEnabled();
    expect(terminal.purchase).not.toHaveBeenCalled();
  });

  it('does not offer «confirm by hand» while the modules are still being asked for a terminal', () => {
    const onConfirm = vi.fn();
    render(
      <CheckoutModal totalCents={22_050} loading={false} onClose={vi.fn()} onConfirm={onConfirm} cardTerminalResolving />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Картка' }));
    expect(screen.getByTestId('checkout-card-confirm')).toBeDisabled();
    expect(screen.getByTestId('checkout-card-confirm')).toHaveTextContent('Шукаємо термінал');
  });

  it('locks the sums of a mixed payment while the terminal waits for the card', async () => {
    const terminal = fakeTerminal([]);
    render(
      <CheckoutModal totalCents={22_050} loading={false} onClose={vi.fn()} onConfirm={vi.fn()} cardTerminal={terminal} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Змішана' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Готівка' }), { target: { value: '100' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Картка' }), { target: { value: '120.50' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Картка 120,50 ₴ на терміналі/ }));
    });
    expect(screen.getByRole('textbox', { name: 'Готівка' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: 'Картка' })).toBeDisabled();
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
