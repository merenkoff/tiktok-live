// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Пристрої» (СА6): the tills of the stores, what each runs and what it does
// not load; the view in the address; a server that keeps no registry.

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DevicesPage } from './DevicesPage';
import { useDeviceFleet } from './shell/useDeviceFleet';
import { superApi } from './superApi';
import { device, fleet } from './testing/devices';

const tables = { module_id: 'tables', title: 'Столи', version: '3.0.0', needs: 26 };
const FLEET = fleet([
  device({ id: 1 }),
  device({ id: 2, app_version: '2.10.0', platform_version: 25, state: 'behind', blocked: [tables], last_staff: 'Тарас' }),
  device({ id: 3, store_id: 4, app_version: null, platform_version: null, os: null, state: 'silent', last_staff: null }),
  device({ id: 4, store_id: 4, active: false, state: 'behind', last_seen_at: '2026-09-01T08:00:00Z' }),
  device({ id: 5, shell: 'tablet', os: 'android' }),
]);

function Where() {
  const { search } = useLocation();
  return <output data-testid="where">{search}</output>;
}

function open(path = '/super/devices') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/super/devices"
          element={
            <>
              <DevicesPage />
              <Where />
            </>
          }
        />
        <Route path="/super/stores/:id" element={<output data-testid="store-page" />} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.spyOn(superApi, 'devices').mockResolvedValue(FLEET);
});

afterEach(() => {
  vi.restoreAllMocks();
  useDeviceFleet.getState().reset();
});

describe('«Пристрої»', () => {
  it('sums the tills up and lists the working ones, the one that misses a module first', async () => {
    open();
    const summary = within(await screen.findByTestId('device-summary'));
    const desks = within(summary.getByRole('region', { name: 'Комп’ютерні каси' }));
    expect(desks.getByText('3')).toBeInTheDocument();
    expect(desks.getByText('Остання версія 2.11.0 (платформа 26)')).toBeInTheDocument();
    expect(desks.getByText('на останній: 1')).toBeInTheDocument();
    expect(desks.getByText('старіша: 1')).toBeInTheDocument();
    expect(desks.getByText('версія невідома: 1')).toBeInTheDocument();
    expect(within(summary.getByRole('region', { name: 'Планшети й телефони' })).getByText('Версії ще ніхто не повідомив')).toBeInTheDocument();

    expect(screen.getByTestId('device-alarm')).toHaveTextContent('1 каса у 1 магазині не завантажує підключених модулів');

    const rows = screen.getAllByTestId(/^device-\d+$/);
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual(['device-2', 'device-1', 'device-5', 'device-3']);
    const behind = within(rows[0]);
    expect(behind.getByRole('link', { name: 'Шабля' })).toHaveAttribute('href', '/super/stores/3');
    expect(behind.getByText('Комп’ютер · Windows')).toBeInTheDocument();
    expect(behind.getByText('останній вхід: Тарас')).toBeInTheDocument();
    expect(behind.getByText('2.10.0 · платформа 25')).toBeInTheDocument();
    expect(behind.getByText('«Столи» 3.0.0 — потрібна платформа 26')).toBeInTheDocument();
    // A till that never said its versions.
    const silent = within(screen.getByTestId('device-3'));
    expect(silent.getByText('невідома — програма не новіша за платформу 25')).toBeInTheDocument();
    expect(silent.getByText('версія невідома')).toBeInTheDocument();
    expect(silent.getByText('Комп’ютер')).toBeInTheDocument();
  });

  it('keeps the view and the search in the address', async () => {
    const user = userEvent.setup();
    open();
    await screen.findByTestId('device-summary');
    await user.click(within(screen.getByTestId('device-alarm')).getByRole('button', { name: 'Показати' }));
    expect(screen.getByTestId('where')).toHaveTextContent('?view=blocked');
    expect(screen.getAllByTestId(/^device-\d+$/)).toHaveLength(1);
    expect(screen.getByRole('button', { name: /Не завантажують модуль/ })).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: /Давно не видно/ }));
    expect(screen.getByTestId('where')).toHaveTextContent('?view=away');
    expect(screen.getAllByTestId(/^device-\d+$/).map((r) => r.getAttribute('data-testid'))).toEqual(['device-4']);

    await user.click(screen.getByRole('button', { name: /^Усі/ }));
    await user.type(screen.getByRole('searchbox', { name: 'Магазин' }), 'sun');
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('view=all&q=sun'));
    expect(screen.getAllByTestId(/^device-\d+$/)).toHaveLength(2);
  });

  it('opens on the view the address names; an unknown one is the working tills', async () => {
    open('/super/devices?view=old');
    await screen.findByTestId('device-summary');
    expect(screen.getAllByTestId(/^device-\d+$/).map((r) => r.getAttribute('data-testid'))).toEqual(['device-2', 'device-3']);
  });

  it('says so when no till has been seen yet, and when the server keeps no registry', async () => {
    vi.mocked(superApi.devices).mockResolvedValue(fleet([], { newest: {} }));
    const first = open();
    expect(await screen.findByText('Жодна каса ще не виходила на зв’язок після оновлення сервера.')).toBeInTheDocument();
    expect(screen.queryByTestId('device-alarm')).toBeNull();
    first.unmount();
    useDeviceFleet.getState().reset();

    vi.mocked(superApi.devices).mockRejectedValue({ response: { status: 404 } });
    open();
    expect(await screen.findByText('Сервер ще не веде реєстру пристроїв — оновіть API.')).toBeInTheDocument();
  });

  it('shows the server’s error and reads again on «Оновити»', async () => {
    const user = userEvent.setup();
    vi.mocked(superApi.devices).mockRejectedValueOnce(new Error('boom'));
    open();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Оновити' }));
    expect(await screen.findByTestId('device-summary')).toBeInTheDocument();
  });
});
