// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Оплата карткою на сайті»: five blocks, each saving only its own field; the
// answer's view replaces the saved block while the others keep their typing;
// the test link only with test keys; the MCC only from the server's appendix.

import { Link, Route, Routes } from 'react-router-dom';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeAuthResponse, renderWithProviders } from '@host/test/utils';
import { useAuthStore } from '@pos/platform';
import { ACQUIRERS, view } from '../lib/fixtures';
import type { AcquiringView } from '../lib/types';

const posRequest = vi.fn();

vi.mock('@pos/platform', async () => {
  const real = await vi.importActual<typeof import('@pos/platform')>('@pos/platform');
  return { ...real, api: { posRequest: (...a: unknown[]) => posRequest(...a) } };
});

const { SettingsPage } = await import('./SettingsPage');

type Handler = (method: string, path: string, body?: Record<string, unknown>) => unknown;

function serve(first: AcquiringView, onWrite?: Handler) {
  posRequest.mockImplementation(async (method: string, path: string, body?: Record<string, unknown>) => {
    if (method === 'get' && path === '/online-pay/settings') return first;
    if (onWrite) return onWrite(method, path, body);
    throw new Error(`unexpected ${method} ${path}`);
  });
}

const writes = () => posRequest.mock.calls.filter(([m]) => m !== 'get');

async function openPage() {
  renderWithProviders(
    <Routes>
      <Route
        path="/admin/online-pay"
        element={
          <>
            <Link to="/admin/online-store">До інтернет-магазину</Link>
            <SettingsPage />
          </>
        }
      />
      <Route path="/admin/online-store" element={<p>Сторінка магазину</p>} />
    </Routes>,
    { route: '/admin/online-pay' }
  );
  await screen.findByTestId('online-pay-summary');
}

beforeEach(() => {
  posRequest.mockReset();
  act(() => useAuthStore.setState({ auth: makeAuthResponse({ store: { slug: 'kids' } as never }), isAuthenticated: true }));
});

afterEach(() => {
  act(() => useAuthStore.setState({ auth: null, isAuthenticated: false }));
});

describe('«Оплата карткою на сайті»', () => {
  it('says why card payment is not offered and keeps the switch off until LiqPay accepts the keys', async () => {
    serve(view());
    await openPage();
    expect(screen.getByTestId('online-pay-summary')).toHaveTextContent('немає ключів LiqPay');
    const block = screen.getByTestId('online-pay-switch');
    expect(within(block).getByRole('checkbox')).toBeDisabled();
    expect(within(block).getByText(/після того, як LiqPay прийме ключі/)).toBeInTheDocument();
    expect(screen.queryByTestId('online-pay-test-link')).toBeNull();
  });

  it('saves the keys alone, shows the server\'s notice, and keeps what is typed in another block', async () => {
    const saved = view({ secrets_set: true, public_key: 'sandbox_i…01', testing: true, test_token: 'T'.repeat(24), notice: 'Нові ключі збережено. Оплату вимкнено.' });
    serve(view(), (method, path) => {
      if (method === 'patch' && path === '/online-pay/settings') return saved;
      throw new Error(`unexpected ${method} ${path}`);
    });
    await openPage();
    // Typed in another block first: it must survive the keys' save.
    await userEvent.click(screen.getByLabelText(/Під час видачі на касі/));
    await userEvent.type(screen.getByLabelText('Публічний ключ (public_key)'), 'sandbox_i01');
    await userEvent.type(screen.getByLabelText('Приватний ключ (private_key)'), 'sandbox_p01');
    expect(screen.getByTestId('online-pay-unsaved')).toHaveTextContent('ключі LiqPay, коли пробивається чек');
    await userEvent.click(screen.getByRole('button', { name: 'Зберегти ключі' }));

    await waitFor(() => expect(screen.getByText('Нові ключі збережено. Оплату вимкнено.')).toBeInTheDocument());
    expect(writes()).toEqual([['patch', '/online-pay/settings', { public_key: 'sandbox_i01', private_key: 'sandbox_p01' }]]);
    expect(screen.getByLabelText('Публічний ключ (public_key)')).toHaveValue('');
    expect(screen.getByLabelText(/Під час видачі на касі/)).toBeChecked();
    expect(screen.getByTestId('online-pay-unsaved')).toHaveTextContent('коли пробивається чек');
    // Test keys: the test link, on the store's own address.
    expect(screen.getByTestId('online-pay-test-link')).toHaveTextContent(
      `https://shop.the-live.shop/kids/?pay_test=${'T'.repeat(24)}`
    );
  });

  it('checks the stored keys and lets the switch go on', async () => {
    const checked = view({ secrets_set: true, public_key: 'i1…01', checked_at: '2026-12-28T10:00:00Z' });
    serve(view({ secrets_set: true, public_key: 'i1…01' }), (method, path, body) => {
      if (method === 'post' && path === '/online-pay/settings/check') return checked;
      if (method === 'patch') return { ...checked, ...body, ready: true };
      throw new Error(`unexpected ${method} ${path}`);
    });
    await openPage();
    expect(screen.getByTestId('online-pay-keys')).toHaveTextContent('Ще не перевірено');
    await userEvent.click(screen.getByRole('button', { name: 'Перевірити ключі' }));
    await waitFor(() => expect(screen.getByTestId('online-pay-keys')).toHaveTextContent('LiqPay прийняв їх 28.12.2026'));

    const toggle = within(screen.getByTestId('online-pay-switch')).getByRole('checkbox');
    expect(toggle).toBeEnabled();
    await userEvent.click(toggle);
    await userEvent.click(within(screen.getByTestId('online-pay-switch')).getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(screen.getByTestId('online-pay-summary')).toHaveTextContent('Покупці бачать оплату карткою'));
    expect(writes().at(-1)).toEqual(['patch', '/online-pay/settings', { enabled: true }]);
  });

  it('shows the server\'s refusal of the switch as it is', async () => {
    serve(view({ secrets_set: true, checked_at: '2026-12-28T10:00:00Z' }), () => {
      throw { response: { status: 409, data: { error: 'Оплата карткою на сайті поки не працює в магазині з другою касою.', code: 'second_register' } } };
    });
    await openPage();
    const block = screen.getByTestId('online-pay-switch');
    await userEvent.click(within(block).getByRole('checkbox'));
    await userEvent.click(within(block).getByRole('button', { name: 'Зберегти' }));
    expect(await within(block).findByRole('alert')).toHaveTextContent('поки не працює в магазині з другою касою');
  });

  it('chooses the MCC only from the server\'s appendix and sends the whole note', async () => {
    serve(view(), (method, path, body) => {
      if (method === 'patch') return view({ programs: (body as { programs: object }).programs });
      throw new Error(`unexpected ${method} ${path}`);
    });
    await openPage();
    const block = screen.getByTestId('online-pay-child-cards');
    const select = within(block).getByLabelText('MCC магазину — як у кабінеті банку');
    expect(within(select).getAllByRole('option').map((o) => o.getAttribute('value'))).toEqual(['', '5641', '5651', '5661']);
    await userEvent.selectOptions(select, '5641');
    await userEvent.type(within(block).getByLabelText('Коли перевірили в банку'), '2026-12-20');
    await userEvent.click(within(block).getByLabelText('Приймаємо картки дитячих виплат'));
    expect(within(block).getByLabelText('Старі картки «Пакунок малюка»')).toBeInTheDocument();
    await userEvent.click(within(block).getByRole('button', { name: 'Зберегти' }));

    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      'patch',
      '/online-pay/settings',
      { programs: { mcc: '5641', mcc_checked_on: '2026-12-20', child_cards: true } },
    ]);
    await waitFor(() => expect(within(block).getByText('Збережено.')).toBeInTheDocument());
  });

  it('shows a stored code the appendix no longer holds, said so', async () => {
    serve(view({ programs: { mcc: '5999', mcc_checked_on: '2026-01-10' } }));
    await openPage();
    const select = within(screen.getByTestId('online-pay-child-cards')).getByLabelText('MCC магазину — як у кабінеті банку');
    expect(select).toHaveValue('5999');
    expect(within(select).getByRole('option', { name: '5999 — немає в додатку 1' })).toBeInTheDocument();
  });

  it('asks before leaving with something unsaved', async () => {
    serve(view());
    await openPage();
    await userEvent.click(screen.getByLabelText(/Під час видачі на касі/));
    await userEvent.click(screen.getByRole('link', { name: 'До інтернет-магазину' }));
    const sheet = await screen.findByTestId('online-pay-leave');
    expect(sheet).toHaveTextContent('Не збережено: коли пробивається чек');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Піти без збереження' }));
    expect(await screen.findByText('Сторінка магазину')).toBeInTheDocument();
  });

  it('takes the keys away only after a question', async () => {
    serve(view({ secrets_set: true, public_key: 'i1…01', checked_at: '2026-12-28T10:00:00Z', enabled: true }), (method, path, body) => {
      if (method === 'patch') return view();
      throw new Error(`unexpected ${method} ${path} ${JSON.stringify(body)}`);
    });
    await openPage();
    await userEvent.click(screen.getByRole('button', { name: 'Прибрати ключі' }));
    expect(writes()).toHaveLength(0);
    await userEvent.click(within(await screen.findByTestId('online-pay-clear')).getByRole('button', { name: 'Прибрати' }));
    await waitFor(() => expect(writes()).toEqual([['patch', '/online-pay/settings', { public_key: null, private_key: null }]]));
    expect(await screen.findByText('Ключі прибрано, оплату вимкнено.')).toBeInTheDocument();
  });

  it('shows no choice of an acquirer on a server that knows LiqPay alone', async () => {
    serve(view());
    await openPage();
    expect(screen.queryByTestId('online-pay-acquirer')).toBeNull();
    expect(screen.queryByLabelText('Токен (X-Token)')).toBeNull();
  });

  it('moves the store to plata by mono: the token, what it is, and what the move takes away', async () => {
    const was = view({
      acquirers: ACQUIRERS,
      secrets_set: true,
      public_key: 'i1…01',
      checked_at: '2026-12-28T10:00:00Z',
      enabled: true,
      ready: true,
    });
    const now = view({ acquirers: ACQUIRERS, provider: 'mono', title: 'plata by mono', secrets_set: true, notice: 'Токен plata by mono збережено.' });
    serve(was, (method, path) => {
      if (method === 'patch' && path === '/online-pay/settings') return now;
      throw new Error(`unexpected ${method} ${path}`);
    });
    await openPage();
    const block = screen.getByTestId('online-pay-keys');
    await userEvent.click(within(block).getByLabelText('plata by mono'));
    expect(within(block).queryByLabelText('Публічний ключ (public_key)')).toBeNull();
    expect(block).toHaveTextContent('Після збереження ключі LiqPay буде прибрано, оплата вимкнеться до перевірки');
    expect(block).toHaveTextContent('Не вмикайте фіскалізацію для цього еквайрингу в monobank');

    const token = within(block).getByLabelText('Токен (X-Token)');
    expect(token).toHaveAttribute('type', 'password');
    await userEvent.type(token, 'tok-real');
    const save = within(block).getByRole('button', { name: 'Зберегти ключі' });
    expect(save).toBeDisabled();
    await userEvent.click(within(block).getByLabelText(/^Справжній/));
    expect(save).toBeEnabled();
    await userEvent.click(save);

    await waitFor(() => expect(screen.getByText('Токен plata by mono збережено.')).toBeInTheDocument());
    expect(writes()).toEqual([['patch', '/online-pay/settings', { provider: 'mono', token: 'tok-real', testing: false }]]);
    expect(within(block).getByLabelText('Токен (X-Token)')).toHaveValue('');
    expect(screen.getByTestId('online-pay-summary')).toHaveTextContent('ключі не перевірено');
  });
});
