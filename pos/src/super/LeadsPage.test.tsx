// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Ліди» since СА7: the list is taken away as a file under its own filters, the
// open card lives in the address (a Telegram message links to it), the line
// about Telegram says what is set up — and none of the new blocks is drawn on a
// server that has no route for it.

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SuperLeadCard, SuperLeadFunnel, SuperLeadList, SuperLeadRow } from './superApi';
import { clearToasts, useToasts } from './ui/toast';

const row = (over: Partial<SuperLeadRow> = {}): SuperLeadRow =>
  ({
    id: 7,
    phone: '+380671234567',
    name: 'Олена',
    status: 'new',
    note: '',
    created_at: '2026-11-24T09:00:00Z',
    last_touch_at: '2026-11-24T09:30:00Z',
    touches: 1,
    interest: 'kafe',
    last: null,
    ...over,
  }) as SuperLeadRow;

const list = (items: SuperLeadRow[]): SuperLeadList =>
  ({ items, total: items.length, counts: { new: items.length, contacted: 0, demo: 0, client: 0, lost: 0 } }) as SuperLeadList;

const listLeads = vi.fn<(filter: Record<string, unknown>) => Promise<SuperLeadList>>();
const getLead = vi.fn<(id: number) => Promise<SuperLeadCard>>();
const leadFunnel = vi.fn<(days: number) => Promise<SuperLeadFunnel>>();
const leadNotify = vi.fn<() => Promise<{ configured: boolean; with_phone: boolean }>>();
const testLeadNotify = vi.fn<() => Promise<void>>();
const exportLeads = vi.fn<(filter: Record<string, unknown>) => Promise<{ blob: Blob; filename: string; rows: number | null; truncated: boolean }>>();
const saveBlob = vi.fn<(blob: Blob, filename: string) => void>();

vi.mock('./superApi', async () => {
  const real = await vi.importActual<typeof import('./superApi')>('./superApi');
  return {
    ...real,
    superApi: {
      listLeads: (f: Record<string, unknown>) => listLeads(f),
      getLead: (id: number) => getLead(id),
      leadFunnel: (days: number) => leadFunnel(days),
      leadNotify: () => leadNotify(),
      testLeadNotify: () => testLeadNotify(),
      exportLeads: (f: Record<string, unknown>) => exportLeads(f),
    },
  };
});
vi.mock('./lib/download', () => ({ saveBlob: (blob: Blob, filename: string) => saveBlob(blob, filename) }));

const { LeadsPage } = await import('./LeadsPage');

const gone = () => Promise.reject(Object.assign(new Error('HTTP 404'), { response: { status: 404 } }));

function Where() {
  const { pathname, search } = useLocation();
  return (
    <output data-testid="where" data-path={pathname}>
      {search}
    </output>
  );
}

/** The browser's «назад» — the phone's back gesture. */
function BrowserBack() {
  const navigate = useNavigate();
  return (
    <button type="button" data-testid="browser-back" onClick={() => navigate(-1)}>
      back
    </button>
  );
}

const show = (address = '/super/leads', before: string[] = []) =>
  render(
    <MemoryRouter initialEntries={[...before, address]}>
      <LeadsPage />
      <Where />
      <BrowserBack />
    </MemoryRouter>
  );

const toasts = () => useToasts.getState().items.map((t) => t.text);

afterEach(() => {
  vi.clearAllMocks();
  clearToasts();
});

describe('LeadsPage', () => {
  it('is the list it was on a server with no funnel and no Telegram route', async () => {
    listLeads.mockResolvedValue(list([row()]));
    leadFunnel.mockImplementation(gone);
    leadNotify.mockImplementation(gone);
    show();
    expect(await screen.findByTestId('lead-row-7')).toHaveTextContent('Олена');
    await waitFor(() => expect(leadNotify).toHaveBeenCalled());
    expect(screen.queryByTestId('lead-funnel')).toBeNull();
    expect(screen.queryByTestId('lead-notify')).toBeNull();
  });

  it('names the lead’s shop in its row', async () => {
    listLeads.mockResolvedValue(
      list([
        row({
          status: 'client',
          stores: [{ id: 31, name: 'Кава в Олени', slug: 'kava', linked_at: '2026-11-25T09:00:00Z', opened_at: '2026-11-25T09:00:00Z', first_sale_at: null }],
        }),
      ])
    );
    leadFunnel.mockImplementation(gone);
    leadNotify.mockImplementation(gone);
    show();
    expect(await screen.findByTestId('lead-row-7')).toHaveTextContent('Кава в Олени');
  });

  it('takes the list away as a file under the filters on screen, and says how many rows left', async () => {
    const user = userEvent.setup();
    listLeads.mockResolvedValue(list([row()]));
    leadFunnel.mockImplementation(gone);
    leadNotify.mockImplementation(gone);
    const blob = new Blob(['x']);
    exportLeads.mockResolvedValueOnce({ blob, filename: 'leads-2026-11-30.csv', rows: 1, truncated: false });
    show('/super/leads?status=new&interest=kafe&q=%D0%BE%D0%BB%D0%B5%D0%BD%D0%B0');
    await screen.findByTestId('lead-row-7');

    await user.click(screen.getByRole('button', { name: 'CSV' }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledWith(blob, 'leads-2026-11-30.csv'));
    expect(exportLeads).toHaveBeenCalledWith({ status: 'new', interest: 'kafe', q: 'олена' });
    expect(toasts()).toEqual(['Вивантажено лідів: 1. Це записано в журналі дій.']);

    // More matched than one file holds: the operator is told, not left to count.
    exportLeads.mockResolvedValueOnce({ blob, filename: 'leads.csv', rows: 5000, truncated: true });
    await user.click(screen.getByRole('button', { name: 'CSV' }));
    await waitFor(() => expect(toasts()).toHaveLength(2));
    expect(toasts()[1]).toMatch(/^У файлі перші 5000 лідів/);

    // Headers the browser would not show: the file is still saved, without a count that is not known.
    clearToasts();
    exportLeads.mockResolvedValueOnce({ blob, filename: 'leads.csv', rows: null, truncated: false });
    await user.click(screen.getByRole('button', { name: 'CSV' }));
    await waitFor(() => expect(toasts()).toEqual(['Ліди вивантажено. Це записано в журналі дій.']));

    exportLeads.mockRejectedValueOnce(new Error('Request failed with status code 500'));
    await user.click(screen.getByRole('button', { name: 'CSV' }));
    await waitFor(() => expect(toasts()).toContain('Не вдалося вивантажити ліди. Спробуйте ще раз.'));
    expect(saveBlob).toHaveBeenCalledTimes(3);
  });

  it('has nothing to export from an empty list', async () => {
    listLeads.mockResolvedValue(list([]));
    leadFunnel.mockImplementation(gone);
    leadNotify.mockImplementation(gone);
    show();
    await screen.findByText('Лідів за цими умовами немає.');
    expect(screen.getByRole('button', { name: 'CSV' })).toBeDisabled();
  });

  it('opens the card the address names, and keeps the open card in the address', async () => {
    const user = userEvent.setup();
    listLeads.mockResolvedValue(list([row(), row({ id: 8, name: 'Тарас', phone: '+380501112233' })]));
    leadFunnel.mockImplementation(gone);
    leadNotify.mockImplementation(gone);
    getLead.mockImplementation(async (id) => ({ ...row({ id, name: id === 7 ? 'Олена' : 'Тарас' }), history: [] }) as unknown as SuperLeadCard);
    show('/super/leads?lead=8');

    // A Telegram message links here: the card is open before anything is tapped.
    const card = await screen.findByRole('dialog', { name: 'Лід' });
    await waitFor(() => expect(within(card).getByRole('heading', { name: 'Тарас' })).toBeInTheDocument());
    expect(getLead).toHaveBeenCalledWith(8);

    await user.click(within(card).getByRole('button', { name: /Закрити/ }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Лід' })).toBeNull());
    expect(screen.getByTestId('where')).toHaveTextContent('');

    await user.click(screen.getByTestId('lead-row-7'));
    await screen.findByRole('dialog', { name: 'Лід' });
    expect(screen.getByTestId('where')).toHaveTextContent('?lead=7');
  });

  it('closes a card opened from the list on «назад», instead of leaving «Ліди»', async () => {
    const user = userEvent.setup();
    listLeads.mockResolvedValue(list([row()]));
    leadFunnel.mockImplementation(gone);
    leadNotify.mockImplementation(gone);
    getLead.mockImplementation(async (id) => ({ ...row({ id }), history: [] }) as unknown as SuperLeadCard);
    // The operator came to «Ліди» from the overview.
    show('/super/leads?status=new', ['/super']);

    await user.click(await screen.findByTestId('lead-row-7'));
    await screen.findByRole('dialog', { name: 'Лід' });
    expect(screen.getByTestId('where')).toHaveTextContent('?status=new&lead=7');

    await user.click(screen.getByTestId('browser-back'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Лід' })).toBeNull());
    expect(screen.getByTestId('where')).toHaveAttribute('data-path', '/super/leads');
    expect(screen.getByTestId('where')).toHaveTextContent('?status=new');

    // The cross goes back the same way: the next «назад» leaves for the overview, not into the card.
    await user.click(screen.getByTestId('lead-row-7'));
    const card = await screen.findByRole('dialog', { name: 'Лід' });
    await user.click(within(card).getByRole('button', { name: /Закрити/ }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Лід' })).toBeNull());
    expect(screen.getByTestId('where')).toHaveTextContent('?status=new');
    await user.click(screen.getByTestId('browser-back'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveAttribute('data-path', '/super'));
  });

  it('keeps the funnel’s window in the address and reads the funnel again for it', async () => {
    const user = userEvent.setup();
    listLeads.mockResolvedValue(list([row()]));
    leadNotify.mockImplementation(gone);
    leadFunnel.mockImplementation(async (days) => ({
      days,
      leads: 4,
      contacted: 2,
      demo: 1,
      client: 1,
      lost: 0,
      with_store: 1,
      selling: 0,
      median_days: { lead_to_store: null, store_to_first_sale: null, lead_to_first_sale: null },
      sources: [],
      interests: [],
      onboarding: { opened: 0, selling: 0, median_days_to_first_sale: null, waiting: [] },
    }));
    show();
    await screen.findByTestId('lead-funnel');
    expect(leadFunnel).toHaveBeenLastCalledWith(90);
    await user.click(screen.getByRole('button', { name: '30 днів' }));
    await waitFor(() => expect(leadFunnel).toHaveBeenLastCalledWith(30));
    expect(screen.getByTestId('where')).toHaveTextContent('?days=30');
    // The list is not read again for it: the window is the funnel's alone.
    expect(listLeads).toHaveBeenCalledTimes(1);
  });

  it('says what to set while Telegram is off, and proves it works when it is on', async () => {
    const user = userEvent.setup();
    listLeads.mockResolvedValue(list([row()]));
    leadFunnel.mockImplementation(gone);
    leadNotify.mockResolvedValueOnce({ configured: false, with_phone: false });
    const first = show();
    const off = await screen.findByTestId('lead-notify');
    expect(off).toHaveTextContent('не налаштовано');
    expect(off).toHaveTextContent('OPS_TELEGRAM_BOT_TOKEN');
    expect(within(off).queryByRole('button')).toBeNull();
    first.unmount();

    leadNotify.mockResolvedValueOnce({ configured: true, with_phone: false });
    show();
    const on = await screen.findByTestId('lead-notify');
    expect(on).toHaveTextContent('увімкнено — без телефону, з посиланням на картку');
    testLeadNotify.mockResolvedValueOnce();
    await user.click(within(on).getByRole('button', { name: 'Надіслати тест' }));
    await waitFor(() => expect(toasts()).toEqual(['Тестове повідомлення надіслано — перевірте чат.']));

    // The server could not reach Telegram: its own sentence is what the operator reads.
    testLeadNotify.mockRejectedValueOnce(new Error('Telegram не прийняв повідомлення: chat not found'));
    await user.click(within(on).getByRole('button', { name: 'Надіслати тест' }));
    await waitFor(() => expect(toasts()).toContain('Telegram не прийняв повідомлення: chat not found'));
  });
});
