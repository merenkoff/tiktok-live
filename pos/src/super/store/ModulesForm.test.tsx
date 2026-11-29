// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Модулі» on a store's page (TechDocs/POS_SUPER_ADMIN_V2.md, СА1): one draft
// and one save, a bar that says what the save will write, a question before a
// change that cannot be shrugged off — and the «add a source» form that used
// to overwrite the entry it had just added.

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onlineModule, releaseUrl, storeRow } from '../testing/storeRow';
import { clearToasts, useToasts } from '../ui/toast';
import type { SuperStoreRow } from '../superApi';

const patchStore = vi.fn<(id: number, body: Record<string, unknown>) => Promise<SuperStoreRow>>();

vi.mock('../superApi', async () => {
  const real = await vi.importActual<typeof import('../superApi')>('../superApi');
  return { ...real, superApi: { patchStore: (id: number, body: Record<string, unknown>) => patchStore(id, body) } };
});

const { ModulesForm } = await import('./ModulesForm');

afterEach(() => {
  vi.clearAllMocks();
  clearToasts();
});

const store = storeRow({
  id: 5,
  name: 'Шабля',
  vertical: 'cafe',
  enabled_modules: ['returns', 'customers'],
  module_remotes: { 'vertical-cafe': onlineModule('vertical-cafe', '2.8.0', { title: 'Кафе' }), tables: onlineModule('tables', '2.7.0', { title: 'Столи' }) },
});

function renderForm(row: SuperStoreRow = store, onSaved = vi.fn()) {
  render(
    <MemoryRouter>
      <ModulesForm store={row} onSaved={onSaved} />
    </MemoryRouter>
  );
  return onSaved;
}

const bar = () => screen.queryByRole('region', { name: 'Незбережені зміни' });

describe('ModulesForm', () => {
  it('shows no save bar until something differs from what is saved, and takes it away on «Скасувати зміни»', async () => {
    const user = userEvent.setup();
    renderForm();
    expect(bar()).not.toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: /Склад/ }));
    expect(bar()).toHaveTextContent('Незбережені зміни: 1');
    expect(bar()).toHaveTextContent('Увімкнути: Склад');

    await user.click(within(bar()!).getByRole('button', { name: 'Скасувати зміни' }));
    expect(bar()).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Склад/ })).not.toBeChecked();
  });

  it('saves the whole draft in one request and says so in a toast', async () => {
    const user = userEvent.setup();
    const saved = storeRow({ ...store, enabled_modules: ['returns', 'customers', 'stock'] });
    patchStore.mockResolvedValue(saved);
    const onSaved = renderForm();

    await user.click(screen.getByRole('checkbox', { name: /Склад/ }));
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    expect(patchStore).toHaveBeenCalledWith(5, {
      vertical: 'cafe',
      enabled_modules: ['returns', 'customers', 'stock'],
      module_remotes: store.module_remotes,
      attribution: false,
    });
    expect(useToasts.getState().items.map((t) => t.text)).toEqual(['Збережено: Шабля.']);
  });

  it('asks before another type of business is written, and writes nothing on «Скасувати»', async () => {
    const user = userEvent.setup();
    renderForm();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Тип бізнесу' }), 'flowers');
    expect(bar()).toHaveTextContent('Тип бізнесу: Кафе → Квіти');
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));

    const sheet = await screen.findByRole('alertdialog', { name: 'Зберегти ці зміни?' });
    expect(sheet).toHaveTextContent('Підписи варіантів товарів буде перебудовано');
    await user.click(within(sheet).getByRole('button', { name: 'Скасувати' }));
    expect(patchStore).not.toHaveBeenCalled();
    expect(bar()).toBeInTheDocument();
  });

  it('asks before a module is disconnected, then saves without it', async () => {
    const user = userEvent.setup();
    const saved = storeRow({ ...store, module_remotes: { 'vertical-cafe': store.module_remotes['vertical-cafe'] } });
    patchStore.mockResolvedValue(saved);
    renderForm();

    await user.click(within(screen.getByTestId('source-tables')).getByRole('button', { name: 'Відключити' }));
    expect(bar()).toHaveTextContent('Відключити «Столи» (tables)');
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Зберегти' }));

    await waitFor(() => expect(patchStore).toHaveBeenCalledTimes(1));
    expect(Object.keys(patchStore.mock.calls[0][1].module_remotes as object)).toEqual(['vertical-cafe']);
  });

  it('keeps the server’s refusal beside the button and the draft on screen', async () => {
    const user = userEvent.setup();
    patchStore.mockRejectedValue(new Error('boom'));
    renderForm();

    await user.click(screen.getByRole('checkbox', { name: /Склад/ }));
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));

    expect(await within(bar()!).findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Склад/ })).toBeChecked();
  });

  it('warns when the store’s type has no module of its own connected', async () => {
    const user = userEvent.setup();
    renderForm();
    expect(screen.queryByText(/каса продаватиме на загальному екрані/)).not.toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Тип бізнесу' }), 'clothing');
    await user.click(within(screen.getByTestId('source-vertical-cafe')).getByRole('button', { name: 'Відключити' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Тип бізнесу' }), 'grocery');
    expect(screen.getByText(/каса продаватиме на загальному екрані/)).toBeInTheDocument();
  });

  it('adds two own sources one after another without the second overwriting the first', async () => {
    const user = userEvent.setup();
    renderForm(storeRow({ id: 5, module_remotes: {} }));
    const picker = () => screen.getByRole('combobox', { name: 'Модуль із власним джерелом' }) as HTMLSelectElement;
    const first = picker().value;

    await user.type(screen.getByLabelText('Нове власне джерело'), releaseUrl(first, '2.9.1'));
    await user.click(screen.getByRole('button', { name: 'Додати джерело' }));
    // The module just added is no longer offered; the form moved on to the next free one.
    const second = picker().value;
    expect(second).not.toBe(first);
    expect(within(picker()).queryByRole('option', { name: new RegExp(`\\(${first}\\)`) })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Нове власне джерело'), releaseUrl(second, '2.9.1'));
    await user.click(screen.getByRole('button', { name: 'Додати джерело' }));

    expect(screen.getByTestId(`source-${first}`)).toBeInTheDocument();
    expect(screen.getByTestId(`source-${second}`)).toBeInTheDocument();
    expect(screen.getByLabelText(`Джерело ${first}`)).toHaveValue(releaseUrl(first, '2.9.1'));
    expect(bar()).toHaveTextContent('Незбережені зміни: 2');
  });

  it('connects an online module through the dialog with a name over every field', async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByRole('button', { name: 'Підключити модуль' }));
    const dialog = screen.getByRole('dialog', { name: 'Підключити модуль' });
    await user.type(within(dialog).getByLabelText('Джерело'), releaseUrl('debts', '2.6.5'));
    await user.type(within(dialog).getByLabelText('Ідентифікатор'), 'tables');
    await user.type(within(dialog).getByLabelText('Назва в меню'), 'Борги');
    await user.type(within(dialog).getByLabelText('Адреса сторінки'), '/debts');
    await user.click(within(dialog).getByRole('button', { name: 'Додати' }));
    // A taken identifier is refused in words and the form stays.
    expect(within(dialog).getByRole('alert')).toHaveTextContent('«tables» вже зайнято');

    await user.clear(within(dialog).getByLabelText('Ідентифікатор'));
    await user.type(within(dialog).getByLabelText('Ідентифікатор'), 'debts');
    await user.click(within(dialog).getByRole('button', { name: 'Додати' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('source-debts')).toHaveTextContent('Борги');
    expect(screen.getByTestId('source-debts')).toHaveTextContent('версія 2.6.5');
    expect(bar()).toHaveTextContent('Підключити «Борги» (debts)');
  });

  it('edits a connected module’s name — which the old editor could not', async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(within(screen.getByTestId('source-tables')).getByRole('button', { name: 'Змінити' }));
    const dialog = screen.getByRole('dialog', { name: 'Змінити «Столи»' });
    expect(within(dialog).getByLabelText('Ідентифікатор')).toBeDisabled();
    await user.clear(within(dialog).getByLabelText('Назва в меню'));
    await user.type(within(dialog).getByLabelText('Назва в меню'), 'Зал');
    await user.click(within(dialog).getByRole('button', { name: 'Готово' }));

    expect(screen.getByTestId('source-tables')).toHaveTextContent('Зал');
    expect(bar()).toHaveTextContent('«Зал»: назва, адреса чи місце в меню');
  });
});
