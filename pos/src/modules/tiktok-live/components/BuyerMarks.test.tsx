// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// ЕФ8: a buyer's marks behind «Покупець…» — «лише після оплати» in one tap,
// blocking only after a second.

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@host/test/utils';
import { BuyerMarkPills, BuyerMarks } from './BuyerMarks';

const BUYER = { id: 7, tiktok_user_id: '7', handle: 'mama_ira', nickname: 'Іра' };

describe('BuyerMarks (ЕФ8)', () => {
  it('marks «лише після оплати» in one tap and blocks only after a second', async () => {
    const user = userEvent.setup();
    const onMark = vi.fn(async () => null);
    renderWithProviders(<BuyerMarks buyer={BUYER} onMark={onMark} />);

    await user.click(screen.getByTestId('buyer-marks-open'));
    await user.click(screen.getByRole('button', { name: 'Лише після оплати' }));
    await waitFor(() => expect(onMark).toHaveBeenCalledWith(7, { first_paid: true }));

    await user.click(screen.getByTestId('buyer-marks-open'));
    await user.click(screen.getByRole('button', { name: 'Заблокувати' }));
    expect(onMark).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Заявки покупця закриються/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Так, заблокувати' }));
    await waitFor(() => expect(onMark).toHaveBeenLastCalledWith(7, { blocked: true }));
  });

  it('offers to take a mark off, and shows a refusal in words', async () => {
    const user = userEvent.setup();
    const onMark = vi.fn(async () => 'Такого покупця немає.');
    renderWithProviders(<BuyerMarks buyer={{ ...BUYER, first_paid: true, blocked: true }} onMark={onMark} />);
    await user.click(screen.getByTestId('buyer-marks-open'));
    expect(screen.getByRole('button', { name: 'Знову тримати бронь' })).toBeDisabled(); // blocked first
    await user.click(screen.getByRole('button', { name: 'Розблокувати' }));
    expect(await screen.findByText('Такого покупця немає.')).toBeInTheDocument();
  });

  it('draws the marks as pills', () => {
    renderWithProviders(<BuyerMarkPills buyer={{ ...BUYER, first_paid: true, first_paid_auto: true }} />);
    expect(screen.getByTestId('buyer-mark')).toHaveTextContent('лише після оплати (бронь згоряла)');
  });
});
