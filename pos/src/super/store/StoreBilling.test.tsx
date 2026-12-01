// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// A store's «Білінг» tab (СА8): starting its account, what it is over, an
// extra, a payment, the notice — and a server that keeps no ledger.

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { uah } from '../lib/billing';
import { superApi, type SuperStoreBilling } from '../superApi';
import { PRICES, overdueIssue, storeBilling, tablesIssue } from '../testing/billing';
import { storeRow } from '../testing/storeRow';
import { ToastHost } from '../ui/ToastHost';
import { clearToasts } from '../ui/toast';
import { StoreBilling } from './StoreBilling';

const STORE = storeRow({ id: 3, name: 'Шабля', slug: 'shablya' });
const SUGGESTED = 'Каса працює понад оплачений тариф: оплату прострочено з 01.12.2026; модуль «Столи» не входить у тариф. Будь ласка, зв’яжіться з підтримкою.';
const OVER = storeBilling({
  account: { plan: 'external-prro', plan_title: 'Каса + Checkbox', price_cents: 20_000, tills_included: 4, paid_until: '2026-11-30', note: null, created_at: '' },
  state: 'overdue',
  days_left: null,
  issues: [overdueIssue, tablesIssue],
  unbilled: [PRICES[2]],
  suggested_notice: SUGGESTED,
});

function open(billing: SuperStoreBilling) {
  vi.spyOn(superApi, 'storeBilling').mockResolvedValue(billing);
  render(
    <>
      <StoreBilling store={STORE} />
      <ToastHost />
    </>
  );
}

// Testing Library reads a non-breaking space in the page as a plain one.
const money = (cents: number) => uah(cents).replace(/\s/g, ' ');
const card = (name: string) => within(screen.getByRole('region', { name }));

afterEach(() => {
  vi.restoreAllMocks();
  clearToasts();
});

describe('a store’s «Білінг» tab', () => {
  it('starts an account in a free launch on the tariff the store goes on to, and says what follows it (Д21)', async () => {
    const user = userEvent.setup();
    const started = storeBilling({
      account: {
        plan: 'external-prro',
        plan_title: 'Каса + Checkbox',
        price_cents: 20_000,
        tills_included: 4,
        paid_until: null,
        launch_free: true,
        launch_until: '2027-01-31',
        note: 'домовились на рік',
        created_at: '',
      },
      state: 'launch',
      monthly_cents: 0,
      recurring_cents: 35_000,
      days_left: 61,
    });
    const save = vi.spyOn(superApi, 'saveAccount').mockResolvedValue(started);
    open(storeBilling({ account: null, state: 'untracked', monthly_cents: 0, days_left: null }));

    expect(await screen.findByText(/Облік цього магазину не ведеться/)).toBeInTheDocument();
    // Nothing to write a payment to yet, and nothing to remove.
    expect(screen.queryByRole('button', { name: 'Записати платіж' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Платні допи' })).not.toBeInTheDocument();

    const tariff = card('Тариф');
    // The tariff after the launch, with its own price; the launch is on and has no end date yet.
    expect(tariff.getByLabelText('Тариф')).toHaveValue('external-prro');
    expect(tariff.getByLabelText('Ціна тарифу')).toHaveValue('200');
    expect(tariff.getByLabelText('Безкоштовний запуск')).toBeChecked();
    expect(tariff.queryByRole('option', { name: /Період запуску/ })).not.toBeInTheDocument();
    await user.type(tariff.getByLabelText('Безкоштовно до'), '2027-01-31');
    await user.type(tariff.getByLabelText('Нотатка про оплату'), 'домовились на рік');
    await user.click(tariff.getByRole('button', { name: 'Почати облік' }));

    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(3, {
        plan: 'external-prro',
        price_cents: 20_000,
        tills_included: 4,
        paid_until: null,
        launch_free: true,
        launch_until: '2027-01-31',
        note: 'домовились на рік',
      })
    );
    expect(await screen.findByText('Облік розпочато.')).toBeInTheDocument();
    const state = card('Стан');
    expect(state.getByText('безкоштовний запуск')).toBeInTheDocument();
    expect(state.getByText('до 31.01.2027 · ще 61 день')).toBeInTheDocument();
    expect(state.getByText(`${money(35_000)} / міс`)).toBeInTheDocument();
    expect(state.getByTestId('launch-note')).toHaveTextContent('Поки триває безкоштовний запуск, нічого не нараховується');
  });

  it('starts a Cashalot store on «Каса + Cashalot», and turning the launch off saves no launch day', async () => {
    const user = userEvent.setup();
    const save = vi.spyOn(superApi, 'saveAccount').mockResolvedValue(storeBilling());
    vi.spyOn(superApi, 'storeBilling').mockResolvedValue(storeBilling({ account: null, state: 'untracked', monthly_cents: 0, days_left: null }));
    render(<StoreBilling store={{ ...STORE, fiscal: { enabled: true, provider: 'cashalot' } }} />);
    const tariff = within(await screen.findByRole('region', { name: 'Тариф' }));
    expect(tariff.getByLabelText('Тариф')).toHaveValue('cashalot-prro');
    await user.type(tariff.getByLabelText('Безкоштовно до'), '2027-01-31');
    await user.click(tariff.getByLabelText('Безкоштовний запуск'));
    expect(tariff.queryByLabelText('Безкоштовно до')).not.toBeInTheDocument();
    await user.click(tariff.getByRole('button', { name: 'Почати облік' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(3, expect.objectContaining({ plan: 'cashalot-prro', launch_free: false, launch_until: null })));
  });

  it('puts an extra on the account at a price of this store’s own — nothing at all included — and changes it later', async () => {
    const user = userEvent.setup();
    const pass = PRICES[1];
    const added = storeBilling({ addons: [{ ...pass, price_cents: 0, connected: true, settled: null }], devices_included: 8 });
    const set = vi.spyOn(superApi, 'setStoreAddon').mockResolvedValue(added);
    open(storeBilling({ unbilled: [pass] }));

    const extras = within(await screen.findByRole('region', { name: 'Платні допи' }));
    await user.click(extras.getByRole('button', { name: 'Інша ціна…' }));
    const dialog = within(screen.getByTestId('addon-price-dialog'));
    expect(dialog.getByText(/За прайсом — 100/)).toBeInTheDocument();
    expect(dialog.getByLabelText('Ціна допу')).toHaveValue('100');
    await user.clear(dialog.getByLabelText('Ціна допу'));
    await user.type(dialog.getByLabelText('Ціна допу'), '0');
    await user.click(dialog.getByRole('button', { name: 'Додати до тарифу' }));
    await waitFor(() => expect(set).toHaveBeenCalledWith(3, 'pass', { price_cents: 0, period: 'month' }));
    expect(await screen.findByText('«Роздача» додано до тарифу.')).toBeInTheDocument();

    // On the account it reads «безкоштовно», next to what the price list says, and keeps its four devices.
    const row = within(card('Платні допи').getByTestId('addon-pass'));
    expect(row.getByText(/безкоштовно · за прайсом .* на місяць · \+4 пристрої до тарифу/)).toBeInTheDocument();
    set.mockResolvedValue(storeBilling({ addons: [{ ...pass, price_cents: 5_000, period: 'month', connected: true, settled: null }] }));
    await user.click(row.getByRole('button', { name: 'Змінити ціну' }));
    const again = within(screen.getByTestId('addon-price-dialog'));
    expect(again.getByLabelText('Ціна допу')).toHaveValue('0');
    await user.clear(again.getByLabelText('Ціна допу'));
    await user.type(again.getByLabelText('Ціна допу'), '50');
    await user.click(again.getByRole('button', { name: 'Зберегти ціну' }));
    await waitFor(() => expect(set).toHaveBeenLastCalledWith(3, 'pass', { price_cents: 5_000, period: 'month' }));
    expect(await screen.findByText('«Роздача»: ціну змінено.')).toBeInTheDocument();
  });

  it('asks for the owner’s decision on a one-time extra taken during the launch, and writes it down (Д22)', async () => {
    const user = userEvent.setup();
    const debts = PRICES[0];
    const launch = storeBilling({
      account: { ...storeBilling().account!, paid_until: null, launch_free: true, launch_until: '2026-11-30' },
      state: 'overdue',
      monthly_cents: 20_000,
      launch_over: true,
      addons: [{ ...debts, connected: true, settled: null }],
      launch_once: [{ module_id: 'debts', title: 'Борги', price_cents: 40_000 }],
    });
    const paid = storeBilling({ addons: [{ ...debts, connected: true, settled: 'paid' }] });
    const settle = vi.spyOn(superApi, 'settleStoreAddon').mockResolvedValue(paid);
    open(launch);

    const decision = within(await screen.findByTestId('launch-once'));
    expect(decision.getByText('Разові допи, узяті в запуск: власник вирішує, чи платити.')).toBeInTheDocument();
    expect(decision.getByText(`«Борги» — ${money(40_000)} разово`)).toBeInTheDocument();
    await user.click(decision.getByRole('button', { name: 'Заплатить' }));
    const dialog = within(screen.getByTestId('settle-dialog'));
    await user.selectOptions(dialog.getByLabelText('Спосіб оплати'), 'cash');
    // A button's accessible name keeps the non-breaking space the page prints.
    await user.click(dialog.getByRole('button', { name: /^Записати 400\s₴$/ }));
    await waitFor(() => expect(settle).toHaveBeenCalledWith(3, 'debts', { outcome: 'paid', paid_on: '2026-12-01', method: 'cash' }));
    expect(await screen.findByText('«Борги»: разову оплату записано.')).toBeInTheDocument();
    expect(screen.queryByTestId('launch-once')).not.toBeInTheDocument();

    // A decision on the row can be taken back.
    const row = within(card('Платні допи').getByTestId('addon-debts'));
    expect(row.getByText(/оплачено разово/)).toBeInTheDocument();
    settle.mockResolvedValue(launch);
    await user.click(row.getByRole('button', { name: 'Скасувати рішення' }));
    await waitFor(() => expect(settle).toHaveBeenLastCalledWith(3, 'debts', { outcome: null }));
    // «Не платить» is one tap.
    settle.mockResolvedValue(storeBilling({ addons: [{ ...debts, connected: true, settled: 'waived' }] }));
    await user.click(within(await screen.findByTestId('launch-once')).getByRole('button', { name: 'Не платить' }));
    await waitFor(() => expect(settle).toHaveBeenLastCalledWith(3, 'debts', { outcome: 'waived' }));
    expect(await screen.findByText('«Борги»: записано, що власник не платить.')).toBeInTheDocument();
  });

  it('refuses a price or a number of tills it cannot read', async () => {
    const user = userEvent.setup();
    const save = vi.spyOn(superApi, 'saveAccount');
    open(storeBilling());
    const tariff = within(await screen.findByRole('region', { name: 'Тариф' }));
    await user.clear(tariff.getByLabelText('Пристроїв у тарифі'));
    await user.type(tariff.getByLabelText('Пристроїв у тарифі'), '0');
    await user.click(tariff.getByRole('button', { name: 'Зберегти тариф' }));
    expect(tariff.getByRole('alert')).toHaveTextContent('Пристроїв у тарифі — ціле число від 1.');
    expect(save).not.toHaveBeenCalled();
  });

  it('says what the store is over, and puts a connected paid module on its account in one tap', async () => {
    const user = userEvent.setup();
    const added = { ...OVER, issues: [overdueIssue], unbilled: [], addons: [{ ...PRICES[2], connected: true }], monthly_cents: 35_000 };
    const add = vi.spyOn(superApi, 'setStoreAddon').mockResolvedValue(added);
    open(OVER);

    const standing = within(await screen.findByRole('region', { name: 'Стан' }));
    expect(standing.getByText('прострочено')).toBeInTheDocument();
    expect(within(standing.getByTestId('billing-issues')).getAllByRole('listitem').map((li) => li.textContent)).toEqual([overdueIssue.text, tablesIssue.text]);
    // A tablet is a device of the tariff too: two tills and one tablet are three of four.
    expect(standing.getByText('3 з 4')).toBeInTheDocument();

    const extras = card('Платні допи');
    expect(within(extras.getByTestId('unbilled-tables')).getByText('підключено, а в тарифі немає')).toBeInTheDocument();
    await user.click(extras.getByRole('button', { name: `Додати за ${uah(15_000)} на місяць` }));
    await waitFor(() => expect(add).toHaveBeenCalledWith(3, 'tables'));
    expect(await screen.findByText('«Столи» додано до тарифу.')).toBeInTheDocument();
    expect(card('Платні допи').getByTestId('addon-tables')).toBeInTheDocument();
    expect(card('Стан').getByText(money(35_000))).toBeInTheDocument();
  });

  it('«Роздача» on the account widens the tariff by four devices, and says so where the tariff is', async () => {
    const user = userEvent.setup();
    const widened = storeBilling({
      addons: [{ ...PRICES[1], connected: true }],
      usage: { tills: 1, tablets: 6 },
      devices_included: 8,
      monthly_cents: 30_000,
    });
    const add = vi.spyOn(superApi, 'setStoreAddon').mockResolvedValue(widened);
    open(
      storeBilling({
        usage: { tills: 1, tablets: 6 },
        unbilled: [PRICES[1]],
        issues: [
          { kind: 'tills', text: 'пристроїв у роботі 7 (1 каса, 6 планшетів), у тарифі 4', hint: '' },
          { kind: 'addon', module_id: 'pass', text: 'модуль «Роздача» підключено, а в тарифі його немає', hint: '' },
        ],
      })
    );
    const extras = within(await screen.findByRole('region', { name: 'Платні допи' }));
    expect(within(extras.getByTestId('unbilled-pass')).getByText(/з ним \+4 пристрої до тарифу/)).toBeInTheDocument();
    expect(card('Стан').getByText('7 з 4')).toBeInTheDocument();

    await user.click(extras.getByRole('button', { name: /^Додати за 100\s₴ на місяць$/ }));
    await waitFor(() => expect(add).toHaveBeenCalledWith(3, 'pass'));
    expect(await within(card('Платні допи').getByTestId('addon-pass')).findByText(/\+4 пристрої до тарифу/)).toBeInTheDocument();
    expect(card('Стан').getByText('7 з 8')).toBeInTheDocument();
    expect(card('Тариф').getByText('Каси, планшети й телефони разом. «Роздача» додає ще 4 — разом 8.')).toBeInTheDocument();
  });

  it('writes a payment down with the day it pays until proposed from the paid day', async () => {
    const user = userEvent.setup();
    const paid = storeBilling({
      account: { ...OVER.account!, paid_until: '2026-12-31' },
      payments: [{ id: 9, amount_cents: 20_000, paid_on: '2026-12-01', paid_until: '2026-12-31', method: 'transfer', note: 'рахунок 14', created_at: '' }],
      notice_lifted: true,
    });
    const pay = vi.spyOn(superApi, 'addPayment').mockResolvedValue(paid);
    open({ ...OVER, notice: { text: SUGGESTED, audience: 'owner', created_at: '2026-12-01T08:00:00Z' } });

    await user.click(within(await screen.findByRole('region', { name: 'Стан' })).getByRole('button', { name: 'Записати платіж' }));
    const dialog = within(screen.getByTestId('payment-dialog'));
    expect(dialog.getByLabelText('Сума платежу')).toHaveValue('200');
    // Paid until 30 November and a day late: the month paid is the whole of December.
    expect(dialog.getByLabelText('Оплачено до')).toHaveValue('2026-12-31');
    await user.click(dialog.getByRole('button', { name: '3 міс.' }));
    expect(dialog.getByLabelText('Сума платежу')).toHaveValue('600');
    expect(dialog.getByLabelText('Оплачено до')).toHaveValue('2027-02-28');
    await user.click(dialog.getByRole('button', { name: '1 міс.' }));
    await user.type(dialog.getByLabelText('Нотатка до платежу'), 'рахунок 14');
    await user.click(dialog.getByRole('button', { name: 'Записати' }));

    await waitFor(() =>
      expect(pay).toHaveBeenCalledWith(3, { amount_cents: 20_000, paid_on: '2026-12-01', paid_until: '2026-12-31', method: 'transfer', note: 'рахунок 14' })
    );
    // The store is over nothing now: the notice that hung for it is gone, and the tab says so.
    expect(await screen.findByText('Платіж записано. Перевищень більше немає — натяк магазину знято.')).toBeInTheDocument();
    expect(within(card('Платежі').getByTestId('payments')).getByText(/оплачено до 31\.12\.2026 · рахунок 14/)).toBeInTheDocument();
    expect(card('Натяк магазину').getByRole('button', { name: 'Написати натяк…' })).toBeInTheDocument();
  });

  it('keeps what was typed in «Тариф» when a payment moves the account under it', async () => {
    const user = userEvent.setup();
    const paid = storeBilling({ account: { ...OVER.account!, paid_until: '2026-12-31' } });
    vi.spyOn(superApi, 'addPayment').mockResolvedValue(paid);
    const save = vi.spyOn(superApi, 'saveAccount').mockResolvedValue(storeBilling({ account: { ...OVER.account!, price_cents: 17_500, paid_until: '2026-12-31' } }));
    open(OVER);

    const tariff = within(await screen.findByRole('region', { name: 'Тариф' }));
    await user.clear(tariff.getByLabelText('Ціна тарифу'));
    await user.type(tariff.getByLabelText('Ціна тарифу'), '175');
    await user.click(card('Стан').getByRole('button', { name: 'Записати платіж' }));
    await user.click(within(screen.getByTestId('payment-dialog')).getByRole('button', { name: 'Записати' }));
    expect(await screen.findByText('Платіж записано.')).toBeInTheDocument();

    // The typed price stays; the day the payment moved is the form's too, and nothing clashes.
    expect(tariff.getByLabelText('Ціна тарифу')).toHaveValue('175');
    expect(tariff.getByLabelText('Оплачено до')).toHaveValue('2026-12-31');
    expect(tariff.queryByTestId('account-conflict')).not.toBeInTheDocument();
    await user.click(tariff.getByRole('button', { name: 'Зберегти тариф' }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(3, {
        plan: 'external-prro',
        price_cents: 17_500,
        tills_included: 4,
        paid_until: '2026-12-31',
        launch_free: false,
        launch_until: null,
        note: null,
      })
    );
  });

  it('says so when a day typed into «Тариф» was moved by a payment meanwhile', async () => {
    const user = userEvent.setup();
    vi.spyOn(superApi, 'addPayment').mockResolvedValue(storeBilling({ account: { ...OVER.account!, paid_until: '2026-12-31' } }));
    open(OVER);

    const tariff = within(await screen.findByRole('region', { name: 'Тариф' }));
    await user.clear(tariff.getByLabelText('Оплачено до'));
    await user.type(tariff.getByLabelText('Оплачено до'), '2027-01-15');
    await user.click(card('Стан').getByRole('button', { name: 'Записати платіж' }));
    await user.click(within(screen.getByTestId('payment-dialog')).getByRole('button', { name: 'Записати' }));
    expect(await screen.findByText('Платіж записано.')).toBeInTheDocument();

    expect(tariff.getByLabelText('Оплачено до')).toHaveValue('2027-01-15');
    expect(tariff.getByTestId('account-conflict')).toHaveTextContent('«Оплачено до» — тепер 31.12.2026');
  });

  it('a payment for something paid once moves no day', async () => {
    const user = userEvent.setup();
    const pay = vi.spyOn(superApi, 'addPayment').mockResolvedValue(storeBilling());
    open(storeBilling());
    await user.click(within(await screen.findByRole('region', { name: 'Стан' })).getByRole('button', { name: 'Записати платіж' }));
    const dialog = within(screen.getByTestId('payment-dialog'));
    await user.click(dialog.getByRole('button', { name: 'Разовий' }));
    expect(dialog.getByLabelText('Оплачено до')).toHaveValue('');
    await user.clear(dialog.getByLabelText('Сума платежу'));
    await user.type(dialog.getByLabelText('Сума платежу'), '400');
    await user.click(dialog.getByRole('button', { name: 'Записати' }));
    await waitFor(() => expect(pay).toHaveBeenCalledWith(3, { amount_cents: 40_000, paid_on: '2026-12-01', method: 'transfer', note: null }));
  });

  it('sends the store a notice worded from what it is over — to the owner alone unless told otherwise', async () => {
    const user = userEvent.setup();
    const noticed = { ...OVER, notice: { text: SUGGESTED, audience: 'staff' as const, created_at: '2026-12-01T08:00:00Z' } };
    const send = vi.spyOn(superApi, 'setStoreNotice').mockResolvedValue(noticed);
    open(OVER);

    await user.click(within(await screen.findByRole('region', { name: 'Стан' })).getByRole('button', { name: 'Натякнути магазину…' }));
    const dialog = within(screen.getByTestId('notice-dialog'));
    expect(within(dialog.getByTestId('notice-reasons')).getAllByRole('listitem')).toHaveLength(2);
    expect(dialog.getByLabelText('Текст натяку')).toHaveValue(SUGGESTED);
    expect(dialog.getByTestId('notice-preview')).toHaveTextContent(SUGGESTED);
    expect(dialog.getByRole('radio', { name: /Лише власник/ })).toBeChecked();
    await user.click(dialog.getByRole('radio', { name: /Усі співробітники/ }));
    await user.click(dialog.getByRole('button', { name: 'Показати магазину' }));

    await waitFor(() => expect(send).toHaveBeenCalledWith(3, { text: SUGGESTED, audience: 'staff' }));
    const shown = card('Натяк магазину');
    expect(shown.getByTestId('notice-preview')).toHaveTextContent(SUGGESTED);
    expect(shown.getByText(/бачать усі співробітники/)).toBeInTheDocument();
    // One notice at a time: the offer to send one is gone, taking it back is here.
    expect(card('Стан').queryByRole('button', { name: 'Натякнути магазину…' })).not.toBeInTheDocument();
    expect(shown.getByRole('button', { name: 'Зняти натяк' })).toBeInTheDocument();
  });

  it('will not send an empty notice, and says when one hangs on a store that is over nothing', async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(superApi, 'setStoreNotice');
    const clear = vi.spyOn(superApi, 'clearStoreNotice').mockResolvedValue(storeBilling());
    open(storeBilling({ notice: { text: 'Подзвоніть нам.', audience: 'owner', created_at: '2026-11-20T08:00:00Z' } }));

    const shown = within(await screen.findByRole('region', { name: 'Натяк магазину' }));
    expect(shown.getByTestId('notice-stale')).toBeInTheDocument();
    await user.click(shown.getByRole('button', { name: 'Змінити' }));
    const dialog = within(screen.getByTestId('notice-dialog'));
    expect(dialog.getByTestId('notice-reasons')).toHaveTextContent('нічого не перевищує');
    await user.clear(dialog.getByLabelText('Текст натяку'));
    await user.click(dialog.getByRole('button', { name: 'Показати магазину' }));
    expect(dialog.getByRole('alert')).toHaveTextContent('Напишіть, що побачить магазин.');
    expect(send).not.toHaveBeenCalled();
    await user.click(dialog.getByRole('button', { name: 'Скасувати' }));

    await user.click(card('Натяк магазину').getByRole('button', { name: 'Зняти натяк' }));
    await waitFor(() => expect(clear).toHaveBeenCalledWith(3));
    expect(await screen.findByText('Натяк знято.')).toBeInTheDocument();
  });

  it('deletes a mistyped payment after a question, and says what happened to «paid until»', async () => {
    const user = userEvent.setup();
    const payment = { id: 9, amount_cents: 20_000, paid_on: '2026-12-01', paid_until: '2026-12-31', method: 'cash', note: null, created_at: '' };
    const remove = vi.spyOn(superApi, 'deletePayment').mockResolvedValue(storeBilling({ account: { ...OVER.account! }, paid_until_change: 'restored' }));
    open(storeBilling({ payments: [payment] }));

    await user.click(within(await screen.findByTestId('payments')).getByRole('button', { name: 'Видалити' }));
    expect(remove).not.toHaveBeenCalled();
    // The question's own «Видалити» is the last one on the page.
    await user.click(screen.getAllByRole('button', { name: 'Видалити' }).at(-1)!);
    await waitFor(() => expect(remove).toHaveBeenCalledWith(3, 9));
    expect(await screen.findByText('Платіж видалено, «оплачено до» повернуто на 30.11.2026.')).toBeInTheDocument();
  });

  it('says when the copy’s licence notice takes the strip, so the store does not see this one yet', async () => {
    const user = userEvent.setup();
    const told = { ...OVER, licence_notice: true, notice: { text: SUGGESTED, audience: 'owner' as const, created_at: '2026-12-01T08:00:00Z' } };
    vi.spyOn(superApi, 'setStoreNotice').mockResolvedValue(told);
    open({ ...OVER, licence_notice: true });

    expect(await screen.findByTestId('notice-licence-first')).toBeInTheDocument();
    await user.click(card('Стан').getByRole('button', { name: 'Натякнути магазину…' }));
    expect(within(screen.getByTestId('notice-dialog')).getByTestId('notice-dialog-licence')).toBeInTheDocument();
    await user.click(within(screen.getByTestId('notice-dialog')).getByRole('button', { name: 'Показати магазину' }));

    expect(await screen.findByText('Натяк збережено. Магазин побачить його, коли копія матиме ліцензійний ключ.')).toBeInTheDocument();
    const shown = card('Натяк магазину');
    expect(shown.getByText(/^Надіслано з /)).toBeInTheDocument();
    expect(shown.queryByText(/Магазин бачить цю смугу/)).not.toBeInTheDocument();
    expect(shown.getByTestId('notice-licence-first')).toBeInTheDocument();
  });

  it('says so on a server that keeps no ledger', async () => {
    vi.spyOn(superApi, 'storeBilling').mockRejectedValue({ isAxiosError: true, response: { status: 404 } });
    render(<StoreBilling store={STORE} />);
    expect(await screen.findByText('Сервер ще не веде обліку оплат — оновіть API.')).toBeInTheDocument();
  });
});
