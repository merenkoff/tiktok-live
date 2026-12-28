// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// One website order on the till: the reserve said in words with «Зняти резерв»
// (Д16), the sale sent with the order's id and no price, a sale that got no
// answer replayed under the SAME key, and «Відправлено» offered only once the
// order is sold; and the Nova Poshta waybill made from the card (ІМ3-Б).

import { Route, Routes } from 'react-router-dom';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@host/test/utils';
import type { OnlineOrder } from '../lib/types';

const posRequest = vi.fn();

vi.mock('@pos/platform', async () => {
  const real = await vi.importActual<typeof import('@pos/platform')>('@pos/platform');
  return {
    ...real,
    api: { posRequest: (...a: unknown[]) => posRequest(...a) },
    getMeta: async () => null,
  };
});

const { OrderPage } = await import('./OrderPage');
const { useAuthStore } = await import('@pos/platform');
const { makeAuthResponse } = await import('@host/test/utils');

function order(patch: Partial<OnlineOrder> = {}): OnlineOrder {
  return {
    id: 7,
    number: 12,
    number_text: 'І-12',
    status: 'new',
    source: 'web',
    buyer_name: 'Олена Коваль',
    buyer_phone: '380671234567',
    customer_id: 5,
    delivery: { method: 'np_warehouse', city_name: 'Малин', warehouse_name: 'Відділення №1' },
    payment: 'cod_np',
    comment: null,
    total_cents: 150000,
    reserve: { held: true, until: new Date(Date.now() + 5 * 3600_000).toISOString(), released_at: null },
    sale_id: null,
    paid_at: null,
    ttn: null,
    confirmed_at: null,
    cancelled_at: null,
    cancel_reason: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    items: [{ id: 1, variant_id: 9, product_name: 'Сукня', variant_label: '98-104', quantity: 2, unit_price_cents: 75000, compare_at_cents: null }],
    events: [],
    ...patch,
  };
}

function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/online-orders/:orderId" element={<OrderPage frame="till" />} />
    </Routes>,
    { route: '/online-orders/7' }
  );
}

let current: OnlineOrder;

beforeEach(() => {
  posRequest.mockReset();
  useAuthStore.setState({ auth: makeAuthResponse() } as never);
  current = order();
  posRequest.mockImplementation(async (method: string, path: string) => {
    if (method === 'get' && path === '/online-orders/7') return current;
    throw new Error(`unexpected ${method} ${path}`);
  });
});

describe('OrderPage', () => {
  it('says the reserve in words and lifts it with «Зняти резерв»', async () => {
    posRequest.mockImplementation(async (method: string, path: string) => {
      if (method === 'get' && path === '/online-orders/7') return current;
      if (method === 'post' && path === '/online-orders/7/release') {
        current = order({ reserve: { held: false, until: null, released_at: new Date().toISOString() } });
        return current;
      }
      throw new Error(`unexpected ${method} ${path}`);
    });
    renderPage();
    expect(await screen.findByText(/Товар зарезервовано: ще 4 год/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Зняти резерв' }));
    expect(await screen.findByText('Резерв знято — товар у продажу')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Повернути резерв' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('товар знову в продажу');
  });

  it('sells with the order’s id and no price, and replays a sale that got no answer under the same key', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    let attempt = 0;
    posRequest.mockImplementation(async (method: string, path: string, body?: Record<string, unknown>) => {
      if (method === 'get' && path === '/online-orders/7') return current;
      if (method === 'post' && path === '/sales/complete') {
        bodies.push(body!);
        attempt += 1;
        if (attempt === 1) throw new Error('timeout');
        current = order({ sale_id: 77, paid_at: new Date().toISOString(), reserve: { held: false, until: null, released_at: null } });
        return { id: 77, receipt_number: 'R-1', items: [], payments: [], total_cents: 150000, refunds: [] };
      }
      throw new Error(`unexpected ${method} ${path}`);
    });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Продати' }));
    await userEvent.click(screen.getByRole('button', { name: /Продати за/ }));
    expect(await screen.findByRole('button', { name: 'Спробувати ще раз' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Спробувати ще раз' }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[0]).toMatchObject({ online_order_id: 7, payments: [{ method: 'cash', amount_cents: 150000 }] });
    expect(bodies[0]).not.toHaveProperty('items');
    expect(bodies[1].client_uuid).toBe(bodies[0].client_uuid);
    expect(await screen.findByText('Продано — товар списано зі складу')).toBeInTheDocument();
  });

  it('names each line by the till’s name and, beneath, the one the buyer read on the website (migration 153)', async () => {
    current = order({
      items: [
        { id: 1, variant_id: 9, product_name: 'Чоловічок фліс', online_name: 'Комбінезон «Хмаринка»', variant_label: '74', quantity: 1, unit_price_cents: 90000, compare_at_cents: null },
        { id: 2, variant_id: 10, product_name: 'Шапка', online_name: null, variant_label: '', quantity: 1, unit_price_cents: 60000, compare_at_cents: null },
      ],
    });
    renderPage();
    expect(await screen.findByText('Чоловічок фліс')).toBeInTheDocument();
    const said = screen.getAllByTestId('order-item-online-name');
    expect(said).toHaveLength(1);
    expect(said[0]).toHaveTextContent('На сайті: Комбінезон «Хмаринка»');
  });

  it('offers «Відправлено» only once the packed order is sold', async () => {
    current = order({ status: 'packed', reserve: { held: true, until: null, released_at: null } });
    const { unmount } = renderPage();
    await screen.findByText('Товар зарезервовано до відправлення');
    expect(screen.queryByRole('button', { name: 'Відправлено' })).not.toBeInTheDocument();
    expect(screen.getByText(/Відправити можна після продажу/)).toBeInTheDocument();
    unmount();
    current = order({ status: 'packed', sale_id: 77, reserve: { held: false, until: null, released_at: null } });
    renderPage();
    expect(await screen.findByRole('button', { name: 'Відправлено' })).toBeInTheDocument();
  });

  it('makes the Nova Poshta waybill from the card: names apart, payment on delivery for a cash-on-delivery order, a long wait', async () => {
    let sent: { body?: Record<string, unknown>; options?: { timeout?: number } } = {};
    posRequest.mockImplementation(async (method: string, path: string, body?: Record<string, unknown>, options?: { timeout?: number }) => {
      if (method === 'get' && path === '/online-orders/7') return current;
      if (method === 'post' && path === '/online-orders/7/waybill') {
        sent = { body, options };
        current = order({ ttn: '20450000000123', waybill: { api: true, pending: false, uncertain_at: null } });
        return current;
      }
      throw new Error(`unexpected ${method} ${path}`);
    });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Створити ТТН' }));
    const sheet = await screen.findByTestId('online-order-waybill');
    expect(sheet).toHaveTextContent('Малин, Відділення №1');
    await userEvent.click(screen.getByRole('button', { name: 'Поміняти імʼя й прізвище місцями' }));
    await userEvent.click(screen.getAllByRole('button', { name: 'Створити ТТН' }).at(-1)!);
    expect(await screen.findByText(/ТТН 20450000000123 створено/)).toBeInTheDocument();
    expect(sent.body).toMatchObject({ first_name: 'Коваль', last_name: 'Олена', cod: 'money_transfer', payer: 'recipient', size_cm: null });
    expect(sent.body).not.toHaveProperty('confirm_retry');
    expect(sent.options?.timeout).toBeGreaterThan(60_000);
    expect(screen.getByTestId('online-order-ttn')).toHaveTextContent('Створено тут через Нову Пошту');
    expect(screen.getByRole('button', { name: 'Видалити ТТН' })).toBeInTheDocument();
  });

  it('after Nova Poshta did not answer, asks the clerk to check its cabinet before a second waybill', async () => {
    current = order({ waybill: { api: false, pending: false, uncertain_at: new Date().toISOString() } });
    let sent: Record<string, unknown> | undefined;
    posRequest.mockImplementation(async (method: string, path: string, body?: Record<string, unknown>) => {
      if (method === 'get' && path === '/online-orders/7') return current;
      if (method === 'post' && path === '/online-orders/7/waybill') {
        sent = body;
        return order({ ttn: '20450000000124', waybill: { api: true, pending: false, uncertain_at: null } });
      }
      throw new Error(`unexpected ${method} ${path}`);
    });
    renderPage();
    expect(await screen.findByText(/накладна могла створитися/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Створити ТТН' }));
    const make = screen.getAllByRole('button', { name: 'Створити ТТН' }).at(-1)!;
    expect(make).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(make);
    await waitFor(() => expect(sent).toMatchObject({ confirm_retry: true }));
  });

  it('offers no waybill for a pickup and no delete for a number typed by hand', async () => {
    current = order({ delivery: { method: 'pickup' } });
    const { unmount } = renderPage();
    await screen.findByText('Олена Коваль');
    expect(screen.queryByRole('button', { name: 'Створити ТТН' })).not.toBeInTheDocument();
    unmount();
    current = order({ ttn: '20450000000999', waybill: { api: false, pending: false, uncertain_at: null } });
    renderPage();
    expect(await screen.findByText('Вписано вручну')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Видалити ТТН' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Наклейка/ })).toBeInTheDocument();
  });

  it('says an order sold after it was cancelled and takes it off the list with «Зрозуміло» (Д27)', async () => {
    current = order({ status: 'cancelled', sale_id: 31, sold_after_close: { at: new Date().toISOString(), seen: false } });
    posRequest.mockImplementation(async (method: string, path: string) => {
      if (method === 'get' && path === '/online-orders/7') return current;
      if (method === 'post' && path === '/online-orders/7/attention/seen') {
        current = { ...current, sold_after_close: { ...current.sold_after_close!, seen: true } };
        return current;
      }
      throw new Error(`unexpected ${method} ${path}`);
    });
    renderPage();
    const box = await screen.findByTestId('online-order-attention');
    expect(box).toHaveTextContent('після того, як його скасували');
    await userEvent.click(screen.getByRole('button', { name: 'Зрозуміло' }));
    await waitFor(() => expect(screen.queryByTestId('online-order-attention')).toBeNull());
  });

  it('shows the card attempts, the server’s attention above them, and sells a paid order as that card with nothing to choose (ОП4-В)', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    current = order({
      payment: 'card_online',
      payment_attention: [{ payment_id: 3, code: 'handover_waiting', text: 'Замовлення оплачено карткою на сайті, але досі не продано на касі.' }],
      payments: [
        {
          id: 2, state: 'failed', amount_cents: 150000, testing: false, decline: 'insufficient_funds', card_mask: null, pay_type: null,
          expires_at: new Date().toISOString(), paid_at: null, sale_id: null, attention: null, attention_seen: false,
          created_at: new Date().toISOString(),
        },
        {
          id: 3, state: 'paid', amount_cents: 150000, testing: false, decline: null, card_mask: '424242*42', pay_type: 'card',
          expires_at: new Date().toISOString(), paid_at: new Date().toISOString(), sale_id: null, attention: 'handover_waiting',
          attention_seen: false, created_at: new Date().toISOString(),
        },
      ],
    });
    posRequest.mockImplementation(async (method: string, path: string, body?: Record<string, unknown>) => {
      if (method === 'get' && path === '/online-orders/7') return current;
      if (method === 'post' && path === '/sales/complete') {
        bodies.push(body!);
        current = order({ payment: 'card_online', sale_id: 77, reserve: { held: false, until: null, released_at: null } });
        return { id: 77, receipt_number: 'R-1', items: [], payments: [], total_cents: 150000, refunds: [] };
      }
      throw new Error(`unexpected ${method} ${path}`);
    });
    renderPage();
    const block = await screen.findByTestId('online-order-card-payments');
    expect(block).toHaveTextContent('Банк відхилив оплату: недостатньо коштів');
    expect(block).toHaveTextContent('Сплачено · картка 424242…42');
    expect(block).toHaveTextContent('Повернути гроші — у кабінеті LiqPay');
    expect(screen.getByTestId('online-order-payment-attention')).toHaveTextContent('досі не продано на касі');

    await userEvent.click(screen.getByRole('button', { name: 'Продати' }));
    const sheet = await screen.findByTestId('online-order-pay');
    expect(sheet).toHaveTextContent('Сплачено карткою на сайті: 1 500,00');
    expect(sheet).toHaveTextContent('Сума чека');
    expect(sheet).not.toHaveTextContent('До сплати');
    expect(screen.queryByRole('radiogroup', { name: 'Як надійшли гроші' })).not.toBeInTheDocument();
    expect(screen.queryByText('Готівка / післяплата')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Продати й пробити чек' }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ online_order_id: 7, payments: [{ method: 'card', amount_cents: 150000 }] });
    expect(bodies[0]).not.toHaveProperty('cash_rounding');
  });

  it('a test payment is said as a test and leaves the usual choice of how the money came (ОП-Д13)', async () => {
    current = order({
      payment: 'card_online',
      payments: [
        {
          id: 4, state: 'paid', amount_cents: 150000, testing: true, decline: null, card_mask: null, pay_type: 'card',
          expires_at: new Date().toISOString(), paid_at: new Date().toISOString(), sale_id: null, attention: null,
          attention_seen: false, created_at: new Date().toISOString(),
        },
      ],
    });
    renderPage();
    expect(await screen.findByTestId('online-order-card-payments')).toHaveTextContent('тест, без грошей');
    expect(screen.queryByText(/Повернути гроші/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Продати' }));
    expect(await screen.findByText('Готівка / післяплата')).toBeInTheDocument();
    expect(screen.queryByTestId('online-order-paid-online')).not.toBeInTheDocument();
    expect(screen.getByTestId('online-order-card-unpaid')).toHaveTextContent('була тестовою');
  });

  it('says an unpaid card order is unpaid, and makes no receipt until the clerk names how the money came', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    current = order({ payment: 'card_online', status: 'confirmed', card: { paid: false, testing: false, reversed: false }, payments: [] });
    posRequest.mockImplementation(async (method: string, path: string, body?: Record<string, unknown>) => {
      if (method === 'get' && path === '/online-orders/7') return current;
      if (method === 'post' && path === '/sales/complete') {
        bodies.push(body!);
        return { id: 77, receipt_number: 'R-1', items: [], payments: [], total_cents: 150000, refunds: [] };
      }
      throw new Error(`unexpected ${method} ${path}`);
    });
    renderPage();
    expect(await screen.findByTestId('online-order-card-state')).toHaveTextContent('Чекає оплати карткою');
    await userEvent.click(screen.getByRole('button', { name: 'Продати' }));
    const sheet = await screen.findByTestId('online-order-pay');
    expect(sheet).toHaveTextContent('Замовлення не оплачено карткою на сайті.');
    expect(sheet).toHaveTextContent('До сплати');
    const sell = screen.getByRole('button', { name: /Продати за/ });
    expect(sell).toBeDisabled();
    await userEvent.click(screen.getByText('Картка / переказ'));
    expect(sell).toBeEnabled();
    await userEvent.click(sell);
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ payments: [{ method: 'card', amount_cents: 150000 }] });
  });
});
