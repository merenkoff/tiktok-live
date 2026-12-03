// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// pos/src/pages/admin/PublicMenuCard.test.tsx
//
// The owner's QR-menu card: a price list going public is an owner's decision,
// so the card must show only to them, only for a café, and must not let an
// accidental click retire the QR codes standing on every table.

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../test/utils';

type Settings = {
  available: boolean;
  enabled: boolean;
  token: string | null;
  url: string | null;
  tables?: number;
  bill_enabled?: boolean;
  ordering_enabled?: boolean;
  call_enabled?: boolean;
  phone_enabled?: boolean;
  feedback_enabled?: boolean;
  auto_kitchen?: 'off' | 'reorders' | 'all';
  auto_limit_cents?: number;
  auto_ack_at?: string | null;
  slug_enabled?: boolean;
  slug_url?: string | null;
  print?: string | null;
};

const posRequest = vi.fn<[string, string, unknown?], Promise<Settings>>();

vi.mock('@pos/platform', async () => {
  const real = await vi.importActual<typeof import('@pos/platform')>('@pos/platform');
  return {
    ...real,
    api: { posRequest: (m: string, p: string, b?: unknown) => posRequest(m, p, b) },
  };
});

const { PublicMenuCard } = await import('./PublicMenuCard');

const OFF: Settings = { available: true, enabled: false, token: null, url: null };
const ON: Settings = {
  available: true,
  enabled: true,
  token: 'tok_ABCdef123456',
  url: 'https://the-live.shop/m/tok_ABCdef123456',
};

const toggle = () => screen.getByLabelText('Показувати меню гостям');

beforeEach(() => {
  posRequest.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe('PublicMenuCard', () => {
  it('shows nothing to a seller (403) and nothing for a store with no kitchen', async () => {
    posRequest.mockRejectedValueOnce({ response: { status: 403 } });
    const seller = renderWithProviders(<PublicMenuCard />);
    await waitFor(() => expect(posRequest).toHaveBeenCalledTimes(1));
    expect(seller.container).toBeEmptyDOMElement();
    seller.unmount();

    posRequest.mockResolvedValueOnce({ ...OFF, available: false });
    const boutique = renderWithProviders(<PublicMenuCard />);
    await waitFor(() => expect(posRequest).toHaveBeenCalledTimes(2));
    expect(boutique.container).toBeEmptyDOMElement();
  });

  it('reads the settings through the generic client, and shows an off switch with no address', async () => {
    posRequest.mockResolvedValue(OFF);
    renderWithProviders(<PublicMenuCard />);

    expect(await screen.findByText('QR-меню для гостей')).toBeInTheDocument();
    expect(posRequest).toHaveBeenCalledWith('get', '/store/public-menu', undefined);
    expect(toggle()).not.toBeChecked();
    expect(screen.queryByText('Друкувати QR')).not.toBeInTheDocument();
    expect(screen.queryByText('Створити нове посилання')).not.toBeInTheDocument();
  });

  it('turns the menu on, then shows the address and the print link the server draws', async () => {
    posRequest.mockResolvedValueOnce(OFF).mockResolvedValueOnce(ON);
    renderWithProviders(<PublicMenuCard />);
    await screen.findByText('QR-меню для гостей');

    await userEvent.click(toggle());

    expect(posRequest).toHaveBeenLastCalledWith('patch', '/store/public-menu', { enabled: true });
    expect(await screen.findByDisplayValue(ON.url!)).toBeInTheDocument();
    expect(screen.getByText('Друкувати QR')).toHaveAttribute('href', `${ON.url}/qr`);
    expect(screen.getByText('Друкувати QR')).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByText('Відкрити меню')).toHaveAttribute('href', ON.url);
    expect(screen.getByRole('status')).toHaveTextContent('Меню відкрито для гостей.');
  });

  it('offers the short address by the store code, names it before the tick, and hands it out after', async () => {
    const SHORT = 'https://the-live.shop/m/shablya';
    posRequest
      .mockResolvedValueOnce({ ...ON, slug_enabled: false, slug_url: SHORT })
      .mockResolvedValueOnce({ ...ON, slug_enabled: true, slug_url: SHORT });
    renderWithProviders(<PublicMenuCard />);

    const box = await screen.findByLabelText('Коротка адреса для соцмереж: the-live.shop/m/shablya');
    expect(box).not.toBeChecked();
    expect(screen.queryByLabelText('Коротка адреса меню')).not.toBeInTheDocument();

    await userEvent.click(box);

    expect(posRequest).toHaveBeenLastCalledWith('patch', '/store/public-menu', { slug_enabled: true });
    expect(await screen.findByLabelText('Коротка адреса меню')).toHaveValue(SHORT);
    expect(screen.getByText('Відкрити за короткою адресою')).toHaveAttribute('href', SHORT);
    expect(screen.getByRole('status')).toHaveTextContent('Коротка адреса працює');
    // The token's own address is still the one the QR prints.
    expect(screen.getByText('Друкувати QR')).toHaveAttribute('href', `${ON.url}/qr`);
    expect(screen.getByText(/Коротка адреса не зміниться/)).toBeInTheDocument();
  });

  it('shows no short-address box to an older backend, nor while the menu is off and the box unticked', async () => {
    posRequest.mockResolvedValueOnce(ON);
    const older = renderWithProviders(<PublicMenuCard />);
    await screen.findByText('Друкувати QR');
    expect(screen.queryByText(/Коротка адреса/)).not.toBeInTheDocument();
    older.unmount();

    posRequest.mockResolvedValueOnce({ ...OFF, slug_enabled: false, slug_url: 'https://the-live.shop/m/shablya' });
    const off = renderWithProviders(<PublicMenuCard />);
    await screen.findByText('QR-меню для гостей');
    expect(screen.queryByText(/Коротка адреса/)).not.toBeInTheDocument();
    off.unmount();

    // Ticked while the menu is off: the box stays, so the owner can untick it.
    posRequest.mockResolvedValueOnce({
      ...OFF,
      token: ON.token,
      slug_enabled: true,
      slug_url: 'https://the-live.shop/m/shablya',
    });
    renderWithProviders(<PublicMenuCard />);
    expect(await screen.findByLabelText(/Коротка адреса для соцмереж/)).toBeChecked();
    expect(screen.queryByLabelText('Коротка адреса меню')).not.toBeInTheDocument();
  });

  it('offers one sheet with a QR for every table, only when the store has tables', async () => {
    posRequest.mockResolvedValueOnce({ ...ON, tables: 12 });
    const withTables = renderWithProviders(<PublicMenuCard />);
    const link = await screen.findByText('QR для всіх столів (12)');
    expect(link).toHaveAttribute('href', `${ON.url}/tables`); // no print link in this answer
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    withTables.unmount();

    // A café with no halls (and an older backend that sends no count) sees nothing to print.
    posRequest.mockResolvedValueOnce({ ...ON, tables: 0 });
    const none = renderWithProviders(<PublicMenuCard />);
    await screen.findByText('Друкувати QR');
    expect(screen.queryByText(/QR для всіх столів/)).not.toBeInTheDocument();
    none.unmount();

    posRequest.mockResolvedValueOnce(ON);
    renderWithProviders(<PublicMenuCard />);
    await screen.findByText('Друкувати QR');
    expect(screen.queryByText(/QR для всіх столів/)).not.toBeInTheDocument();
  });

  it('signs the sheet of tables with the print link the server sent, and refuses one that is not the server’s shape', async () => {
    const print = `1790750000.${'D'.repeat(43)}`;
    posRequest.mockResolvedValueOnce({ ...ON, tables: 4, print });
    const signed = renderWithProviders(<PublicMenuCard />);
    expect(await screen.findByText('QR для всіх столів (4)')).toHaveAttribute('href', `${ON.url}/tables?p=${print}`);
    signed.unmount();

    posRequest.mockResolvedValueOnce({ ...ON, tables: 4, print: 'x&y=1' });
    renderWithProviders(<PublicMenuCard />);
    expect(await screen.findByText('QR для всіх столів (4)')).toHaveAttribute('href', `${ON.url}/tables`);
  });

  it('offers the guest-bill switch only where there are tables, and keeps it once it is on', async () => {
    posRequest.mockResolvedValueOnce({ ...ON, tables: 0 });
    const counter = renderWithProviders(<PublicMenuCard />);
    await screen.findByText('Друкувати QR');
    expect(screen.queryByLabelText('Показувати гостю рахунок його столу')).not.toBeInTheDocument();
    counter.unmount();

    posRequest.mockResolvedValueOnce({ ...ON, tables: 0, bill_enabled: true });
    const stillOn = renderWithProviders(<PublicMenuCard />);
    expect(await screen.findByLabelText('Показувати гостю рахунок його столу')).toBeChecked();
    stillOn.unmount();

    posRequest.mockResolvedValueOnce({ ...ON, tables: 6, bill_enabled: false });
    renderWithProviders(<PublicMenuCard />);
    expect(await screen.findByLabelText('Показувати гостю рахунок його столу')).not.toBeChecked();
  });

  it('switches the guest bill with its own field, leaving the menu’s switch alone', async () => {
    posRequest
      .mockResolvedValueOnce({ ...ON, tables: 6, bill_enabled: false })
      .mockResolvedValueOnce({ ...ON, tables: 6, bill_enabled: true });
    renderWithProviders(<PublicMenuCard />);
    await userEvent.click(await screen.findByLabelText('Показувати гостю рахунок його столу'));

    expect(posRequest).toHaveBeenLastCalledWith('patch', '/store/public-menu', { bill_enabled: true });
    expect(await screen.findByLabelText('Показувати гостю рахунок його столу')).toBeChecked();
    expect(screen.getByRole('status')).toHaveTextContent('бачитиме рахунок');
    expect(toggle()).toBeChecked(); // the menu itself is still published
  });

  it('offers the ordering switch beside the bill one, says what it needs, and switches only its own field', async () => {
    posRequest
      .mockResolvedValueOnce({ ...ON, tables: 6, ordering_enabled: false })
      .mockResolvedValueOnce({ ...ON, tables: 6, ordering_enabled: true });
    renderWithProviders(<PublicMenuCard />);
    const box = await screen.findByLabelText('Приймати замовлення гостей з телефону');
    expect(box).not.toBeChecked();
    // The owner is told the waiters need the updated module BEFORE they switch it on.
    expect(screen.getByText(/оновлений модуль «Столи»/)).toBeInTheDocument();

    await userEvent.click(box);
    expect(posRequest).toHaveBeenLastCalledWith('patch', '/store/public-menu', { ordering_enabled: true });
    expect(await screen.findByLabelText('Приймати замовлення гостей з телефону')).toBeChecked();
    expect(screen.getByRole('status')).toHaveTextContent('з’являться в офіціанта');
  });

  it('shows no ordering switch without tables, and keeps it once it is on', async () => {
    posRequest.mockResolvedValueOnce({ ...ON, tables: 0 });
    const counter = renderWithProviders(<PublicMenuCard />);
    await screen.findByText('Друкувати QR');
    expect(screen.queryByLabelText('Приймати замовлення гостей з телефону')).not.toBeInTheDocument();
    counter.unmount();

    posRequest.mockResolvedValueOnce({ ...ON, tables: 0, ordering_enabled: true });
    renderWithProviders(<PublicMenuCard />);
    expect(await screen.findByLabelText('Приймати замовлення гостей з телефону')).toBeChecked();
  });

  it('turns it off and hides the address, keeping the retire button (the token still exists)', async () => {
    posRequest
      .mockResolvedValueOnce(ON)
      .mockResolvedValueOnce({ ...ON, enabled: false });
    renderWithProviders(<PublicMenuCard />);
    await screen.findByDisplayValue(ON.url!);

    await userEvent.click(toggle());

    await waitFor(() => expect(screen.queryByDisplayValue(ON.url!)).not.toBeInTheDocument());
    expect(screen.getByRole('status')).toHaveTextContent('Меню вимкнено');
    expect(screen.getByText('Створити нове посилання')).toBeInTheDocument();
  });

  it('asks before retiring the printed QR codes, and does nothing on cancel', async () => {
    posRequest.mockResolvedValue(ON);
    renderWithProviders(<PublicMenuCard />);
    await screen.findByDisplayValue(ON.url!);

    await userEvent.click(screen.getByText('Створити нове посилання'));
    expect(screen.getByText(/Роздруковані QR стануть недійсними/)).toBeInTheDocument();
    expect(posRequest).toHaveBeenCalledTimes(1); // the initial read only

    await userEvent.click(screen.getByText('Скасувати'));
    expect(screen.queryByText(/Роздруковані QR стануть недійсними/)).not.toBeInTheDocument();
    expect(posRequest).toHaveBeenCalledTimes(1);
  });

  it('rotates on confirmation and shows the new address', async () => {
    const fresh = { ...ON, token: 'tok_NEW_654321xx', url: 'https://the-live.shop/m/tok_NEW_654321xx' };
    posRequest.mockResolvedValueOnce(ON).mockResolvedValueOnce(fresh);
    renderWithProviders(<PublicMenuCard />);
    await screen.findByDisplayValue(ON.url!);

    await userEvent.click(screen.getByText('Створити нове посилання'));
    await userEvent.click(screen.getByText('Так, створити нове'));

    expect(posRequest).toHaveBeenLastCalledWith('post', '/store/public-menu/rotate', undefined);
    expect(await screen.findByDisplayValue(fresh.url)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Старі QR більше не працюють');
  });

  it('says why a save failed instead of swallowing it', async () => {
    posRequest
      .mockResolvedValueOnce(OFF)
      .mockRejectedValueOnce({ response: { status: 409, data: { error: 'Меню за QR доступне для кав’ярні й ресторану' } } });
    renderWithProviders(<PublicMenuCard />);
    await screen.findByText('QR-меню для гостей');

    await userEvent.click(toggle());

    expect(await screen.findByRole('status')).toHaveTextContent('Меню за QR доступне для кав’ярні й ресторану');
    expect(toggle()).not.toBeChecked();
  });

  it('copies the address, and falls back to selecting it when the clipboard is refused', async () => {
    posRequest.mockResolvedValue(ON);
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('denied'));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderWithProviders(<PublicMenuCard />);
    await screen.findByDisplayValue(ON.url!);

    await userEvent.click(screen.getByText('Копіювати посилання'));
    expect(writeText).toHaveBeenCalledWith(ON.url);
    expect(screen.getByRole('status')).toHaveTextContent('Посилання скопійовано.');

    await userEvent.click(screen.getByText('Копіювати посилання'));
    expect(screen.getByRole('status')).toHaveTextContent('скопіюйте його вручну');
  });

  describe('calling a waiter and auto-sending (Q8/Q9)', () => {
    // What a backend with migration 068 reports for a café with tables.
    const Q9: Settings = {
      ...ON,
      tables: 6,
      ordering_enabled: true,
      call_enabled: false,
      auto_kitchen: 'off',
      auto_limit_cents: 200000,
      auto_ack_at: null,
    };
    const CALL = 'Кнопки «Покликати офіціанта» і «Попросити рахунок»';
    const ALL = 'Усі замовлення — одразу на кухню';
    const REORDERS = 'Дозамовлення — одразу на кухню';
    const WAITER = 'Спершу до офіціанта';

    it('shows the call switch only where the backend knows it and there are tables, and switches its own field', async () => {
      posRequest.mockResolvedValueOnce({ ...ON, tables: 6 });
      const older = renderWithProviders(<PublicMenuCard />);
      await screen.findByText('Друкувати QR');
      expect(screen.queryByLabelText(CALL)).not.toBeInTheDocument();
      older.unmount();

      posRequest.mockResolvedValueOnce({ ...Q9, tables: 0, ordering_enabled: false });
      const counter = renderWithProviders(<PublicMenuCard />);
      await screen.findByText('Друкувати QR');
      expect(screen.queryByLabelText(CALL)).not.toBeInTheDocument();
      counter.unmount();

      posRequest.mockResolvedValueOnce(Q9).mockResolvedValueOnce({ ...Q9, call_enabled: true });
      renderWithProviders(<PublicMenuCard />);
      const box = await screen.findByLabelText(CALL);
      expect(box).not.toBeChecked();
      expect(screen.getByText(/модуль «Столи», що показує виклики/)).toBeInTheDocument();
      await userEvent.click(box);
      expect(posRequest).toHaveBeenLastCalledWith('patch', '/store/public-menu', { call_enabled: true });
      expect(await screen.findByLabelText(CALL)).toBeChecked();
      expect(screen.getByRole('status')).toHaveTextContent('покликати офіціанта');
    });

    it('shows the guest-phone switch with what it does, and switches its own field (Q11)', async () => {
      const PHONE = 'Гість може залишити номер для знижки';
      posRequest.mockResolvedValueOnce(Q9);
      const older = renderWithProviders(<PublicMenuCard />);
      await screen.findByText('Друкувати QR');
      expect(screen.queryByLabelText(PHONE)).not.toBeInTheDocument();
      older.unmount();

      posRequest
        .mockResolvedValueOnce({ ...Q9, phone_enabled: false })
        .mockResolvedValueOnce({ ...Q9, phone_enabled: true });
      renderWithProviders(<PublicMenuCard />);
      const box = await screen.findByLabelText(PHONE);
      expect(box).not.toBeChecked();
      expect(screen.getByText(/правила закладу/)).toBeInTheDocument();
      await userEvent.click(box);
      expect(posRequest).toHaveBeenLastCalledWith('patch', '/store/public-menu', { phone_enabled: true });
      expect(await screen.findByLabelText(PHONE)).toBeChecked();
      expect(screen.getByRole('status')).toHaveTextContent('додати їхню картку');
    });

    it('asks where an order goes only while ordering is on, and not of an older backend', async () => {
      posRequest.mockResolvedValueOnce({ ...Q9, ordering_enabled: false });
      const off = renderWithProviders(<PublicMenuCard />);
      await screen.findByLabelText('Приймати замовлення гостей з телефону');
      expect(screen.queryByText('Куди йде замовлення гостя')).not.toBeInTheDocument();
      off.unmount();

      posRequest.mockResolvedValueOnce({ ...ON, tables: 6, ordering_enabled: true });
      const older = renderWithProviders(<PublicMenuCard />);
      await screen.findByLabelText('Приймати замовлення гостей з телефону');
      expect(screen.queryByText('Куди йде замовлення гостя')).not.toBeInTheDocument();
      older.unmount();

      posRequest.mockResolvedValueOnce(Q9);
      renderWithProviders(<PublicMenuCard />);
      expect(await screen.findByText('Куди йде замовлення гостя')).toBeInTheDocument();
      expect(screen.getByLabelText(new RegExp(WAITER))).toBeChecked();
    });

    it('never raises the mode on one tap: the risks first, a tick, then the request with the acknowledgement', async () => {
      posRequest.mockResolvedValueOnce(Q9).mockResolvedValueOnce({ ...Q9, auto_kitchen: 'all', auto_ack_at: '2026-10-16T09:00:00.000Z' });
      renderWithProviders(<PublicMenuCard />);
      await userEvent.click(await screen.findByLabelText(new RegExp(ALL)));

      expect(posRequest).toHaveBeenCalledTimes(1); // nothing sent yet
      expect(screen.getByText(/Ще не увімкнено/)).toBeInTheDocument();
      expect(screen.getByText(/поїсти й піти, не заплативши/)).toBeInTheDocument();
      expect(screen.getByText(/понад 2\s000 ₴ чекатиме офіціанта/)).toBeInTheDocument();
      const enable = screen.getByRole('button', { name: 'Увімкнути' });
      expect(enable).toBeDisabled();

      await userEvent.click(screen.getByLabelText('Я розумію ці ризики'));
      await userEvent.click(enable);
      expect(posRequest).toHaveBeenLastCalledWith('patch', '/store/public-menu', { auto_kitchen: 'all', auto_kitchen_ack: true });
      expect(await screen.findByRole('status')).toHaveTextContent('одразу на кухню');
      expect(screen.queryByText(/Ще не увімкнено/)).not.toBeInTheDocument();
      expect(screen.getByLabelText(new RegExp(ALL))).toBeChecked();
      expect(screen.getByText(/Ризики підтверджено/)).toBeInTheDocument();
    });

    it('lists no walk-out risk for re-orders, since a waiter has already seated the table', async () => {
      posRequest.mockResolvedValueOnce(Q9);
      renderWithProviders(<PublicMenuCard />);
      await userEvent.click(await screen.findByLabelText(new RegExp(REORDERS)));
      expect(screen.getByText(/Ще не увімкнено/)).toBeInTheDocument();
      expect(screen.queryByText(/поїсти й піти/)).not.toBeInTheDocument();
    });

    it('sends nothing when the owner thinks better of it, and puts the choice back', async () => {
      posRequest.mockResolvedValueOnce(Q9);
      renderWithProviders(<PublicMenuCard />);
      await userEvent.click(await screen.findByLabelText(new RegExp(ALL)));
      await userEvent.click(screen.getByRole('button', { name: 'Скасувати' }));
      expect(screen.queryByText(/Ще не увімкнено/)).not.toBeInTheDocument();
      expect(screen.getByLabelText(new RegExp(WAITER))).toBeChecked();
      expect(posRequest).toHaveBeenCalledTimes(1);
    });

    it('lowers the mode on one tap, without asking and without an acknowledgement', async () => {
      posRequest
        .mockResolvedValueOnce({ ...Q9, auto_kitchen: 'all' })
        .mockResolvedValueOnce({ ...Q9, auto_kitchen: 'reorders' })
        .mockResolvedValueOnce({ ...Q9, auto_kitchen: 'off' });
      renderWithProviders(<PublicMenuCard />);
      await userEvent.click(await screen.findByLabelText(new RegExp(REORDERS)));
      expect(posRequest).toHaveBeenLastCalledWith('patch', '/store/public-menu', { auto_kitchen: 'reorders' });
      expect(screen.queryByText(/Ще не увімкнено/)).not.toBeInTheDocument();
      await waitFor(() => expect(screen.getByLabelText(new RegExp(REORDERS))).toBeChecked());

      await userEvent.click(screen.getByLabelText(new RegExp(WAITER)));
      expect(posRequest).toHaveBeenLastCalledWith('patch', '/store/public-menu', { auto_kitchen: 'off' });
      expect(await screen.findByRole('status')).toHaveTextContent('знову спершу приймає офіціант');
    });

    it('saves the limit in kopecks, and will not send one outside 1…100 000 грн', async () => {
      posRequest.mockResolvedValueOnce(Q9).mockResolvedValueOnce({ ...Q9, auto_limit_cents: 150050 });
      renderWithProviders(<PublicMenuCard />);
      const input = await screen.findByLabelText('Ліміт суми, грн');
      expect(input).toHaveValue('2000');
      const save = screen.getByRole('button', { name: 'Зберегти ліміт' });
      expect(save).toBeDisabled(); // unchanged

      await userEvent.clear(input);
      await userEvent.type(input, '0');
      expect(save).toBeDisabled();
      expect(screen.getByText('Від 1 до 100 000 грн.')).toBeInTheDocument();

      await userEvent.clear(input);
      await userEvent.type(input, '1 500,50');
      await userEvent.click(save);
      expect(posRequest).toHaveBeenLastCalledWith('patch', '/store/public-menu', { auto_limit_cents: 150050 });
      expect(await screen.findByRole('status')).toHaveTextContent(/понад 1\s500,50 ₴/);
    });

    it('says that switching ordering off also stopped auto-sending', async () => {
      posRequest
        .mockResolvedValueOnce({ ...Q9, auto_kitchen: 'reorders' })
        .mockResolvedValueOnce({ ...Q9, ordering_enabled: false, auto_kitchen: 'off' });
      renderWithProviders(<PublicMenuCard />);
      await userEvent.click(await screen.findByLabelText('Приймати замовлення гостей з телефону'));
      expect(await screen.findByRole('status')).toHaveTextContent('Автовідправку на кухню теж вимкнено.');
      expect(screen.queryByText('Куди йде замовлення гостя')).not.toBeInTheDocument();
    });

    it('shows the server’s refusal in its own words', async () => {
      posRequest
        .mockResolvedValueOnce(Q9)
        .mockRejectedValueOnce({ response: { status: 409, data: { error: 'Спершу увімкніть замовлення гостей з телефону' } } });
      renderWithProviders(<PublicMenuCard />);
      await userEvent.click(await screen.findByLabelText(new RegExp(REORDERS)));
      await userEvent.click(screen.getByLabelText('Я розумію ці ризики'));
      await userEvent.click(screen.getByRole('button', { name: 'Увімкнути' }));
      expect(await screen.findByRole('status')).toHaveTextContent('Спершу увімкніть замовлення гостей з телефону');
      expect(screen.getByLabelText(new RegExp(WAITER))).toBeChecked();
    });
  });

  describe('feedback (F3)', () => {
    const FEEDBACK = 'Приймати відгуки гостей';

    it('shows the switch only where the backend knows it and the menu is published, keeps it once on, and switches its own field', async () => {
      posRequest.mockResolvedValueOnce(ON);
      const older = renderWithProviders(<PublicMenuCard />);
      await screen.findByText('Друкувати QR');
      expect(screen.queryByLabelText(FEEDBACK)).not.toBeInTheDocument();
      older.unmount();

      posRequest.mockResolvedValueOnce({ ...OFF, feedback_enabled: false });
      const unpublished = renderWithProviders(<PublicMenuCard />);
      await screen.findByLabelText('Показувати меню гостям');
      expect(screen.queryByLabelText(FEEDBACK)).not.toBeInTheDocument();
      unpublished.unmount();

      posRequest.mockResolvedValueOnce({ ...OFF, feedback_enabled: true });
      const stuck = renderWithProviders(<PublicMenuCard />);
      expect(await screen.findByLabelText(FEEDBACK)).toBeChecked();
      stuck.unmount();

      posRequest.mockResolvedValueOnce({ ...ON, feedback_enabled: false }).mockResolvedValueOnce({ ...ON, feedback_enabled: true });
      renderWithProviders(<PublicMenuCard />);
      const box = await screen.findByLabelText(FEEDBACK);
      expect(box).not.toBeChecked();
      expect(screen.getByText(/усім, а не лише задоволеним/)).toBeInTheDocument();
      await userEvent.click(box);
      expect(posRequest).toHaveBeenLastCalledWith('patch', '/store/public-menu', { feedback_enabled: true });
      expect(await screen.findByLabelText(FEEDBACK)).toBeChecked();
      expect(screen.getByRole('status')).toHaveTextContent('залишити відгук');
    });
  });

  it('offers a retry when the settings cannot be loaded', async () => {
    posRequest.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(OFF);
    renderWithProviders(<PublicMenuCard />);

    await userEvent.click(await screen.findByText('Спробувати ще раз'));
    expect(await screen.findByLabelText('Показувати меню гостям')).toBeInTheDocument();
  });

  it('gives the café marketer the menu’s own switches and the stickers, never the hall’s or a new address (МР, М5)', async () => {
    const { useAuthStore } = await import('../../hooks/useAuth');
    const { makeAuthResponse } = await import('../../test/utils');
    useAuthStore.setState({ auth: makeAuthResponse({ staff: { id: 7, display_name: 'Оля', role: 'marketer' } }) } as never);
    try {
      posRequest.mockResolvedValue({
        ...ON,
        tables: 2,
        bill_enabled: false,
        ordering_enabled: false,
        call_enabled: false,
        feedback_enabled: false,
        auto_kitchen: 'off',
        print: 'abc.def',
      });
      renderWithProviders(<PublicMenuCard />);

      expect(await screen.findByLabelText('Показувати меню гостям')).toBeChecked();
      expect(screen.getByText('QR для всіх столів (2)')).toBeInTheDocument();
      expect(screen.getByLabelText('Показувати гостю рахунок його столу')).toBeInTheDocument();
      expect(screen.getByLabelText('Приймати відгуки гостей')).toBeInTheDocument();
      expect(screen.queryByLabelText('Приймати замовлення гостей з телефону')).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/Покликати офіціанта/)).not.toBeInTheDocument();
      expect(screen.queryByText('Створити нове посилання')).not.toBeInTheDocument();
    } finally {
      useAuthStore.setState({ auth: null } as never);
    }
  });
});
