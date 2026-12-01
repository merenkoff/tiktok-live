// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Білінг» (СА8): the stores of the ledger, the sums, the views in the
// address, the price list of extras; a server that keeps no ledger.

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BillingPage } from './BillingPage';
import { uah } from './lib/billing';
import { useModuleCatalog } from './shell/useModuleCatalog';
import { superApi } from './superApi';
import { PRICES, billingOverview, billingRow, overdueIssue, summary, tablesIssue, untracked } from './testing/billing';
import { catalogModule } from './testing/catalog';
import { ToastHost } from './ui/ToastHost';
import { clearToasts } from './ui/toast';

const notice = { text: 'Оплату прострочено з 01.12.2026.', audience: 'owner' as const, created_at: '2026-12-01T08:00:00Z' };
const PAGE = billingOverview(
  [
    billingRow({ store_id: 1, name: 'Шабля', slug: 'shablya', addons: [{ ...PRICES[2], connected: true }], monthly_cents: 35_000 }),
    billingRow({ store_id: 2, name: 'Евелін', slug: 'evelin', state: 'overdue', days_left: null, issues: [overdueIssue, tablesIssue], notice }),
    untracked({ store_id: 3, name: 'Пульчинелла', slug: 'pulcinella' }),
    untracked({ store_id: 4, name: 'Демо-кафе', slug: 'demo-cafe', status: 'demo', measured: false }),
  ],
  { summary: summary({ mrr_cents: 55_000, tracked: 2, untracked: 1, paying: 2, overdue: 1, over: 1, notices: 1 }) }
);

function Where() {
  const { search } = useLocation();
  return <output data-testid="where">{search}</output>;
}

function open(path = '/super/billing') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/super/billing"
          element={
            <>
              <BillingPage />
              <Where />
              <ToastHost />
            </>
          }
        />
        <Route path="/super/stores/:id" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );
}

// Testing Library reads a non-breaking space in the page as a plain one.
const money = (cents: number) => uah(cents).replace(/\s/g, ' ');

const rowIds = () => screen.getAllByTestId(/^billing-\d+$/).map((r) => r.getAttribute('data-testid'));

beforeEach(() => {
  vi.spyOn(superApi, 'billing').mockResolvedValue(PAGE);
  vi.spyOn(superApi, 'modules').mockResolvedValue({
    modules: [catalogModule('tables', '3.0.0', { title: 'Столи' }), catalogModule('debts', '3.0.0', { title: 'Борги' }), catalogModule('pass', '3.0.0', { title: 'Роздача' }), catalogModule('stocktake', '3.0.0', { title: 'Інвентаризація' })],
    unlisted: [],
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  useModuleCatalog.getState().reset();
  clearToasts();
});

describe('«Білінг»', () => {
  it('sums the ledger up and lists the clients, the one that is over its account first', async () => {
    open();
    const tiles = within(await screen.findByTestId('billing-summary'));
    expect(tiles.getByText(money(55_000))).toBeInTheDocument();
    expect(tiles.getByText('платять: 2 з 2')).toBeInTheDocument();
    expect(tiles.getByRole('button', { name: 'Прострочено: 1' })).toBeInTheDocument();

    // A demo with no account is not a client; it is under «Усі магазини».
    expect(rowIds()).toEqual(['billing-2', 'billing-1', 'billing-3']);
    const late = within(screen.getByTestId('billing-2'));
    expect(late.getByText('прострочено')).toBeInTheDocument();
    expect(late.getByText('оплату прострочено на 1 день (оплачено до 30.11.2026)')).toBeInTheDocument();
    expect(late.getByText('модуль «Столи» підключено, а в тарифі його немає')).toBeInTheDocument();
    expect(late.getByText('бачить власник')).toBeInTheDocument();

    const paid = within(screen.getByTestId('billing-1'));
    expect(paid.getByText('Каса + Checkbox')).toBeInTheDocument();
    expect(paid.getByText('+ Столи')).toBeInTheDocument();
    expect(paid.getByText(money(35_000))).toBeInTheDocument();
    expect(paid.getByText('до 31.12.2026 · ще 30 днів')).toBeInTheDocument();

    expect(within(screen.getByTestId('billing-3')).getAllByText('облік не ведеться').length).toBeGreaterThan(0);
  });

  it('keeps the view and the search in the address, and a tile opens its view', async () => {
    const user = userEvent.setup();
    open();
    await screen.findByTestId('billing-summary');
    await user.click(screen.getByRole('button', { name: 'Прострочено: 1' }));
    expect(screen.getByTestId('where')).toHaveTextContent('?view=overdue');
    expect(rowIds()).toEqual(['billing-2']);

    await user.click(screen.getByRole('button', { name: /^Усі магазини/ }));
    expect(rowIds()).toHaveLength(4);
    await user.type(screen.getByRole('searchbox', { name: 'Магазин' }), 'demo');
    expect(screen.getByTestId('where')).toHaveTextContent('view=all');
    expect(screen.getByTestId('where')).toHaveTextContent('q=demo');
    expect(rowIds()).toEqual(['billing-4']);
  });

  it('opens on the view the address names, and a store’s name leads to its «Білінг» tab', async () => {
    const user = userEvent.setup();
    open('/super/billing?view=untracked');
    await screen.findByTestId('billing-3');
    expect(rowIds()).toEqual(['billing-3']);
    expect(screen.getByRole('button', { name: /^Без обліку/ })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('link', { name: 'Пульчинелла' }));
    expect(screen.getByTestId('where')).toHaveTextContent('?tab=billing');
  });

  it('edits the price list of extras and offers only modules that are not priced yet', async () => {
    const user = userEvent.setup();
    const setPrice = vi.spyOn(superApi, 'setAddonPrice').mockResolvedValue(PRICES);
    open();
    const list = within(await screen.findByRole('region', { name: 'Прайс допів' }));
    expect(within(list.getByTestId('addon-prices')).getAllByRole('listitem')).toHaveLength(3);
    // «Роздача» says what it adds to the tariff.
    expect(list.getByText('+4 пристрої до тарифу')).toBeInTheDocument();
    expect(list.getByText(`${money(15_000)} на місяць`)).toBeInTheDocument();
    expect(list.getByText(`${money(40_000)} один раз`)).toBeInTheDocument();

    await user.click(list.getByRole('button', { name: 'Додати платний модуль' }));
    const dialog = within(screen.getByTestId('price-dialog'));
    // «Столи», «Борги» and «Роздача» are priced already.
    expect(within(dialog.getByLabelText('Модуль')).getAllByRole('option').map((o) => o.textContent)).toEqual(['Інвентаризація']);
    await user.type(dialog.getByLabelText('Ціна допу'), '99,50');
    await user.click(dialog.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(setPrice).toHaveBeenCalledWith('stocktake', { price_cents: 9950, period: 'month' }));
    // The page reads the ledger again: a new price changes who is over.
    await waitFor(() => expect(superApi.billing).toHaveBeenCalledTimes(2));
  });

  it('refuses a price it cannot read without sending anything', async () => {
    const user = userEvent.setup();
    const setPrice = vi.spyOn(superApi, 'setAddonPrice');
    open();
    const list = within(await screen.findByRole('region', { name: 'Прайс допів' }));
    await user.click(list.getAllByRole('button', { name: 'Змінити' })[0]);
    const dialog = within(screen.getByTestId('price-dialog'));
    await user.clear(dialog.getByLabelText('Ціна допу'));
    await user.type(dialog.getByLabelText('Ціна допу'), 'багато');
    await user.click(dialog.getByRole('button', { name: 'Зберегти' }));
    expect(dialog.getByRole('alert')).toHaveTextContent('Ціна — сума в гривнях');
    expect(setPrice).not.toHaveBeenCalled();
  });

  it('says so on a server that keeps no ledger', async () => {
    vi.spyOn(superApi, 'billing').mockRejectedValue({ isAxiosError: true, response: { status: 404 } });
    open();
    expect(await screen.findByText('Сервер ще не веде обліку оплат — оновіть API.')).toBeInTheDocument();
    expect(screen.queryByTestId('billing-summary')).not.toBeInTheDocument();
  });
});
