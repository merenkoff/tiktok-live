// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// A store's storefront domains (ІМ6): adding one as typed, making it primary
// only after a question that says what it does, taking it off, the server's
// refusal in its own words, and a server older than ІМ6.

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { superApi, type SuperStoreDomain } from '../superApi';
import { storeRow } from '../testing/storeRow';
import { ToastHost } from '../ui/ToastHost';
import { clearToasts } from '../ui/toast';
import { StoreDomains } from './StoreDomains';

const STORE = storeRow({ id: 5, name: 'Бутик', slug: 'boutique' });
const domain = (id: number, host: string, is_primary = false): SuperStoreDomain => ({
  id,
  host,
  is_primary,
  created_at: '2026-12-02T10:00:00.000Z',
});

function open(domains: SuperStoreDomain[]) {
  vi.spyOn(superApi, 'storeDomains').mockResolvedValue(domains);
  render(
    <>
      <StoreDomains store={STORE} />
      <ToastHost />
    </>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  clearToasts();
});

describe('«Домени вітрини»', () => {
  it('says the storefront lives on the shared address and adds a domain as typed', async () => {
    const user = userEvent.setup();
    open([]);
    expect(await screen.findByText(/Вітрина живе на shop\.the-live\.shop\/boutique/)).toBeInTheDocument();
    const add = vi.spyOn(superApi, 'addStoreDomain').mockResolvedValue([domain(1, 'myshop.com.ua')]);
    await user.type(screen.getByLabelText('Новий домен'), 'https://MyShop.com.ua/');
    await user.click(screen.getByRole('button', { name: 'Додати' }));
    expect(add).toHaveBeenCalledWith(5, 'https://MyShop.com.ua/');
    expect(await screen.findByTestId('domain-myshop.com.ua')).toHaveTextContent('додатковий');
    expect(screen.getByLabelText('Новий домен')).toHaveValue('');
    expect(screen.getByText(/Основного домену немає/)).toBeInTheDocument();
  });

  it('makes a domain primary only after a question that says where the shared address will lead', async () => {
    const user = userEvent.setup();
    open([domain(1, 'myshop.com.ua')]);
    const set = vi.spyOn(superApi, 'setPrimaryDomain').mockResolvedValue([domain(1, 'myshop.com.ua', true)]);
    await user.click(await screen.findByRole('button', { name: 'Зробити основним' }));
    expect(await screen.findByText(/shop\.the-live\.shop\/boutique та інших доменів вестимуть на myshop\.com\.ua/)).toBeInTheDocument();
    expect(set).not.toHaveBeenCalled();
    await user.click(screen.getByTestId('confirm-sheet-ok'));
    await waitFor(() => expect(set).toHaveBeenCalledWith(5, 1, true));
    expect(await screen.findByText(/Вітрина живе на myshop\.com\.ua/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Відкрити вітрину' })).toHaveAttribute('href', 'https://myshop.com.ua/');
  });

  it('shows the server\'s refusal in its own words and keeps what was typed', async () => {
    const user = userEvent.setup();
    open([]);
    vi.spyOn(superApi, 'addStoreDomain').mockRejectedValue({
      isAxiosError: true,
      response: { status: 409, data: { error: 'myshop.com.ua уже прив\'язано до магазину «Інший»' } },
    });
    await user.type(await screen.findByLabelText('Новий домен'), 'myshop.com.ua');
    await user.click(screen.getByRole('button', { name: 'Додати' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('уже прив\'язано до магазину «Інший»');
    expect(screen.getByLabelText('Новий домен')).toHaveValue('myshop.com.ua');
  });

  it('removes a domain after a question', async () => {
    const user = userEvent.setup();
    open([domain(1, 'myshop.com.ua', true)]);
    const remove = vi.spyOn(superApi, 'removeStoreDomain').mockResolvedValue([]);
    await user.click(await screen.findByRole('button', { name: 'Прибрати' }));
    expect(await screen.findByText(/Це основний домен/)).toBeInTheDocument();
    await user.click(screen.getByTestId('confirm-sheet-ok'));
    await waitFor(() => expect(remove).toHaveBeenCalledWith(5, 1));
    await waitFor(() => expect(screen.queryByTestId('domain-myshop.com.ua')).not.toBeInTheDocument());
  });

  it('says so on a server older than ІМ6', async () => {
    vi.spyOn(superApi, 'storeDomains').mockRejectedValue({ isAxiosError: true, response: { status: 404, data: {} } });
    render(<StoreDomains store={STORE} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Сервер ще не знає доменів вітрини');
  });
});
