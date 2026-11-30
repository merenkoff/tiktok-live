// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Віддалена кухня» on a store's page. On a server that has the kitchen
// network (СА4) the tab reads it: this store's links, what the other end
// lacks, and the wizard for a new link. On an older one it is the block it was
// in РК4: the button that links a cafe to a kitchen, and a revoke that asks once.

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SuperKitchenLink, SuperKitchenNetwork, SuperModuleCatalog, SuperStoreRow } from './superApi';
import { netLink, netStore } from './testing/kitchens';

const remoteKitchenLinks = vi.fn<(storeId: number) => Promise<SuperKitchenLink[]>>();
const listStores = vi.fn<() => Promise<SuperStoreRow[]>>();
const createRemoteKitchenLink = vi.fn<(body: Record<string, unknown>) => Promise<unknown>>();
const setRemoteKitchenLinkStatus = vi.fn<(id: number, status: string) => Promise<void>>();
const kitchenNetwork = vi.fn<() => Promise<SuperKitchenNetwork>>();
const modules = vi.fn<() => Promise<SuperModuleCatalog>>();
const patchStore = vi.fn<(id: number, body: Record<string, unknown>) => Promise<SuperStoreRow>>();

vi.mock('./superApi', async () => {
  const real = await vi.importActual<typeof import('./superApi')>('./superApi');
  return {
    ...real,
    superApi: {
      remoteKitchenLinks: (id: number) => remoteKitchenLinks(id),
      listStores: () => listStores(),
      createRemoteKitchenLink: (body: Record<string, unknown>) => createRemoteKitchenLink(body),
      setRemoteKitchenLinkStatus: (id: number, status: string) => setRemoteKitchenLinkStatus(id, status),
      kitchenNetwork: () => kitchenNetwork(),
      modules: () => modules(),
      patchStore: (id: number, body: Record<string, unknown>) => patchStore(id, body),
    },
  };
});

const { RemoteKitchenLinks } = await import('./RemoteKitchenLinks');
const { useKitchenNetwork } = await import('./shell/useKitchenNetwork');
const { useModuleCatalog } = await import('./shell/useModuleCatalog');
const { useSuperStores } = await import('./shell/useSuperStores');

const store = (over: Partial<SuperStoreRow>): SuperStoreRow => ({
  id: 1,
  name: 'Пульчинелла Парк',
  slug: 'pulcinella-park',
  currency: 'UAH',
  created_at: '2026-11-25T00:00:00Z',
  vertical: 'cafe',
  enabled_modules: [],
  module_remotes: {},
  live_tiktok_username: null,
  fiscal: { enabled: false, provider: null },
  staff_count: 1,
  last_sale_at: null,
  ...over,
});

const link: SuperKitchenLink = {
  id: 7,
  cafe_store_id: 1,
  kitchen_store_id: 2,
  cafe_name: 'Пульчинелла Парк',
  kitchen_name: 'Пульчинелла Кухня',
  status: 'active',
  kitchen_title: 'Кухня Пульчинелли',
  kitchen_phone: null,
  transit_minutes: 10,
};

// A server older than the network by default — the block as it was.
beforeEach(() => {
  kitchenNetwork.mockRejectedValue({ response: { status: 404 } });
  modules.mockResolvedValue({ modules: [], unlisted: [] });
});

afterEach(() => {
  vi.clearAllMocks();
  useKitchenNetwork.getState().reset();
  useModuleCatalog.getState().reset();
  useSuperStores.getState().reset();
});

describe('RemoteKitchenLinks on a server without the network', () => {
  it('links this cafe to a kitchen picked from the café stores, named after it by default', async () => {
    const user = userEvent.setup();
    remoteKitchenLinks.mockResolvedValueOnce([]).mockResolvedValueOnce([link]);
    listStores.mockResolvedValue([
      store({}),
      store({ id: 2, name: 'Пульчинелла Кухня', slug: 'pulcinella-kitchen' }),
      store({ id: 3, name: 'Бутик', slug: 'boutique', vertical: 'clothing' }),
    ]);
    createRemoteKitchenLink.mockResolvedValue();
    render(<RemoteKitchenLinks store={store({})} />);

    expect(await screen.findByText('Зв’язок немає.')).toBeInTheDocument();
    const picker = screen.getByRole('combobox', { name: 'Кухня' });
    await waitFor(() => expect(screen.getByRole('option', { name: /Пульчинелла Кухня/ })).toBeInTheDocument());
    // Only a café cooks; the store itself is not offered.
    expect(screen.queryByRole('option', { name: /Бутик/ })).toBeNull();
    expect(screen.queryByRole('option', { name: /pulcinella-park/ })).toBeNull();

    await user.selectOptions(picker, '2');
    await user.click(screen.getByRole('button', { name: 'Зв’язати' }));

    expect(createRemoteKitchenLink).toHaveBeenCalledWith({
      cafe_store_id: 1,
      kitchen_store_id: 2,
      kitchen_title: 'Кухня Пульчинелла Кухня',
      kitchen_phone: null,
      transit_minutes: 10,
    });
    expect(await screen.findByText(/Кухня: Пульчинелла Кухня/)).toBeInTheDocument();
  });

  it('revokes only after a second tap', async () => {
    const user = userEvent.setup();
    remoteKitchenLinks.mockResolvedValue([link]);
    listStores.mockResolvedValue([]);
    setRemoteKitchenLinkStatus.mockResolvedValue();
    render(<RemoteKitchenLinks store={store({})} />);

    await user.click(await screen.findByRole('button', { name: 'Відкликати' }));
    expect(setRemoteKitchenLinkStatus).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Так, відкликати' }));
    expect(setRemoteKitchenLinkStatus).toHaveBeenCalledWith(7, 'revoked');
  });

  it('shows nothing on a store that does not cook', () => {
    remoteKitchenLinks.mockResolvedValue([]);
    listStores.mockResolvedValue([]);
    const { container } = render(<RemoteKitchenLinks store={store({ vertical: 'clothing' })} />);
    expect(container).toBeEmptyDOMElement();
    expect(remoteKitchenLinks).not.toHaveBeenCalled();
  });
});

describe('RemoteKitchenLinks on the kitchen network (СА4)', () => {
  const park = netStore({ id: 1, name: 'Пульчинелла Парк', slug: 'pulcinella-park', has_module: false });
  const kitchen = netStore({ id: 2, name: 'Пульчинелла Кухня', slug: 'pulcinella-kitchen', accepting: false });
  const mall = netStore({ id: 3, name: 'Пульчинелла Молл', slug: 'pulcinella-mall' });
  const old = netStore({ id: 4, name: 'Стара кухня', slug: 'old-kitchen' });
  const linked: SuperKitchenNetwork = {
    stores: [park, kitchen, mall, old],
    links: [
      netLink({ id: 7, cafe_store_id: 1, kitchen_store_id: 2, dishes: 0 }),
      netLink({ id: 8, cafe_store_id: 3, kitchen_store_id: 2 }),
      netLink({ id: 9, cafe_store_id: 1, kitchen_store_id: 4, status: 'revoked' }),
    ],
  };
  const open = (row: SuperStoreRow) =>
    render(
      <MemoryRouter>
        <RemoteKitchenLinks store={row} storeLink={(id, name) => <a href={`/super/stores/${id}?tab=kitchen`}>{name}</a>} />
      </MemoryRouter>
    );

  it('shows a cafe its kitchen, what the kitchen lacks, and what the cafe itself lacks with the tap that fixes it', async () => {
    const user = userEvent.setup();
    kitchenNetwork.mockResolvedValue(linked);
    patchStore.mockResolvedValue(store({}));
    open(store({}));

    const rows = await screen.findByTestId('rk-links');
    const row = within(within(rows).getByTestId('kitchen-link-7'));
    expect(row.getByRole('link', { name: 'Пульчинелла Кухня' })).toHaveAttribute('href', '/super/stores/2?tab=kitchen');
    // The row is about the OTHER end — the kitchen — and says what it lacks.
    expect(row.getByText('не приймає замовлень')).toBeInTheDocument();
    // The cafe's own gaps are said about the cafe, once, above the list.
    const own = within(screen.getByTestId('rk-own'));
    expect(own.getByText('не підключено модуль «Віддалена кухня»')).toBeInTheDocument();
    expect(own.getByText('власник точки ще не імпортував меню кухні')).toBeInTheDocument();
    await user.click(own.getByRole('button', { name: 'Підключити' }));
    await waitFor(() => expect(patchStore).toHaveBeenCalledWith(1, { connect: ['remote-kitchen'] }));

    // It asks one kitchen already: only «add a cafe to this kitchen» is offered.
    expect(screen.queryByRole('button', { name: 'Обрати кухню для цієї точки' })).not.toBeInTheDocument();
    // The link it once had can be brought back.
    expect(within(screen.getByTestId('rk-revoked-9')).getByText(/Пульчинелла Парк/)).toBeInTheDocument();
    // The old inline form is gone.
    expect(screen.queryByRole('heading', { name: 'Нова зв’язка' })).not.toBeInTheDocument();
  });

  it('shows a kitchen every cafe it cooks for', async () => {
    kitchenNetwork.mockResolvedValue(linked);
    open(store({ id: 2, name: 'Пульчинелла Кухня' }));
    const rows = within(await screen.findByTestId('rk-links'));
    expect(rows.getAllByRole('listitem').map((li) => li.getAttribute('data-testid'))).toEqual(['kitchen-link-7', 'kitchen-link-8']);
    expect(rows.getByRole('link', { name: 'Пульчинелла Парк' })).toBeInTheDocument();
    expect(within(rows.getByTestId('kitchen-link-7')).getByText('не підключено модуль «Віддалена кухня»')).toBeInTheDocument();
  });

  it('a kitchen that is also another kitchen’s cafe hears about its own menu too', async () => {
    // «Пульчинелла Кухня» cooks for the mall and buys desserts from «Стара кухня» as a cafe.
    kitchenNetwork.mockResolvedValue({
      stores: [kitchen, mall, old],
      links: [netLink({ id: 8, cafe_store_id: 3, kitchen_store_id: 2 }), netLink({ id: 10, cafe_store_id: 2, kitchen_store_id: 4, dishes: 0 })],
    });
    open(store({ id: 2, name: 'Пульчинелла Кухня' }));
    const own = within(await screen.findByTestId('rk-own'));
    expect(own.getByText('не приймає замовлень')).toBeInTheDocument();
    expect(own.getByText('власник точки ще не імпортував меню кухні')).toBeInTheDocument();
  });

  it('opens the wizard with this store already on its side', async () => {
    const user = userEvent.setup();
    kitchenNetwork.mockResolvedValue({ stores: [park, kitchen, mall], links: [] });
    open(store({}));

    expect(await screen.findByText('Зв’язок немає.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Обрати кухню для цієї точки' }));
    let wizard = within(screen.getByRole('dialog', { name: 'Зв’язати кухню й точку' }));
    expect(wizard.getByRole('combobox', { name: 'Точка' })).toHaveValue('1');
    expect(wizard.getByRole('combobox', { name: 'Кухня' })).toHaveValue('');
    await user.click(wizard.getByRole('button', { name: 'Скасувати' }));

    await user.click(screen.getByRole('button', { name: 'Додати точку цій кухні' }));
    wizard = within(screen.getByRole('dialog', { name: 'Зв’язати кухню й точку' }));
    expect(wizard.getByRole('combobox', { name: 'Кухня' })).toHaveValue('1');
  });

  it('asks before a link is revoked, here too', async () => {
    const user = userEvent.setup();
    kitchenNetwork.mockResolvedValue(linked);
    setRemoteKitchenLinkStatus.mockResolvedValue();
    open(store({}));
    await user.click(within(await screen.findByTestId('kitchen-link-7')).getByRole('button', { name: 'Відкликати' }));
    expect(setRemoteKitchenLinkStatus).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Так, відкликати' }));
    await waitFor(() => expect(setRemoteKitchenLinkStatus).toHaveBeenCalledWith(7, 'revoked'));
  });
});
