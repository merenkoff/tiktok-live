// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Доставка» (ДС2): the key is write-only (never shown, cleared only when
// asked twice), the sender is picked from the account's own lists and Nova
// Poshta's address book and saved whole, and a store without a module that
// ships parcels is told so rather than shown an error.

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../test/utils';

const posRequest = vi.fn<[string, string, unknown?], Promise<unknown>>();

vi.mock('@pos/platform', async () => {
  const real = await vi.importActual<typeof import('@pos/platform')>('@pos/platform');
  return { ...real, api: { posRequest: (m: string, p: string, b?: unknown) => posRequest(m, p, b) } };
});

const { DeliveryPage } = await import('./DeliveryPage');

const SENDER = '6e9acced-d072-11e3-95eb-0050568046cd';
const CONTACT = '7e9acced-d072-11e3-95eb-0050568046cd';
const CITY = 'db5c88f5-391c-11dd-90d9-001a92567626';
const WAREHOUSE = '1ec09d88-e1c2-11e3-8c4a-0050568002cf';

type View = { novaposhta: { secrets_set: boolean; sender: Record<string, string | boolean> } };

let view: View;
const puts: unknown[] = [];

function route(method: string, path: string, body?: unknown): unknown {
  if (method === 'get' && path === '/delivery/settings') return view;
  if (method === 'post' && path === '/delivery/novaposhta/check') {
    return {
      ok: true,
      senders: [{ ref: SENDER, name: 'ФОП Коваль', contacts: [{ ref: CONTACT, name: 'Олена Коваль', phone: '380501112233' }] }],
    };
  }
  if (method === 'get' && path.startsWith('/delivery/novaposhta/cities')) {
    return { cities: [{ ref: CITY, name: 'м. Малин, Житомирська обл.', warehouses: 4 }] };
  }
  if (method === 'get' && path.startsWith('/delivery/novaposhta/warehouses')) {
    return { warehouses: [{ ref: WAREHOUSE, number: '1', name: 'Відділення №1: вул. Соборна, 2', kind: 'branch' }] };
  }
  if (method === 'put' && path === '/delivery/novaposhta') {
    puts.push(body);
    const b = body as { api_key?: string | null; sender?: Record<string, string | boolean> };
    view = {
      novaposhta: {
        secrets_set: b.api_key === undefined ? view.novaposhta.secrets_set : b.api_key !== null,
        sender: b.sender ?? view.novaposhta.sender,
      },
    };
    return view;
  }
  throw new Error(`unexpected ${method} ${path}`);
}

beforeEach(() => {
  posRequest.mockReset();
  puts.length = 0;
  view = { novaposhta: { secrets_set: false, sender: {} } };
  posRequest.mockImplementation(async (m, p, b) => route(m, p, b));
});

describe('DeliveryPage', () => {
  it('saves a typed key and then offers the account\'s senders', async () => {
    renderWithProviders(<DeliveryPage />);
    expect(await screen.findByText('Ключа ще немає.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Ключ'), 'a1b2c3d4e5f60718293a4b5c6d7e8f90');
    await userEvent.click(screen.getByRole('button', { name: 'Зберегти ключ' }));
    expect(puts[0]).toEqual({ api_key: 'a1b2c3d4e5f60718293a4b5c6d7e8f90' });
    expect(await screen.findByRole('button', { name: 'ФОП Коваль' })).toBeInTheDocument();
    expect(screen.getByText('Ключ збережено. Щоб замінити — впишіть новий.')).toBeInTheDocument();
    expect(screen.getByLabelText('Новий ключ')).toHaveValue('');
  });

  it('picks the sender, the contact, the city and the warehouse from lists and saves them whole', async () => {
    view = { novaposhta: { secrets_set: true, sender: {} } };
    renderWithProviders(<DeliveryPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'ФОП Коваль' }));
    // One contact person is taken by itself, with its phone.
    expect(screen.getByRole('button', { name: /Олена Коваль/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Телефон відправника')).toHaveValue('380501112233');

    await userEvent.type(screen.getByLabelText('Пошук міста'), 'Мал');
    await userEvent.click(await screen.findByRole('button', { name: 'м. Малин, Житомирська обл.' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Відділення №1: вул. Соборна, 2' }));
    expect(screen.getByTestId('delivery-readiness')).toHaveTextContent('Готово');

    await userEvent.click(screen.getByRole('button', { name: 'Зберегти відправника' }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toEqual({
      sender: {
        counterparty_ref: SENDER,
        name: 'ФОП Коваль',
        contact_ref: CONTACT,
        phone: '380501112233',
        city_ref: CITY,
        city_name: 'м. Малин, Житомирська обл.',
        warehouse_ref: WAREHOUSE,
        warehouse_name: 'Відділення №1: вул. Соборна, 2',
      },
    });
    expect(await screen.findByText('Відправника збережено.')).toBeInTheDocument();
  });

  it('keeps the contract with Nova Poshta as a tick on the sender, sent only when ticked', async () => {
    view = { novaposhta: { secrets_set: true, sender: { name: 'ФОП Коваль' } } };
    renderWithProviders(<DeliveryPage />);
    const tick = await screen.findByRole('checkbox', { name: /Є договір з Новою Поштою/ });
    expect(tick).not.toBeChecked();
    await userEvent.click(tick);
    await userEvent.click(screen.getByRole('button', { name: 'Зберегти відправника' }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toEqual({ sender: { name: 'ФОП Коваль', payment_control: true } });

    await userEvent.click(await screen.findByRole('checkbox', { name: /Є договір з Новою Поштою/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Зберегти відправника' }));
    await waitFor(() => expect(puts).toHaveLength(2));
    expect(puts[1]).toEqual({ sender: { name: 'ФОП Коваль' } });
  });

  it('says what a waybill still lacks', async () => {
    view = { novaposhta: { secrets_set: true, sender: { counterparty_ref: SENDER, name: 'ФОП Коваль' } } };
    renderWithProviders(<DeliveryPage />);
    expect(await screen.findByTestId('delivery-readiness')).toHaveTextContent(
      'Для ТТН ще потрібно: контактна особа, телефон, місто, відділення відправлення.'
    );
  });

  it('clears the key only when asked twice', async () => {
    view = { novaposhta: { secrets_set: true, sender: {} } };
    renderWithProviders(<DeliveryPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Стерти ключ' }));
    expect(puts).toHaveLength(0);
    expect(screen.getByText(/Ефір і сайт перестануть створювати ТТН/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Так, стерти' }));
    await waitFor(() => expect(puts).toEqual([{ api_key: null }]));
    expect(await screen.findByText('Ключа ще немає.')).toBeInTheDocument();
  });

  it('tells a store with no module that ships parcels, instead of an error', async () => {
    posRequest.mockRejectedValueOnce({ response: { status: 404, data: { error: 'Not found' } } });
    renderWithProviders(<DeliveryPage />);
    expect(await screen.findByText(/коли підключено «Прямий ефір» або «Інтернет-магазин»/)).toBeInTheDocument();
  });
});
