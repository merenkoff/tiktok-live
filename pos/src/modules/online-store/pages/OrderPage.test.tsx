// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// One website order on the till: the reserve said in words with «Зняти резерв»
// (Д16), the sale sent with the order's id and no price, a sale that got no
// answer replayed under the SAME key, and «Відправлено» offered only once the
// order is sold.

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
});
