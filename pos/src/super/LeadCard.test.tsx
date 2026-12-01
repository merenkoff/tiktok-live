// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The lead card (TechDocs/CRM_LEADS.md): a status tap and a note are two
// separate writes, and the answer to the first must not wipe a note the
// super admin is still typing — found by hand on the first live run.

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SuperLeadCard, SuperLeadStore, SuperStoreRow } from './superApi';
import { storeRow } from './testing/storeRow';

const card = (over: Partial<SuperLeadCard> = {}): SuperLeadCard => ({
  id: 7,
  phone: '+380671234567',
  name: 'Олена',
  status: 'new',
  note: '',
  created_at: '2026-10-24T09:00:00Z',
  last_touch_at: '2026-10-24T09:30:00Z',
  touches: 1,
  interest: 'kafe',
  history: [],
  ...over,
});

const getLead = vi.fn<(id: number) => Promise<SuperLeadCard>>();
const patchLead = vi.fn<(id: number, body: { status?: string; note?: string }) => Promise<SuperLeadCard>>();
const listStores = vi.fn<() => Promise<SuperStoreRow[]>>();
const linkLeadStore = vi.fn<(leadId: number, storeId: number) => Promise<SuperLeadCard>>();
const unlinkLeadStore = vi.fn<(leadId: number, storeId: number) => Promise<SuperLeadCard>>();
const createStore = vi.fn<(body: Record<string, unknown>) => Promise<SuperStoreRow>>();

vi.mock('./superApi', async () => {
  const real = await vi.importActual<typeof import('./superApi')>('./superApi');
  return {
    ...real,
    superApi: {
      getLead: (id: number) => getLead(id),
      patchLead: (id: number, body: { status?: string; note?: string }) => patchLead(id, body),
      listStores: () => listStores(),
      linkLeadStore: (leadId: number, storeId: number) => linkLeadStore(leadId, storeId),
      unlinkLeadStore: (leadId: number, storeId: number) => unlinkLeadStore(leadId, storeId),
      createStore: (body: Record<string, unknown>) => createStore(body),
      // «Новий магазин» offers the store groups (СК1); none here.
      storeGroups: () => Promise.resolve([]),
    },
  };
});

const { LeadCard } = await import('./LeadCard');
const { useSuperStores } = await import('./shell/useSuperStores');

afterEach(() => {
  vi.clearAllMocks();
  useSuperStores.getState().reset();
});

describe('LeadCard', () => {
  it('keeps the note being typed when a status change comes back', async () => {
    const user = userEvent.setup();
    getLead.mockResolvedValue(card());
    let answerStatus: (c: SuperLeadCard) => void = () => {};
    patchLead.mockImplementationOnce(
      () => new Promise<SuperLeadCard>((resolve) => (answerStatus = resolve))
    );
    const onSaved = vi.fn();
    render(<LeadCard id={7} onClose={() => {}} onSaved={onSaved} />);

    await user.click(await screen.findByRole('button', { name: 'Зв’язались' }));
    await user.type(screen.getByLabelText('Нотатка'), 'Передзвонити в понеділок');
    answerStatus(card({ status: 'contacted' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ id: 7, status: 'contacted', note: '' }));
    expect(screen.getByLabelText('Нотатка')).toHaveValue('Передзвонити в понеділок');

    patchLead.mockResolvedValueOnce(card({ status: 'contacted', note: 'Передзвонити в понеділок' }));
    await user.click(screen.getByRole('button', { name: 'Зберегти нотатку' }));
    expect(patchLead).toHaveBeenLastCalledWith(7, { note: 'Передзвонити в понеділок' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Зберегти нотатку' })).toBeDisabled());
  });

  it('marks the current status and does not resend it', async () => {
    const user = userEvent.setup();
    getLead.mockResolvedValue(card({ status: 'demo' }));
    render(<LeadCard id={7} onClose={() => {}} onSaved={() => {}} />);
    const demo = await screen.findByRole('button', { name: 'Демо' });
    expect(demo).toHaveAttribute('aria-pressed', 'true');
    await user.click(demo);
    expect(patchLead).not.toHaveBeenCalled();
  });
});

// СА7: the shops a lead turned into, and the two ways to make one.
describe('LeadCard — «Магазин»', () => {
  const linked = (over: Partial<SuperLeadStore> = {}): SuperLeadStore => ({
    id: 9,
    name: 'Шабля',
    slug: 'shablya',
    linked_at: '2026-11-12T10:00:00Z',
    opened_at: '2026-11-12T10:00:00Z',
    first_sale_at: '2026-11-15T12:00:00Z',
    ...over,
  });
  const stores = [
    storeRow({ id: 2, name: 'Демо кафе', slug: 'demo-cafe', vertical: 'cafe', status: 'demo' }),
    storeRow({ id: 9, name: 'Шабля', slug: 'shablya', vertical: 'cafe', status: 'live' }),
    storeRow({ id: 12, name: 'Бутик', slug: 'butyk', vertical: 'clothing', status: 'live' }),
  ];
  const show = (onSaved = vi.fn()) => {
    render(
      <MemoryRouter>
        <LeadCard id={7} onClose={() => {}} onSaved={onSaved} />
      </MemoryRouter>
    );
    return onSaved;
  };

  it('is not drawn where the server does not say which stores a lead has', async () => {
    getLead.mockResolvedValue(card());
    show();
    await screen.findByRole('button', { name: 'Зберегти нотатку' });
    expect(screen.queryByTestId('lead-stores')).toBeNull();
    expect(listStores).not.toHaveBeenCalled();
  });

  it('lists the lead’s shops with how long the first receipt took, each a link to the store', async () => {
    getLead.mockResolvedValue(card({ status: 'client', stores: [linked()] }));
    listStores.mockResolvedValue(stores);
    show();
    const section = await screen.findByTestId('lead-stores');
    expect(within(section).getByRole('link', { name: 'Шабля' })).toHaveAttribute('href', '/super/stores/9');
    expect(section).toHaveTextContent('перший чек за 3 дні');
    expect(within(section).getByRole('button', { name: 'Відкрити ще один' })).toBeInTheDocument();
  });

  it('ties a shop that already exists to the lead, offering only real shops it does not have', async () => {
    const user = userEvent.setup();
    getLead.mockResolvedValue(card({ stores: [] }));
    listStores.mockResolvedValue(stores);
    linkLeadStore.mockResolvedValue(card({ status: 'client', stores: [linked({ first_sale_at: null })] }));
    const onSaved = show();

    const section = await screen.findByTestId('lead-stores');
    expect(section).toHaveTextContent('Ще не клієнт');
    await user.click(await within(section).findByRole('button', { name: 'Прив’язати наявний' }));
    const pick = within(section).getByLabelText('Наявний магазин');
    // No demo: linked to a lead it would make a client whose «перший чек» is a visitor's.
    expect(within(pick).getAllByRole('option').map((o) => o.textContent)).toEqual(['Оберіть магазин…', 'Бутик · butyk', 'Шабля · shablya']);
    expect(within(section).getByRole('button', { name: 'Прив’язати' })).toBeDisabled();
    await user.selectOptions(pick, '9');
    await user.click(within(section).getByRole('button', { name: 'Прив’язати' }));

    expect(linkLeadStore).toHaveBeenCalledWith(7, 9);
    // The lead became a client with it — the list behind the card hears both.
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ id: 7, status: 'client', note: '', stores: [linked({ first_sale_at: null })] }));
    expect(screen.getByRole('button', { name: 'Клієнт' })).toHaveAttribute('aria-pressed', 'true');
    expect(await within(section).findByRole('link', { name: 'Шабля' })).toBeInTheDocument();
    expect(within(section).queryByLabelText('Наявний магазин')).toBeNull();
  });

  it('shows the server’s refusal — a store is one lead’s — and keeps the picker open', async () => {
    const user = userEvent.setup();
    getLead.mockResolvedValue(card({ stores: [] }));
    listStores.mockResolvedValue(stores);
    linkLeadStore.mockRejectedValue(new Error('Магазин уже прив’язано до ліда №3'));
    show();
    const section = await screen.findByTestId('lead-stores');
    await user.click(await within(section).findByRole('button', { name: 'Прив’язати наявний' }));
    await user.selectOptions(within(section).getByLabelText('Наявний магазин'), '9');
    await user.click(within(section).getByRole('button', { name: 'Прив’язати' }));
    expect(await within(section).findByRole('alert')).toHaveTextContent('Магазин уже прив’язано до ліда №3');
    expect(within(section).getByLabelText('Наявний магазин')).toHaveValue('9');
  });

  it('unties a shop only after a question that says what happens to the status', async () => {
    const user = userEvent.setup();
    getLead.mockResolvedValue(card({ status: 'client', stores: [linked()] }));
    listStores.mockResolvedValue(stores);
    // The last link undone: the server put the person back where the link found them.
    unlinkLeadStore.mockResolvedValue(card({ status: 'demo', stores: [] }));
    const onSaved = show();
    const section = await screen.findByTestId('lead-stores');
    await user.click(within(section).getByRole('button', { name: 'Відв’язати' }));
    expect(unlinkLeadStore).not.toHaveBeenCalled();
    expect(screen.getByText('Відв’язати «Шабля» від цього ліда?')).toBeInTheDocument();
    const sheet = screen.getByText('Відв’язати «Шабля» від цього ліда?').closest('[role="dialog"], [role="alertdialog"]') as HTMLElement;
    expect(sheet).toHaveTextContent('повернеться до статусу, який мав до неї');
    await user.click(within(sheet).getByRole('button', { name: 'Відв’язати' }));
    await waitFor(() => expect(unlinkLeadStore).toHaveBeenCalledWith(7, 9));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ id: 7, status: 'demo', note: '', stores: [] }));
    expect(screen.getByRole('button', { name: 'Демо' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('says that the store was opened but not linked, and what to do, when the server could not link it', async () => {
    const user = userEvent.setup();
    getLead.mockResolvedValue(card({ stores: [] }));
    listStores.mockResolvedValue(stores);
    createStore.mockResolvedValue({ ...storeRow({ id: 31, name: 'Кава в Олени', slug: 'kava-v-oleny', vertical: 'cafe', status: 'onboarding' }), lead_linked: false } as SuperStoreRow);
    show();
    const section = await screen.findByTestId('lead-stores');
    await user.click(await within(section).findByRole('button', { name: 'Відкрити магазин' }));
    const dialog = await screen.findByTestId('new-store-dialog');
    await user.type(within(dialog).getByLabelText('Назва'), 'Кава в Олени');
    await user.type(within(dialog).getByLabelText('Логін власника'), 'olena@kava.test');
    await user.type(within(dialog).getByLabelText('Пароль власника'), 'long-enough-pass');
    await user.click(within(dialog).getByRole('button', { name: 'Створити магазин' }));

    expect(await within(section).findByRole('alert')).toHaveTextContent(
      'Магазин «Кава в Олени» відкрито, але прив’язати його до цього ліда не вдалося. Натисніть «Прив’язати наявний»'
    );
    expect(within(section).getByRole('status')).toHaveTextContent('Магазин «Кава в Олени» відкрито.');
    // The flag is the answer's, not the store's: the cache of stores does not carry it.
    expect(useSuperStores.getState().stores?.find((s) => s.id === 31)).not.toHaveProperty('lead_linked');
  });

  it('opens a store for the lead: the form knows the name and the type of business, and the store is linked as it is made', async () => {
    const user = userEvent.setup();
    getLead.mockResolvedValueOnce(card({ stores: [] }));
    listStores.mockResolvedValue(stores);
    const made = storeRow({ id: 31, name: 'Кава в Олени', slug: 'kava-v-oleny', vertical: 'cafe', status: 'onboarding' });
    createStore.mockResolvedValue(made);
    const after = card({ status: 'client', stores: [linked({ id: 31, name: 'Кава в Олени', slug: 'kava-v-oleny', first_sale_at: null })] });
    getLead.mockResolvedValueOnce(after);
    const onSaved = show();

    const section = await screen.findByTestId('lead-stores');
    await user.click(await within(section).findByRole('button', { name: 'Відкрити магазин' }));
    const dialog = await screen.findByTestId('new-store-dialog');
    expect(dialog).toHaveTextContent('Магазин для ліда');
    expect(within(dialog).getByLabelText('Ім’я власника')).toHaveValue('Олена');
    // The lead asked about a café: the café demo is the template.
    expect(within(dialog).getByLabelText('Шаблон')).toHaveValue('2');

    await user.type(within(dialog).getByLabelText('Назва'), 'Кава в Олени');
    await user.type(within(dialog).getByLabelText('Логін власника'), 'olena@kava.test');
    await user.type(within(dialog).getByLabelText('Пароль власника'), 'long-enough-pass');
    await user.click(within(dialog).getByRole('button', { name: 'Створити магазин' }));

    await waitFor(() => expect(createStore).toHaveBeenCalledTimes(1));
    expect(createStore.mock.calls[0][0]).toMatchObject({ name: 'Кава в Олени', template_store_id: 2, owner_name: 'Олена', lead_id: 7 });
    // The card is read again — the server linked the store itself — and says what to hand the owner.
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ id: 7, status: 'client', note: '', stores: after.stores }));
    const handover = within(section).getByRole('status');
    expect(handover).toHaveTextContent('Магазин «Кава в Олени» відкрито.');
    expect(handover).toHaveTextContent('olena@kava.test');
    expect(handover).not.toHaveTextContent('long-enough-pass');
    expect(useSuperStores.getState().stores?.some((s) => s.id === 31)).toBe(true);
  });
});
