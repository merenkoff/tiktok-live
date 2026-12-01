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
import { useKitchenNetwork } from './shell/useKitchenNetwork';
import { useDeviceFleet } from './shell/useDeviceFleet';
import { overdueIssue, storeBilling, summary } from './testing/billing';
import { device } from './testing/devices';
import { useModuleCatalog } from './shell/useModuleCatalog';
import { useSuperStores } from './shell/useSuperStores';
import { getSuperToken, setSuperToken, superApi, type SuperAuditRow, type SuperOverview, type SuperStoreCard } from './superApi';
import { onlineModule, storeRow } from './testing/storeRow';
import { clearToasts } from './ui/toast';

const STORES = [
  storeRow({ id: 3, name: 'Шабля', slug: 'shablya', vertical: 'cafe', module_remotes: { tables: onlineModule('tables', '2.8.0', { title: 'Столи' }) } }),
  storeRow({ id: 4, name: 'Sun City', slug: 'demo-suncity', vertical: 'cafe', module_remotes: { tables: onlineModule('tables', '2.7.0') } }),
  storeRow({ id: 9, name: 'Evelin', slug: 'evelin', vertical: 'clothing' }),
];

const OVERVIEW: SuperOverview = {
  counts: { stores: 3, by_status: { live: 2, demo: 1 }, measured: 2, sold_today: 1, receipts_today: 14, attention: 1 },
  attention: [{ store_id: 9, name: 'Evelin', slug: 'evelin', kind: 'health', tone: 'danger', text: 'продавав щодня й мовчить 4 дн.' }],
  onboarding: [],
  inbox: { leads_new: 2, printer_reports: 0 },
};

const cardOf = (store: SuperStoreCard['store']): SuperStoreCard => {
  return {
    store,
    timezone: 'Europe/Kyiv',
    contacts: { phone: '+380 44 000 00 00', email: null, address: null },
    staff: [{ id: 1, name: 'Тарас', role: 'owner', login: 'owner@shablya.test', is_active: true, last_login_at: null }],
    days: Array.from({ length: 14 }, (_, i) => ({ day: `2026-11-${String(16 + i).padStart(2, '0')}`, receipts: i, turnover_cents: i * 10000 })),
    fiscal: { enabled: true, provider: 'cashalot', offline_mode: false, registers: 2, shift: { status: 'open', opened_at: null }, stuck: [] },
    guests: { menu_enabled: true, opens_7d: 760, feedback_30d: 12, score_30d: 4.6, low_unhandled: 1 },
    printers: [],
    pin_locked_until: null,
    onboarding: [
      { id: 'catalog', label: 'Каталог заповнено', done: true, detail: '166 товарів' },
      { id: 'first_sale', label: 'Перший продаж', done: false, detail: null },
    ],
  };
};

let expire: () => void = () => undefined;

beforeEach(() => {
  setSuperToken('t.ok');
  vi.spyOn(superApi, 'listStores').mockResolvedValue(STORES);
  vi.spyOn(superApi, 'remoteKitchenLinks').mockResolvedValue([]);
  // A server older than СА2 by default: a store's page then opens on «Модулі».
  vi.spyOn(superApi, 'storeCard').mockRejectedValue(new Error('404'));
  vi.spyOn(superApi, 'overview').mockResolvedValue(OVERVIEW);
  // …and older than the module catalog (СА3-А): its pages have their own tests.
  vi.spyOn(superApi, 'modules').mockRejectedValue({ response: { status: 404 } });
  // …and than the kitchen network (СА4): a store's «Віддалена кухня» tab is then the old block.
  vi.spyOn(superApi, 'kitchenNetwork').mockRejectedValue({ response: { status: 404 } });
  // …and than the journal (СА5): a store's card then ends without its history.
  vi.spyOn(superApi, 'audit').mockRejectedValue({ response: { status: 404 } });
  // …and than the registry of tills (СА6): «Пристрої» then says so.
  vi.spyOn(superApi, 'devices').mockRejectedValue({ response: { status: 404 } });
  // …and than the store groups (СК1): «Новий магазин» then offers none.
  vi.spyOn(superApi, 'storeGroups').mockRejectedValue({ response: { status: 404 } });
  // …and than the ledger (СА8): «Білінг» and a store's tab of that name then say so.
  vi.spyOn(superApi, 'billing').mockRejectedValue({ isAxiosError: true, response: { status: 404 } });
  vi.spyOn(superApi, 'storeBilling').mockRejectedValue({ isAxiosError: true, response: { status: 404 } });
  vi.spyOn(superApi, 'onUnauthorized').mockImplementation((fn) => {
    expire = fn;
    return () => undefined;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  useSuperStores.getState().reset();
  useModuleCatalog.getState().reset();
  useKitchenNetwork.getState().reset();
  useDeviceFleet.getState().reset();
  clearToasts();
  setSuperToken(null);
});

function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{`${pathname}${search}`}</output>;
}

function open(at = '/super/stores') {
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
    open('/super');
    expect(screen.getByLabelText('Пароль')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Розділи' })).not.toBeInTheDocument();
    expect(superApi.listStores).not.toHaveBeenCalled();
  });

  it('lists the sections in the sidebar with the current one marked', async () => {
    vi.spyOn(superApi, 'listLeads').mockResolvedValue({ items: [], total: 0, counts: { new: 0, contacted: 0, demo: 0, client: 0, lost: 0 } });
    open('/super/leads');
    const nav = screen.getByRole('navigation', { name: 'Розділи' });
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual([
      'Огляд',
      'Магазини',
      'Мережі магазинів',
      'Кухні',
      'Ліди',
      'Білінг',
      'Модулі та релізи',
      'Пристрої',
      'Принтери',
      'Ліцензії',
      'QR-меню',
      'Журнал дій',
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
    expect(where()).toBe('/super/stores?q=sun');

    await user.clear(screen.getByLabelText('Пошук магазину'));
    await user.click(within(screen.getByRole('group', { name: 'Тип бізнесу' })).getByRole('button', { name: /^Одяг/ }));
    expect(rows()).toEqual(['Evelin']);
    expect(where()).toBe('/super/stores?type=clothing');
  });

  it('opens a list already narrowed by its address', async () => {
    open('/super/stores?type=cafe&sort=name');
    await waitFor(() => expect(rows()).toEqual(['Шабля', 'Sun City']));
    expect(within(screen.getByRole('group', { name: 'Тип бізнесу' })).getByRole('button', { name: /^Кафе/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('gives a store its own page, and «Магазини» stays lit on it', async () => {
    const user = userEvent.setup();
    open('/super/stores?q=%D1%88%D0%B0%D0%B1');
    await user.click(await screen.findByRole('link', { name: 'Шабля' }));

    expect(where()).toBe('/super/stores/3');
    expect(screen.getByRole('heading', { name: 'Шабля' })).toBeInTheDocument();
    expect(screen.getByTestId('store-code')).toHaveTextContent('shablya · #3');
    expect(within(screen.getByRole('navigation', { name: 'Розділи' })).getByRole('link', { name: 'Магазини' })).toHaveAttribute('aria-current', 'page');
    // «← Магазини» returns to the list as it was.
    expect(screen.getByRole('link', { name: /^Магазини$/, current: false })).toHaveAttribute('href', '/super/stores?q=%D1%88%D0%B0%D0%B1');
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

  it('opens on «Огляд»: the day in four numbers, then who needs a look and why', async () => {
    open('/super');
    expect(await screen.findByRole('heading', { name: 'Огляд' })).toBeInTheDocument();
    const tiles = within(await screen.findByTestId('overview-tiles'));
    expect(tiles.getByText('Клієнтів').parentElement).toHaveTextContent('2');
    expect(tiles.getByText('Продали сьогодні').parentElement).toHaveTextContent('1з 2');
    expect(tiles.getByText('Чеків сьогодні').parentElement).toHaveTextContent('14');

    const row = screen.getByTestId('attention-9-health');
    expect(row).toHaveTextContent('Evelin');
    expect(row).toHaveTextContent('продавав щодня й мовчить 4 дн.');
    expect(row).toHaveAttribute('href', '/super/stores/9');
    expect(screen.getByRole('link', { name: /Нових лідів: 2/ })).toHaveAttribute('href', '/super/leads?status=new');
    // The list itself is not read for the overview.
    expect(superApi.listStores).not.toHaveBeenCalled();
  });

  it('says so when nothing needs a look', async () => {
    vi.mocked(superApi.overview).mockResolvedValue({ ...OVERVIEW, attention: [], counts: { ...OVERVIEW.counts, attention: 0 }, inbox: { leads_new: 0, printer_reports: 0 } });
    open('/super');
    expect(await screen.findByTestId('overview-calm')).toHaveTextContent('Усе спокійно');
    expect(screen.queryByRole('region', { name: 'Інші черги' })).not.toBeInTheDocument();
  });

  it('lists a store’s tills on its card and has «Пристрої» in the menu (СА6)', async () => {
    const user = userEvent.setup();
    const store = { ...STORES[0], status: 'live' as const, contact: null, note: null };
    vi.mocked(superApi.storeCard).mockResolvedValue({
      ...cardOf(store),
      devices: [
        device({ id: 7, app_version: '2.10.0', platform_version: 25, state: 'behind', blocked: [{ module_id: 'tables', title: 'Столи', version: '3.0.0', needs: 26 }] }),
        device({ id: 8, shell: 'tablet', os: 'ios', active: false, last_staff: null }),
      ],
    });
    open('/super/stores/3');
    const tills = within(await screen.findByRole('region', { name: 'Каси й планшети' }));
    const desk = within(tills.getByTestId('store-device-7'));
    expect(desk.getByText('Комп’ютер · Windows')).toBeInTheDocument();
    expect(desk.getByText('2.10.0 · платформа 25')).toBeInTheDocument();
    expect(desk.getByText('старіша версія')).toBeInTheDocument();
    expect(desk.getByText('Не завантажує «Столи» 3.0.0 — потрібна платформа 26')).toBeInTheDocument();
    expect(tills.getByTestId('store-device-8')).toHaveTextContent('давно не видно');

    // On a server without the registry the page says so instead of an empty table.
    await user.click(screen.getByRole('link', { name: 'Пристрої' }));
    expect(where()).toBe('/super/devices');
    expect(await screen.findByText('Сервер ще не веде реєстру пристроїв — оновіть API.')).toBeInTheDocument();
  });

  it('puts the ledger on «Огляд», and a store that is over its account opens on its «Білінг» tab (СА8)', async () => {
    const user = userEvent.setup();
    vi.mocked(superApi.overview).mockResolvedValue({
      ...OVERVIEW,
      attention: [{ store_id: 3, name: 'Шабля', slug: 'shablya', kind: 'billing', tone: 'warn', text: 'оплату прострочено на 1 день (оплачено до 30.11.2026)' }],
      billing: summary({ mrr_cents: 55_000, tracked: 2, paying: 2, overdue: 1 }),
    });
    vi.mocked(superApi.storeBilling).mockResolvedValue(storeBilling({ state: 'overdue', days_left: null, issues: [overdueIssue] }));
    open('/super');
    expect(await screen.findByTestId('overview-billing')).toHaveTextContent('550 ₴ на місяць · прострочено: 1');
    const line = screen.getByTestId('attention-3-billing');
    expect(within(line).getByText('оплата')).toBeInTheDocument();
    await user.click(line);
    expect(where()).toBe('/super/stores/3?tab=billing');
    expect(await screen.findByTestId('billing-issues')).toHaveTextContent('оплату прострочено на 1 день');
    // The ledger's line leads to the list.
    await user.click(screen.getByRole('link', { name: 'Білінг' }));
    expect(where()).toBe('/super/billing');
    expect(await screen.findByText('Сервер ще не веде обліку оплат — оновіть API.')).toBeInTheDocument();
  });

  it('reads a store’s ledger only when its «Білінг» tab is first opened, and an older server shows no line on «Огляд»', async () => {
    const user = userEvent.setup();
    open('/super/stores/3');
    const tabs = within(await screen.findByRole('group', { name: 'Розділ магазину' }));
    expect(superApi.storeBilling).not.toHaveBeenCalled();
    await user.click(tabs.getByRole('button', { name: 'Білінг' }));
    expect(where()).toBe('/super/stores/3?tab=billing');
    await waitFor(() => expect(superApi.storeBilling).toHaveBeenCalledWith(3));
    expect(await screen.findByText('Сервер ще не веде обліку оплат — оновіть API.')).toBeInTheDocument();
  });

  it('a card from a server older than the registry has no tills block', async () => {
    const store = { ...STORES[0], status: 'live' as const, contact: null, note: null };
    vi.mocked(superApi.storeCard).mockResolvedValue(cardOf(store));
    open('/super/stores/3');
    await screen.findByTestId('store-overview');
    expect(screen.queryByRole('region', { name: 'Каси й планшети' })).toBeNull();
  });

  it('a registry the server could not read this time is said on the card, the rest of it standing', async () => {
    const store = { ...STORES[0], status: 'live' as const, contact: null, note: null };
    vi.mocked(superApi.storeCard).mockResolvedValue({ ...cardOf(store), devices: null });
    open('/super/stores/3');
    const tills = within(await screen.findByRole('region', { name: 'Каси й планшети' }));
    expect(tills.getByText('Не вдалося прочитати пристрої магазину. Оновіть сторінку трохи згодом.')).toBeInTheDocument();
    expect(screen.getByTestId('store-overview')).toBeInTheDocument();
  });

  it('opens a store on its 360 card, and saves the operator’s status the moment it is picked', async () => {
    const user = userEvent.setup();
    const store = { ...STORES[0], status: 'onboarding' as const, contact: null, note: null };
    const card = cardOf(store);
    vi.mocked(superApi.storeCard).mockResolvedValue(card);
    const patch = vi.spyOn(superApi, 'patchStore').mockImplementation(async (_id, body) => ({ ...store, ...body }) as typeof store);
    open('/super/stores/3');

    const overview = within(await screen.findByTestId('store-overview'));
    expect(overview.getByText('owner@shablya.test')).toBeInTheDocument();
    expect(overview.getByTestId('step-catalog')).toHaveAttribute('data-done', 'true');
    expect(overview.getByTestId('step-first_sale')).toHaveAttribute('data-done', 'false');
    expect(overview.getByText('кас: 2')).toBeInTheDocument();
    expect(overview.getByText('низьких оцінок без відповіді: 1')).toBeInTheDocument();

    await user.selectOptions(overview.getByRole('combobox', { name: 'Статус магазину' }), 'live');
    await waitFor(() => expect(patch).toHaveBeenCalledWith(3, { status: 'live' }));
    expect(await screen.findByText('Шабля: працює.')).toBeInTheDocument();
    // The slip of a hand is one tap from undone.
    await user.click(screen.getByRole('button', { name: 'Скасувати' }));
    await waitFor(() => expect(patch).toHaveBeenLastCalledWith(3, { status: 'onboarding' }));

    await user.type(overview.getByLabelText('Контакт'), 'Тарас, Telegram @taras');
    await user.click(overview.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(patch).toHaveBeenLastCalledWith(3, { contact: 'Тарас, Telegram @taras', note: null }));

    // «Модулі» is one tab away, with its own address.
    await user.click(screen.getByRole('button', { name: 'Модулі' }));
    expect(where()).toBe('/super/stores/3?tab=modules');
    expect(screen.getByRole('combobox', { name: 'Тип бізнесу' })).toBeVisible();
  });

  it('ends a store’s card with its history, and gives its owner a new password that is shown once (СА5)', async () => {
    const user = userEvent.setup();
    const store = { ...STORES[0], status: 'live' as const, contact: null, note: null };
    vi.mocked(superApi.storeCard).mockResolvedValue({
      ...cardOf(store),
      staff: [
        { id: 1, name: 'Тарас', role: 'owner', login: 'owner@shablya.test', is_active: true, last_login_at: null },
        { id: 2, name: 'Оля', role: 'seller', login: null, is_active: true, last_login_at: null },
      ],
    });
    const row = (id: number, action: string, extra: Partial<SuperAuditRow> = {}): SuperAuditRow => ({
      id,
      created_at: '2026-11-30T09:00:00.000Z',
      action,
      store_ids: [3],
      module_id: null,
      changes: [],
      details: null,
      reason: null,
      ip: '203.0.113.7',
      session: 'abc123def456',
      ...extra,
    });
    const audit = vi.mocked(superApi.audit).mockResolvedValue({
      items: [row(41, 'store.update', { changes: [{ field: 'status', from: 'onboarding', to: 'live' }] })],
      total: 12,
      failed_logins: { count: 0, addresses: 0 },
    });
    const reset = vi.spyOn(superApi, 'resetOwnerPassword').mockResolvedValue({ staff_id: 1, login: 'owner@shablya.test', sessions_ended: 2 });
    open('/super/stores/3');

    const history = within(await screen.findByTestId('store-history'));
    expect(audit).toHaveBeenCalledWith({ store_id: 3, limit: 8 });
    // The store is this page's: its rows do not repeat its name.
    expect(history.getByTestId('audit-41')).toHaveTextContent('Змінено магазин');
    expect(history.getByTestId('audit-41')).toHaveTextContent('Статус: Підключається → Працює');
    expect(history.getByTestId('audit-41')).not.toHaveTextContent('Шабля');
    expect(history.getByRole('link', { name: 'Уся історія магазину (12)' })).toHaveAttribute('href', '/super/audit?store=3');

    // Only an owner signs in with a password.
    const people = within(screen.getByRole('region', { name: 'Люди' }));
    expect(people.getAllByRole('button', { name: 'Новий пароль' })).toHaveLength(1);
    await user.click(people.getByRole('button', { name: 'Новий пароль' }));

    const dialog = within(await screen.findByRole('dialog', { name: 'Новий пароль: Тарас' }));
    const go = dialog.getByRole('button', { name: 'Змінити пароль' });
    expect(go).toBeDisabled();
    await user.click(dialog.getByRole('button', { name: 'Згенерувати' }));
    const password = (dialog.getByLabelText('Новий пароль') as HTMLInputElement).value;
    expect(password).toMatch(/^[a-zA-Z2-9]{14}$/);
    // A password alone is not enough: the journal wants to know who asked.
    expect(go).toBeDisabled();
    await user.type(dialog.getByLabelText('Причина'), 'Тарас забув пароль, дзвонив зі свого номера');
    await user.click(go);

    await waitFor(() => expect(reset).toHaveBeenCalledWith(3, 1, { password, reason: 'Тарас забув пароль, дзвонив зі свого номера' }));
    const done = within(await screen.findByRole('status', { name: 'Новий пароль власника' }));
    expect(done.getByTestId('new-password')).toHaveTextContent(password);
    expect(done.getByText('owner@shablya.test')).toBeInTheDocument();
    expect(done.getByText(/виведено з кабінету на всіх пристроях \(сеансів: 2\)/)).toBeInTheDocument();
    // The history is read again — the act is in it now.
    await waitFor(() => expect(audit).toHaveBeenCalledTimes(2));
  });

  it('keeps the server’s refusal in the password dialog', async () => {
    const user = userEvent.setup();
    const store = { ...STORES[0], status: 'live' as const, contact: null, note: null };
    vi.mocked(superApi.storeCard).mockResolvedValue(cardOf(store));
    vi.spyOn(superApi, 'resetOwnerPassword').mockRejectedValue(new Error('Власника в цьому магазині не знайдено'));
    open('/super/stores/3');
    await user.click(await screen.findByRole('button', { name: 'Новий пароль' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Новий пароль'), 'Довгий-Пароль-1');
    await user.type(dialog.getByLabelText('Причина'), 'Попросив власник');
    await user.click(dialog.getByRole('button', { name: 'Змінити пароль' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent('Власника в цьому магазині не знайдено');
    // No history on a server without a journal — and no error in its place.
    expect(screen.queryByTestId('store-history')).not.toBeInTheDocument();
  });

  it('reads the kitchen network again after a save on the store’s page', async () => {
    const user = userEvent.setup();
    const store = { ...STORES[0], status: 'onboarding' as const, contact: null, note: null };
    vi.mocked(superApi.storeCard).mockResolvedValue(cardOf(store));
    const network = vi.mocked(superApi.kitchenNetwork).mockResolvedValue({ stores: [], links: [] });
    vi.spyOn(superApi, 'patchStore').mockImplementation(async (_id, body) => ({ ...store, ...body }) as typeof store);
    open('/super/stores/3');

    const overview = within(await screen.findByTestId('store-overview'));
    // The «Віддалена кухня» tab of a place that cooks read it once.
    await waitFor(() => expect(network).toHaveBeenCalledTimes(1));
    await user.selectOptions(overview.getByRole('combobox', { name: 'Статус магазину' }), 'live');
    await waitFor(() => expect(network).toHaveBeenCalledTimes(2));
  });
});

