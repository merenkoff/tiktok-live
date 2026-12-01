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

const resetFiscalRegisterState = vi.fn<[number?], Promise<RegisterResetResponse>>();

vi.mock('../../fiscal-core/data/fiscalApi', () => ({
  resetFiscalRegisterState: (n?: number) => resetFiscalRegisterState(n),
}));

const { ResetRegisterSection } = await import('./ResetRegisterSection');

beforeEach(() => vi.clearAllMocks());

describe('ResetRegisterSection', () => {
  it('sends nothing until the owner has read the consequences and ticked them', async () => {
    const user = userEvent.setup();
    resetFiscalRegisterState.mockResolvedValue({ shift_closed: true, z_report: {}, z_report_text: 'Z-ЗВІТ' });
    renderWithProviders(<ResetRegisterSection registerNo={2} />);

    await user.click(screen.getByTestId('register-reset-open'));
    expect(screen.getByText(/видалить чеки, які він зберіг в офлайні/)).toBeInTheDocument();
    const confirm = screen.getByTestId('register-reset-confirm');
    expect(confirm).toBeDisabled();

    await user.click(screen.getByTestId('register-reset-understood'));
    await user.click(confirm);

    expect(resetFiscalRegisterState).toHaveBeenCalledWith(2);
    expect(await screen.findByTestId('register-reset-done')).toHaveTextContent('Відкриту зміну закрито');
    expect(screen.getByText('Z-ЗВІТ')).toBeInTheDocument();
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
    renderWithProviders(<ResetRegisterSection />);
    await user.click(screen.getByTestId('register-reset-open'));
    await user.click(screen.getByTestId('register-reset-understood'));
    await user.click(screen.getByTestId('register-reset-confirm'));
    expect(await screen.findByText('Немає звʼязку з ПРРО — спробуйте ще раз')).toBeInTheDocument();
    expect(screen.getByTestId('fiscal-support-code')).toHaveTextContent('FS-UNAVAILABLE');
  });
});
