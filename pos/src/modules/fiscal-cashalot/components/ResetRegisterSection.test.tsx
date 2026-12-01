// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Скинути стан ПРРО» — Cashalot's `Cleanup` from `/admin/fiscal`. It deletes
// Cashalot's unsent offline documents and closes the shift, so nothing is sent
// until the owner has read what will happen and ticked that they understand.

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@host/test/utils';
import type { RegisterResetResponse } from '../../fiscal-core/types';

const resetFiscalRegisterState = vi.fn<[number?, { confirmOffline?: boolean }?], Promise<RegisterResetResponse>>();

vi.mock('../../fiscal-core/data/fiscalApi', () => ({
  resetFiscalRegisterState: (n?: number, o?: { confirmOffline?: boolean }) => resetFiscalRegisterState(n, o),
}));

const { ResetRegisterSection } = await import('./ResetRegisterSection');

beforeEach(() => vi.clearAllMocks());

describe('ResetRegisterSection', () => {
  it('sends nothing until the owner has read the consequences and ticked them', async () => {
    const user = userEvent.setup();
    resetFiscalRegisterState.mockResolvedValue({ shift_closed: true, z_report: {}, z_report_text: 'Z-ЗВІТ' });
    const onDone = vi.fn();
    renderWithProviders(<ResetRegisterSection registerNo={2} onDone={onDone} />);

    await user.click(screen.getByTestId('register-reset-open'));
    expect(screen.getByText(/видалить чеки, які він зберіг в офлайні/)).toBeInTheDocument();
    const confirm = screen.getByTestId('register-reset-confirm');
    expect(confirm).toBeDisabled();

    await user.click(screen.getByTestId('register-reset-understood'));
    await user.click(confirm);

    expect(resetFiscalRegisterState).toHaveBeenCalledWith(2, { confirmOffline: false });
    expect(await screen.findByTestId('register-reset-done')).toHaveTextContent(
      'Відкриту зміну закрито. Нова відкриється з каси, як завжди.'
    );
    expect(screen.getByText('Z-ЗВІТ')).toBeInTheDocument();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('lists the receipts Cashalot holds offline and needs a second tick before resetting them away', async () => {
    const user = userEvent.setup();
    resetFiscalRegisterState
      .mockRejectedValueOnce({
        response: {
          status: 409,
          data: {
            error: 'provider_offline_documents',
            message: 'Провайдер зберіг в офлайні 1 чек цієї каси. Якщо вони ще не дійшли до податкової, після скидання їх там не буде',
            count: 1,
            documents: [{ receipt_number: 'R-17', fiscal_code: '82563.7.6127', total_cents: 25000, created_at: '2026-11-30T10:00:00Z' }],
          },
        },
      })
      .mockResolvedValueOnce({ shift_closed: false, z_report: null, z_report_text: null, offline_documents_marked: 1 });
    const onDone = vi.fn();
    renderWithProviders(<ResetRegisterSection onDone={onDone} />);

    await user.click(screen.getByTestId('register-reset-open'));
    await user.click(screen.getByTestId('register-reset-understood'));
    await user.click(screen.getByTestId('register-reset-confirm'));

    const offline = await screen.findByTestId('register-reset-offline');
    expect(offline).toHaveTextContent('R-17');
    expect(offline).toHaveTextContent('250.00 ₴');
    expect(offline).toHaveTextContent('ФН 82563.7.6127');
    // Not an error, and nothing done yet: the second tick first.
    expect(screen.queryByTestId('fiscal-support-code')).not.toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByTestId('register-reset-confirm')).toBeDisabled();

    await user.click(screen.getByTestId('register-reset-offline-understood'));
    await user.click(screen.getByTestId('register-reset-confirm'));
    expect(resetFiscalRegisterState).toHaveBeenLastCalledWith(1, { confirmOffline: true });
    expect(await screen.findByTestId('register-reset-done')).toHaveTextContent('Офлайн-чеки Cashalot (1)');
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('cancels without a request', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ResetRegisterSection />);
    await user.click(screen.getByTestId('register-reset-open'));
    await user.click(screen.getByRole('button', { name: 'Скасувати' }));
    expect(screen.queryByTestId('register-reset-confirm')).not.toBeInTheDocument();
    expect(resetFiscalRegisterState).not.toHaveBeenCalled();
  });

  it('shows the server’s refusal with its support code', async () => {
    const user = userEvent.setup();
    resetFiscalRegisterState.mockRejectedValue({
      response: {
        status: 502,
        data: { error: 'unavailable', message: 'Немає звʼязку з ПРРО — спробуйте ще раз', support_code: 'FS-UNAVAILABLE' },
      },
    });
    const onDone = vi.fn();
    renderWithProviders(<ResetRegisterSection onDone={onDone} />);
    await user.click(screen.getByTestId('register-reset-open'));
    await user.click(screen.getByTestId('register-reset-understood'));
    await user.click(screen.getByTestId('register-reset-confirm'));
    expect(await screen.findByText('Немає звʼязку з ПРРО — спробуйте ще раз')).toBeInTheDocument();
    expect(screen.getByTestId('fiscal-support-code')).toHaveTextContent('FS-UNAVAILABLE');
    // A reset without an answer may have happened: the page reads its lists again.
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
