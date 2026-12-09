// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Співробітники» gives the café's marketer (track МР): the role is offered only
// where the store's vertical carries it, a new marketer is sent with its role,
// becoming one takes a new six-digit PIN, and the server's refusal is shown in
// its own words.

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '../../hooks/useAuth';
import { posApiBase } from '../../lib/urls';
import { server } from '../../test/msw/server';
import { makeAuthResponse, renderWithProviders } from '../../test/utils';
import { StaffPage } from './StaffPage';

const url = (path: string) => `${posApiBase()}${path}`;

const STAFF = [
  { id: 1, store_id: 1, role: 'owner', display_name: 'Олена', login: 'owner@cafe.shop', is_active: true, has_pin: false, created_at: '' },
  { id: 2, store_id: 1, role: 'seller', display_name: 'Ігор', login: null, is_active: true, has_pin: true, created_at: '' },
  { id: 3, store_id: 1, role: 'marketer', display_name: 'Оля', login: null, is_active: true, has_pin: true, created_at: '' },
];

function signIn(staffRoles?: string[]) {
  useAuthStore.setState({
    auth: makeAuthResponse({ store: { vertical: { id: 'cafe', dishFacts: true, staffRoles } } as never }),
  } as never);
}

function serve(onWrite: (method: string, path: string, body: unknown) => Response | void) {
  server.use(
    http.get(url('/staff'), () => HttpResponse.json(STAFF)),
    http.get(url('/staff/pin-lock'), () => HttpResponse.json({ failed_count: 0, locked_until: null, blocked: false })),
    http.post(url('/staff'), async ({ request }) => onWrite('POST', '/staff', await request.json()) ?? HttpResponse.json({ id: 9 }, { status: 201 })),
    http.patch(url('/staff/:id'), async ({ request, params }) =>
      onWrite('PATCH', `/staff/${String(params.id)}`, await request.json()) ?? HttpResponse.json({ ok: true })
    )
  );
}

import { mayChangePin, needsLongPin } from './staffPerson';

describe('StaffPage — the café marketer', () => {
  afterEach(() => {
    useAuthStore.setState({ auth: null } as never);
    vi.restoreAllMocks();
  });

  it('labels each role and offers «Маркетолог» only where the vertical carries it', async () => {
    serve(() => undefined);
    signIn(['marketer']);
    renderWithProviders(<StaffPage />);
    expect(await screen.findByText('маркетолог')).toBeInTheDocument();
    expect(screen.getByText('PIN-вхід у кабінет · активний')).toBeInTheDocument();
    expect(screen.getByTestId('staff-role')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Зробити маркетологом' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Зробити продавцем' })).toBeInTheDocument();
  });

  it('asks a boutique nothing about roles', async () => {
    serve(() => undefined);
    signIn(undefined);
    renderWithProviders(<StaffPage />);
    expect(await screen.findByText('Ігор')).toBeInTheDocument();
    expect(screen.queryByTestId('staff-role')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Зробити маркетологом' })).not.toBeInTheDocument();
  });

  it('adds a marketer with its role, and shows the server’s refusal in its words', async () => {
    const writes: Array<{ method: string; body: unknown }> = [];
    let refuse = true;
    serve((method, _path, body) => {
      writes.push({ method, body });
      if (refuse) {
        refuse = false;
        return HttpResponse.json({ error: 'Такий PIN уже має інший співробітник — оберіть інший' }, { status: 409 });
      }
    });
    signIn(['marketer']);
    renderWithProviders(<StaffPage />);
    await screen.findByText('Ігор');

    fireEvent.change(screen.getByLabelText('Імʼя'), { target: { value: 'Марк' } });
    fireEvent.change(screen.getByTestId('staff-role'), { target: { value: 'marketer' } });
    fireEvent.change(screen.getByLabelText('PIN'), { target: { value: '246802' } });
    fireEvent.click(screen.getByRole('button', { name: 'Додати' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Такий PIN уже має інший співробітник');
    expect(writes[0]).toEqual({ method: 'POST', body: { display_name: 'Марк', pin: '246802', role: 'marketer' } });

    fireEvent.click(screen.getByRole('button', { name: 'Додати' }));
    await waitFor(() => expect(writes).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('makes a seller a marketer only with a new PIN', async () => {
    const writes: Array<{ path: string; body: unknown }> = [];
    serve((_method, path, body) => {
      writes.push({ path, body });
    });
    signIn(['marketer']);
    const ask = vi.spyOn(window, 'prompt').mockReturnValueOnce(null).mockReturnValueOnce('864200');
    renderWithProviders(<StaffPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Зробити маркетологом' }));
    expect(writes).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Зробити маркетологом' }));
    await waitFor(() => expect(writes).toEqual([{ path: '/staff/2', body: { role: 'marketer', pin: '864200' } }]));
    expect(ask).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole('button', { name: 'Зробити продавцем' }));
    await waitFor(() => expect(writes[1]).toEqual({ path: '/staff/3', body: { role: 'seller' } }));
  });
});

describe('StaffPage — «Доступ до каси» (TechDocs/POS_STAFF_SECTIONS.md)', () => {
  const CASHIERS = [
    { id: 1, store_id: 1, role: 'owner', display_name: 'Олена', login: 'owner@cafe.shop', is_active: true, has_pin: false, blocked_sections: [], created_at: '' },
    { id: 2, store_id: 1, role: 'seller', display_name: 'Ігор', login: null, is_active: true, has_pin: true, blocked_sections: [], created_at: '' },
    { id: 4, store_id: 1, role: 'seller', display_name: 'Марта', login: null, is_active: true, has_pin: true, blocked_sections: ['customers', 'returns'], created_at: '' },
  ];

  function serveCashiers(writes: Array<{ path: string; body: unknown }>) {
    server.use(
      http.get(url('/staff'), () => HttpResponse.json(CASHIERS)),
      http.get(url('/staff/pin-lock'), () => HttpResponse.json({ failed_count: 0, locked_until: null, blocked: false })),
      http.patch(url('/staff/:id'), async ({ request, params }) => {
        const body = (await request.json()) as { blocked_sections: string[] };
        writes.push({ path: `/staff/${String(params.id)}`, body });
        return HttpResponse.json({ ok: true, blocked_sections: body.blocked_sections });
      })
    );
  }

  afterEach(() => {
    useAuthStore.setState({ auth: null } as never);
  });

  it('says under each cashier what is closed, and offers «Доступ» to sellers only', async () => {
    serveCashiers([]);
    signIn();
    renderWithProviders(<StaffPage />);
    expect(await screen.findByTestId('staff-closed')).toHaveTextContent('Закрито:КлієнтиЧеки');
    expect(screen.getByText('Уся каса відкрита')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Доступ' })).toHaveLength(2);
  });

  it('a tap closes a section on the preview rail at once, «Каса» never closes, and one save sends the list', async () => {
    const writes: Array<{ path: string; body: unknown }> = [];
    serveCashiers(writes);
    signIn();
    renderWithProviders(<StaffPage />);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Доступ' }))[0]);

    const dialog = await screen.findByTestId('staff-access');
    expect(dialog).toHaveTextContent('Що бачить Ігор на касі');
    const preview = () => screen.getAllByTestId('rail-preview-item').map((el) => el.textContent);
    expect(preview()).toContain('Клієнти');

    const till = screen.getByTestId('section-catalog-checkout');
    expect(till).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(till);
    expect(till).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(screen.getByTestId('section-customers'));
    expect(screen.getByTestId('section-customers')).toHaveAttribute('aria-checked', 'false');
    expect(preview()).not.toContain('Клієнти');
    expect(preview()).toContain('Каса');
    expect(screen.getByTestId('staff-access-count')).toHaveTextContent('Закрито розділів: 1');

    fireEvent.click(screen.getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(writes).toEqual([{ path: '/staff/2', body: { blocked_sections: ['customers'] } }]));
    await waitFor(() => expect(screen.queryByTestId('staff-access')).toBeNull());
    expect(screen.getAllByTestId('staff-closed')[0]).toHaveTextContent('Клієнти');
  });

  it('«Як у…» copies another cashier\'s access, «Відкрити все» opens everything, and nothing changed saves nothing', async () => {
    serveCashiers([]);
    signIn();
    renderWithProviders(<StaffPage />);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Доступ' }))[0]);
    await screen.findByTestId('staff-access');

    expect(screen.getByRole('button', { name: 'Зберегти' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Доступ як у'), { target: { value: '4' } });
    expect(screen.getByTestId('section-customers')).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('section-returns')).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('button', { name: 'Зберегти' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Відкрити все' }));
    expect(screen.getByTestId('section-customers')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('staff-access-count')).toHaveTextContent('Уся каса відкрита');
    expect(screen.getByRole('button', { name: 'Зберегти' })).toBeDisabled();
  });
});

// A row tied to a store group's person (СК5): one PIN for every store the
// person works in, changed only by the owner of all of them, and a person
// switched off everywhere comes back only all at once.
describe('StaffPage — a person of several stores', () => {
  const PARK = { id: 7, name: 'Парк' };
  const KITCHEN = { id: 9, name: 'Кухня' };
  const TIED = [
    { id: 1, store_id: 7, role: 'owner', display_name: 'Олена', login: 'owner@cafe.shop', is_active: true, has_pin: true, person: { id: 30, is_active: true, stores: [PARK, KITCHEN] } },
    { id: 2, store_id: 7, role: 'seller', display_name: 'Оля', login: null, is_active: true, has_pin: true, person: { id: 31, is_active: true, stores: [KITCHEN, PARK] } },
    { id: 3, store_id: 7, role: 'seller', display_name: 'Петро', login: null, is_active: false, has_pin: true, person: { id: 32, is_active: false, stores: [PARK] } },
    { id: 4, store_id: 7, role: 'seller', display_name: 'Ігор', login: null, is_active: true, has_pin: true, person: null },
  ];
  const group = { id: 3, name: 'Пульчинелла', stores: [{ ...PARK, slug: 'park', vertical: 'cafe' }, { ...KITCHEN, slug: 'kitchen', vertical: 'cafe' }] };

  function serveTied(pins: Array<{ id: string; body: unknown }>) {
    server.use(
      http.get(url('/staff'), () => HttpResponse.json(TIED)),
      http.get(url('/staff/pin-lock'), () => HttpResponse.json({ failed_count: 0, locked_until: null, blocked: false })),
      http.post(url('/staff/:id/pin'), async ({ request, params }) => {
        pins.push({ id: String(params.id), body: await request.json() });
        return HttpResponse.json({ ok: true, shared_stores: params.id === '2' ? [KITCHEN, PARK] : null });
      })
    );
  }

  afterEach(() => {
    useAuthStore.setState({ auth: null } as never);
    vi.restoreAllMocks();
  });

  it('marks the shared PIN, switches off only here, and says where a new PIN opens a till', async () => {
    const pins: Array<{ id: string; body: unknown }> = [];
    serveTied(pins);
    useAuthStore.setState({ auth: makeAuthResponse({ store_group: group }) } as never);
    renderWithProviders(<StaffPage />);
    const olya = await screen.findByTestId('staff-2');
    expect(olya).toHaveTextContent('PIN спільний: «Кухня», «Парк»');
    expect(within(olya).getByRole('button', { name: 'Вимкнути тут' })).toBeInTheDocument();
    // A store's own employee: as before.
    const ihor = screen.getByTestId('staff-4');
    expect(ihor).not.toHaveTextContent('PIN спільний');
    expect(within(ihor).getByRole('button', { name: 'Вимкнути' })).toBeInTheDocument();
    // The owner's own row names no shared PIN — the owner's PIN is not this page's.
    expect(screen.getByTestId('staff-1')).not.toHaveTextContent('PIN спільний');

    vi.spyOn(window, 'prompt').mockReturnValue('4321');
    fireEvent.click(within(olya).getByRole('button', { name: 'PIN' }));
    await waitFor(() =>
      expect(screen.getByTestId('staff-pin-notice')).toHaveTextContent('Оля: новий PIN діє в «Кухня», «Парк».')
    );
    expect(pins).toEqual([{ id: '2', body: { pin: '4321' } }]);
  });

  it('asks six digits for a person who is a marketer in another store, and offers the PIN to a login that says nothing of groups', () => {
    const row = { id: 2, role: 'seller', display_name: 'Оля', person: { id: 31, is_active: true, stores: [], marketer: true } } as never;
    expect(needsLongPin(row)).toBe(true);
    expect(needsLongPin({ id: 4, role: 'seller', display_name: 'Ігор', person: null } as never)).toBe(false);
    const cached = makeAuthResponse({});
    delete (cached as { store_group?: unknown }).store_group;
    expect(mayChangePin(row, cached)).toBe(true);
    expect(mayChangePin(row, makeAuthResponse({ store_group: null }))).toBe(false);
    expect(mayChangePin(row, null)).toBe(false);
  });

  it('shows a person switched off everywhere without the row’s own «Увімкнути»', async () => {
    serveTied([]);
    useAuthStore.setState({ auth: makeAuthResponse({ store_group: group }) } as never);
    renderWithProviders(<StaffPage />);
    const petro = await screen.findByTestId('staff-3');
    expect(petro).toHaveTextContent('вимкнено в усіх магазинах');
    expect(within(petro).queryByRole('button', { name: 'Увімкнути' })).toBeNull();
  });

  it('offers a co-owner no PIN of a person — only the owner of all their stores changes it', async () => {
    serveTied([]);
    useAuthStore.setState({ auth: makeAuthResponse({ store_group: null }) } as never);
    renderWithProviders(<StaffPage />);
    const olya = await screen.findByTestId('staff-2');
    expect(within(olya).queryByRole('button', { name: 'PIN' })).toBeNull();
    expect(olya).toHaveTextContent('PIN змінює власник усіх магазинів, де працює ця людина');
    expect(within(screen.getByTestId('staff-4')).getByRole('button', { name: 'PIN' })).toBeInTheDocument();
  });
});
