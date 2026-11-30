// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Кухні» and the linking wizard (TechDocs/POS_SUPER_ADMIN_V2.md, СА4): the
// network as it is, what an end lacks with the tap that fixes it, a link's own
// settings — and three steps that end with ONE request, the modules included.

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KitchensPage } from './KitchensPage';
import { useKitchenNetwork } from './shell/useKitchenNetwork';
import { useModuleCatalog } from './shell/useModuleCatalog';
import { useSuperStores } from './shell/useSuperStores';
import { superApi, type SuperKitchenNetwork } from './superApi';
import { catalogModule } from './testing/catalog';
import { netLink, netStore } from './testing/kitchens';
import { storeRow } from './testing/storeRow';
import { ToastHost } from './ui/ToastHost';
import { clearToasts } from './ui/toast';

const kitchen = netStore({ id: 1, name: 'Пульчинелла Кухня', slug: 'pulcinella-kitchen', public_phone: '+380 44 111 22 33', load_minutes: 10 });
const park = netStore({ id: 2, name: 'Пульчинелла Парк', slug: 'pulcinella-park' });
const mall = netStore({ id: 3, name: 'Пульчинелла Молл', slug: 'pulcinella-mall', has_module: false });
const sun = netStore({ id: 4, name: 'Sun City', slug: 'demo-suncity', has_module: false, has_vertical_module: false });
const lone = netStore({ id: 5, name: 'Шабля', slug: 'shablya', has_module: false });

const NETWORK: SuperKitchenNetwork = {
  stores: [kitchen, park, mall, sun, lone],
  links: [
    netLink({ id: 7, cafe_store_id: 2, kitchen_store_id: 1, week: { orders: 12, on_time: 10, untimed: 0, cancelled: 1, last_order_at: '2026-11-30T09:00:00Z' } }),
    netLink({ id: 8, cafe_store_id: 3, kitchen_store_id: 1, status: 'paused', dishes: 0, kitchen_phone: null }),
  ],
};
const CATALOG = {
  modules: [
    catalogModule('vertical-cafe', '2.10.0', { title: 'Кафе', kind: 'vertical' as const, verticals: ['cafe'] }),
    catalogModule('remote-kitchen', '2.10.1', { title: 'Віддалена кухня', verticals: ['cafe'] }),
  ],
  unlisted: [],
};

beforeEach(() => {
  vi.spyOn(superApi, 'kitchenNetwork').mockResolvedValue(NETWORK);
  vi.spyOn(superApi, 'modules').mockResolvedValue(CATALOG);
  vi.spyOn(superApi, 'listStores').mockResolvedValue([]);
});

afterEach(() => {
  vi.restoreAllMocks();
  useKitchenNetwork.getState().reset();
  useModuleCatalog.getState().reset();
  useSuperStores.getState().reset();
  clearToasts();
});

function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{`${pathname}${search}`}</output>;
}

function open() {
  render(
    <MemoryRouter initialEntries={['/super/kitchens']}>
      <Routes>
        <Route path="/super/kitchens" element={<KitchensPage />} />
        <Route path="*" element={<p>elsewhere</p>} />
      </Routes>
      <Where />
      <ToastHost />
    </MemoryRouter>
  );
}

describe('«Кухні»', () => {
  it('draws a kitchen with its cafes, their week and what each end lacks', async () => {
    open();
    const hub = within(await screen.findByRole('region', { name: 'Кухня Пульчинелла Кухня' }));
    expect(hub.getByText('приймає замовлення · черга +10 хв')).toBeInTheDocument();

    const first = within(hub.getByTestId('kitchen-link-7'));
    expect(first.getByRole('link', { name: 'Пульчинелла Парк' })).toHaveAttribute('href', '/super/stores/2?tab=kitchen');
    expect(first.getByText('працює')).toBeInTheDocument();
    expect(first.getByText(/касир бачить «Кухня Пульчинелли» · дорога 10 хв · \+380 44 111 22 33 · 12 страв кухні/)).toBeInTheDocument();
    expect(first.getByText('12 замовлень за тиждень · вчасно 83 % · скасовано 1')).toBeInTheDocument();
    expect(first.queryByRole('button', { name: 'Підключити' })).not.toBeInTheDocument();

    const second = within(hub.getByTestId('kitchen-link-8'));
    expect(second.getByText('призупинено')).toBeInTheDocument();
    expect(second.getByText('не підключено модуль «Віддалена кухня»')).toBeInTheDocument();
    expect(second.getByText('власник точки ще не імпортував меню кухні')).toBeInTheDocument();
    expect(second.getByRole('button', { name: 'Відновити' })).toBeInTheDocument();

    // Who cooks and is linked to nobody.
    const free = within(screen.getByRole('region', { name: 'Без зв’язки' }));
    expect(free.getAllByRole('link').map((a) => a.textContent)).toEqual(['Sun Citydemo-suncity', 'Шабляshablya']);
  });

  it('connects the module an end lacks by one tap — the request a tick on «Модулі» makes', async () => {
    const user = userEvent.setup();
    const patch = vi.spyOn(superApi, 'patchStore').mockResolvedValue(storeRow({ id: 3, name: 'Пульчинелла Молл' }));
    open();
    await user.click(within(await screen.findByTestId('kitchen-link-8')).getByRole('button', { name: 'Підключити' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith(3, { connect: ['remote-kitchen'] }));
    expect(await screen.findByText(/Пульчинелла Молл: модулі підключено/)).toBeInTheDocument();
    // The network is read again after the write.
    await waitFor(() => expect(superApi.kitchenNetwork).toHaveBeenCalledTimes(2));
  });

  it('pauses and resumes at once, and revokes only after a question', async () => {
    const user = userEvent.setup();
    const status = vi.spyOn(superApi, 'setRemoteKitchenLinkStatus').mockResolvedValue();
    open();
    const row = within(await screen.findByTestId('kitchen-link-7'));
    await user.click(row.getByRole('button', { name: 'Призупинити' }));
    await waitFor(() => expect(status).toHaveBeenCalledWith(7, 'paused'));

    await user.click(row.getByRole('button', { name: 'Відкликати' }));
    const sheet = await screen.findByRole('alertdialog', { name: 'Відкликати зв’язку?' });
    expect(sheet).toHaveTextContent('«Пульчинелла Парк» більше не зможе питати кухню «Пульчинелла Кухня»');
    await user.click(within(sheet).getByRole('button', { name: 'Скасувати' }));
    expect(status).toHaveBeenCalledTimes(1);
    await user.click(row.getByRole('button', { name: 'Відкликати' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Так, відкликати' }));
    await waitFor(() => expect(status).toHaveBeenLastCalledWith(7, 'revoked'));
  });

  it('edits a link’s own settings in a side panel', async () => {
    const user = userEvent.setup();
    const patch = vi.spyOn(superApi, 'patchRemoteKitchenLink').mockResolvedValue();
    open();
    await user.click(within(await screen.findByTestId('kitchen-link-7')).getByRole('button', { name: 'Налаштування' }));
    const panel = within(screen.getByRole('dialog', { name: 'Налаштування зв’язки' }));
    expect(panel.getByText('Пульчинелла Парк → Пульчинелла Кухня')).toBeInTheDocument();
    expect(panel.getByLabelText('Назва кухні для касира')).toHaveValue('Кухня Пульчинелли');
    expect(panel.getByLabelText('Автопідтвердження до, хв')).toHaveValue('40');

    await user.clear(panel.getByLabelText('Дорога, хв'));
    await user.type(panel.getByLabelText('Дорога, хв'), '500');
    await user.click(panel.getByRole('button', { name: 'Зберегти' }));
    expect(panel.getByRole('alert')).toHaveTextContent('Дорога: від 0 до 240 хвилин.');
    expect(patch).not.toHaveBeenCalled();

    await user.clear(panel.getByLabelText('Дорога, хв'));
    await user.type(panel.getByLabelText('Дорога, хв'), '25');
    await user.click(panel.getByRole('checkbox', { name: /Каса підтверджує час сама/ }));
    await user.click(panel.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(7, {
        kitchen_title: 'Кухня Пульчинелли',
        kitchen_phone: '+380 44 111 22 33',
        transit_minutes: 25,
        answer_seconds: 60,
        auto_confirm_max_min: null,
      })
    );
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Налаштування зв’язки' })).not.toBeInTheDocument());
  });

  it('says so when nothing is linked yet, and asks for a newer server where there is no network', async () => {
    vi.mocked(superApi.kitchenNetwork).mockResolvedValue({ stores: [sun, lone], links: [] });
    open();
    expect(await screen.findByText(/Зв’язок ще немає\..*Оберіть двох і зв’яжіть їх\./)).toBeInTheDocument();
  });

  it('asks for a newer server where there is no network at all', async () => {
    vi.mocked(superApi.kitchenNetwork).mockRejectedValue({ response: { status: 404 } });
    open();
    expect(await screen.findByText(/Сервер ще не вміє показувати мережу кухонь/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Зв’язати кухню й точку' })).not.toBeInTheDocument();
  });
});

describe('the linking wizard', () => {
  const start = async (user: ReturnType<typeof userEvent.setup>) => {
    open();
    await user.click(await screen.findByRole('button', { name: 'Зв’язати кухню й точку' }));
    return within(screen.getByRole('dialog', { name: 'Зв’язати кухню й точку' }));
  };

  it('three steps and one request: who with whom, what the cashier sees, what gets connected', async () => {
    const user = userEvent.setup();
    const create = vi
      .spyOn(superApi, 'createRemoteKitchenLink')
      .mockResolvedValue({ id: 9, connected: [{ store_id: 4, modules: ['vertical-cafe', 'remote-kitchen'] }, { store_id: 5, modules: ['remote-kitchen'] }] });
    const wizard = await start(user);
    expect(wizard.getByText('1. Хто з ким')).toHaveAttribute('aria-current', 'step');

    // Nothing picked: «Далі» says what is missing.
    await user.click(wizard.getByRole('button', { name: 'Далі' }));
    expect(wizard.getByRole('alert')).toHaveTextContent('Оберіть кухню.');

    await user.selectOptions(wizard.getByRole('combobox', { name: 'Кухня' }), '4');
    // A cafe that asks another kitchen cannot be picked, and says whose it is.
    const cafes = wizard.getByRole('combobox', { name: 'Точка' });
    expect(within(cafes).getByRole('option', { name: /Пульчинелла Парк .* вже має кухню «Пульчинелла Кухня»/ })).toBeDisabled();
    expect(within(cafes).getByRole('option', { name: /Sun City .* це сама кухня/ })).toBeDisabled();
    await user.selectOptions(cafes, '5');
    await user.click(wizard.getByRole('button', { name: 'Далі' }));

    // The name starts as the kitchen's own; the road is the operator's.
    expect(wizard.getByText('2. Як це бачить касир')).toHaveAttribute('aria-current', 'step');
    expect(wizard.getByLabelText('Назва кухні для касира')).toHaveValue('Кухня Sun City');
    await user.clear(wizard.getByLabelText('Дорога, хв'));
    await user.click(wizard.getByRole('button', { name: 'Далі' }));
    expect(wizard.getByRole('alert')).toHaveTextContent('Дорога: від 0 до 240 хвилин.');
    await user.type(wizard.getByLabelText('Дорога, хв'), '15');
    await user.click(wizard.getByRole('button', { name: 'Далі' }));

    // What each end has, and what will be connected from the catalog.
    expect(wizard.getByText('3. Готовність')).toHaveAttribute('aria-current', 'step');
    const kitchenEnd = within(wizard.getByTestId('wizard-end-4'));
    expect(kitchenEnd.getByText('Буде підключено «Кафе» · версія 2.10.0')).toBeInTheDocument();
    expect(kitchenEnd.getByText('Буде підключено «Віддалена кухня» · версія 2.10.1')).toBeInTheDocument();
    expect(within(wizard.getByTestId('wizard-end-5')).getAllByRole('listitem')).toHaveLength(1);
    expect(create).not.toHaveBeenCalled();

    await user.click(wizard.getByRole('button', { name: 'Зв’язати' }));
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith({
        cafe_store_id: 5,
        kitchen_store_id: 4,
        kitchen_title: 'Кухня Sun City',
        kitchen_phone: null,
        transit_minutes: 15,
        connect_modules: true,
      })
    );

    const done = within(await screen.findByTestId('wizard-done'));
    expect(done.getByText('«Шабля» тепер питає кухню «Sun City».')).toBeInTheDocument();
    expect(done.getByText('Sun City: підключено Кафе, Віддалена кухня.')).toBeInTheDocument();
    expect(done.getByText('Шабля: підключено Віддалена кухня.')).toBeInTheDocument();
    // What is left is the owners', and it is said.
    expect(done.getByText(/«Імпорт меню кухні» — обрати страви й поставити свої ціни/)).toBeInTheDocument();
    // The kitchen's tickets print on its kitchen printer; the guest's ticket is the cafe's, and optional.
    expect(done.getByText(/Sun City: на комп’ютері кухні в «Обладнанні» вибрати «Принтер кухні» — там друкуються тікети «П-…»/)).toBeInTheDocument();
    expect(done.getByText(/Шабля: за бажанням .* «Талон гостю \(віддалена\s+кухня\)»/)).toBeInTheDocument();
    expect(done.queryByText(/принтер талонів/)).not.toBeInTheDocument();
    // The page behind re-read the network.
    await waitFor(() => expect(superApi.kitchenNetwork).toHaveBeenCalledTimes(2));
    await user.click(screen.getByRole('button', { name: 'Готово' }));
    expect(screen.queryByRole('dialog', { name: 'Зв’язати кухню й точку' })).not.toBeInTheDocument();
  });

  it('offers the kitchen’s own phone, and «Назад» keeps what was typed', async () => {
    const user = userEvent.setup();
    const wizard = await start(user);
    await user.selectOptions(wizard.getByRole('combobox', { name: 'Кухня' }), '1');
    await user.selectOptions(wizard.getByRole('combobox', { name: 'Точка' }), '5');
    await user.click(wizard.getByRole('button', { name: 'Далі' }));
    expect(wizard.getByLabelText('Телефон кухні')).toHaveValue('+380 44 111 22 33');
    await user.clear(wizard.getByLabelText('Назва кухні для касира'));
    await user.type(wizard.getByLabelText('Назва кухні для касира'), 'Піца з парку');
    await user.click(wizard.getByRole('button', { name: 'Далі' }));
    expect(wizard.getByText(/Касир «Шабля» бачитиме «Піца з парку», дорога 10 хв, телефон \+380 44 111 22 33\./)).toBeInTheDocument();
    // The kitchen already has everything; only the cafe gets a module.
    expect(within(wizard.getByTestId('wizard-end-1')).getByText('Усі модулі вже підключено.')).toBeInTheDocument();

    await user.click(wizard.getByRole('button', { name: 'Назад' }));
    expect(wizard.getByLabelText('Назва кухні для касира')).toHaveValue('Піца з парку');
  });

  it('will not link when a module cannot be connected, and says which and where to fix it', async () => {
    const user = userEvent.setup();
    vi.mocked(superApi.modules).mockResolvedValue({ modules: [CATALOG.modules[0], catalogModule('remote-kitchen', null, { title: 'Віддалена кухня' })], unlisted: [] });
    const create = vi.spyOn(superApi, 'createRemoteKitchenLink');
    const wizard = await start(user);
    await user.selectOptions(wizard.getByRole('combobox', { name: 'Кухня' }), '1');
    await user.selectOptions(wizard.getByRole('combobox', { name: 'Точка' }), '5');
    await user.click(wizard.getByRole('button', { name: 'Далі' }));
    await user.click(wizard.getByRole('button', { name: 'Далі' }));

    expect(within(wizard.getByTestId('wizard-end-5')).getByText(/«Віддалена кухня» не підключити: у модуля немає релізу\./)).toBeInTheDocument();
    expect(wizard.getByRole('link', { name: 'До модуля' })).toHaveAttribute('href', '/super/modules/remote-kitchen');
    expect(wizard.getByRole('button', { name: 'Зв’язати' })).toBeDisabled();
    expect(create).not.toHaveBeenCalled();
  });

  it('keeps the server’s refusal on the last step', async () => {
    const user = userEvent.setup();
    vi.spyOn(superApi, 'createRemoteKitchenLink').mockRejectedValue(new Error('У цього кафе вже є кухня'));
    const wizard = await start(user);
    await user.selectOptions(wizard.getByRole('combobox', { name: 'Кухня' }), '1');
    await user.selectOptions(wizard.getByRole('combobox', { name: 'Точка' }), '5');
    await user.click(wizard.getByRole('button', { name: 'Далі' }));
    await user.click(wizard.getByRole('button', { name: 'Далі' }));
    const reads = { network: vi.mocked(superApi.kitchenNetwork).mock.calls.length, stores: vi.mocked(superApi.listStores).mock.calls.length };
    await user.click(wizard.getByRole('button', { name: 'Зв’язати' }));
    expect(await wizard.findByRole('alert')).toHaveTextContent('У цього кафе вже є кухня');
    expect(wizard.getByText('3. Готовність')).toHaveAttribute('aria-current', 'step');
    // The server may have connected one end before it refused: both lists are read again.
    await waitFor(() => expect(vi.mocked(superApi.kitchenNetwork).mock.calls.length).toBe(reads.network + 1));
    expect(vi.mocked(superApi.listStores).mock.calls.length).toBe(reads.stores + 1);
  });

  it('waits for the catalog rather than call every module missing from it', async () => {
    const user = userEvent.setup();
    vi.mocked(superApi.modules).mockRejectedValueOnce(new Error('Сервер не відповів'));
    const wizard = await start(user);
    await user.selectOptions(wizard.getByRole('combobox', { name: 'Кухня' }), '1');
    await user.selectOptions(wizard.getByRole('combobox', { name: 'Точка' }), '5');
    await user.click(wizard.getByRole('button', { name: 'Далі' }));
    await user.click(wizard.getByRole('button', { name: 'Далі' }));

    expect(await wizard.findByRole('alert')).toHaveTextContent('Каталог модулів не прочитано: Сервер не відповів');
    const cafeEnd = within(wizard.getByTestId('wizard-end-5'));
    expect(cafeEnd.getByText('Буде підключено «Віддалена кухня»')).toBeInTheDocument();
    expect(cafeEnd.queryByText(/немає в каталозі/)).not.toBeInTheDocument();
    expect(wizard.getByRole('button', { name: 'Зв’язати' })).toBeDisabled();

    await user.click(wizard.getByRole('button', { name: 'Спробувати ще раз' }));
    expect(await cafeEnd.findByText('Буде підключено «Віддалена кухня» · версія 2.10.1')).toBeInTheDocument();
    expect(wizard.queryByRole('alert')).not.toBeInTheDocument();
    expect(wizard.getByRole('button', { name: 'Зв’язати' })).toBeEnabled();
  });

  it('opens from a kitchen with that kitchen already chosen', async () => {
    const user = userEvent.setup();
    open();
    await user.click(within(await screen.findByRole('region', { name: 'Кухня Пульчинелла Кухня' })).getByRole('button', { name: 'Додати точку' }));
    const wizard = within(screen.getByRole('dialog', { name: 'Зв’язати кухню й точку' }));
    expect(wizard.getByRole('combobox', { name: 'Кухня' })).toHaveValue('1');
    expect(wizard.getByRole('combobox', { name: 'Точка' })).toHaveValue('');
  });
});
