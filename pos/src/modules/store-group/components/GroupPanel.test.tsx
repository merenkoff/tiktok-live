// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The group's day on «Сьогодні» (СК3) — and, the part that keeps the host's
// dashboard safe, nothing at all when it cannot be read or there is nothing to sum.

import { screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pulcinella } from '../lib/fixtures';

const posRequest = vi.fn();

vi.mock('@pos/platform', async () => {
  const real = await vi.importActual<typeof import('@pos/platform')>('@pos/platform');
  return { ...real, api: { posRequest: (...a: unknown[]) => posRequest(...a) } };
});

const { default: GroupPanel } = await import('./GroupPanel');
const { formatUah } = await import('@pos/platform');
const { renderWithProviders } = await import('@host/test/utils');
const { deviceDay } = await import('../lib/period');

const uah = (cents: number) => formatUah(cents).replace(/\s/g, ' ');

beforeEach(() => {
  posRequest.mockReset();
});

describe('GroupPanel', () => {
  it('asks for each store’s own today when the dashboard shows the device’s today', async () => {
    posRequest.mockResolvedValue(pulcinella());
    const today = deviceDay();
    renderWithProviders(<GroupPanel from={today} to={today} />);
    await waitFor(() => expect(posRequest).toHaveBeenCalledWith('get', '/store-group/summary'));
  });

  it('asks for exactly a longer window', async () => {
    posRequest.mockResolvedValue(pulcinella());
    renderWithProviders(<GroupPanel from="2026-11-01" to="2026-11-30" />);
    await waitFor(() =>
      expect(posRequest).toHaveBeenCalledWith('get', '/store-group/summary?from=2026-11-01&to=2026-11-30')
    );
  });

  it('shows the group’s takings, then a row per store with this one marked', async () => {
    posRequest.mockResolvedValue(pulcinella());
    renderWithProviders(<GroupPanel from="2026-12-02" to="2026-12-02" />);
    await waitFor(() => expect(screen.getByTestId('group-panel-gross')).toHaveTextContent(uah(18_000)));
    expect(screen.getByRole('heading', { name: 'Усі заклади' })).toBeInTheDocument();
    expect(screen.getByTestId('group-panel-count')).toHaveTextContent('3');
    expect(screen.getByTestId('group-panel-avg')).toHaveTextContent(uah(6_000));
    expect(screen.getByTestId('group-panel-store-7')).toHaveTextContent('Кафе в парку');
    expect(screen.getByTestId('group-panel-store-7')).toHaveTextContent('ви тут');
    expect(screen.getByTestId('group-panel-store-9')).toHaveTextContent('2 чеки');
    expect(screen.getByTestId('group-panel-store-9')).toHaveTextContent(uah(8_000));
    expect(screen.getByRole('link', { name: 'Докладно' })).toHaveAttribute('href', '/admin/stores');
  });

  it('says so instead of a sum across currencies', async () => {
    posRequest.mockResolvedValue(pulcinella({ mixed_currency: true, totals: null }));
    renderWithProviders(<GroupPanel from="2026-12-02" to="2026-12-02" />);
    await waitFor(() => expect(screen.getByTestId('group-panel-mixed')).toHaveTextContent('у різних валютах'));
    expect(screen.queryByTestId('group-panel-gross')).not.toBeInTheDocument();
  });

  it('draws nothing at all when the day cannot be read, or the group has one store', async () => {
    posRequest.mockImplementation(() => Promise.reject({ response: { status: 404, data: { error: 'Not found' } } }));
    const failed = renderWithProviders(<GroupPanel from="2026-12-02" to="2026-12-02" />);
    await waitFor(() => expect(posRequest).toHaveBeenCalled());
    await waitFor(() => expect(failed.container).toBeEmptyDOMElement());
    failed.unmount();

    posRequest.mockReset();
    posRequest.mockResolvedValue(pulcinella({ stores: pulcinella().stores.slice(0, 1) }));
    const lonely = renderWithProviders(<GroupPanel from="2026-12-02" to="2026-12-02" />);
    await waitFor(() => expect(posRequest).toHaveBeenCalled());
    expect(lonely.container).toBeEmptyDOMElement();
  });
});
