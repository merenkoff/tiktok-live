// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Журнал дій» (TechDocs/POS_SUPER_ADMIN_V2.md, СА5): the acts in words, the
// view in the address, a page at a time — and a server that keeps no journal.

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditPage } from './AuditPage';
import { useModuleCatalog } from './shell/useModuleCatalog';
import { useSuperStores } from './shell/useSuperStores';
import { superApi, type SuperAuditPage, type SuperAuditRow } from './superApi';
import { catalogModule } from './testing/catalog';
import { releaseUrl, storeRow } from './testing/storeRow';

const row = (id: number, action: string, extra: Partial<SuperAuditRow> = {}): SuperAuditRow => ({
  id,
  created_at: '2026-11-30T09:00:00.000Z',
  action,
  store_ids: [],
  module_id: null,
  changes: [],
  details: null,
  reason: null,
  ip: '203.0.113.7',
  session: 'abc123def456',
  ...extra,
});

const ROWS: SuperAuditRow[] = [
  row(9, 'module.rollout', {
    module_id: 'tables',
    store_ids: [3, 4],
    details: { body: { scope: 'all' } },
    changes: [
      { field: 'current', from: '2.9.3', to: '2.10.0' },
      { field: 'store:3', from: releaseUrl('tables', '2.9.3'), to: releaseUrl('tables', '2.10.0') },
      { field: 'store:4', from: releaseUrl('tables', '2.9.1'), to: releaseUrl('tables', '2.10.0') },
    ],
  }),
  row(8, 'store.owner_password', { store_ids: [3], reason: 'Олена забула пароль', details: { login: 'owner@shablya.test' } }),
  row(7, 'store.update', {
    store_ids: [77],
    changes: Array.from({ length: 7 }, (_, i) => ({ field: `enabled:m${i}`, from: null, to: true })),
  }),
  row(6, 'login.failed', { session: null }),
];
const page = (items: SuperAuditRow[], total = items.length, failed = 0): SuperAuditPage => ({
  items,
  total,
  failed_logins: { count: failed, addresses: failed ? 2 : 0 },
});

beforeEach(() => {
  vi.spyOn(superApi, 'listStores').mockResolvedValue([storeRow({ id: 3, name: 'Шабля' }), storeRow({ id: 4, name: 'Sun City', slug: 'demo-suncity' })]);
  vi.spyOn(superApi, 'modules').mockResolvedValue({ modules: [catalogModule('tables', '2.10.0', { title: 'Столи' })], unlisted: [] });
});

afterEach(() => {
  vi.restoreAllMocks();
  useSuperStores.getState().reset();
  useModuleCatalog.getState().reset();
});

function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{pathname + search}</output>;
}

function open(at = '/super/audit') {
  render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="/super/audit" element={<AuditPage />} />
        <Route path="*" element={<p>elsewhere</p>} />
      </Routes>
      <Where />
    </MemoryRouter>
  );
}

describe('«Журнал дій»', () => {
  it('reads each act in words: what, where, what changed, why and from which address', async () => {
    vi.spyOn(superApi, 'audit').mockResolvedValue(page(ROWS));
    open();

    const rollout = await screen.findByTestId('audit-9');
    expect(rollout).toHaveTextContent('Розкочено реліз: на всіх');
    expect(within(rollout).getByRole('link', { name: 'Шабля' })).toHaveAttribute('href', '/super/stores/3');
    expect(within(rollout).getByRole('link', { name: 'Столи' })).toHaveAttribute('href', '/super/modules/tables');
    expect(rollout).toHaveTextContent('Поточний реліз: 2.9.3 → 2.10.0');
    expect(rollout).toHaveTextContent('Sun City: 2.9.1 → 2.10.0');
    expect(rollout).toHaveTextContent('203.0.113.7 · вхід abc123def456');

    const password = screen.getByTestId('audit-8');
    expect(password).toHaveTextContent('Новий пароль власника: owner@shablya.test');
    expect(password).toHaveTextContent('Причина: Олена забула пароль');
    // A store the page no longer knows keeps its number; a wrong password stands out.
    expect(screen.getByTestId('audit-7')).toHaveTextContent('магазин #77');
    expect(within(screen.getByTestId('audit-6')).getByText('Невірний пароль')).toHaveAttribute('data-tone', 'danger');
    expect(screen.getByText('Показано 4 з 4')).toBeInTheDocument();
  });

  it('folds a long list of changes and opens it on demand', async () => {
    const user = userEvent.setup();
    vi.spyOn(superApi, 'audit').mockResolvedValue(page(ROWS));
    open();
    const long = within(await screen.findByTestId('audit-7'));
    expect(long.getAllByText(/Вбудований модуль/)).toHaveLength(5);
    await user.click(long.getByRole('button', { name: 'ще 2 зміни' }));
    expect(long.getAllByText(/Вбудований модуль/)).toHaveLength(7);
    await user.click(long.getByRole('button', { name: 'Згорнути' }));
    expect(long.getAllByText(/Вбудований модуль/)).toHaveLength(5);
  });

  it('keeps its view in the address: a section, a store, a module', async () => {
    const user = userEvent.setup();
    const audit = vi.spyOn(superApi, 'audit').mockResolvedValue(page(ROWS));
    open('/super/audit?store=3&module=tables');
    await screen.findByTestId('audit-9');
    expect(audit).toHaveBeenLastCalledWith({ store_id: 3, module_id: 'tables', limit: 50, offset: 0 });
    expect(screen.getByRole('combobox', { name: 'Магазин' })).toHaveValue('3');

    await user.click(screen.getByRole('button', { name: 'Кухні' }));
    await waitFor(() => expect(audit).toHaveBeenLastCalledWith({ group: 'kitchen', store_id: 3, module_id: 'tables', limit: 50, offset: 0 }));
    expect(screen.getByTestId('where')).toHaveTextContent('/super/audit?store=3&module=tables&group=kitchen');
    expect(screen.getByRole('button', { name: 'Кухні' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: 'Показати все' }));
    await waitFor(() => expect(audit).toHaveBeenLastCalledWith({ group: 'kitchen', limit: 50, offset: 0 }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Магазин' }), '4');
    await waitFor(() => expect(audit).toHaveBeenLastCalledWith({ group: 'kitchen', store_id: 4, limit: 50, offset: 0 }));
  });

  it('reads the next page under the first, and says how many wrong passwords the day saw', async () => {
    const user = userEvent.setup();
    const audit = vi
      .spyOn(superApi, 'audit')
      .mockResolvedValueOnce(page(ROWS.slice(0, 2), 4, 6))
      .mockResolvedValueOnce(page(ROWS.slice(2), 4, 6));
    open();
    await screen.findByTestId('audit-9');
    expect(screen.getByRole('note')).toHaveTextContent('За добу невірний пароль вводили 6 разів з 2 адрес.');
    expect(screen.getByText('Показано 2 з 4')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Показати ще' }));
    await screen.findByTestId('audit-6');
    expect(audit).toHaveBeenLastCalledWith({ limit: 50, offset: 2 });
    expect(screen.getByText('Показано 4 з 4')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Показати ще' })).not.toBeInTheDocument();

    // «Показати входи» is the login section.
    audit.mockResolvedValue(page([ROWS[3]], 1, 6));
    await user.click(screen.getByRole('button', { name: 'Показати входи' }));
    await waitFor(() => expect(audit).toHaveBeenLastCalledWith({ group: 'login', limit: 50, offset: 0 }));
  });

  it('says so on a server that keeps no journal, when it is empty and when the read failed', async () => {
    const audit = vi.spyOn(superApi, 'audit').mockRejectedValue({ response: { status: 404 } });
    open();
    expect(await screen.findByText('Сервер ще не веде журналу — оновіть API.')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Розділ журналу' })).not.toBeInTheDocument();

    audit.mockResolvedValue(page([]));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Оновити' }));
    expect(await screen.findByText(/Тут ще нічого немає/)).toBeInTheDocument();

    audit.mockRejectedValue(new Error('Мережа недоступна'));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Оновити' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Мережа недоступна');
  });
});
