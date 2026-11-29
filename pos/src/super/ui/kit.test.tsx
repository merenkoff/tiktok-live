// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The super admin's shared pieces (TechDocs/POS_SUPER_ADMIN_V2.md, СА1): the
// drawer that keeps the keyboard inside itself, the toast that outlives the
// page it was said on, and the one way to ask «are you sure?».

import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Drawer } from './Drawer';
import { ToastHost } from './ToastHost';
import { TOAST_LIMIT, TOAST_MS, clearToasts, toast } from './toast';
import { useConfirm } from './useConfirm';

afterEach(() => {
  clearToasts();
  vi.useRealTimers();
});

function DrawerHarness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Відкрити
      </button>
      {open && (
        <Drawer label="Лід" title="Олена" onClose={() => setOpen(false)}>
          <button type="button">Перша</button>
          <button type="button">Остання</button>
        </Drawer>
      )}
    </>
  );
}

describe('Drawer', () => {
  it('takes the focus when it opens and gives it back to what opened it', async () => {
    const user = userEvent.setup();
    render(<DrawerHarness />);
    const opener = screen.getByRole('button', { name: 'Відкрити' });
    await user.click(opener);

    const card = screen.getByRole('dialog', { name: 'Лід' });
    expect(card).toHaveFocus();
    expect(screen.getByRole('heading', { name: 'Олена' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('keeps Tab inside the card, both ways round', async () => {
    const user = userEvent.setup();
    render(<DrawerHarness />);
    await user.click(screen.getByRole('button', { name: 'Відкрити' }));
    const close = screen.getByRole('button', { name: 'Закрити' });
    const last = screen.getByRole('button', { name: 'Остання' });

    await user.tab();
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(last).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();
  });

  it('closes on its X and on a press beside the card, never on a press inside it', async () => {
    const user = userEvent.setup();
    render(<DrawerHarness />);
    await user.click(screen.getByRole('button', { name: 'Відкрити' }));
    await user.click(screen.getByRole('button', { name: 'Перша' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await user.click(screen.getByRole('dialog').parentElement!);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Відкрити' }));
    await user.click(screen.getByRole('button', { name: 'Закрити' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('toast', () => {
  it('is said once and goes by itself', () => {
    vi.useFakeTimers();
    render(<ToastHost />);
    act(() => void toast('Збережено: Шабля.'));
    expect(screen.getByText('Збережено: Шабля.')).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(TOAST_MS + 50));
    expect(screen.queryByText('Збережено: Шабля.')).not.toBeInTheDocument();
  });

  it('keeps an error longer than a «done»', () => {
    vi.useFakeTimers();
    render(<ToastHost />);
    act(() => void toast('Не вдалося.', { tone: 'error' }));
    act(() => void vi.advanceTimersByTime(TOAST_MS + 50));
    expect(screen.getByText('Не вдалося.')).toBeInTheDocument();
    expect(screen.getByTestId('super-toast')).toHaveAttribute('data-tone', 'error');
  });

  it('runs its action — the undo — and leaves', async () => {
    const user = userEvent.setup();
    const undo = vi.fn();
    render(<ToastHost />);
    act(() => void toast('Модуль відключено.', { action: { label: 'Скасувати', run: undo } }));
    await user.click(screen.getByRole('button', { name: 'Скасувати' }));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Модуль відключено.')).not.toBeInTheDocument();
  });

  it('shows the newest few, not a tower of them', () => {
    render(<ToastHost />);
    act(() => {
      for (let i = 1; i <= TOAST_LIMIT + 2; i += 1) toast(`№${i}`);
    });
    expect(screen.getAllByTestId('super-toast')).toHaveLength(TOAST_LIMIT);
    expect(screen.queryByText('№1')).not.toBeInTheDocument();
    expect(screen.getByText(`№${TOAST_LIMIT + 2}`)).toBeInTheDocument();
  });

  it('is not a second «status» on a page that has its own', () => {
    render(<ToastHost />);
    act(() => void toast('Готово.'));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});

function ConfirmHarness({ onAnswer }: { onAnswer: (yes: boolean) => void }) {
  const [confirm, sheet] = useConfirm();
  return (
    <>
      <button
        type="button"
        onClick={() =>
          void confirm({ title: 'Відкликати зв’язку?', message: 'Точка більше не зможе питати кухню.', confirmLabel: 'Відкликати', tone: 'danger' }).then(
            onAnswer
          )
        }
      >
        Спитати
      </button>
      {sheet}
    </>
  );
}

describe('useConfirm', () => {
  it('answers «yes» only to the confirming button', async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(<ConfirmHarness onAnswer={onAnswer} />);

    await user.click(screen.getByRole('button', { name: 'Спитати' }));
    const sheet = screen.getByRole('alertdialog', { name: 'Відкликати зв’язку?' });
    expect(sheet).toHaveTextContent('Точка більше не зможе питати кухню.');
    await user.click(screen.getByRole('button', { name: 'Відкликати' }));
    expect(onAnswer).toHaveBeenLastCalledWith(true);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('answers «no» to «Скасувати» and to Escape', async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(<ConfirmHarness onAnswer={onAnswer} />);

    await user.click(screen.getByRole('button', { name: 'Спитати' }));
    await user.click(screen.getByRole('button', { name: 'Скасувати' }));
    expect(onAnswer).toHaveBeenLastCalledWith(false);

    await user.click(screen.getByRole('button', { name: 'Спитати' }));
    await user.keyboard('{Escape}');
    expect(onAnswer).toHaveBeenCalledTimes(2);
    expect(onAnswer).toHaveBeenLastCalledWith(false);
  });
});
