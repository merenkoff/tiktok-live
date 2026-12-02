// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Гості → база людей транспорту» on a store's page (TechDocs/POS_PEOPLE_SHARE.md):
// hidden on a server without it, saved on its own, a town only in Latin, and a
// word when the server is not set up to send.

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SuperPeopleShare } from '../superApi';
import { PeopleShareForm } from './PeopleShareForm';

const peopleShare = vi.fn<(id: number) => Promise<SuperPeopleShare>>();
const setPeopleShare = vi.fn<(id: number, body: Record<string, unknown>) => Promise<SuperPeopleShare>>();

vi.mock('../superApi', async () => {
  const real = await vi.importActual<typeof import('../superApi')>('../superApi');
  return {
    ...real,
    superApi: {
      peopleShare: (id: number) => peopleShare(id),
      setPeopleShare: (id: number, body: Record<string, unknown>) => setPeopleShare(id, body),
    },
  };
});

const off: SuperPeopleShare = {
  people_share: false,
  people_share_at: null,
  people_city: null,
  export_configured: true,
  guests_30d: 0,
};

describe('PeopleShareForm', () => {
  beforeEach(() => {
    peopleShare.mockReset();
    setPeopleShare.mockReset();
  });

  it('shows nothing on a server without the switch', async () => {
    peopleShare.mockRejectedValue(new Error('404'));
    const { container } = render(<PeopleShareForm storeId={7} />);
    await waitFor(() => expect(peopleShare).toHaveBeenCalledWith(7));
    expect(container).toBeEmptyDOMElement();
  });

  it('switches it on with the town and saves on its own', async () => {
    peopleShare.mockResolvedValue(off);
    setPeopleShare.mockResolvedValue({ ...off, people_share: true, people_city: 'Malyn', people_share_at: '2026-12-02T10:00:00Z' });
    const user = userEvent.setup();
    render(<PeopleShareForm storeId={7} />);

    const save = await screen.findByRole('button', { name: 'Зберегти' });
    expect(save).toBeDisabled();
    await user.click(screen.getByRole('checkbox'));
    await user.type(screen.getByPlaceholderText('Malyn'), 'Малин');
    expect(save).toBeDisabled();
    await user.clear(screen.getByPlaceholderText('Malyn'));
    await user.type(screen.getByPlaceholderText('Malyn'), 'Malyn');
    await user.click(save);

    await waitFor(() => expect(setPeopleShare).toHaveBeenCalledWith(7, { people_share: true, people_city: 'Malyn' }));
    expect(await screen.findByText(/Увімкнено з/)).toBeInTheDocument();
  });

  it('says when the server keeps the marks but sends nothing', async () => {
    peopleShare.mockResolvedValue({ ...off, people_share: true, people_city: 'Malyn', export_configured: false, guests_30d: 12 });
    render(<PeopleShareForm storeId={7} />);
    expect(await screen.findByText(/Гостей з міткою за 30 днів: 12/)).toBeInTheDocument();
    expect(screen.getByText(/нікуди не йдуть/)).toBeInTheDocument();
  });
});
