// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The super admin's frame (TechDocs/POS_SUPER_ADMIN_V2.md, СА1): sections in a
// sidebar, a store on its own address, the list's view in the address, the
// search that jumps to a store, and a session that ends without taking the
// open page with it.

import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SuperAdminApp } from './SuperAdminApp';
import { useSuperStores } from './shell/useSuperStores';
import { getSuperToken, setSuperToken, superApi } from './superApi';
import { onlineModule, storeRow } from './testing/storeRow';
import { clearToasts } from './ui/toast';

const STORES = [
  storeRow({ id: 3, name: 'Шабля', slug: 'shablya', vertical: 'cafe', module_remotes: { tables: onlineModule('tables', '2.8.0', { title: 'Столи' }) } }),
  storeRow({ id: 4, name: 'Sun City', slug: 'demo-suncity', vertical: 'cafe', module_remotes: { tables: onlineModule('tables', '2.7.0') } }),
  storeRow({ id: 9, name: 'Evelin', slug: 'evelin', vertical: 'clothing' }),
];

let expire: () => void = () => undefined;

beforeEach(() => {
  setSuperToken('t.ok');
  vi.spyOn(superApi, 'listStores').mockResolvedValue(STORES);
  vi.spyOn(superApi, 'remoteKitchenLinks').mockResolvedValue([]);
  vi.spyOn(superApi, 'onUnauthorized').mockImplementation((fn) => {
    expire = fn;
    return () => undefined;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  useSuperStores.getState().reset();
  clearToasts();
  setSuperToken(null);
});

function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{`${pathname}${search}`}</output>;
}

function open(at = '/super') {
  render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="/super/*" element={<SuperAdminApp />} />
      </Routes>
      <Where />
    </MemoryRouter>
  );
}

const where = () => screen.getByTestId('where').textContent;
const rows = () => screen.getAllByTestId(/^store-row-/).map((r) => within(r).getAllByRole('link')[0].textContent);

describe('SuperAdminApp', () => {
  it('asks for the password when nobody is signed in, and nothing else', () => {
    setSuperToken(null);
    open();
    expect(screen.getByLabelText('Пароль')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Розділи' })).not.toBeInTheDocument();
    expect(superApi.listStores).not.toHaveBeenCalled();
  });

  it('lists the sections in the sidebar with the current one marked', async () => {
    vi.spyOn(superApi, 'listLeads').mockResolvedValue({ items: [], total: 0, counts: { new: 0, contacted: 0, demo: 0, client: 0, lost: 0 } });
    open('/super/leads');
    const nav = screen.getByRole('navigation', { name: 'Розділи' });
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual([
      'Магазини',
      'Ліди',
      'Модулі та релізи',
      'Принтери',
      'Ліцензії',
      'QR-меню',
    ]);
    expect(within(nav).getByRole('link', { name: 'Ліди' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Магазини' })).not.toHaveAttribute('aria-current');
  });

  it('keeps the list’s search and type in the address and narrows the rows by them', async () => {
    const user = userEvent.setup();
    open();
    await waitFor(() => expect(rows()).toHaveLength(3));

    await user.type(screen.getByLabelText('Пошук магазину'), 'sun');
    expect(rows()).toEqual(['Sun City']);
    expect(where()).toBe('/super?q=sun');

    await user.clear(screen.getByLabelText('Пошук магазину'));
    await user.click(within(screen.getByRole('group', { name: 'Тип бізнесу' })).getByRole('button', { name: /^Одяг/ }));
    expect(rows()).toEqual(['Evelin']);
    expect(where()).toBe('/super?type=clothing');
  });

  it('opens a list already narrowed by its address', async () => {
    open('/super?type=cafe&sort=name');
    await waitFor(() => expect(rows()).toEqual(['Шабля', 'Sun City']));
    expect(within(screen.getByRole('group', { name: 'Тип бізнесу' })).getByRole('button', { name: /^Кафе/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('gives a store its own page, and «Магазини» stays lit on it', async () => {
    const user = userEvent.setup();
    open('/super?q=%D1%88%D0%B0%D0%B1');
    await user.click(await screen.findByRole('link', { name: 'Шабля' }));

    expect(where()).toBe('/super/stores/3');
    expect(screen.getByRole('heading', { name: 'Шабля' })).toBeInTheDocument();
    expect(screen.getByTestId('store-code')).toHaveTextContent('shablya · #3');
    expect(within(screen.getByRole('navigation', { name: 'Розділи' })).getByRole('link', { name: 'Магазини' })).toHaveAttribute('aria-current', 'page');
    // «← Магазини» returns to the list as it was.
    expect(screen.getByRole('link', { name: /^Магазини$/, current: false })).toHaveAttribute('href', '/super?q=%D1%88%D0%B0%D0%B1');
  });

  it('opens a store’s page from its address alone, with the tabs of a place that cooks', async () => {
    open('/super/stores/3?tab=kitchen');
    expect(await screen.findByRole('heading', { name: 'Шабля' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Віддалена кухня' })).toBeVisible();
    await waitFor(() => expect(superApi.remoteKitchenLinks).toHaveBeenCalledWith(3));
  });

  it('says so when the address names a store that is not there', async () => {
    open('/super/stores/777');
    expect(await screen.findByRole('heading', { name: 'Магазин не знайдено' })).toBeInTheDocument();
  });

  it('jumps to a store from the sidebar search: three letters and Enter', async () => {
    const user = userEvent.setup();
    open('/super/modules');
    await screen.findByRole('heading', { name: 'Модулі та релізи' });

    const box = screen.getByRole('combobox', { name: 'Пошук у супер-адміні' });
    await user.keyboard('{Control>}k{/Control}');
    expect(box).toHaveFocus();
    await user.type(box, 'eve');
    expect(screen.getByRole('option', { name: /Evelin/ })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Enter}');

    expect(where()).toBe('/super/stores/9');
    expect(await screen.findByRole('heading', { name: 'Evelin' })).toBeInTheDocument();
  });

  it('shows which store lags behind on «Модулі та релізи»', async () => {
    open('/super/modules');
    const lagging = within(await screen.findByTestId('matrix-row-4'));
    expect(lagging.getByText('2.7.0 · відстає')).toBeInTheDocument();
    expect(within(screen.getByTestId('matrix-row-3')).getByText('2.8.0')).toBeInTheDocument();
    expect(screen.queryByTestId('matrix-row-9')).not.toBeInTheDocument();
  });

  it('asks for the password over the open page when the session ends, and keeps what was typed on it', async () => {
    const user = userEvent.setup();
    const login = vi.spyOn(superApi, 'login').mockImplementation(async () => setSuperToken('t.new'));
    open('/super/stores/3');
    await user.click(await screen.findByRole('checkbox', { name: /Склад/ }));
    expect(screen.getByRole('region', { name: 'Незбережені зміни' })).toBeInTheDocument();

    act(() => expire());
    const dialog = await screen.findByRole('dialog', { name: 'Сесія закінчилась' });
    // The page is still there, with its draft.
    expect(screen.getByRole('heading', { name: 'Шабля' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Склад/ })).toBeChecked();

    // Escape does not sign the operator out and take the page along.
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Сесія закінчилась' })).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText('Пароль'), 'the-password');
    await user.click(within(dialog).getByRole('button', { name: 'Увійти' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Сесія закінчилась' })).not.toBeInTheDocument());
    expect(login).toHaveBeenCalledWith('the-password');
    expect(screen.getByRole('checkbox', { name: /Склад/ })).toBeChecked();
    expect(screen.getByRole('region', { name: 'Незбережені зміни' })).toBeInTheDocument();
  });

  it('signs out to the password form and forgets the stores', async () => {
    const user = userEvent.setup();
    open();
    await waitFor(() => expect(rows()).toHaveLength(3));
    // Two of them in the markup — the sidebar's row and the phone header's icon; CSS shows one.
    await user.click(screen.getAllByRole('button', { name: 'Вийти' })[0]);

    expect(screen.getByLabelText('Пароль')).toBeInTheDocument();
    expect(getSuperToken()).toBeNull();
    expect(useSuperStores.getState().stores).toBeNull();
  });
});
