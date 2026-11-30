// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Модулі» on a store's page (TechDocs/POS_SUPER_ADMIN_V2.md, СА1): one draft
// and one save, a bar that says what the save will write, a question before a
// change that cannot be shrugged off — and the «add a source» form that used
// to overwrite the entry it had just added.
//
// And СА3-А: an online module is connected with a TICK in the catalog — the
// request carries the module's id, never an address the operator typed.

import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onlineModule, releaseUrl, storeRow } from '../testing/storeRow';
import { clearToasts, useToasts } from '../ui/toast';
import { catalogModule } from '../testing/catalog';
import type { SuperModuleCatalog, SuperStoreRow } from '../superApi';

const patchStore = vi.fn<(id: number, body: Record<string, unknown>) => Promise<SuperStoreRow>>();
const modules = vi.fn<() => Promise<SuperModuleCatalog>>();
const pinModule = vi.fn<(storeId: number, moduleId: string, reason: string) => Promise<SuperStoreRow>>();
const unpinModule = vi.fn<(storeId: number, moduleId: string) => Promise<SuperStoreRow>>();

vi.mock('../superApi', async () => {
  const real = await vi.importActual<typeof import('../superApi')>('../superApi');
  return {
    ...real,
    superApi: {
      patchStore: (id: number, body: Record<string, unknown>) => patchStore(id, body),
      modules: () => modules(),
      pinModule: (storeId: number, moduleId: string, reason: string) => pinModule(storeId, moduleId, reason),
      unpinModule: (storeId: number, moduleId: string) => unpinModule(storeId, moduleId),
    },
  };
});

const { ModulesForm } = await import('./ModulesForm');
const { useModuleCatalog } = await import('../shell/useModuleCatalog');

// A server older than the catalog by default: the section is then the form it
// always was. The catalog's own tests give it one.
beforeEach(() => {
  modules.mockRejectedValue({ response: { status: 404 } });
});

afterEach(() => {
  vi.clearAllMocks();
  clearToasts();
  useModuleCatalog.getState().reset();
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

    await user.click(within(await screen.findByTestId('source-tables')).getByRole('button', { name: 'Відключити' }));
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
    // Another type of business takes the old type's sell screen with it — the
    // server would refuse the type while that module is still connected.
    await user.selectOptions(screen.getByRole('combobox', { name: 'Тип бізнесу' }), 'grocery');
    expect(screen.queryByTestId('source-vertical-cafe')).not.toBeInTheDocument();
    expect(bar()).toHaveTextContent('Відключити «Кафе» (vertical-cafe)');
    expect(screen.getByText(/каса продаватиме на загальному екрані/)).toBeInTheDocument();
    // Clothing's sell screen ships with the app: nothing to connect, nothing to warn about.
    await user.selectOptions(screen.getByRole('combobox', { name: 'Тип бізнесу' }), 'clothing');
    expect(screen.queryByText(/каса продаватиме на загальному екрані/)).not.toBeInTheDocument();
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

    await user.click(await screen.findByRole('button', { name: 'Підключити модуль' }));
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

    await user.click(within(await screen.findByTestId('source-tables')).getByRole('button', { name: 'Змінити' }));
    const dialog = screen.getByRole('dialog', { name: 'Змінити «Столи»' });
    expect(within(dialog).getByLabelText('Ідентифікатор')).toBeDisabled();
    await user.clear(within(dialog).getByLabelText('Назва в меню'));
    await user.type(within(dialog).getByLabelText('Назва в меню'), 'Зал');
    await user.click(within(dialog).getByRole('button', { name: 'Готово' }));

    expect(screen.getByTestId('source-tables')).toHaveTextContent('Зал');
    expect(bar()).toHaveTextContent('«Зал»: назва, адреса чи місце в меню');
  });
});

describe('ModulesForm with the module catalog (СА3-А)', () => {
  const CATALOG: SuperModuleCatalog = {
    modules: [
      catalogModule('vertical-cafe', '2.9.0', { title: 'Кафе', kind: 'vertical', verticals: ['cafe'] }),
      catalogModule('vertical-flowers', '2.9.0', { title: 'Квіти', kind: 'vertical', verticals: ['flowers'] }),
      catalogModule('tables', '2.9.3', { title: 'Столи', verticals: ['cafe'], description: 'Зали, столи й рахунки.', versions: ['2.9.3', '2.8.0', '2.7.0'] }),
      catalogModule('pass', '2.9.1', { title: 'Роздача', verticals: ['cafe'], requires: ['tables'] }),
      catalogModule('debts', '2.6.5', { title: 'Борги' }),
      catalogModule('stocktake', null, { title: 'Інвентаризація' }),
      catalogModule('fiscal-checkbox', '2.9.0', { title: 'Фіскалізація (Checkbox)', kind: 'fiscal' }),
      catalogModule('fiscal-cashalot', '2.9.0', { title: 'Фіскалізація (Cashalot)', kind: 'fiscal' }),
    ],
    unlisted: [],
  };
  const cafe = storeRow({
    id: 7,
    name: 'Пульчинелла',
    vertical: 'cafe',
    fiscal: { enabled: true, provider: 'cashalot' },
    module_remotes: { 'vertical-cafe': onlineModule('vertical-cafe', '2.9.0', { title: 'Кафе' }) },
  });
  const card = (id: string) => screen.findByTestId(`catalog-${id}`);
  const tick = (title: string) => screen.getByRole('checkbox', { name: `Модуль ${title}` });

  beforeEach(() => {
    modules.mockResolvedValue(CATALOG);
  });

  it('a café buys «Столи»: one tick, one save — the request carries the id, not an address', async () => {
    const user = userEvent.setup();
    const saved = storeRow({ ...cafe, module_remotes: { ...cafe.module_remotes, tables: onlineModule('tables', '2.9.3', { title: 'Столи' }) } });
    patchStore.mockResolvedValue(saved);
    // As a store's page holds it: the saved row comes back as the form's store.
    const onSaved = vi.fn();
    function Page() {
      const [row, setRow] = useState(cafe);
      return (
        <ModulesForm
          store={row}
          onSaved={(next) => {
            onSaved(next);
            setRow(next);
          }}
        />
      );
    }
    render(
      <MemoryRouter>
        <Page />
      </MemoryRouter>
    );

    expect(await card('tables')).toHaveTextContent('Зали, столи й рахунки.');
    expect(await card('tables')).toHaveTextContent('версія 2.9.3');
    expect(tick('Столи')).not.toBeChecked();
    // Nothing to type an address into, and no button that asks for one by default.
    expect(screen.queryByRole('button', { name: 'Підключити модуль' })).not.toBeInTheDocument();

    await user.click(tick('Столи'));
    expect(await card('tables')).toHaveTextContent('підключиться · 2.9.3');
    expect(bar()).toHaveTextContent('Підключити «Столи» · версія 2.9.3');
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));

    await waitFor(() => expect(patchStore).toHaveBeenCalledTimes(1));
    const body = patchStore.mock.calls[0][1];
    expect(body.connect).toEqual(['tables']);
    // What the store already runs goes as it was; the ticked module is not in the map.
    expect(Object.keys(body.module_remotes as object)).toEqual(['vertical-cafe']);
    await waitFor(() => expect(bar()).not.toBeInTheDocument());
    expect(onSaved).toHaveBeenCalledWith(saved);
    // Connected now: the tick stays, with the version the store runs.
    expect(tick('Столи')).toBeChecked();
    expect(await card('tables')).toHaveTextContent('версія 2.9.3');
  });

  it('sends no `connect` with a save that ticks nothing', async () => {
    const user = userEvent.setup();
    patchStore.mockResolvedValue(storeRow({ ...cafe, enabled_modules: [...cafe.enabled_modules, 'stock'] }));
    renderForm(cafe);
    await card('tables');
    await user.click(screen.getByRole('checkbox', { name: /Склад/ }));
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(patchStore).toHaveBeenCalledTimes(1));
    expect(Object.keys(patchStore.mock.calls[0][1])).toEqual(['vertical', 'enabled_modules', 'module_remotes', 'attribution']);
  });

  it('ticks what a module works on with it, and keeps that tick while it is needed', async () => {
    const user = userEvent.setup();
    renderForm(cafe);
    await card('pass');

    await user.click(tick('Роздача'));
    expect(tick('Столи')).toBeChecked();
    expect(tick('Столи')).toBeDisabled();
    expect(await card('tables')).toHaveTextContent('потрібен модулю «Роздача»');
    expect(bar()).toHaveTextContent('Підключити «Столи» · версія 2.9.3 · Підключити «Роздача» · версія 2.9.1');

    await user.click(tick('Роздача'));
    expect(tick('Столи')).toBeEnabled();
    await user.click(tick('Столи'));
    expect(bar()).not.toBeInTheDocument();
  });

  it('greys what this store cannot have and says why; other types’ modules are not listed', async () => {
    renderForm(cafe);
    await card('tables');

    expect(screen.queryByTestId('catalog-vertical-flowers')).not.toBeInTheDocument();
    expect(tick('Інвентаризація')).toBeDisabled();
    expect(await card('stocktake')).toHaveTextContent('Недоступний: немає релізу');
    expect(tick('Фіскалізація (Checkbox)')).toBeDisabled();
    expect(await card('fiscal-checkbox')).toHaveTextContent('Недоступний: у магазині ПРРО Cashalot');
    expect(tick('Фіскалізація (Cashalot)')).toBeEnabled();
    // The groups read as the operator thinks of them.
    expect(within(screen.getByRole('group', { name: 'Для типу «Кафе»' })).getAllByRole('checkbox')).toHaveLength(3);
    expect(within(screen.getByRole('group', { name: 'Додаткові' })).getAllByRole('checkbox')).toHaveLength(2);
    expect(within(screen.getByRole('group', { name: 'ПРРО' })).getAllByRole('checkbox')).toHaveLength(2);
  });

  it('shows a store that lags, and moves it to the current release by one tap', async () => {
    const user = userEvent.setup();
    const old = storeRow({ ...cafe, module_remotes: { ...cafe.module_remotes, tables: onlineModule('tables', '2.8.0', { title: 'Столи' }) } });
    renderForm(old);

    expect(await card('tables')).toHaveTextContent('версія 2.8.0 · відстає');
    const versions = screen.getByRole('combobox', { name: 'Версія модуля Столи' });
    expect(within(versions).getAllByRole('option').map((o) => o.textContent)).toEqual(['2.9.3 — поточна', '2.8.0', '2.7.0']);

    await user.click(within(await card('tables')).getByRole('button', { name: 'Оновити до 2.9.3' }));
    expect(bar()).toHaveTextContent('«Столи»: версія 2.8.0 → 2.9.3');
    expect(await card('tables')).not.toHaveTextContent('відстає');

    // …or back to any registered release, from the list.
    await user.selectOptions(versions, within(versions).getByRole('option', { name: '2.7.0' }));
    expect(bar()).toHaveTextContent('«Столи»: версія 2.8.0 → 2.7.0');
  });

  it('unticking a connected module disconnects it — after the same question as before', async () => {
    const user = userEvent.setup();
    const withTables = storeRow({ ...cafe, module_remotes: { ...cafe.module_remotes, tables: onlineModule('tables', '2.9.3', { title: 'Столи' }) } });
    patchStore.mockResolvedValue(cafe);
    renderForm(withTables);
    await card('tables');

    await user.click(tick('Столи'));
    expect(bar()).toHaveTextContent('Відключити «Столи» (tables)');
    await user.click(screen.getByRole('button', { name: 'Зберегти' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(patchStore).toHaveBeenCalledTimes(1));
    expect(Object.keys(patchStore.mock.calls[0][1].module_remotes as object)).toEqual(['vertical-cafe']);
    expect(patchStore.mock.calls[0][1]).not.toHaveProperty('connect');
  });

  it('another type of business brings its own sell screen and lets the old one go', async () => {
    const user = userEvent.setup();
    renderForm(storeRow({ ...cafe, fiscal: { enabled: false, provider: null } }));
    await card('vertical-cafe');

    await user.selectOptions(screen.getByRole('combobox', { name: 'Тип бізнесу' }), 'flowers');
    expect(bar()).toHaveTextContent('Тип бізнесу: Кафе → Квіти');
    expect(bar()).toHaveTextContent('Підключити «Квіти» · версія 2.9.0');
    expect(bar()).toHaveTextContent('Відключити «Кафе» (vertical-cafe)');
    expect(screen.queryByText(/каса продаватиме на загальному екрані/)).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Для типу «Квіти»' })).toBeInTheDocument();
    // The café's own modules are not offered to a florist.
    expect(screen.queryByTestId('catalog-tables')).not.toBeInTheDocument();
  });

  it('keeps a hand-typed module the catalog does not know, and still takes one by address', async () => {
    const user = userEvent.setup();
    renderForm(storeRow({ ...cafe, module_remotes: { ...cafe.module_remotes, booking: onlineModule('booking', '0.3.0', { title: 'Бронь' }) } }));
    await card('tables');

    expect(screen.getByText('Поза каталогом')).toBeInTheDocument();
    expect(screen.getByTestId('source-booking')).toHaveTextContent('версія 0.3.0');
    await user.click(screen.getByRole('button', { name: 'Інше джерело' }));
    expect(screen.getByRole('dialog', { name: 'Підключити модуль' })).toBeInTheDocument();
  });

  it('opens a connected module’s address and its check on demand', async () => {
    const user = userEvent.setup();
    renderForm(cafe);
    const cafeCard = await card('vertical-cafe');
    expect(screen.queryByLabelText('Джерело vertical-cafe')).not.toBeInTheDocument();
    await user.click(within(cafeCard).getByRole('button', { name: 'Джерело' }));
    expect(screen.getByLabelText('Джерело vertical-cafe')).toHaveValue(releaseUrl('vertical-cafe', '2.9.0'));
    expect(within(cafeCard).getByRole('button', { name: 'Перевірити' })).toBeInTheDocument();
  });

  describe('a pinned version (СА3-Б)', () => {
    const lagging = storeRow({
      ...cafe,
      module_remotes: { ...cafe.module_remotes, tables: onlineModule('tables', '2.8.0', { title: 'Столи' }) },
      module_pins: {},
    });
    const pin = { tables: { reason: 'каса на 2.6', pinned_at: '2026-11-30T09:00:00.000Z' } };

    function Page({ start, onSaved }: { start: SuperStoreRow; onSaved: (row: SuperStoreRow) => void }) {
      const [row, setRow] = useState(start);
      return (
        <MemoryRouter>
          <ModulesForm
            store={row}
            onSaved={(next) => {
              onSaved(next);
              setRow(next);
            }}
          />
        </MemoryRouter>
      );
    }

    it('pins a connected module at once, with a reason — no line in the save bar, no update offered while pinned', async () => {
      const user = userEvent.setup();
      const onSaved = vi.fn();
      pinModule.mockResolvedValue({ ...lagging, module_pins: pin });
      render(<Page start={lagging} onSaved={onSaved} />);

      const tables = within(await card('tables'));
      expect(tables.getByRole('button', { name: 'Оновити до 2.9.3' })).toBeInTheDocument();
      // A module the store does not run has nothing to pin.
      expect(within(await card('debts')).queryByRole('button', { name: 'Закріпити версію' })).not.toBeInTheDocument();

      await user.click(tables.getByRole('button', { name: 'Закріпити версію' }));
      const dialog = within(await screen.findByRole('dialog', { name: 'Закріпити «Столи» на 2.8.0' }));
      await user.type(dialog.getByLabelText('Причина закріплення'), ' каса на 2.6 ');
      await user.click(dialog.getByRole('button', { name: 'Закріпити' }));

      await waitFor(() => expect(pinModule).toHaveBeenCalledWith(7, 'tables', 'каса на 2.6'));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(onSaved).toHaveBeenCalledTimes(1);
      expect(patchStore).not.toHaveBeenCalled();
      expect(bar()).not.toBeInTheDocument();
      expect(await screen.findByTestId('pin-tables')).toHaveTextContent('Закріплено на 2.8.0 · каса на 2.6');
      expect(await card('tables')).toHaveTextContent('версія 2.8.0 · закріплено');
      expect(within(await card('tables')).queryByRole('button', { name: 'Оновити до 2.9.3' })).not.toBeInTheDocument();
      expect(screen.queryByRole('combobox', { name: 'Версія модуля Столи' })).not.toBeInTheDocument();
      expect(useToasts.getState().items.map((t) => t.text)).toContain('Версію закріплено: розкочування «на всіх» оминатиме цей магазин.');
    });

    it('takes the pin off by one tap, and the update is offered again', async () => {
      const user = userEvent.setup();
      unpinModule.mockResolvedValue(lagging);
      render(<Page start={{ ...lagging, module_pins: pin }} onSaved={vi.fn()} />);

      await user.click(within(await card('tables')).getByRole('button', { name: 'Зняти закріплення' }));
      await waitFor(() => expect(unpinModule).toHaveBeenCalledWith(7, 'tables'));
      expect(await within(await card('tables')).findByRole('button', { name: 'Оновити до 2.9.3' })).toBeInTheDocument();
      expect(screen.queryByTestId('pin-tables')).not.toBeInTheDocument();
    });

    it('shows a pinned module’s source read-only — its address does not change here either', async () => {
      const user = userEvent.setup();
      render(<Page start={{ ...lagging, module_pins: pin }} onSaved={vi.fn()} />);
      const tables = within(await card('tables'));
      await user.click(tables.getByRole('button', { name: 'Джерело' }));
      const source = within(await screen.findByTestId('source-tables'));
      expect(source.getByLabelText('Джерело tables')).toHaveAttribute('readonly');
      expect(source.queryByRole('button', { name: 'Змінити' })).not.toBeInTheDocument();
      expect(source.getByText(/Версію закріплено — адресу не змінити/)).toBeInTheDocument();
      // Disconnecting stays: the pin leaves with the module.
      expect(source.getByRole('button', { name: 'Відключити' })).toBeInTheDocument();
    });

    it('keeps the server’s refusal in the dialog, and offers no pins on a server that has none', async () => {
      const user = userEvent.setup();
      pinModule.mockRejectedValue(new Error('Закріпити можна лише модуль, підключений у цьому магазині'));
      const { unmount } = render(<Page start={lagging} onSaved={vi.fn()} />);
      await user.click(within(await card('tables')).getByRole('button', { name: 'Закріпити версію' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Закріпити' }));
      expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent('лише модуль, підключений');
      unmount();

      // `module_pins` absent from the row — a server older than СА3-Б.
      const { module_pins: _none, ...older } = lagging;
      render(<Page start={older} onSaved={vi.fn()} />);
      expect(within(await card('tables')).queryByRole('button', { name: 'Закріпити версію' })).not.toBeInTheDocument();
    });
  });

  it('says so when the catalog would not load, and falls back to an address', async () => {
    modules.mockRejectedValue(new Error('boom'));
    renderForm(cafe);
    expect(await screen.findByRole('alert')).toHaveTextContent('Каталог модулів не завантажився');
    expect(screen.getByRole('button', { name: 'Підключити модуль' })).toBeInTheDocument();
    expect(screen.getByTestId('source-vertical-cafe')).toBeInTheDocument();
  });
});
