// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Модулі та релізи» with the catalog, and a module's own page
// (TechDocs/POS_SUPER_ADMIN_V2.md, СА3-А): what is current, registering a
// release (which makes nothing current), making one current (which moves no
// store), and the module's card.

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ModulePage } from './ModulePage';
import { ModulesPage } from './ModulesPage';
import { useDeviceFleet } from './shell/useDeviceFleet';
import { useModuleCatalog } from './shell/useModuleCatalog';
import { useSuperStores } from './shell/useSuperStores';
import { superApi, type SuperModuleCatalog, type SuperRolloutReport, type SuperStoreRow } from './superApi';
import { catalogModule, moved, release, rollout } from './testing/catalog';
import { device, fleet } from './testing/devices';
import { onlineModule, releaseUrl, storeRow } from './testing/storeRow';
import { ToastHost } from './ui/ToastHost';
import { clearToasts } from './ui/toast';

const inspectRemoteManifest = vi.fn<(url: string) => Promise<unknown>>();
vi.mock('../modules/remoteVerify', async () => {
  const real = await vi.importActual<typeof import('../modules/remoteVerify')>('../modules/remoteVerify');
  return { ...real, inspectRemoteManifest: (url: string) => inspectRemoteManifest(url) };
});

const tables = catalogModule('tables', '2.9.3', {
  title: 'Столи',
  route_path: '/tables',
  icon: 'Table',
  nav: [{ label: 'Столи', location: 'cashier-primary', order: 60, icon: 'Table', match: '/tables' }],
  verticals: ['cafe'],
  description: 'Зали, столи й відкриті рахунки.',
  versions: ['2.10.0', '2.9.3', '2.8.0'],
  stores: 2,
  behind: 1,
});
const CATALOG: SuperModuleCatalog = {
  modules: [
    tables,
    catalogModule('pass', '2.9.1', { title: 'Роздача', verticals: ['cafe'], requires: ['tables'] }),
    catalogModule('stocktake', null, { title: 'Інвентаризація' }),
    catalogModule('tiktok-live', '1.1.0', { title: 'Прямий ефір', is_active: false }),
  ],
  unlisted: [{ module_id: 'booking', releases: [release('booking', '0.3.0')] }],
};
const STORES = [
  storeRow({ id: 3, name: 'Шабля', module_remotes: { tables: onlineModule('tables', '2.9.3', { title: 'Столи' }) } }),
  storeRow({ id: 4, name: 'Sun City', slug: 'demo-suncity', module_remotes: { tables: onlineModule('tables', '2.8.0', { title: 'Столи' }) } }),
  storeRow({ id: 9, name: 'Evelin', slug: 'evelin', vertical: 'clothing' }),
];

beforeEach(() => {
  vi.spyOn(superApi, 'modules').mockResolvedValue(CATALOG);
  vi.spyOn(superApi, 'listStores').mockResolvedValue(STORES);
  vi.spyOn(superApi, 'moduleProbeUrl').mockImplementation(async (url) => url);
  vi.spyOn(superApi, 'rollouts').mockResolvedValue([]);
  // A server older than the registry of tills (СА6) unless a test says otherwise.
  vi.spyOn(superApi, 'devices').mockRejectedValue({ response: { status: 404 } });
});

afterEach(() => {
  vi.restoreAllMocks();
  inspectRemoteManifest.mockReset();
  useModuleCatalog.getState().reset();
  useSuperStores.getState().reset();
  useDeviceFleet.getState().reset();
  clearToasts();
});

function Where() {
  const { pathname } = useLocation();
  return <output data-testid="where">{pathname}</output>;
}

function open(at: string) {
  render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="/super/modules" element={<ModulesPage />} />
        <Route path="/super/modules/:id" element={<ModulePage />} />
        <Route path="/super/stores/:id" element={<p>store page</p>} />
      </Routes>
      <Where />
      <ToastHost />
    </MemoryRouter>
  );
}

describe('«Модулі та релізи» with the catalog', () => {
  it('lists every module with its current release and how many stores run it', async () => {
    open('/super/modules');
    const card = await screen.findByTestId('catalog-card-tables');
    expect(card).toHaveTextContent('Столи');
    expect(card).toHaveTextContent('версія 2.9.3');
    expect(card).toHaveTextContent('магазинів: 2 · відстає 1');
    expect(screen.getByTestId('catalog-card-stocktake')).toHaveTextContent('немає релізу');
    expect(screen.getByTestId('catalog-card-stocktake')).toHaveTextContent('ще не підключено');
    expect(screen.getByTestId('catalog-card-tiktok-live')).toHaveTextContent('не пропонується');
  });

  it('measures the versions table against the catalog’s current release', async () => {
    open('/super/modules');
    const table = within(await screen.findByRole('region', { name: 'Версії за магазинами' }));
    expect(table.getByText(/поточна 2\.9\.3 · відстає 1/)).toBeInTheDocument();
    expect(within(table.getByTestId('matrix-row-4')).getByText('2.8.0 · відстає')).toBeInTheDocument();
    expect(within(table.getByTestId('matrix-row-3')).getByText('2.9.3')).toBeInTheDocument();
  });

  it('opens a module’s page from its card', async () => {
    const user = userEvent.setup();
    open('/super/modules');
    await user.click(await screen.findByTestId('catalog-card-tables'));
    expect(screen.getByTestId('where')).toHaveTextContent('/super/modules/tables');
    expect(await screen.findByRole('heading', { name: 'Столи' })).toBeInTheDocument();
  });

  it('offers a card for a module whose releases arrived before it, and opens the new card', async () => {
    const user = userEvent.setup();
    const created = catalogModule('booking', '0.3.0', { title: 'Бронювання', route_path: '/booking' });
    const create = vi.spyOn(superApi, 'createModule').mockResolvedValue(created);
    open('/super/modules');

    expect(await screen.findByText(/Є релізи модуля/)).toHaveTextContent('booking (0.3.0)');
    await user.click(screen.getByRole('button', { name: 'Додати картку' }));
    const dialog = screen.getByRole('dialog', { name: 'Новий модуль' });
    expect(within(dialog).getByLabelText('Ідентифікатор')).toHaveValue('booking');
    expect(within(dialog).getByLabelText('Сторінка')).toHaveValue('/booking');

    // Refused in words before anything is sent.
    await user.click(within(dialog).getByRole('button', { name: 'Створити' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Назва');
    expect(create).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText('Назва'), 'Бронювання');
    await user.click(within(dialog).getByRole('button', { name: 'Кафе' }));
    await user.click(within(dialog).getByRole('button', { name: 'Створити' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0][0]).toMatchObject({
      id: 'booking',
      title: 'Бронювання',
      route_path: '/booking',
      verticals: ['cafe'],
      nav: [{ label: 'Бронювання', location: 'cashier-primary', order: 90, match: '/booking' }],
    });
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/super/modules/booking'));
    expect(await screen.findByRole('heading', { name: 'Бронювання' })).toBeInTheDocument();
  });
});

describe('a module’s page', () => {
  it('says what is current, who runs the module and what it needs', async () => {
    open('/super/modules/pass');
    expect(await screen.findByRole('heading', { name: 'Роздача' })).toBeInTheDocument();
    expect(screen.getByText('Потребує').nextElementSibling).toHaveTextContent('Столи');
    expect(screen.getByText('Для бізнесу').nextElementSibling).toHaveTextContent('Кафе');
    expect(screen.getByText('Модуль ще не підключено в жодному магазині.')).toBeInTheDocument();
  });

  it('lists the releases newest first, marks the current one, and the stores with their versions', async () => {
    open('/super/modules/tables');
    const releases = within(await screen.findByRole('region', { name: 'Релізи' }));
    expect(releases.getAllByRole('row').slice(1).map((r) => r.getAttribute('data-testid'))).toEqual(['release-2.10.0', 'release-2.9.3', 'release-2.8.0']);
    expect(releases.getByTestId('release-2.9.3')).toHaveTextContent('поточний');
    expect(within(releases.getByTestId('release-2.9.3')).queryByRole('button', { name: 'Зробити поточним' })).not.toBeInTheDocument();
    expect(releases.getByTestId('release-2.10.0')).toHaveTextContent('платформа 24');

    const storesOf = within(screen.getByRole('region', { name: 'Магазини з модулем' }));
    expect(storesOf.getByRole('link', { name: /Sun City/ })).toHaveTextContent('2.8.0 · відстає');
    expect(storesOf.getByRole('link', { name: /Шабля/ })).toHaveAttribute('href', '/super/stores/3?tab=modules');
    // The stores are moved by a rollout now — the address form is for a server without rollouts.
    expect(storesOf.queryByLabelText('Адреса нового релізу')).not.toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Розкочування' })).getByText(/Ще жодного/)).toBeInTheDocument();
  });

  it('on a server without rollouts is what it was: the address form, and no «Розкотити…»', async () => {
    vi.mocked(superApi.rollouts).mockRejectedValue(Object.assign(new Error('Not Found'), { response: { status: 404 } }));
    open('/super/modules/tables');
    const storesOf = within(await screen.findByRole('region', { name: 'Магазини з модулем' }));
    // «Оновити магазини» starts from the current release's address, for this module only.
    expect(await storesOf.findByLabelText('Адреса нового релізу')).toHaveValue(releaseUrl('tables', '2.9.3'));
    expect(storesOf.queryByRole('combobox', { name: 'Модуль' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Розкотити…' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Розкочування' })).not.toBeInTheDocument();
  });

  it('makes a release current only after saying that no store moves', async () => {
    const user = userEvent.setup();
    const next = { ...tables, current: tables.releases[0] };
    const set = vi.spyOn(superApi, 'setCurrentRelease').mockResolvedValue(next);
    open('/super/modules/tables');

    await user.click(within(await screen.findByTestId('release-2.10.0')).getByRole('button', { name: 'Зробити поточним' }));
    const sheet = await screen.findByRole('alertdialog', { name: 'Зробити 2.10.0 поточним релізом «Столи»?' });
    expect(sheet).toHaveTextContent('Магазини, де модуль уже є (2), лишаються на своїх версіях');
    await user.click(within(sheet).getByRole('button', { name: 'Скасувати' }));
    expect(set).not.toHaveBeenCalled();

    await user.click(within(screen.getByTestId('release-2.10.0')).getByRole('button', { name: 'Зробити поточним' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Зробити поточним' }));
    await waitFor(() => expect(set).toHaveBeenCalledWith('tables', tables.releases[0].id));
    expect(await screen.findByText('Поточний реліз «Столи» — 2.10.0.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('release-2.10.0')).toHaveTextContent('поточний'));
    // An older release is offered too — as the step back it is.
    await user.click(within(screen.getByTestId('release-2.8.0')).getByRole('button', { name: 'Зробити поточним' }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('Це старіша версія, ніж поточна.');
  });

  it('registers a release only after reading its signed manifest, and says it is not current', async () => {
    const user = userEvent.setup();
    const url = releaseUrl('tables', '2.11.0');
    const added = release('tables', '2.11.0', { source: 'manual' });
    const register = vi
      .spyOn(superApi, 'registerRelease')
      .mockResolvedValue({ module: { ...tables, releases: [added, ...tables.releases] }, release: added, status: 'registered' });
    open('/super/modules/tables');
    const form = within(await screen.findByRole('region', { name: 'Релізи' }));

    // A source that describes another module registers nothing.
    inspectRemoteManifest.mockResolvedValueOnce({ moduleId: 'pass', version: '2.11.0', minHostPlatform: 25, keyId: 'k', builtAt: 'b' });
    await user.type(form.getByLabelText('Адреса релізу'), url);
    expect(form.getByText('Версія з адреси: 2.11.0')).toBeInTheDocument();
    await user.click(form.getByRole('button', { name: 'Перевірити й зареєструвати' }));
    expect(await form.findByText(/описує модуль «pass», а запис — «tables»/)).toBeInTheDocument();
    expect(register).not.toHaveBeenCalled();

    inspectRemoteManifest.mockResolvedValueOnce({ moduleId: 'tables', version: '2.11.0', minHostPlatform: 25, keyId: 'abcdef0123456789', builtAt: '2026-11-29T10:00:00.000Z' });
    await user.click(form.getByRole('button', { name: 'Перевірити й зареєструвати' }));
    await waitFor(() => expect(register).toHaveBeenCalledTimes(1));
    expect(register).toHaveBeenCalledWith('tables', {
      url,
      version: '2.11.0',
      min_host_platform: 25,
      key_id: 'abcdef0123456789',
      built_at: '2026-11-29T10:00:00.000Z',
    });
    expect(await screen.findByText('Реліз 2.11.0 зареєстровано. Поточним його робите ви.')).toBeInTheDocument();
    // In the table, and 2.9.3 is still the current one.
    expect(await form.findByTestId('release-2.11.0')).not.toHaveTextContent('поточний');
    expect(form.getByTestId('release-2.9.3')).toHaveTextContent('поточний');
    expect(form.getByLabelText('Адреса релізу')).toHaveValue('');
  });

  it('asks for the version when the address names none, and keeps the server’s refusal on screen', async () => {
    const user = userEvent.setup();
    vi.spyOn(superApi, 'registerRelease').mockRejectedValue(new Error('Версія 2.9.3 модуля «tables» уже зареєстрована за іншою адресою'));
    inspectRemoteManifest.mockResolvedValue({ moduleId: 'tables', version: '2.9.3', minHostPlatform: 0, keyId: 'k', builtAt: 'b' });
    open('/super/modules/tables');
    const form = within(await screen.findByRole('region', { name: 'Релізи' }));

    expect(form.queryByLabelText('Версія релізу')).not.toBeInTheDocument();
    await user.type(form.getByLabelText('Адреса релізу'), 'https://cdn.example.com/x/remote-entry.js');
    expect(form.getByLabelText('Версія релізу')).toBeInTheDocument();
    await user.click(form.getByRole('button', { name: 'Перевірити й зареєструвати' }));
    expect(await form.findByRole('alert')).toHaveTextContent('уже зареєстрована за іншою адресою');
    // The manifest's own version stood in for the one nobody typed; an unknown platform is not sent.
    expect(vi.mocked(superApi.registerRelease).mock.calls[0][1]).toEqual({ url: 'https://cdn.example.com/x/remote-entry.js', version: '2.9.3', key_id: 'k', built_at: 'b' });
  });

  it('edits the card and saves only when something changed', async () => {
    const user = userEvent.setup();
    const patch = vi.spyOn(superApi, 'patchModule').mockImplementation(async (_id, body) => ({ ...tables, title: body.title ?? tables.title, is_active: body.is_active ?? true }));
    open('/super/modules/tables');
    const card = within(await screen.findByRole('region', { name: 'Картка модуля' }));

    expect(card.getByLabelText('Ідентифікатор')).toBeDisabled();
    expect(card.getByRole('button', { name: 'Кафе' })).toHaveAttribute('aria-pressed', 'true');
    expect(card.getByRole('button', { name: 'Зберегти картку' })).toBeDisabled();

    await user.clear(card.getByLabelText('Назва'));
    await user.type(card.getByLabelText('Назва'), 'Зали й столи');
    await user.click(card.getByRole('checkbox', { name: /Пропонувати магазинам/ }));
    await user.click(card.getByRole('button', { name: 'Зберегти картку' }));

    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect(patch.mock.calls[0]).toEqual([
      'tables',
      {
        title: 'Зали й столи',
        description: 'Зали, столи й відкриті рахунки.',
        route_path: '/tables',
        nav: [{ label: 'Столи', location: 'cashier-primary', order: 60, match: '/tables', icon: 'Table' }],
        icon: 'Table',
        verticals: ['cafe'],
        sort_order: 100,
        is_active: false,
      },
    ]);
    expect(await screen.findByText('Картку «Зали й столи» збережено.')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Зали й столи' })).toBeInTheDocument();
    expect(screen.getByText('не пропонується')).toBeInTheDocument();
  });

  it('says so for a module the catalog does not have, and on a server without a catalog', async () => {
    open('/super/modules/zz-nope');
    expect(await screen.findByText(/Модуля «zz-nope» немає в каталозі/)).toBeInTheDocument();
  });

  it('asks for a newer server where there is no catalog at all', async () => {
    vi.mocked(superApi.modules).mockRejectedValue({ response: { status: 404 } });
    open('/super/modules/tables');
    expect(await screen.findByText(/Сервер ще не має каталогу модулів/)).toBeInTheDocument();
  });
});

describe('rolling a release out (СА3-Б)', () => {
  const [r2100, r293, r280] = tables.releases;
  const report = (over: Partial<SuperRolloutReport> = {}): SuperRolloutReport => ({ updated: [], skipped: [], failed: [], ...over });
  const FLEET: SuperStoreRow[] = [
    storeRow({ id: 3, name: 'Шабля', module_remotes: { tables: onlineModule('tables', '2.9.3') } }),
    storeRow({ id: 4, name: 'Sun City', slug: 'demo-suncity', status: 'demo', module_remotes: { tables: onlineModule('tables', '2.9.3') } }),
    storeRow({
      id: 5,
      name: 'Пульчинелла',
      slug: 'pulcinella',
      module_remotes: { tables: onlineModule('tables', '2.8.0') },
      module_pins: { tables: { reason: 'каса на 2.6', pinned_at: '2026-11-20T10:00:00.000Z' } },
    }),
    storeRow({ id: 6, name: 'Розробка', slug: 'dev', module_remotes: { tables: { ...onlineModule('tables', '0.0.0'), url: 'http://localhost:5009/remote-entry.js' } } }),
    storeRow({ id: 9, name: 'Evelin', slug: 'evelin', vertical: 'clothing' }),
  ];

  beforeEach(() => {
    vi.mocked(superApi.listStores).mockResolvedValue(FLEET);
  });

  it('says where each release stands, and marks a pinned store as kept — not behind', async () => {
    vi.mocked(superApi.modules).mockResolvedValue({
      ...CATALOG,
      modules: [{ ...tables, trial: { release_id: r2100.id, version: '2.10.0', stores: 1, since: '2026-11-28T09:00:00.000Z' } }, ...CATALOG.modules.slice(1)],
    });
    vi.mocked(superApi.rollouts).mockResolvedValue([
      rollout({ release_id: r280.id, version: '2.8.0', kind: 'rollback' }),
      rollout({ release_id: r2100.id, version: '2.10.0', stores: [moved(4, 'Sun City', '2.9.3', '2.10.0')] }),
    ]);
    open('/super/modules/tables');
    const releases = within(await screen.findByRole('region', { name: 'Релізи' }));
    await waitFor(() => expect(releases.getByTestId('release-2.8.0')).toHaveTextContent('відкочено'));
    expect(releases.getByTestId('release-2.10.0')).toHaveTextContent(/на пробі в 1 магазині з 28 лист/);
    expect(releases.getByTestId('release-2.9.3')).toHaveTextContent('поточний');
    // The current release can be rolled out too — to the stores that lag.
    expect(within(releases.getByTestId('release-2.9.3')).getByRole('button', { name: 'Розкотити…' })).toBeInTheDocument();

    const storesOf = within(screen.getByRole('region', { name: 'Магазини з модулем' }));
    expect(storesOf.getByRole('link', { name: /Пульчинелла/ })).toHaveTextContent('2.8.0 · закріплено');
    expect(storesOf.getByRole('link', { name: /Пульчинелла/ })).not.toHaveTextContent('відстає');
  });

  it('puts a release on trial: the demo is ticked, the pinned store greyed, and the current release stays', async () => {
    const user = userEvent.setup();
    const roll = vi.spyOn(superApi, 'rollOut').mockResolvedValue({
      rollout: rollout({ release_id: r2100.id, version: '2.10.0', stores: [moved(4, 'Sun City', '2.9.3', '2.10.0')] }),
      report: report({ updated: [{ id: 4, slug: 'demo-suncity', name: 'Sun City', from_version: '2.9.3', to_version: '2.10.0' }] }),
      module: { ...tables, trial: { release_id: r2100.id, version: '2.10.0', stores: 1, since: '2026-11-30T09:00:00.000Z' } },
    });
    open('/super/modules/tables');
    await user.click(within(await screen.findByTestId('release-2.10.0')).getByRole('button', { name: 'Розкотити…' }));

    const dialog = within(await screen.findByRole('dialog', { name: 'Розкотити «Столи» 2.10.0' }));
    expect(dialog.getByRole('tab', { name: 'Спершу на пробу' })).toHaveAttribute('aria-selected', 'true');
    expect(dialog.getByRole('checkbox', { name: 'Sun City' })).toBeChecked();
    expect(dialog.getByRole('checkbox', { name: 'Шабля' })).not.toBeChecked();
    expect(dialog.getByRole('checkbox', { name: 'Пульчинелла' })).toBeDisabled();
    expect(dialog.getByText('закріплено: каса на 2.6')).toBeInTheDocument();
    // A store without the module is not offered at all.
    expect(dialog.queryByRole('checkbox', { name: 'Evelin' })).not.toBeInTheDocument();

    await user.click(dialog.getByRole('checkbox', { name: 'Шабля' }));
    await user.click(dialog.getByRole('button', { name: 'Поставити на пробу у 2 магазинах' }));
    await waitFor(() => expect(roll).toHaveBeenCalledTimes(1));
    expect(roll).toHaveBeenCalledWith('tables', { release_id: r2100.id, scope: 'stores', store_ids: [4, 3] });

    const done = within(await screen.findByRole('status', { name: 'Звіт розкочування' }));
    expect(done.getByText('Оновлено 1 магазин: Sun City')).toBeInTheDocument();
    expect(done.getByText(/Поточний реліз не змінився/)).toBeInTheDocument();
    // The stores and the journal are read again; the row now says «на пробі».
    await waitFor(() => expect(superApi.listStores).toHaveBeenCalledTimes(2));
    expect(superApi.rollouts).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole('button', { name: 'Готово' }));
    expect(screen.getByTestId('release-2.10.0')).toHaveTextContent('на пробі в 1 магазині');
  });

  it('rolls out to everyone only with the module’s name typed, after saying who moves and who stays', async () => {
    const user = userEvent.setup();
    const roll = vi.spyOn(superApi, 'rollOut').mockResolvedValue({
      rollout: rollout({ release_id: r2100.id, version: '2.10.0', kind: 'all', made_current: true, previous_version: '2.9.3' }),
      report: report({
        updated: [
          { id: 3, slug: 'shablya', name: 'Шабля', from_version: '2.9.3', to_version: '2.10.0' },
          { id: 4, slug: 'demo-suncity', name: 'Sun City', from_version: '2.9.3', to_version: '2.10.0' },
        ],
        skipped: [{ id: 5, slug: 'pulcinella', name: 'Пульчинелла', reason: 'pinned', text: 'версію закріплено — зніміть закріплення на сторінці магазину' }],
      }),
      module: { ...tables, current: r2100 },
    });
    open('/super/modules/tables');
    await user.click(within(await screen.findByTestId('release-2.10.0')).getByRole('button', { name: 'Розкотити…' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Розкотити «Столи» 2.10.0' }));
    await user.click(dialog.getByRole('tab', { name: 'На всіх' }));

    const plan = within(dialog.getByTestId('rollout-plan'));
    expect(plan.getByText('Оновляться: 2 магазини').closest('li')).toHaveTextContent('Шабля, Sun City');
    expect(plan.getByText('Закріплені — лишаються: 1').closest('li')).toHaveTextContent('Пульчинелла (каса на 2.6)');
    expect(plan.getByText('Своя адреса — оновлюються вручну: 1').closest('li')).toHaveTextContent('Розробка');

    const go = dialog.getByRole('button', { name: 'Розкотити у 2 магазинах' });
    expect(go).toBeDisabled();
    await user.type(dialog.getByLabelText('Назва модуля для підтвердження'), 'tables');
    expect(go).toBeDisabled();
    await user.clear(dialog.getByLabelText('Назва модуля для підтвердження'));
    await user.type(dialog.getByLabelText('Назва модуля для підтвердження'), 'столи');
    expect(go).toBeEnabled();
    await user.click(go);
    await waitFor(() => expect(roll).toHaveBeenCalledWith('tables', { release_id: r2100.id, scope: 'all', confirm: 'столи' }));

    const done = within(await screen.findByRole('status', { name: 'Звіт розкочування' }));
    expect(done.getByText('Оновлено 2 магазини: Шабля, Sun City')).toBeInTheDocument();
    expect(done.getByText(/Пропущено \(версію закріплено.*\): Пульчинелла/)).toBeInTheDocument();
    expect(done.getByText(/Поточний реліз «Столи» тепер 2\.10\.0/)).toBeInTheDocument();
  });

  it('warns when the release needs a newer till than the stores run now, and that an older one moves them back', async () => {
    const user = userEvent.setup();
    const newer = { ...r2100, min_host_platform: 26 };
    vi.mocked(superApi.modules).mockResolvedValue({ ...CATALOG, modules: [{ ...tables, releases: [newer, r293, r280] }, ...CATALOG.modules.slice(1)] });
    open('/super/modules/tables');
    await user.click(within(await screen.findByTestId('release-2.10.0')).getByRole('button', { name: 'Розкотити…' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByRole('note')).toHaveTextContent('потрібна каса платформи 26 або новіша');
    expect(dialog.getByRole('note')).toHaveTextContent('працюють із платформи 24');
    await user.click(dialog.getByRole('button', { name: 'Скасувати' }));

    await user.click(within(screen.getByTestId('release-2.8.0')).getByRole('button', { name: 'Розкотити…' }));
    expect(await screen.findByRole('dialog', { name: 'Розкотити «Столи» 2.8.0' })).toHaveTextContent('Це старіша версія, ніж поточна (2.9.3)');
  });

  it('names the tills that would not load the release, where the registry knows them (СА6)', async () => {
    const user = userEvent.setup();
    const newer = { ...r2100, min_host_platform: 26 };
    vi.mocked(superApi.modules).mockResolvedValue({ ...CATALOG, modules: [{ ...tables, releases: [newer, r293, r280] }, ...CATALOG.modules.slice(1)] });
    vi.mocked(superApi.devices).mockResolvedValue(
      fleet([
        device({ id: 1, store_id: 3, app_version: '2.10.0', platform_version: 25 }),
        device({ id: 2, store_id: 3, app_version: null, platform_version: null }),
        device({ id: 3, store_id: 4, platform_version: 26 }),
        // Not moving with this module at all.
        device({ id: 4, store_id: 9, platform_version: 20 }),
      ])
    );
    open('/super/modules/tables');
    await user.click(within(await screen.findByTestId('release-2.10.0')).getByRole('button', { name: 'Розкотити…' }));
    const dialog = within(await screen.findByRole('dialog'));
    // The trial opens on the demo (Sun City), whose till is new enough: only the guess in words is left.
    await waitFor(() => expect(superApi.devices).toHaveBeenCalled());
    await user.click(dialog.getByRole('tab', { name: 'На всіх' }));
    await waitFor(() =>
      expect(dialog.getByTestId('rollout-platform-note')).toHaveTextContent(
        'Цьому релізу потрібна платформа 26. 2 каси її не мають і модуль не завантажать — розділ звідти зникне: Шабля — 2 каси (2.10.0, версія невідома).'
      )
    );
  });

  it('keeps the server’s refusal in the dialog', async () => {
    const user = userEvent.setup();
    vi.spyOn(superApi, 'rollOut').mockRejectedValue(new Error('Щоб розкотити на всіх, введіть назву модуля: «Столи»'));
    open('/super/modules/tables');
    await user.click(within(await screen.findByTestId('release-2.10.0')).getByRole('button', { name: 'Розкотити…' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: /Поставити на пробу/ }));
    expect(await dialog.findByRole('alert')).toHaveTextContent('введіть назву модуля');
  });

  it('leaves a store on a newer trial where it is when the current release goes out to everyone', async () => {
    const user = userEvent.setup();
    vi.mocked(superApi.listStores).mockResolvedValue([
      ...FLEET.filter((s) => s.id !== 4),
      storeRow({ id: 4, name: 'Sun City', slug: 'demo-suncity', status: 'demo', module_remotes: { tables: onlineModule('tables', '2.10.0') } }),
      storeRow({ id: 10, name: 'Кава', slug: 'kava', module_remotes: { tables: onlineModule('tables', '2.8.0') } }),
    ]);
    open('/super/modules/tables');
    await user.click(within(await screen.findByTestId('release-2.9.3')).getByRole('button', { name: 'Розкотити…' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Розкотити «Столи» 2.9.3' }));
    await user.click(dialog.getByRole('tab', { name: 'На всіх' }));
    const plan = within(dialog.getByTestId('rollout-plan'));
    expect(plan.getByText('Оновляться: 1 магазин').closest('li')).toHaveTextContent('Кава');
    expect(plan.getByText('На новішій версії — лишаються: 1').closest('li')).toHaveTextContent('Sun City (2.10.0)');
    expect(dialog.getByText(/щоб повернути пробу, натисніть «Відкотити» в журналі/)).toBeInTheDocument();
  });

  it('says so when the journal does not load — never an empty journal with no way back', async () => {
    const user = userEvent.setup();
    vi.mocked(superApi.rollouts)
      .mockRejectedValueOnce(Object.assign(new Error('Сервер не відповів'), { response: { status: 500 } }))
      .mockResolvedValueOnce([rollout({ release_id: r2100.id, version: '2.10.0', stores: [moved(4, 'Sun City', '2.9.3', '2.10.0')] })]);
    open('/super/modules/tables');
    const journal = within(await screen.findByRole('region', { name: 'Розкочування' }));
    expect(await journal.findByRole('alert')).toHaveTextContent('Журнал розкочувань не завантажився');
    expect(journal.queryByText(/Ще жодного/)).not.toBeInTheDocument();
    expect(journal.queryByTestId('revert-actions')).not.toBeInTheDocument();

    await user.click(journal.getByRole('button', { name: 'Спробувати ще раз' }));
    expect(await journal.findByRole('button', { name: 'Відкотити 2.10.0' })).toBeInTheDocument();
    expect(journal.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says that nothing is current after rolling back the module’s first current release', async () => {
    const user = userEvent.setup();
    vi.mocked(superApi.modules).mockResolvedValue({ ...CATALOG, modules: [{ ...tables, current: r2100 }, ...CATALOG.modules.slice(1)] });
    vi.mocked(superApi.rollouts).mockResolvedValue([
      rollout({ release_id: r2100.id, version: '2.10.0', kind: 'all', made_current: true, previous_version: null, stores: [moved(3, 'Шабля', '2.9.3', '2.10.0')] }),
    ]);
    vi.spyOn(superApi, 'revertRelease').mockResolvedValue({
      rollout: rollout({ release_id: r2100.id, version: '2.10.0', kind: 'rollback' }),
      report: report({ updated: [{ id: 3, slug: 's3', name: 'Шабля', from_version: '2.10.0', to_version: '2.9.3' }] }),
      current_restored: null,
      current_cleared: true,
      module: { ...tables, current: null },
    });
    open('/super/modules/tables');
    const journal = within(await screen.findByRole('region', { name: 'Розкочування' }));
    await user.click(await journal.findByRole('button', { name: 'Відкотити 2.10.0' }));
    const sheet = await screen.findByRole('alertdialog', { name: 'Відкотити 2.10.0 модуля «Столи»?' });
    expect(sheet).toHaveTextContent('Поточного релізу до розкочування не було');
    await user.click(within(sheet).getByRole('button', { name: 'Відкотити 2.10.0' }));
    const done = within(await journal.findByRole('status', { name: 'Звіт відкату' }));
    expect(done.getByText(/Поточного релізу тепер немає/)).toBeInTheDocument();
  });

  it('rolls a release back by one button, after saying what goes back where', async () => {
    const user = userEvent.setup();
    vi.mocked(superApi.modules).mockResolvedValue({ ...CATALOG, modules: [{ ...tables, current: r2100 }, ...CATALOG.modules.slice(1)] });
    const acts = [
      rollout({
        release_id: r2100.id,
        version: '2.10.0',
        kind: 'all',
        made_current: true,
        previous_version: '2.9.3',
        created_at: '2026-11-29T12:00:00.000Z',
        stores: [moved(3, 'Шабля', '2.9.3', '2.10.0'), moved(7, 'Кава', '2.8.0', '2.10.0'), moved(8, 'Бар', '2.9.3', '2.10.0', { outcome: 'failed', error: 'entry rejected' })],
      }),
      rollout({ release_id: r2100.id, version: '2.10.0', stores: [moved(4, 'Sun City', '2.9.3', '2.10.0')] }),
      rollout({ release_id: r293.id, version: '2.9.3', kind: 'all', reverted_at: '2026-11-20T10:00:00.000Z', stores: [moved(3, 'Шабля', '2.8.0', '2.9.3')] }),
    ];
    vi.mocked(superApi.rollouts).mockResolvedValue(acts);
    const revert = vi.spyOn(superApi, 'revertRelease').mockResolvedValue({
      rollout: rollout({ release_id: r2100.id, version: '2.10.0', kind: 'rollback' }),
      report: report({
        updated: [{ id: 3, slug: 's3', name: 'Шабля', from_version: '2.10.0', to_version: '2.9.3' }],
        skipped: [{ id: 7, slug: 's7', name: 'Кава', reason: 'changed', text: 'адресу змінено після розкочування — лишається як є' }],
      }),
      current_restored: '2.9.3',
      module: tables,
    });
    open('/super/modules/tables');

    const journal = within(await screen.findByRole('region', { name: 'Розкочування' }));
    const first = await journal.findByTestId(`rollout-${acts[0].id}`);
    expect(first).toHaveTextContent('На всіх');
    expect(first).toHaveTextContent('оновлено 2 · не вдалося 1');
    expect(first).toHaveTextContent('став поточним замість 2.9.3');
    await user.click(within(first).getByRole('button', { name: 'Магазини' }));
    expect(first).toHaveTextContent('Кава: 2.8.0 → 2.10.0');
    expect(first).toHaveTextContent('Бар: 2.9.3 → 2.10.0 — не вдалося: entry rejected');
    expect(journal.getByTestId(`rollout-${acts[2].id}`)).toHaveTextContent('відкочено');

    // Only a release with something to undo has the button.
    const actions = within(journal.getByTestId('revert-actions'));
    expect(actions.getAllByRole('button')).toHaveLength(1);
    await user.click(actions.getByRole('button', { name: 'Відкотити 2.10.0' }));
    const sheet = await screen.findByRole('alertdialog', { name: 'Відкотити 2.10.0 модуля «Столи»?' });
    expect(sheet).toHaveTextContent('3 магазини повернуться на те, що було до розкочування (2 → 2.9.3, 1 → 2.8.0).');
    expect(sheet).toHaveTextContent('Поточним релізом знову стане 2.9.3.');
    await user.click(within(sheet).getByRole('button', { name: 'Відкотити 2.10.0' }));

    await waitFor(() => expect(revert).toHaveBeenCalledWith('tables', r2100.id));
    const done = within(await journal.findByRole('status', { name: 'Звіт відкату' }));
    expect(done.getByText('Оновлено 1 магазин: Шабля')).toBeInTheDocument();
    expect(done.getByText(/Пропущено \(адресу змінено після розкочування.*\): Кава/)).toBeInTheDocument();
    expect(done.getByText('Поточний реліз знову 2.9.3.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('release-2.9.3')).toHaveTextContent('поточний'));
  });
});

// СА3-В: a release may bring the module's card; the card takes it when the
// operator makes that release current.
describe('the card comes from a release (СА3-В)', () => {
  const declared = {
    title: 'Столи й зали',
    routePath: '/tables',
    nav: [{ label: 'Зали', location: 'cashier-primary' as const, order: 60, icon: 'Table', match: '/tables' }],
    icon: 'Table',
    verticals: ['cafe'],
    requires: [],
    description: 'Опис зі збірки.',
  };
  const withCard = (version: string) => release('tables', version, { presentation: declared });
  const fromRelease = () => {
    const releases = [withCard('2.10.0'), release('tables', '2.9.3'), release('tables', '2.8.0')];
    return { ...tables, releases, current: releases[1], card_release_id: null as number | null };
  };

  it('says before the tap what the card will take from the build, and after it where the card is from', async () => {
    const user = userEvent.setup();
    const module = fromRelease();
    vi.spyOn(superApi, 'modules').mockResolvedValue({ ...CATALOG, modules: [module, ...CATALOG.modules.slice(1)] });
    const next = { ...module, title: 'Столи й зали', nav: declared.nav, current: module.releases[0], card_release_id: module.releases[0].id };
    const set = vi.spyOn(superApi, 'setCurrentRelease').mockResolvedValue(next);
    open('/super/modules/tables');

    // The card was typed by hand, and the row of the release says what it would change.
    expect(await screen.findByTestId('card-source')).toHaveTextContent('Картку введено або змінено вручну.');
    const row = screen.getByTestId('release-2.10.0');
    expect(row).toHaveTextContent('Поточним — змінить картку: назва: «Столи» → «Столи й зали»; пункт меню: «Столи» → «Зали»');
    // A release that brings no card says nothing about the card.
    expect(screen.getByTestId('release-2.8.0')).not.toHaveTextContent('змінить картку');
    expect(screen.getByLabelText('Назва')).toHaveValue('Столи');

    await user.click(within(row).getByRole('button', { name: 'Зробити поточним' }));
    const sheet = await screen.findByRole('alertdialog');
    expect(sheet).toHaveTextContent('Картка модуля візьме зі збірки: назва: «Столи» → «Столи й зали»; пункт меню: «Столи» → «Зали».');
    await user.click(within(sheet).getByRole('button', { name: 'Зробити поточним' }));
    await waitFor(() => expect(set).toHaveBeenCalledWith('tables', module.releases[0].id));
    expect(await screen.findByText('Поточний реліз «Столи й зали» — 2.10.0. Картку оновлено з релізу.')).toBeInTheDocument();

    // The card says where it is from, and its form holds the new card — not the one it was opened with.
    await waitFor(() => expect(screen.getByTestId('card-source')).toHaveTextContent('Картка з релізу 2.10.0.'));
    expect(screen.getByLabelText('Назва')).toHaveValue('Столи й зали');
    expect(screen.getByRole('button', { name: 'Зберегти картку' })).toBeDisabled();
    expect(screen.getByTestId('release-2.10.0')).not.toHaveTextContent('змінить картку');
  });

  it('keeps what the operator was typing when a release replaces the card under the form — and says so', async () => {
    const user = userEvent.setup();
    const module = fromRelease();
    vi.spyOn(superApi, 'modules').mockResolvedValue({ ...CATALOG, modules: [module, ...CATALOG.modules.slice(1)] });
    const next = { ...module, title: 'Столи й зали', nav: declared.nav, current: module.releases[0], card_release_id: module.releases[0].id };
    vi.spyOn(superApi, 'setCurrentRelease').mockResolvedValue(next);
    open('/super/modules/tables');

    const name = await screen.findByLabelText('Назва');
    await user.clear(name);
    await user.type(name, 'Столи закладу');
    await user.click(within(screen.getByTestId('release-2.10.0')).getByRole('button', { name: 'Зробити поточним' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Зробити поточним' }));

    // The typing stays, with a word that the card underneath it is now another.
    expect(await screen.findByTestId('card-replaced')).toHaveTextContent('реліз став поточним і приніс свою');
    expect(screen.getByLabelText('Назва')).toHaveValue('Столи закладу');
    await user.click(screen.getByRole('button', { name: 'Скасувати зміни' }));
    expect(screen.getByLabelText('Назва')).toHaveValue('Столи й зали');
    expect(screen.queryByTestId('card-replaced')).toBeNull();
  });

  it('says the same before a release goes out to everyone — that makes it current too', async () => {
    const user = userEvent.setup();
    const module = fromRelease();
    vi.spyOn(superApi, 'modules').mockResolvedValue({ ...CATALOG, modules: [module, ...CATALOG.modules.slice(1)] });
    open('/super/modules/tables');
    await user.click(within(await screen.findByTestId('release-2.10.0')).getByRole('button', { name: 'Розкотити…' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Розкотити «Столи» 2.10.0' }));
    // A trial moves a few stores and leaves the current release — and the card — alone.
    expect(dialog.queryByTestId('rollout-card-changes')).toBeNull();
    await user.click(dialog.getByRole('tab', { name: 'На всіх' }));
    expect(dialog.getByTestId('rollout-card-changes')).toHaveTextContent(
      'Коли реліз стане поточним, картка модуля візьме зі збірки: назва: «Столи» → «Столи й зали»'
    );
  });

  it('passes the card of the signed manifest on when a release is registered by hand', async () => {
    const user = userEvent.setup();
    const url = releaseUrl('tables', '2.11.0');
    const added = release('tables', '2.11.0', { source: 'manual', presentation: declared });
    const register = vi
      .spyOn(superApi, 'registerRelease')
      .mockResolvedValue({ module: { ...tables, releases: [added, ...tables.releases] }, release: added, status: 'registered' });
    inspectRemoteManifest.mockResolvedValue({ moduleId: 'tables', version: '2.11.0', minHostPlatform: 25, keyId: 'k', builtAt: 'b', presentation: declared });
    open('/super/modules/tables');
    const form = within(await screen.findByRole('region', { name: 'Релізи' }));
    await user.type(form.getByLabelText('Адреса релізу'), url);
    await user.click(form.getByRole('button', { name: 'Перевірити й зареєструвати' }));
    await waitFor(() => expect(register).toHaveBeenCalledTimes(1));
    expect(register.mock.calls[0][1]).toMatchObject({ url, version: '2.11.0', presentation: declared });
    // Registered — and the card is what it was until the release is made current.
    expect(await form.findByTestId('release-2.11.0')).toHaveTextContent('Поточним — змінить картку');
    expect(screen.getByLabelText('Назва')).toHaveValue('Столи');
  });

  it('says that a module listed itself and still needs its first current release', async () => {
    const fresh = catalogModule('booking', null, { title: 'Бронювання', verticals: ['cafe'], versions: ['0.3.0'] });
    const listed = { ...fresh, card_release_id: fresh.releases[0].id, listed_by_release: true };
    vi.spyOn(superApi, 'modules').mockResolvedValue({ modules: [...CATALOG.modules, listed], unlisted: [] });
    open('/super/modules');
    const card = await screen.findByTestId('catalog-card-booking');
    expect(card).toHaveTextContent('новий — оберіть реліз');
    // The card is the link to the module's page.
    await userEvent.setup().click(card);

    const note = await screen.findByTestId('card-from-release');
    expect(note).toHaveTextContent('потрапив у каталог сам');
    expect(note).toHaveTextContent('галочкою його не підключити');
    expect(screen.getByTestId('card-source')).toHaveTextContent('Картка з релізу 0.3.0.');
    expect(within(screen.getByTestId('release-0.3.0')).getByRole('button', { name: 'Зробити поточним' })).toBeInTheDocument();
  });

  it('on a server that says nothing about the card’s source the page is what it was', async () => {
    open('/super/modules/tables');
    await screen.findByRole('region', { name: 'Релізи' });
    expect(screen.queryByTestId('card-source')).toBeNull();
    expect(screen.queryByTestId('card-from-release')).toBeNull();
  });
});
