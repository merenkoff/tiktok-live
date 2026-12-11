// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Працівники всіх закладів» (СК5): the list, «Додати в магазин», «Це та сама
// людина», the person's switch, one store's row and «Відʼєднати».

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { olya, peopleView } from '../lib/peopleFixtures';

const posRequest = vi.fn();

vi.mock('@pos/platform', async () => {
  const real = await vi.importActual<typeof import('@pos/platform')>('@pos/platform');
  return { ...real, api: { posRequest: (...a: unknown[]) => posRequest(...a) } };
});

const { PeoplePage } = await import('./PeoplePage');
const { renderWithProviders } = await import('@host/test/utils');

const refusal = (status: number, error: string) => Object.assign(new Error(error), { response: { status, data: { error } } });

beforeEach(() => {
  posRequest.mockReset();
});

async function open(view = peopleView()) {
  posRequest.mockResolvedValueOnce(view);
  renderWithProviders(<PeoplePage />);
  await waitFor(() => expect(screen.getByTestId('person-p31')).toBeInTheDocument());
}

describe('PeoplePage', () => {
  it('lists the group’s people with a row per store, in the group’s words', async () => {
    await open();
    expect(posRequest).toHaveBeenCalledWith('get', '/store-group/people');
    expect(screen.getByRole('heading', { level: 2, name: 'Працівники всіх закладів' })).toBeInTheDocument();
    const card = screen.getByTestId('person-p31');
    expect(card).toHaveTextContent('спільний PIN');
    expect(within(card).getByTestId('person-row-101')).toHaveTextContent('«Парк»продавець · закрито 2 розділи каси');
    expect(within(card).getByTestId('person-row-201')).toHaveTextContent('«Кухня»продавець');
    // A store's own employee: no PIN or switch of a person here — that is «Співробітники».
    const petro = screen.getByTestId('person-s102');
    expect(within(petro).queryByRole('button', { name: 'PIN' })).toBeNull();
    expect(within(petro).getByRole('button', { name: 'Додати в магазин' })).toBeInTheDocument();
    // Оля works in both — nowhere to add her.
    expect(within(card).queryByRole('button', { name: 'Додати в магазин' })).toBeNull();
  });

  it('adds a store’s employee to another store with the PIN typed', async () => {
    await open();
    const petro = screen.getByTestId('person-s102');
    fireEvent.click(within(petro).getByRole('button', { name: 'Додати в магазин' }));
    const form = screen.getByTestId('add-form-s102');
    expect(within(form).getByRole('combobox', { name: 'Магазин' })).toHaveValue('9');
    const add = within(form).getByRole('button', { name: 'Додати' });
    expect(add).toBeDisabled();
    fireEvent.change(within(form).getByLabelText('PIN'), { target: { value: '12a34' } });
    expect(within(form).getByLabelText('PIN')).toHaveValue('1234');
    const after = peopleView();
    posRequest.mockResolvedValueOnce({ ...after, pin_changed: false, pin_stores: [{ id: 7, name: 'Парк' }, { id: 9, name: 'Кухня' }] });
    fireEvent.click(add);
    await waitFor(() =>
      expect(screen.getByTestId('people-notice')).toHaveTextContent('Петро тепер працює в «Кухня» — з тим самим PIN.')
    );
    expect(posRequest).toHaveBeenLastCalledWith('post', '/store-group/people/add-to-store', {
      staff_id: 102,
      store_id: 9,
      pin: '1234',
    });
    expect(screen.queryByTestId('add-form-s102')).toBeNull();
  });

  it('says a refused PIN in the server’s words and reads the list again', async () => {
    await open();
    fireEvent.click(within(screen.getByTestId('person-s102')).getByRole('button', { name: 'Додати в магазин' }));
    fireEvent.change(screen.getByLabelText('PIN'), { target: { value: '5555' } });
    posRequest.mockRejectedValueOnce(refusal(409, 'PIN 5555 уже має Ліна в «Кухня»'));
    posRequest.mockResolvedValueOnce(peopleView());
    fireEvent.click(screen.getByRole('button', { name: 'Додати' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('PIN 5555 уже має Ліна в «Кухня»'));
    expect(posRequest).toHaveBeenLastCalledWith('get', '/store-group/people');
  });

  it('makes two stores’ employees one person, and says before the tap when it cannot', async () => {
    await open();
    fireEvent.click(screen.getByTestId('person-pick-p31'));
    fireEvent.click(screen.getByTestId('person-pick-s102'));
    const bar = screen.getByTestId('merge-bar');
    expect(bar).toHaveTextContent('Двоє з них працюють в одному магазині («Парк») — це різні люди');
    expect(within(bar).getByRole('button', { name: 'Це та сама людина' })).toBeDisabled();
    fireEvent.click(screen.getByTestId('person-pick-p31'));
    fireEvent.click(screen.getByTestId('person-pick-s202'));
    fireEvent.click(within(bar).getByRole('button', { name: 'Це та сама людина' }));
    fireEvent.change(within(bar).getByLabelText('PIN для всіх магазинів'), { target: { value: '4321' } });
    posRequest.mockResolvedValueOnce({
      ...peopleView(),
      pin_stores: [
        { id: 9, name: 'Кухня' },
        { id: 7, name: 'Парк' },
      ],
    });
    fireEvent.click(within(bar).getByRole('button', { name: 'Обʼєднати' }));
    await waitFor(() =>
      expect(screen.getByTestId('people-notice')).toHaveTextContent(
        'Петро — тепер одна людина з одним PIN: «Кухня», «Парк».'
      )
    );
    expect(posRequest).toHaveBeenLastCalledWith('post', '/store-group/people/merge', {
      staff_ids: [102, 202],
      pin: '4321',
      display_name: 'Петро',
    });
    expect(screen.queryByTestId('merge-bar')).toBeNull();
  });

  it('keeps the name of the one who is a person already, whichever was ticked first', async () => {
    const view = peopleView([
      olya({ rows: [{ staff_id: 101, store_id: 7, role: 'seller', is_active: true, closed_sections: 0 }] }),
      { person_id: null, display_name: 'Оля К.', is_active: true, has_pin: true, rows: [{ staff_id: 202, store_id: 9, role: 'seller', is_active: true, closed_sections: 0 }] },
    ]);
    await open(view);
    // The store's own row first, the person second: the bar was mounted with the first.
    fireEvent.click(screen.getByTestId('person-pick-s202'));
    fireEvent.click(screen.getByTestId('person-pick-p31'));
    const bar = screen.getByTestId('merge-bar');
    fireEvent.click(within(bar).getByRole('button', { name: 'Це та сама людина' }));
    expect(within(bar).getByLabelText('Імʼя')).toHaveValue('Оля');
    fireEvent.change(within(bar).getByLabelText('PIN для всіх магазинів'), { target: { value: '4321' } });
    posRequest.mockResolvedValueOnce({ ...view, pin_stores: [] });
    fireEvent.click(within(bar).getByRole('button', { name: 'Обʼєднати' }));
    await waitFor(() =>
      expect(posRequest).toHaveBeenLastCalledWith('post', '/store-group/people/merge', {
        staff_ids: [101, 202],
        pin: '4321',
        display_name: 'Оля',
      })
    );
  });

  it('lets the last store’s row of a person be switched on and untied', async () => {
    await open(peopleView([olya({ rows: [{ staff_id: 101, store_id: 7, role: 'seller', is_active: false, closed_sections: 0 }] })]));
    const row = screen.getByTestId('person-row-101');
    expect(within(row).getByRole('button', { name: 'Увімкнути тут' })).toBeEnabled();
    expect(within(row).getByRole('button', { name: 'Відʼєднати' })).toBeInTheDocument();
  });

  it('switches a person off everywhere after a question, and back on', async () => {
    await open();
    const card = screen.getByTestId('person-p31');
    fireEvent.click(within(card).getByRole('button', { name: 'Вимкнути всюди' }));
    expect(card).toHaveTextContent('Людина вийде з усіх кас одразу');
    const off = peopleView([olya({ is_active: false })]);
    posRequest.mockResolvedValueOnce(off);
    fireEvent.click(within(within(card).getByRole('group')).getByRole('button', { name: 'Вимкнути всюди' }));
    await waitFor(() => expect(screen.getByTestId('people-notice')).toHaveTextContent('Оля більше не входить у жодну касу.'));
    expect(posRequest).toHaveBeenLastCalledWith('patch', '/store-group/people/31', { is_active: false });
    const offCard = screen.getByTestId('person-p31');
    expect(offCard).toHaveTextContent('вимкнено всюди');
    posRequest.mockResolvedValueOnce(peopleView([olya()]));
    fireEvent.click(within(offCard).getByRole('button', { name: 'Увімкнути всюди' }));
    await waitFor(() => expect(posRequest).toHaveBeenLastCalledWith('patch', '/store-group/people/31', { is_active: true }));
  });

  it('switches one store off for a person, and unties a store after a question', async () => {
    await open();
    const row = screen.getByTestId('person-row-201');
    posRequest.mockResolvedValueOnce(
      peopleView([olya({ rows: [olya().rows[0], { ...olya().rows[1], is_active: false }] })])
    );
    fireEvent.click(within(row).getByRole('button', { name: 'Вимкнути тут' }));
    await waitFor(() => expect(screen.getByTestId('people-notice')).toHaveTextContent('Оля більше не працює в «Кухня».'));
    expect(posRequest).toHaveBeenLastCalledWith('patch', '/store-group/people/31/stores/9', { is_active: false });
    expect(within(screen.getByTestId('person-row-201')).getByRole('button', { name: 'Увімкнути тут' })).toBeEnabled();

    fireEvent.click(within(screen.getByTestId('person-row-201')).getByRole('button', { name: 'Відʼєднати' }));
    expect(screen.getByTestId('person-p31')).toHaveTextContent('Відʼєднати «Кухня»?');
    posRequest.mockResolvedValueOnce(peopleView());
    fireEvent.click(within(within(screen.getByTestId('person-p31')).getByRole('group')).getByRole('button', { name: 'Відʼєднати' }));
    await waitFor(() => expect(screen.getByTestId('people-notice')).toHaveTextContent('«Кухня» відʼєднано.'));
    expect(posRequest).toHaveBeenLastCalledWith('delete', '/store-group/people/31/stores/9');
  });

  it('gives a person a new PIN and renames them in every store', async () => {
    await open();
    const card = screen.getByTestId('person-p31');
    fireEvent.click(within(card).getByRole('button', { name: 'PIN' }));
    fireEvent.change(within(card).getByLabelText('Новий PIN'), { target: { value: '9876' } });
    posRequest.mockResolvedValueOnce({ ...peopleView(), pin_stores: [{ id: 9, name: 'Кухня' }, { id: 7, name: 'Парк' }] });
    fireEvent.click(within(card).getByRole('button', { name: 'Зберегти' }));
    await waitFor(() =>
      expect(screen.getByTestId('people-notice')).toHaveTextContent('Оля: новий PIN діє в «Кухня», «Парк».')
    );
    expect(posRequest).toHaveBeenLastCalledWith('post', '/store-group/people/31/pin', { pin: '9876' });

    fireEvent.click(within(screen.getByTestId('person-p31')).getByRole('button', { name: 'Перейменувати' }));
    const name = within(screen.getByTestId('rename-form-p31')).getByLabelText('Імʼя');
    fireEvent.change(name, { target: { value: 'Ольга' } });
    posRequest.mockResolvedValueOnce(peopleView([olya({ display_name: 'Ольга' })]));
    fireEvent.click(within(screen.getByTestId('rename-form-p31')).getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(screen.getByTestId('people-notice')).toHaveTextContent('Тепер Ольга — в усіх магазинах.'));
    expect(posRequest).toHaveBeenLastCalledWith('patch', '/store-group/people/31', { display_name: 'Ольга' });
  });

  it('explains a 404 — not the group owner, or the module not connected', async () => {
    posRequest.mockRejectedValueOnce(refusal(404, 'Не знайдено'));
    renderWithProviders(<PeoplePage />);
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('лише власник кількох магазинів — і лише там, де це підключено')
    );
  });

  it('says when there is nobody but the owner', async () => {
    posRequest.mockResolvedValueOnce(peopleView([]));
    renderWithProviders(<PeoplePage />);
    await waitFor(() => expect(screen.getByTestId('people-empty')).toBeInTheDocument());
  });
});
