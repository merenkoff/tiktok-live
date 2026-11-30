// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Увійти як власник» from the super admin's side (TechDocs/POS_SUPER_ADMIN_V2.md,
// СА9): a reason, then one click that opens the cabinet in a tab of its own.

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthResponse } from '../../types';
import { superApi } from '../superApi';
import { SupportSessionDialog } from './SupportSessionDialog';

const AUTH = {
  token: 'store-session-token',
  expires_at: '2026-11-30T12:30:00Z',
  support: { expires_at: '2026-11-30T12:30:00Z' },
  staff: { id: 1, display_name: 'Підтримка The Live Shop', role: 'owner', blocked_sections: [] },
  store: { id: 3, name: 'Шабля', slug: 'shablya', module_remotes: {} },
} as unknown as AuthResponse;

const PERSON = { id: 1, name: 'Тарас', login: 'owner@shablya.test' };

function mount() {
  const onStarted = vi.fn();
  const onClose = vi.fn();
  render(<SupportSessionDialog storeId={3} storeName="Шабля" person={PERSON} onStarted={onStarted} onClose={onClose} />);
  return { onStarted, onClose };
}

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

describe('SupportSessionDialog', () => {
  it('asks why, gets the session, and opens the cabinet in a new tab without keeping the session here', async () => {
    const user = userEvent.setup();
    const start = vi.spyOn(superApi, 'startSupportSession').mockResolvedValue({ support_id: 12, staff_id: 1, login: PERSON.login, auth: AUTH });
    let handed: string | null = null;
    const open = vi.spyOn(window, 'open').mockImplementation(() => {
      handed = sessionStorage.getItem('pos_token');
      return {} as Window;
    });
    const { onStarted } = mount();

    const dialog = within(screen.getByRole('dialog', { name: 'Увійти як власник: Тарас' }));
    // The operator reads what the visit may and may not do before starting it.
    expect(dialog.getByTestId('support-rules')).toHaveTextContent('співробітники (новий, PIN, роль), ключі ПРРО');
    expect(dialog.getByTestId('support-rules')).toHaveTextContent('продажі, повернення, оплата рахунків і боргів');
    const go = dialog.getByRole('button', { name: 'Почати сесію' });
    expect(go).toBeDisabled();
    await user.type(dialog.getByLabelText('Причина'), '  Тарас просив налаштувати столи  ');
    await user.click(go);

    await waitFor(() => expect(start).toHaveBeenCalledWith(3, 1, { reason: 'Тарас просив налаштувати столи' }));
    const ready = within(await screen.findByRole('status', { name: 'Сесія підтримки' }));
    expect(ready.getByText(/Кабінет «Шабля» відкриється в новій вкладці — як власник/)).toBeInTheDocument();
    expect(onStarted).toHaveBeenCalledTimes(1);
    // Nothing opened yet: a tab is opened by a click, not by an answer from the server.
    expect(open).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Відкрити кабінет у новій вкладці' }));
    expect(open).toHaveBeenCalledWith('/admin', '_blank');
    expect(handed).toBe('store-session-token');
    // …and this tab is left a super admin's: no store session in its storage.
    expect(sessionStorage.getItem('pos_token')).toBeNull();
    expect(sessionStorage.getItem('pos_support_tab')).toBeNull();
    expect(ready.getByText(/Кабінет відкрито/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Відкрити ще раз' })).toBeInTheDocument();
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('says so when the browser blocked the tab, and lets the same session be opened again', async () => {
    const user = userEvent.setup();
    vi.spyOn(superApi, 'startSupportSession').mockResolvedValue({ support_id: 12, staff_id: 1, login: PERSON.login, auth: AUTH });
    const open = vi.spyOn(window, 'open').mockReturnValueOnce(null).mockReturnValue({} as Window);
    mount();
    await user.type(screen.getByLabelText('Причина'), 'Тарас просив');
    await user.click(screen.getByRole('button', { name: 'Почати сесію' }));
    await user.click(await screen.findByRole('button', { name: 'Відкрити кабінет у новій вкладці' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Браузер не відкрив вкладку');
    await user.click(screen.getByRole('button', { name: 'Відкрити кабінет у новій вкладці' }));
    expect(open).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps the server’s refusal in the dialog and opens nothing', async () => {
    const user = userEvent.setup();
    vi.spyOn(superApi, 'startSupportSession').mockRejectedValue(new Error('Власника в цьому магазині не знайдено'));
    const open = vi.spyOn(window, 'open');
    const { onStarted } = mount();
    await user.type(screen.getByLabelText('Причина'), 'Тарас просив');
    await user.click(screen.getByRole('button', { name: 'Почати сесію' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Власника в цьому магазині не знайдено');
    expect(onStarted).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });
});
