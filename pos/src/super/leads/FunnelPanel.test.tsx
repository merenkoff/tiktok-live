// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The funnel over «Ліди» (СА7): four numbers at a glance, the detail on demand,
// and nothing at all where the server has no funnel.

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SuperLeadFunnel } from '../superApi';

const funnel = (over: Partial<SuperLeadFunnel> = {}): SuperLeadFunnel => ({
  days: 90,
  leads: 40,
  contacted: 30,
  demo: 12,
  client: 5,
  lost: 8,
  with_store: 5,
  selling: 3,
  median_days: { lead_to_store: 6, store_to_first_sale: 2, lead_to_first_sale: 9 },
  sources: [
    { source: 'Google Ads', leads: 22, clients: 4 },
    { source: 'Instagram', leads: 10, clients: 0 },
  ],
  interests: [
    { interest: 'kafe', leads: 25, clients: 4 },
    { interest: null, leads: 3, clients: 0 },
  ],
  onboarding: {
    opened: 6,
    selling: 4,
    median_days_to_first_sale: 1,
    waiting: [
      { id: 31, name: 'Кав’ярня на розі', slug: 'kava-rig', days: 9 },
      { id: 32, name: 'Нова точка', slug: 'nova', days: 0 },
    ],
  },
  ...over,
});

const leadFunnel = vi.fn<(days: number) => Promise<SuperLeadFunnel>>();
vi.mock('../superApi', async () => {
  const real = await vi.importActual<typeof import('../superApi')>('../superApi');
  return { ...real, superApi: { leadFunnel: (days: number) => leadFunnel(days) } };
});

const { FunnelPanel } = await import('./FunnelPanel');

const show = (days = 90, onDays = vi.fn()) =>
  render(
    <MemoryRouter>
      <FunnelPanel days={days} onDays={onDays} version={0} />
    </MemoryRouter>
  );

afterEach(() => vi.clearAllMocks());

describe('FunnelPanel', () => {
  it('shows the four steps with their shares and how long the road takes', async () => {
    leadFunnel.mockResolvedValue(funnel());
    show();
    const panel = await screen.findByTestId('lead-funnel');
    expect(leadFunnel).toHaveBeenCalledWith(90);
    expect(within(panel).getByTestId('funnel-leads')).toHaveTextContent('Заявок40');
    expect(within(panel).getByTestId('funnel-contacted')).toHaveTextContent('Зв’язались3075 %');
    expect(within(panel).getByTestId('funnel-client')).toHaveTextContent('Стали клієнтами513 %');
    expect(panel).toHaveTextContent('Мають магазин: 5, уже продають: 3. Відмовились: 8 (20 %).');
    expect(panel).toHaveTextContent('Від заявки до першого чека — за 9 днів');
    expect(panel).toHaveTextContent('Нових магазинів за період: 6, продають 4');
    // The detail waits for a tap.
    expect(within(panel).queryByText('Звідки приходять')).toBeNull();
  });

  it('opens the sources and the new shops that have not sold, each a link to its store', async () => {
    const user = userEvent.setup();
    leadFunnel.mockResolvedValue(funnel());
    show();
    await user.click(await screen.findByRole('button', { name: /Докладніше/ }));
    expect(screen.getByText('Google Ads').closest('tr')).toHaveTextContent('Google Ads224 · 18 %');
    expect(screen.getByText('Instagram').closest('tr')).toHaveTextContent('Instagram100');
    expect(screen.getByText('Кафе')).toBeInTheDocument();
    const waiting = screen.getByRole('link', { name: 'Кав’ярня на розі' });
    expect(waiting).toHaveAttribute('href', '/super/stores/31');
    expect(waiting.closest('li')).toHaveTextContent('9 днів');
    expect(screen.getByRole('link', { name: 'Нова точка' }).closest('li')).toHaveTextContent('відкрито сьогодні');
  });

  it('asks for another window through the page, which keeps it in the address', async () => {
    const user = userEvent.setup();
    const onDays = vi.fn();
    leadFunnel.mockResolvedValue(funnel());
    show(90, onDays);
    const windows = await screen.findByRole('group', { name: 'Період воронки' });
    expect(within(windows).getByRole('button', { name: '90 днів' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(windows).getByRole('button', { name: 'Рік' }));
    expect(onDays).toHaveBeenCalledWith(365);
  });

  it('says so when nobody wrote in the window', async () => {
    leadFunnel.mockResolvedValue(
      funnel({ leads: 0, contacted: 0, demo: 0, client: 0, lost: 0, with_store: 0, selling: 0, onboarding: { opened: 0, selling: 0, median_days_to_first_sale: null, waiting: [] } })
    );
    show();
    expect(await screen.findByText('За цей період заявок не було.')).toBeInTheDocument();
  });

  it('draws nothing on a server that has no funnel', async () => {
    leadFunnel.mockRejectedValue(Object.assign(new Error('HTTP 404'), { response: { status: 404 } }));
    const { container } = show();
    await waitFor(() => expect(leadFunnel).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('comes back after a read that failed for a moment, instead of staying gone until a reload', async () => {
    const user = userEvent.setup();
    leadFunnel.mockRejectedValueOnce(Object.assign(new Error('HTTP 502'), { response: { status: 502 } }));
    leadFunnel.mockResolvedValue(funnel());
    show();
    const failed = await screen.findByTestId('lead-funnel-failed');
    expect(failed).toHaveTextContent('Воронку не завантажено.');
    await user.click(within(failed).getByRole('button', { name: 'Спробувати ще раз' }));
    expect(await screen.findByTestId('lead-funnel')).toHaveTextContent('40');
    expect(screen.queryByTestId('lead-funnel-failed')).toBeNull();
    expect(leadFunnel).toHaveBeenCalledTimes(2);
  });

  it('keeps the numbers it has when a later read fails, and says they may be old', async () => {
    leadFunnel.mockResolvedValueOnce(funnel());
    const view = show();
    expect(await screen.findByTestId('lead-funnel')).toHaveTextContent('40');
    leadFunnel.mockRejectedValueOnce(new Error('Network Error'));
    view.rerender(
      <MemoryRouter>
        <FunnelPanel days={90} onDays={vi.fn()} version={1} />
      </MemoryRouter>
    );
    expect(await within(screen.getByTestId('lead-funnel')).findByText(/Воронку не оновлено/)).toBeInTheDocument();
    expect(screen.getByTestId('funnel-leads')).toHaveTextContent('40');
  });
});
