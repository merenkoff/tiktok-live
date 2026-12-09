// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@host/test/utils';

const posRequest = vi.fn();

vi.mock('@pos/platform', async () => {
  const real = await vi.importActual<typeof import('@pos/platform')>('@pos/platform');
  return {
    ...real,
    api: { posRequest: (...a: unknown[]) => posRequest(...a) },
    getMeta: async () => null,
  };
});

const { ContactsSection } = await import('./ContactsSection');

const PROFILE = {
  available: true,
  kitchen: false,
  logo_url: null,
  address: null,
  phone: '+380 67 123 45 67',
  hours: { '1': { open: '10:00', close: '18:00' } },
  email: null,
  instagram: 'kids.shop',
  facebook: null,
  tiktok: null,
  google_url: null,
  telegram: null,
  viber: null,
};

describe('«Контакти й логотип» on the online store page', () => {
  beforeEach(() => {
    posRequest.mockReset();
  });

  it('saves only the fields the owner changed — never the hours a café card wrote', async () => {
    posRequest.mockImplementation(async (method: string, path: string, body?: Record<string, unknown>) => {
      if (method === 'get' && path === '/store/profile') return PROFILE;
      if (method === 'patch' && path === '/store/profile') {
        return { ...PROFILE, ...body, telegram: 'https://t.me/kids_shop_ua' };
      }
      throw new Error(`unexpected ${method} ${path}`);
    });
    renderWithProviders(<ContactsSection />);
    const save = await screen.findByRole('button', { name: 'Зберегти контакти' });
    expect(save).toBeDisabled();
    expect(screen.getByTestId('contacts-footer')).toHaveTextContent('У підвалі сайту: Instagram');

    await userEvent.type(screen.getByLabelText('Telegram'), '@kids_shop_ua');
    await userEvent.type(screen.getByLabelText('TikTok'), 'kids.shop');
    expect(screen.getByTestId('contacts-footer')).toHaveTextContent('TikTok · Instagram · Telegram');
    await userEvent.click(save);

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Збережено'));
    const patch = posRequest.mock.calls.find(([m]) => m === 'patch');
    expect(patch?.[2]).toEqual({ tiktok: 'kids.shop', telegram: '@kids_shop_ua' });
    // The address the server built is what the field shows now.
    expect(screen.getByLabelText('Telegram')).toHaveValue('https://t.me/kids_shop_ua');
  });

  it('shows the server\'s own sentence when it refuses a link', async () => {
    posRequest.mockImplementation(async (method: string) => {
      if (method === 'get') return PROFILE;
      throw { response: { status: 400, data: { error: 'Viber: вставте посилання-запрошення спільноти чи групи' } } };
    });
    renderWithProviders(<ContactsSection />);
    await userEvent.type(await screen.findByLabelText('Viber'), 'viber://chat');
    await userEvent.click(screen.getByRole('button', { name: 'Зберегти контакти' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Viber: вставте посилання-запрошення');
  });

  it('says so, instead of a form, on a server that cannot keep a shop\'s profile yet', async () => {
    posRequest.mockResolvedValue({ ...PROFILE, available: false });
    renderWithProviders(<ContactsSection />);
    expect(await screen.findByText(/Сервер ще не вміє зберігати контакти/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Зберегти контакти' })).toBeNull();
  });
});
