// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// ЕФ8: the broadcast's settings on `/admin/live` — read, changed, saved whole,
// and nothing at all on a server or shell that has none.

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@host/test/utils';
import type { LiveBroadcastSettings } from '../types';

const settings = vi.fn<[], Promise<LiveBroadcastSettings>>();
const saveSettings = vi.fn<[Partial<LiveBroadcastSettings>], Promise<LiveBroadcastSettings>>();

vi.mock('../lib/deskApi', async () => {
  const real = await vi.importActual<typeof import('../lib/deskApi')>('../lib/deskApi');
  return {
    ...real,
    deskApi: {
      ...real.deskApi,
      settings: () => settings(),
      saveSettings: (p: Partial<LiveBroadcastSettings>) => saveSettings(p),
    },
  };
});

const { BroadcastSettings } = await import('./BroadcastSettings');
const { holdChoiceText, hoarderChoiceText } = await import('../lib/settingsWords');

const STORED: LiveBroadcastSettings = {
  hold_minutes: 120,
  night_pause: true,
  waitlist_limit: 10,
  paths: { link: true, reserves: true, bot: true },
  frame_claims: false,
  hoarder_lapses: 0,
};

beforeEach(() => {
  settings.mockReset();
  saveSettings.mockReset();
  settings.mockResolvedValue(STORED);
  saveSettings.mockImplementation(async (p) => ({ ...STORED, ...p }) as LiveBroadcastSettings);
});

describe('BroadcastSettings (ЕФ8)', () => {
  it('says the hold and the rule in words', () => {
    expect(holdChoiceText(30)).toBe('30 хвилин');
    expect(holdChoiceText(60)).toBe('1 година');
    expect(holdChoiceText(120)).toBe('2 години');
    expect(holdChoiceText(480)).toBe('8 годин');
    expect(holdChoiceText(1440)).toBe('1 день');
    expect(holdChoiceText(4320)).toBe('3 дні');
    expect(holdChoiceText(7200)).toBe('5 днів');
    expect(holdChoiceText(10080)).toBe('7 днів');
    expect(hoarderChoiceText(0)).toBe('Ніколи — лише вручну');
    expect(hoarderChoiceText(2)).toBe('Після 2 згорілих броней');
  });

  it('saves what changed, whole, and only once something did', async () => {
    const user = userEvent.setup();
    renderWithProviders(<BroadcastSettings />);
    const save = await screen.findByTestId('broadcast-settings-save');
    expect(save).toBeDisabled();

    await user.selectOptions(screen.getByTestId('hold-minutes'), '240');
    await user.click(screen.getByTestId('path-bot'));
    await user.click(screen.getByTestId('frame-claims'));
    await user.selectOptions(screen.getByTestId('hoarder-lapses'), '2');
    await user.click(save);

    await waitFor(() => expect(saveSettings).toHaveBeenCalledTimes(1));
    expect(saveSettings.mock.calls[0]![0]).toEqual({
      ...STORED,
      hold_minutes: 240,
      paths: { link: true, reserves: true, bot: false },
      frame_claims: true,
      hoarder_lapses: 2,
    });
    expect(await screen.findByRole('status')).toHaveTextContent(/Збережено/);
  });

  it('saves the till cart’s hold and «Кошик за ніком» (ЕФ10), and shows neither on a server without them', async () => {
    const user = userEvent.setup();
    settings.mockResolvedValue({ ...STORED, till_hold_minutes: 4320, nick_cart: false });
    const { unmount } = renderWithProviders(<BroadcastSettings />);
    await user.selectOptions(await screen.findByTestId('till-hold-minutes'), '10080');
    await user.click(screen.getByTestId('nick-cart'));
    await user.click(screen.getByTestId('broadcast-settings-save'));
    await waitFor(() => expect(saveSettings).toHaveBeenCalledTimes(1));
    expect(saveSettings.mock.calls[0]![0]).toMatchObject({ till_hold_minutes: 10080, nick_cart: true });
    unmount();
    settings.mockResolvedValue(STORED);
    renderWithProviders(<BroadcastSettings />);
    await screen.findByTestId('broadcast-settings-save');
    expect(screen.queryByTestId('till-hold-minutes')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nick-cart')).not.toBeInTheDocument();
  });

  it('warns when no way to the cart is left', async () => {
    const user = userEvent.setup();
    renderWithProviders(<BroadcastSettings />);
    await user.click(await screen.findByTestId('path-link'));
    await user.click(screen.getByTestId('path-reserves'));
    expect(screen.queryByText(/Усі шляхи вимкнено/)).not.toBeInTheDocument();
    await user.click(screen.getByTestId('path-bot'));
    expect(screen.getByText(/Усі шляхи вимкнено/)).toBeInTheDocument();
  });

  it('shows the server’s refusal in its words', async () => {
    const user = userEvent.setup();
    saveSettings.mockRejectedValue({ response: { status: 400, data: { error: 'Бронь після ефіру — від 15 хвилин до 3 днів.' } } });
    renderWithProviders(<BroadcastSettings />);
    await user.selectOptions(await screen.findByTestId('waitlist-limit'), '3');
    await user.click(screen.getByTestId('broadcast-settings-save'));
    expect(await screen.findByRole('status')).toHaveTextContent('від 15 хвилин до 3 днів');
  });

  it('says a failed read in words and reads again on «Спробувати ще раз», never hiding the section', async () => {
    const user = userEvent.setup();
    settings.mockRejectedValueOnce(new Error('Network Error'));
    renderWithProviders(<BroadcastSettings />);
    await user.click(await screen.findByRole('button', { name: 'Спробувати ще раз' }));
    expect(await screen.findByTestId('broadcast-settings-save')).toBeDisabled();
    expect(settings).toHaveBeenCalledTimes(2);
  });

  it('draws nothing in a shell too old for the desk', async () => {
    const { HostTooOldError } = await import('../lib/hostPlatform');
    settings.mockRejectedValue(new HostTooOldError(['posRequest']));
    const { container } = renderWithProviders(<BroadcastSettings />);
    await waitFor(() => expect(settings).toHaveBeenCalled());
    await waitFor(() => expect(container.querySelector('[data-testid="broadcast-settings"]')).toBeNull());
    expect(screen.queryByRole('button', { name: 'Спробувати ще раз' })).not.toBeInTheDocument();
  });

  it('draws nothing on a server without the settings', async () => {
    settings.mockRejectedValue({ response: { status: 404 } });
    const { container } = renderWithProviders(<BroadcastSettings />);
    await waitFor(() => expect(container.querySelector('[data-testid="broadcast-settings"]')).toBeNull());
  });

  it('draws nothing, and breaks nothing, when the answer is not the settings', async () => {
    settings.mockResolvedValue('<!doctype html><html></html>' as unknown as LiveBroadcastSettings);
    const { container } = renderWithProviders(
      <div>
        <BroadcastSettings />
        <p>поруч</p>
      </div>,
    );
    await waitFor(() => expect(container.querySelector('[data-testid="broadcast-settings"]')).toBeNull());
    expect(screen.getByText('поруч')).toBeInTheDocument();
  });
});
