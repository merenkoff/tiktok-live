// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The strip of a support visit (TechDocs/POS_SUPER_ADMIN_V2.md, СА9): whose
// cabinet this is, how long is left, and no way to put it out of sight.

import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '@pos/platform';
import type { AuthResponse } from '../types';
import { SupportEnded, SupportSessionStrip } from './SupportSessionStrip';

const NOW = Date.parse('2026-11-30T12:00:00Z');

function signIn(support: { expires_at: string; seconds_left?: number } | undefined) {
  const auth = {
    token: 't',
    expires_at: '2026-11-30T12:30:00Z',
    ...(support ? { support } : {}),
    staff: { id: 1, display_name: 'Підтримка The Live Shop', role: 'owner' },
    store: { id: 1, name: 'Шабля', slug: 'shablya', currency: 'UAH', license_notice: null },
  } as unknown as AuthResponse;
  act(() => useAuthStore.setState({ auth, isAuthenticated: true }));
}

const logout = vi.fn(async () => {
  useAuthStore.setState({ auth: null, isAuthenticated: false });
});
const realLogout = useAuthStore.getState().logout;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  logout.mockClear();
  act(() => useAuthStore.setState({ logout }));
});

afterEach(() => {
  vi.useRealTimers();
  act(() => useAuthStore.setState({ auth: null, isAuthenticated: false, logout: realLogout }));
});

describe('SupportSessionStrip', () => {
  it('counts down on the server’s clock: a device five minutes slow sees the real half hour', () => {
    render(<SupportSessionStrip />);
    // The server's `expires_at` reads 12:35 on this slow clock; it said 1800 s were left.
    signIn({ expires_at: '2026-11-30T12:35:00Z', seconds_left: 1800 });
    expect(screen.getByTestId('support-left')).toHaveTextContent('Лишилось 30:00');
    act(() => vi.advanceTimersByTime(1800_000));
    expect(logout).toHaveBeenCalled();
  });

  it('draws nothing for a session a store’s own people opened', () => {
    render(<SupportSessionStrip />);
    expect(screen.queryByTestId('support-strip')).not.toBeInTheDocument();
    signIn(undefined);
    expect(screen.queryByTestId('support-strip')).not.toBeInTheDocument();
  });

  it('says whose cabinet this is, what is closed and how long is left — and takes its own row', () => {
    render(<SupportSessionStrip />);
    signIn({ expires_at: '2026-11-30T12:27:04Z' });
    const strip = screen.getByRole('status', { name: 'Сесія підтримки' });
    expect(strip).toHaveTextContent('ви в кабінеті «Шабля» замість власника');
    expect(strip).toHaveTextContent('Продажі, оплати, зміни й чеки ПРРО та реквізити QR-оплати — недоступні.');
    expect(screen.getByTestId('support-left')).toHaveTextContent('Лишилось 27:04');
    // The frames start under it, like under the licence strip.
    expect(document.documentElement.style.getPropertyValue('--lic-h')).toMatch(/^\d+px$/);
    // The one button ends the visit; nothing hides the strip.
    expect(strip.querySelectorAll('button')).toHaveLength(1);

    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByTestId('support-left')).toHaveTextContent('Лишилось 27:01');
    expect(logout).not.toHaveBeenCalled();
  });

  it('ends the visit by «Завершити»', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<SupportSessionStrip />);
    signIn({ expires_at: '2026-11-30T12:27:04Z' });
    await user.click(screen.getByRole('button', { name: 'Завершити' }));
    expect(logout).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('support-strip')).not.toBeInTheDocument();
    expect(document.documentElement.style.getPropertyValue('--lic-h')).toBe('');
  });

  it('lets go by itself when the time is out', () => {
    render(<SupportSessionStrip />);
    signIn({ expires_at: '2026-11-30T12:00:02Z' });
    expect(screen.getByTestId('support-left')).toHaveTextContent('Лишилось 0:02');
    act(() => vi.advanceTimersByTime(2500));
    expect(logout).toHaveBeenCalled();
    expect(screen.queryByTestId('support-strip')).not.toBeInTheDocument();
  });
});

describe('SupportEnded', () => {
  it('is where a support tab ends: no login form, only the way out', async () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<SupportEnded />);
    expect(screen.getByRole('heading', { name: 'Сесію підтримки завершено' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Закрити вкладку' }));
    expect(close).toHaveBeenCalled();
    close.mockRestore();
  });
});
