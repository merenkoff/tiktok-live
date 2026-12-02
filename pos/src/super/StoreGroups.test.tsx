// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Мережі магазинів» (TechDocs/POS_STORE_GROUPS.md, СК1): the list, a new group
// with the password it keeps or is given, and a group's own page — its stores,
// taking one out with a reason, a new password for all of them, a new store
// opened straight into it.

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StoreGroupPage } from './StoreGroupPage';
import { StoreGroupsPage } from './StoreGroupsPage';
import { useKitchenNetwork } from './shell/useKitchenNetwork';
import { useSuperStores } from './shell/useSuperStores';
import { superApi, type SuperStoreCard } from './superApi';
import { groupMember, storeGroup } from './testing/storeGroups';
import { storeRow } from './testing/storeRow';
import { ToastHost } from './ui/ToastHost';
import { clearToasts } from './ui/toast';

const PARK = storeRow({ id: 1, name: 'Пульчинелла Парк', slug: 'pulcinella-park' });
const KITCHEN = storeRow({ id: 2, name: 'Пульчинелла Кухня', slug: 'pulcinella-kitchen' });
const MALL = storeRow({ id: 3, name: 'Пульчинелла Молл', slug: 'pulcinella-mall' });
const GROUPED = storeRow({ id: 4, name: 'Sun City', slug: 'suncity', store_group: { id: 8, name: 'Sun' } });

const owner = (id: number, login: string): SuperStoreCard['staff'][number] => ({
  id,
  name: 'Олена',
  role: 'owner',
  login,
  is_active: true,
  last_login_at: null,
});
const card = (staff: SuperStoreCard['staff']) => ({ staff }) as unknown as SuperStoreCard;

beforeEach(() => {
  vi.spyOn(superApi, 'listStores').mockResolvedValue([PARK, KITCHEN, MALL, GROUPED]);
  vi.spyOn(superApi, 'audit').mockResolvedValue({ items: [], total: 0, failed_logins: { count: 0, addresses: 0 } });
  vi.spyOn(superApi, 'storeCard').mockImplementation(async (id) =>
    id === 3 ? card([owner(31, 'mall@p.test'), owner(32, 'second@p.test')]) : card([owner(id * 10, `owner${id}@p.test`)])
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  useSuperStores.getState().reset();
  useKitchenNetwork.getState().reset();
  clearToasts();
});

function Where() {
  const { pathname } = useLocation();
  return <output data-testid="where">{pathname}</output>;
}

function open(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/super/store-groups" element={<StoreGroupsPage />} />
        <Route path="/super/store-groups/:id" element={<StoreGroupPage />} />
        <Route path="*" element={<p>elsewhere</p>} />
      </Routes>
      <Where />
      <ToastHost />
    </MemoryRouter>
  );
}

describe('«Мережі магазинів»', () => {
  it('lists the groups with their stores and the owner’s login', async () => {
    vi.spyOn(superApi, 'storeGroups').mockResolvedValue([storeGroup({ plan: 'pilot' })]);
    open('/super/store-groups');
    const row = within(await screen.findByTestId('store-group-5'));
    expect(row.getByRole('link', { name: 'Пульчинелла' })).toHaveAttribute('href', '/super/store-groups/5');
    expect(row.getByRole('link', { name: 'Пульчинелла Кухня' })).toHaveAttribute('href', '/super/stores/2');
    expect(row.getByText('olena@pulcinella.test')).toBeInTheDocument();
    expect(row.getByText('Пілот')).toBeInTheDocument();
  });

  it('says so on a server that has no groups yet', async () => {
    vi.spyOn(superApi, 'storeGroups').mockRejectedValue({ response: { status: 404 } });
    open('/super/store-groups');
    expect(await screen.findByText(/Сервер ще не вміє мережі магазинів/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Нова мережа/ })).not.toBeInTheDocument();
  });

  it('makes a group that keeps one owner’s password, saying first what happens to the other’s', async () => {
    const user = userEvent.setup();
    vi.spyOn(superApi, 'storeGroups').mockResolvedValue([]);
    const create = vi.spyOn(superApi, 'createStoreGroup').mockResolvedValue({ ...storeGroup(), sessions_ended: 0 });
    vi.spyOn(superApi, 'storeGroup').mockResolvedValue(storeGroup());
    open('/super/store-groups');
    await user.click(await screen.findByRole('button', { name: /Нова мережа/ }));
    const dialog = within(screen.getByTestId('new-store-group-dialog'));
    // A store already in a group is not offered.
    expect(dialog.queryByLabelText('Sun City')).not.toBeInTheDocument();
    await user.type(dialog.getByLabelText('Назва мережі'), 'Пульчинелла');
    await user.click(dialog.getByLabelText('Пульчинелла Парк'));
    await user.click(dialog.getByLabelText('Пульчинелла Кухня'));
    expect(dialog.getByTestId('password-consequence')).toHaveTextContent(
      'Логін і пароль лишаються ті, якими власник уже входить у «Пульчинелла Парк». Старі логін і пароль «Пульчинелла Кухня» перестануть діяти'
    );
    const submit = dialog.getByRole('button', { name: 'Створити мережу' });
    expect(submit).toBeDisabled();
    await user.type(dialog.getByLabelText('Причина'), 'власник попросив');
    await user.click(submit);
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith({
        name: 'Пульчинелла',
        members: [{ store_id: 1 }, { store_id: 2 }],
        source_store_id: 1,
        reason: 'власник попросив',
      })
    );
    expect(await screen.findByTestId('where')).toHaveTextContent('/super/store-groups/5');
  });

  it('asks which owner to tie when a store has two, and shows a new password once', async () => {
    const user = userEvent.setup();
    vi.spyOn(superApi, 'storeGroups').mockResolvedValue([]);
    const create = vi.spyOn(superApi, 'createStoreGroup').mockResolvedValue({ ...storeGroup(), sessions_ended: 3 });
    vi.spyOn(superApi, 'storeGroup').mockResolvedValue(storeGroup());
    open('/super/store-groups');
    await user.click(await screen.findByRole('button', { name: /Нова мережа/ }));
    const dialog = within(screen.getByTestId('new-store-group-dialog'));
    await user.type(dialog.getByLabelText('Назва мережі'), 'Молл');
    await user.click(dialog.getByLabelText('Пульчинелла Молл'));
    const pick = await dialog.findByLabelText('Власник у «Пульчинелла Молл»');
    await user.click(dialog.getByLabelText('Новий логін і пароль'));
    await user.type(dialog.getByLabelText('Логін мережі'), 'group@p.test');
    await user.type(dialog.getByLabelText('Пароль мережі'), 'a-new-password-1');
    await user.type(dialog.getByLabelText('Причина'), 'нова мережа');
    expect(dialog.getByRole('button', { name: 'Створити мережу' })).toBeDisabled();
    await user.selectOptions(pick, '32');
    await user.click(dialog.getByRole('button', { name: 'Створити мережу' }));
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith({
        name: 'Молл',
        members: [{ store_id: 3, staff_id: 32 }],
        login: 'group@p.test',
        new_password: 'a-new-password-1',
        reason: 'нова мережа',
      })
    );
    const shown = within(await screen.findByRole('status', { name: 'Вхід у мережу' }));
    expect(shown.getByTestId('new-group-password')).toHaveTextContent('a-new-password-1');
    expect(shown.getByText('group@p.test')).toBeInTheDocument();
  });
});

describe('«Нова мережа» checks before the click what the server would refuse', () => {
  it('waits until every chosen store’s owners are read', async () => {
    const user = userEvent.setup();
    vi.spyOn(superApi, 'storeGroups').mockResolvedValue([]);
    let release: (c: SuperStoreCard) => void = () => undefined;
    vi.mocked(superApi.storeCard).mockImplementation(
      (id) =>
        id === 3
          ? new Promise<SuperStoreCard>((resolve) => {
              release = resolve;
            })
          : Promise.resolve(card([owner(id * 10, `owner${id}@p.test`)]))
    );
    open('/super/store-groups');
    await user.click(await screen.findByRole('button', { name: /Нова мережа/ }));
    const dialog = within(screen.getByTestId('new-store-group-dialog'));
    await user.type(dialog.getByLabelText('Назва мережі'), 'Молл');
    await user.click(dialog.getByLabelText('Пульчинелла Молл'));
    await user.type(dialog.getByLabelText('Причина'), 'нова мережа');
    // Still reading: the store may well have two owners.
    expect(dialog.getByText('Читаю власників обраних магазинів…')).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Створити мережу' })).toBeDisabled();
    release(card([owner(31, 'mall@p.test'), owner(32, 'second@p.test')]));
    // It has: the choice appears, and the button waits for it.
    expect(await dialog.findByLabelText('Власник у «Пульчинелла Молл»')).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Створити мережу' })).toBeDisabled();
    await user.selectOptions(dialog.getByLabelText('Власник у «Пульчинелла Молл»'), '31');
    expect(dialog.getByRole('button', { name: 'Створити мережу' })).toBeEnabled();
  });

  it('says an owner who signs in without a login cannot lend the group a password', async () => {
    const user = userEvent.setup();
    vi.spyOn(superApi, 'storeGroups').mockResolvedValue([]);
    vi.mocked(superApi.storeCard).mockImplementation(async (id) =>
      id === 1 ? card([{ ...owner(10, ''), login: null }]) : card([owner(id * 10, `owner${id}@p.test`)])
    );
    open('/super/store-groups');
    await user.click(await screen.findByRole('button', { name: /Нова мережа/ }));
    const dialog = within(screen.getByTestId('new-store-group-dialog'));
    await user.type(dialog.getByLabelText('Назва мережі'), 'Пульчинелла');
    await user.click(dialog.getByLabelText('Пульчинелла Парк'));
    await user.type(dialog.getByLabelText('Причина'), 'власник попросив');
    expect(await dialog.findByTestId('source-problem')).toHaveTextContent('Власник магазину «Пульчинелла Парк» входить без логіна');
    expect(dialog.getByRole('button', { name: 'Створити мережу' })).toBeDisabled();
    // A new login and password is the way out.
    await user.click(dialog.getByLabelText('Новий логін і пароль'));
    expect(dialog.queryByTestId('source-problem')).not.toBeInTheDocument();
  });
});

describe('a group’s page', () => {
  it('takes a store out with a reason, says the owner keeps the password — and that a sold store needs a new one', async () => {
    const user = userEvent.setup();
    vi.spyOn(superApi, 'storeGroup').mockResolvedValue(storeGroup());
    const remove = vi
      .spyOn(superApi, 'removeStoreFromGroup')
      .mockResolvedValue(storeGroup({ stores: [storeGroup().stores[0]] }));
    open('/super/store-groups/5');
    const row = within(await screen.findByTestId('group-store-2'));
    await user.click(row.getByRole('button', { name: 'Прибрати' }));
    const dialog = within(screen.getByTestId('reason-dialog'));
    expect(dialog.getByText(/тим самим логіном і паролем, що зараз/)).toBeInTheDocument();
    // The group's password goes on opening it: a store that was sold must be told so before the tap.
    expect(dialog.getByText(/пароль мережі цей магазин відкриває й після виходу/)).toBeInTheDocument();
    expect(dialog.getByText(/продали чи передали іншому власникові — одразу після цього дайте йому новий пароль власника/)).toBeInTheDocument();
    await user.type(dialog.getByLabelText('Причина'), 'продали кухню');
    await user.click(dialog.getByRole('button', { name: 'Прибрати' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith(5, 2, 'продали кухню'));
    await waitFor(() => expect(screen.queryByTestId('group-store-2')).not.toBeInTheDocument());
    // …and after it, until the operator says they read it: the way to the store's new password.
    const note = within(screen.getByTestId('removed-store-note'));
    expect(note.getByText(/«Пульчинелла Кухня» прибрано з мережі/)).toBeInTheDocument();
    expect(note.getByRole('link', { name: /Новий пароль/ })).toHaveAttribute('href', '/super/stores/2');
    await user.click(note.getByRole('button', { name: 'Зрозуміло' }));
    expect(screen.queryByTestId('removed-store-note')).not.toBeInTheDocument();
  });

  it('connects the group’s day in every store at once, with a reason, and says what it did (СК3)', async () => {
    const user = userEvent.setup();
    const withModules = (kitchen: string[]) =>
      storeGroup({
        stores: [
          groupMember({ modules: ['store-group', 'vertical-cafe'] }),
          groupMember({ id: 2, name: 'Пульчинелла Кухня', slug: 'pulcinella-kitchen', modules: kitchen }),
        ],
      });
    vi.spyOn(superApi, 'storeGroup').mockResolvedValue(withModules(['vertical-cafe']));
    const connect = vi.spyOn(superApi, 'connectStoreGroupModule').mockResolvedValue({
      module_id: 'store-group',
      connected: [{ store_id: 2, name: 'Пульчинелла Кухня' }],
      already: [{ store_id: 1, name: 'Пульчинелла Парк' }],
      failed: [],
      group: withModules(['store-group', 'vertical-cafe']),
    });
    open('/super/store-groups/5');
    const section = within(await screen.findByTestId('group-day'));
    expect(section.getByText(/Підключено в 1 з 2; немає в «Пульчинелла Кухня»/)).toBeInTheDocument();
    await user.click(section.getByRole('button', { name: 'Підключити на всіх' }));
    const dialog = within(screen.getByTestId('reason-dialog'));
    await user.type(dialog.getByLabelText('Причина'), 'власник попросив зведений день');
    await user.click(dialog.getByRole('button', { name: 'Підключити' }));
    await waitFor(() =>
      expect(connect).toHaveBeenCalledWith(5, { module_id: 'store-group', reason: 'власник попросив зведений день' })
    );
    expect(await screen.findByText('Підключено: «Пульчинелла Кухня».')).toBeInTheDocument();
    expect(within(screen.getByTestId('group-day')).getByText('Підключено в усіх магазинах (2).')).toBeInTheDocument();
    expect(within(screen.getByTestId('group-day')).queryByRole('button', { name: 'Підключити на всіх' })).toBeNull();
  });

  it('draws no group’s day for a server that does not say which modules a store has', async () => {
    vi.spyOn(superApi, 'storeGroup').mockResolvedValue(storeGroup());
    open('/super/store-groups/5');
    await screen.findByTestId('group-store-2');
    expect(screen.queryByTestId('group-day')).not.toBeInTheDocument();
  });

  it('gives the group a new password through the group’s own request', async () => {
    const user = userEvent.setup();
    vi.spyOn(superApi, 'storeGroup').mockResolvedValue(storeGroup());
    const reset = vi.spyOn(superApi, 'resetStoreGroupPassword').mockResolvedValue({ login: 'olena@pulcinella.test', sessions_ended: 4, stores: 2 });
    const storeReset = vi.spyOn(superApi, 'resetOwnerPassword');
    open('/super/store-groups/5');
    await user.click(await screen.findByRole('button', { name: 'Новий пароль мережі' }));
    const dialog = within(screen.getByTestId('owner-password-dialog'));
    expect(dialog.getByText(/Це пароль усієї мережі: він зміниться в усіх її магазинах \(2\)/)).toBeInTheDocument();
    await user.type(dialog.getByLabelText('Новий пароль'), 'group-pass-0001');
    await user.type(dialog.getByLabelText('Причина'), 'забула пароль');
    await user.click(dialog.getByRole('button', { name: 'Змінити пароль' }));
    await waitFor(() => expect(reset).toHaveBeenCalledWith(5, { new_password: 'group-pass-0001', reason: 'забула пароль' }));
    expect(storeReset).not.toHaveBeenCalled();
    expect(await screen.findByText(/сеансів: 4/)).toBeInTheDocument();
  });

  it('saves the name and the tariff mark, with a reason for the journal', async () => {
    const user = userEvent.setup();
    vi.spyOn(superApi, 'storeGroup').mockResolvedValue(storeGroup());
    const patch = vi.spyOn(superApi, 'patchStoreGroup').mockResolvedValue(storeGroup({ name: 'Пульчинелла Груп', plan: 'pilot' }));
    open('/super/store-groups/5');
    const form = within(await screen.findByRole('form', { name: 'Мережа' }));
    await user.clear(form.getByLabelText('Назва'));
    await user.type(form.getByLabelText('Назва'), 'Пульчинелла Груп');
    await user.selectOptions(form.getByLabelText('Тариф'), 'pilot');
    // The journal keeps why: no reason, no save.
    expect(form.getByRole('button', { name: 'Зберегти' })).toBeDisabled();
    await user.type(form.getByLabelText('Причина'), 'пілот погоджено');
    await user.click(form.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(5, { name: 'Пульчинелла Груп', plan: 'pilot', note: null, reason: 'пілот погоджено' })
    );
  });

  it('keeps what is typed in the group’s form when another act changes the group', async () => {
    const user = userEvent.setup();
    vi.spyOn(superApi, 'storeGroup').mockResolvedValue(storeGroup());
    vi.spyOn(superApi, 'addStoreToGroup').mockResolvedValue(
      storeGroup({ stores: [...storeGroup().stores, groupMember({ id: 3, name: 'Третя точка' })] })
    );
    open('/super/store-groups/5');
    const form = within(await screen.findByRole('form', { name: 'Мережа' }));
    await user.type(form.getByLabelText('Примітка'), 'пілот до березня');
    await user.type(form.getByLabelText('Причина'), 'домовились');

    await user.click(screen.getByRole('button', { name: /Додати магазин/ }));
    const dialog = within(screen.getByTestId('add-store-dialog'));
    await user.selectOptions(dialog.getByLabelText('Магазин'), '1');
    await user.type(dialog.getByLabelText('Причина'), 'третій заклад');
    await user.click(dialog.getByRole('button', { name: 'Додати' }));
    expect(await screen.findByTestId('group-store-3')).toBeInTheDocument();

    // The group object changed; its name, mark and note did not — so the typing stays.
    expect(form.getByLabelText('Примітка')).toHaveValue('пілот до березня');
    expect(form.getByLabelText('Причина')).toHaveValue('домовились');
  });

  it('opens a new store straight into the group, with no login or password to type', async () => {
    const user = userEvent.setup();
    vi.spyOn(superApi, 'storeGroup').mockResolvedValue(storeGroup());
    const created = vi.spyOn(superApi, 'createStore').mockResolvedValue(storeRow({ id: 9, name: 'Третя', slug: 'tretya' }));
    open('/super/store-groups/5');
    await user.click(await screen.findByRole('button', { name: /Новий магазин у мережі/ }));
    const dialog = within(screen.getByTestId('new-store-dialog'));
    expect(dialog.queryByLabelText('Пароль власника')).not.toBeInTheDocument();
    expect(dialog.getByTestId('group-owner')).toHaveTextContent('olena@pulcinella.test');
    await user.type(dialog.getByLabelText('Назва'), 'Третя');
    await user.click(dialog.getByRole('button', { name: 'Створити магазин' }));
    await waitFor(() =>
      expect(created).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Третя', store_group_id: 5, template_store_id: 1 })
      )
    );
    expect(created.mock.calls[0][0]).not.toHaveProperty('owner_password');
  });

  it('says a group is not there', async () => {
    vi.spyOn(superApi, 'storeGroup').mockRejectedValue({ response: { status: 404 } });
    open('/super/store-groups/77');
    expect(await screen.findByText('Мережу не знайдено')).toBeInTheDocument();
  });
});
