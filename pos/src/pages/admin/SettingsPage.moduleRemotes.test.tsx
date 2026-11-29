// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The module sources on the owner's Settings: shown, never edited.
//
// Which online modules a store runs, and from which release, is the support's
// to set — the super admin's module catalog (TechDocs/POS_SUPER_ADMIN_V2.md,
// СА3-А). This page used to let an owner paste an address, and its «Зберегти»
// sent the whole map back, overwriting whatever had been configured for them.
// So what is pinned here: the owner sees what is connected and with which
// version, has nothing to type an address into, and a save never carries
// `module_remotes`.

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../test/utils';
import type { ModuleRemoteEntry, StoreConfig } from '../../types';

const getStore = vi.fn<[], Promise<StoreConfig>>();
const updateStore = vi.fn<[Partial<StoreConfig>], Promise<StoreConfig>>();

vi.mock('@pos/platform', async () => {
  const real = await vi.importActual<typeof import('@pos/platform')>('@pos/platform');
  return {
    ...real,
    api: { getStore: () => getStore(), updateStore: (p: Partial<StoreConfig>) => updateStore(p) },
  };
});

const { SettingsPage } = await import('./SettingsPage');

const LIVE = 'https://cdn.jsdelivr.net/gh/o/r@module-tiktok-live-v1.0.7/tiktok-live/remote-entry.js';
const STOCK = 'https://the-live.shop/api/modules/stock/2.9.1/remote-entry.js';

const liveEntry: ModuleRemoteEntry = {
  url: LIVE,
  title: 'Прямий ефір',
  routePath: '/live',
  nav: [{ label: 'Ефір', location: 'cashier-primary', order: 85, match: '/live', icon: 'Video' }],
  icon: 'Video',
};

function storeConfig(over: Partial<StoreConfig> = {}): StoreConfig {
  return {
    id: 1,
    name: 'Demo',
    slug: 'demo',
    currency: 'UAH',
    qr_payment_enabled: false,
    qr_payment_mode: 'static',
    qr_static_image_url: null,
    qr_iban: null,
    qr_edrpou: null,
    qr_recipient: null,
    qr_purpose_template: null,
    gtin_lookup_enabled: true,
    gtin_api_key_set: false,
    gtin_daily_limit: null,
    auto_print_receipt: false,
    enabled_modules: [],
    module_remotes: { 'tiktok-live': liveEntry },
    live_tiktok_username: null,
    ...over,
  } as StoreConfig;
}

beforeEach(() => {
  getStore.mockResolvedValue(storeConfig());
  updateStore.mockImplementation(async (patch) => storeConfig(patch as Partial<StoreConfig>));
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('Settings — module sources are the support’s to set', () => {
  it('lists the online modules the store runs, each with its version, and offers nothing to edit', async () => {
    renderWithProviders(<SettingsPage />);

    const list = await screen.findByTestId('online-modules');
    expect(within(list).getByText('Прямий ефір')).toBeInTheDocument();
    expect(within(list).getByText('версія 1.0.7')).toBeInTheDocument();
    expect(screen.getByText(/підключає й оновлює підтримка The Live Shop/)).toBeInTheDocument();

    // No address anywhere on the page, and no way to type one.
    expect(screen.queryByText(LIVE)).toBeNull();
    expect(screen.queryByPlaceholderText(/Джерело/)).toBeNull();
    for (const name of ['Додати модуль', 'Оновити джерело', 'Видалити', 'Перевірити джерело']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });

  it('says so when no online module is connected', async () => {
    getStore.mockResolvedValue(storeConfig({ module_remotes: {} }));
    renderWithProviders(<SettingsPage />);
    expect(await screen.findByText('Поки не підключено жодного.')).toBeInTheDocument();
  });

  it('marks a bundled module that runs the support’s own build — without a field for its address', async () => {
    getStore.mockResolvedValue(storeConfig({ enabled_modules: ['stock'], module_remotes: { stock: STOCK, 'tiktok-live': liveEntry } }));
    renderWithProviders(<SettingsPage />);
    expect(await screen.findByText('Окрема збірка від підтримки · версія 2.9.1')).toBeInTheDocument();
    expect(screen.queryByDisplayValue(STOCK)).toBeNull();
  });

  it('never sends module_remotes with a save, so it cannot overwrite what the support connected', async () => {
    const user = userEvent.setup();
    renderWithProviders(<SettingsPage />);
    await screen.findByTestId('online-modules');

    await user.click(screen.getByRole('button', { name: /Зберегти/ }));

    await waitFor(() => expect(updateStore).toHaveBeenCalled());
    const sent = updateStore.mock.calls.at(-1)![0];
    expect(Object.keys(sent)).not.toContain('module_remotes');
    // The rest of the form is still saved.
    expect(sent).toMatchObject({ name: 'Demo', enabled_modules: [] });
  });
});

describe('Settings — what belongs to a vertical is not the host’s to save', () => {
  it('no longer sends florist_labour_bps', async () => {
    // It used to be a field on this page, shown to every store including a
    // clothing one, and it is now the flowers module's own card with its own
    // save. If this form kept sending its (now nonexistent) copy, the host's
    // «Зберегти» would quietly overwrite whatever that card had just saved.
    const user = userEvent.setup();
    renderWithProviders(<SettingsPage />);

    await user.click(await screen.findByRole('button', { name: /Зберегти/ }));

    await waitFor(() => expect(updateStore).toHaveBeenCalled());
    expect(Object.keys(updateStore.mock.calls.at(-1)![0])).not.toContain('florist_labour_bps');
    expect(screen.queryByText(/Робота флориста/)).toBeNull();
  });
});
