// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Усі заклади» (СК3): the sum, a row per store with its own figures, the
// periods of «Сьогодні», and «Перейти» into another store.

import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pulcinella } from '../lib/fixtures';

const posRequest = vi.fn();

vi.mock('@pos/platform', async () => {
  const real = await vi.importActual<typeof import('@pos/platform')>('@pos/platform');
  return { ...real, api: { posRequest: (...a: unknown[]) => posRequest(...a) } };
});

const { StoresPage } = await import('./StoresPage');
const { formatUah, useAuthStore } = await import('@pos/platform');
const { renderWithProviders } = await import('@host/test/utils');
const { addDays, deviceDay } = await import('../lib/period');

const uah = (cents: number) => formatUah(cents).replace(/\s/g, ' ');
const realSwitch = useAuthStore.getState().switchStore;

beforeEach(() => {
  posRequest.mockReset();
});

afterEach(() => {
  act(() => useAuthStore.setState({ switchStore: realSwitch }));
});

describe('StoresPage', () => {
  it('shows today’s sum and every store’s own figures', async () => {
    posRequest.mockResolvedValue(pulcinella());
    renderWithProviders(<StoresPage />);
    await waitFor(() => expect(screen.getByTestId('group-gross')).toHaveTextContent(uah(18_000)));
    expect(posRequest).toHaveBeenCalledWith('get', '/store-group/summary');
    expect(screen.getByRole('heading', { level: 2, name: 'Усі заклади' })).toBeInTheDocument();
    expect(screen.getByTestId('group-avg')).toHaveTextContent(uah(6_000));
    const cafe = screen.getByTestId('group-store-7');
    expect(cafe).toHaveTextContent('ви тут');
    expect(cafe).toHaveTextContent('Найкраще: Лате');
    expect(cafe).toHaveTextContent('56 % виторгу');
    expect(screen.getByTestId('group-store-9')).toHaveTextContent('2 чеки · середній');
    // Only another store offers «Перейти» — and, being a café too, «Взяти меню».
    expect(cafe.querySelector('button')).toBeNull();
    expect(screen.getByRole('button', { name: 'Перейти' })).toBeInTheDocument();
    expect(screen.queryByTestId('group-copy-menu-7')).toBeNull();
    expect(screen.getByTestId('group-copy-menu-9')).toHaveAttribute('href', '/admin/stores/menu?from=9');
    expect(screen.getByText('Готівка')).toBeInTheDocument();
  });

  it('asks the server for a preset’s window and draws its days', async () => {
    posRequest.mockResolvedValue(pulcinella());
    renderWithProviders(<StoresPage />);
    await waitFor(() => expect(screen.getByTestId('group-gross')).toBeInTheDocument());
    const today = deviceDay();
    posRequest.mockResolvedValue(
      pulcinella({
        from: addDays(today, -6),
        to: today,
        totals: {
          ...pulcinella().totals!,
          daily: [
            { date: addDays(today, -1), gross_cents: 6_000, refunded_cents: 0, net_cents: 6_000, sales_count: 1 },
            { date: today, gross_cents: 12_000, refunded_cents: 0, net_cents: 12_000, sales_count: 2 },
          ],
        },
      })
    );
    fireEvent.click(screen.getByRole('button', { name: '7 днів' }));
    await waitFor(() =>
      expect(posRequest).toHaveBeenLastCalledWith('get', `/store-group/summary?from=${addDays(today, -6)}&to=${today}`)
    );
    await waitFor(() => expect(screen.getByTestId(`group-day-${today}`)).toHaveTextContent(uah(12_000)));
  });

  it('keeps the newest period when an older read lands after it', async () => {
    posRequest.mockResolvedValue(pulcinella());
    renderWithProviders(<StoresPage />);
    await waitFor(() => expect(screen.getByTestId('group-gross')).toHaveTextContent(uah(18_000)));
    let releaseWeek: (value: unknown) => void = () => undefined;
    posRequest.mockReturnValueOnce(new Promise((resolve) => (releaseWeek = resolve)));
    fireEvent.click(screen.getByRole('button', { name: '7 днів' }));
    posRequest.mockResolvedValueOnce(pulcinella({ totals: { ...pulcinella().totals!, gross_cents: 5_000 } }));
    fireEvent.click(screen.getByRole('button', { name: 'Сьогодні' }));
    await waitFor(() => expect(screen.getByTestId('group-gross')).toHaveTextContent(uah(5_000)));
    await act(async () => releaseWeek(pulcinella({ totals: { ...pulcinella().totals!, gross_cents: 99_000 } })));
    expect(screen.getByTestId('group-gross')).toHaveTextContent(uah(5_000));
  });

  it('moves the session into another store on «Перейти»', async () => {
    posRequest.mockResolvedValue(pulcinella());
    const switchStore = vi.fn(() => new Promise<void>(() => undefined));
    act(() => useAuthStore.setState({ switchStore }));
    renderWithProviders(<StoresPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Перейти' }));
    expect(switchStore).toHaveBeenCalledWith(9);
    expect(screen.getByRole('status')).toHaveTextContent('Переходимо в «Кухня»…');
  });

  it('says a refused switch in the server’s words', async () => {
    posRequest.mockResolvedValue(pulcinella());
    const switchStore = vi.fn(() => Promise.reject({ response: { status: 404, data: { error: 'Магазин не знайдено' } } }));
    act(() => useAuthStore.setState({ switchStore }));
    renderWithProviders(<StoresPage />);
    const go = await screen.findByRole('button', { name: 'Перейти' });
    await act(async () => fireEvent.click(go));
    expect(screen.getByRole('alert')).toHaveTextContent('Магазин не знайдено');
  });

  it('gives rows and no sum across currencies', async () => {
    posRequest.mockResolvedValue(pulcinella({ mixed_currency: true, totals: null }));
    renderWithProviders(<StoresPage />);
    await waitFor(() => expect(screen.getByTestId('group-mixed')).toHaveTextContent('у різних валютах'));
    expect(screen.queryByTestId('group-stats')).not.toBeInTheDocument();
    expect(screen.getByTestId('group-store-9')).toBeInTheDocument();
  });

  it('explains a refusal and offers to try again', async () => {
    posRequest.mockRejectedValueOnce({ response: { status: 404, data: { error: 'Not found' } } });
    renderWithProviders(<StoresPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('лише власник кількох магазинів');
    posRequest.mockResolvedValue(pulcinella());
    fireEvent.click(screen.getByRole('button', { name: 'Спробувати ще раз' }));
    await waitFor(() => expect(screen.getByTestId('group-gross')).toBeInTheDocument());
  });
});
