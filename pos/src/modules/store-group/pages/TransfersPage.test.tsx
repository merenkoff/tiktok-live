// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Переміщення» (СК6): where to, the goods and their quantities, the preview
// with a line that waits for «зв’язати» or «створити копію», the move with a
// key kept after no answer, and «Скасувати» on the last transfers.

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TARGET, goodsRow, transferLine, transferSummary, transferView } from '../lib/transferFixtures';

const posRequest = vi.fn();

vi.mock('@pos/platform', async () => {
  const real = await vi.importActual<typeof import('@pos/platform')>('@pos/platform');
  return { ...real, api: { posRequest: (...a: unknown[]) => posRequest(...a) } };
});

const { TransfersPage } = await import('./TransfersPage');
const { renderWithProviders } = await import('@host/test/utils');

const ONE_STORE = { stores: [{ id: 9, name: 'Кухня', vertical: 'cafe', same_vertical: true }], items: [], total: 0 };

interface Answers {
  list?: unknown;
  goods?: unknown;
  receiver?: unknown;
  preview?: (body: Record<string, unknown>) => unknown;
  apply?: (body: Record<string, unknown>) => unknown;
  reverse?: () => unknown;
}

function serve(answers: Answers = {}) {
  posRequest.mockImplementation((method: string, path: string, body?: Record<string, unknown>) => {
    if (method === 'get' && path.startsWith('/store-group/transfers?')) return Promise.resolve(answers.list ?? ONE_STORE);
    if (method === 'get' && path.startsWith('/store-group/transfers/goods?')) {
      return Promise.resolve(answers.goods ?? { items: [goodsRow()], more: false });
    }
    if (method === 'get' && path.startsWith('/store-group/transfers/stores/9/goods?')) {
      return Promise.resolve(answers.receiver ?? { store: { id: 9, name: 'Кухня' }, items: [] });
    }
    if (method === 'get' && /^\/store-group\/transfers\/\d+$/.test(path)) return Promise.resolve(transferView());
    if (path === '/store-group/transfers/preview') return Promise.resolve(answers.preview?.(body!));
    if (path === '/store-group/transfers') {
      try {
        return Promise.resolve(answers.apply?.(body!));
      } catch (err) {
        return Promise.reject(err);
      }
    }
    if (path.endsWith('/reverse')) {
      try {
        return Promise.resolve(answers.reverse?.());
      } catch (err) {
        return Promise.reject(err);
      }
    }
    return Promise.reject(new Error(`unexpected ${method} ${path}`));
  });
}

const preview = (lines = [transferLine()], same_vertical = true) => ({
  mode: 'preview',
  from: { id: 7, name: 'Парк' },
  to: { id: 9, name: 'Кухня' },
  same_vertical,
  lines,
  counts: {
    ok: lines.filter((l) => l.status === 'ok').length,
    choose: lines.filter((l) => l.status === 'choose').length,
    refuse: lines.filter((l) => l.status === 'refuse').length,
  },
  cost_cents: 15000,
  unpriced_lines: 0,
});

async function addCheese(quantity = '3') {
  const row = await screen.findByTestId('goods-11');
  fireEvent.click(within(row).getByRole('button', { name: 'Додати' }));
  fireEvent.change(screen.getByLabelText('Скільки: Сир · брусок'), { target: { value: quantity } });
}

beforeEach(() => {
  posRequest.mockReset();
});

describe('TransfersPage', () => {
  it('sends to the only other store: goods, quantity, preview, move — and both «ПМ» numbers', async () => {
    let applied: Record<string, unknown> | null = null;
    serve({
      preview: () => preview(),
      apply: (body) => {
        applied = body;
        return { ...transferView(), replay: false };
      },
    });
    renderWithProviders(<TransfersPage />, { route: '/admin/stores/transfers' });
    // One receiver needs no chooser: the goods are read for it.
    const row = await screen.findByTestId('goods-11');
    expect(row).toHaveTextContent('є 10 шт · у «Кухня»: «Сир · брусок»');
    expect(posRequest).toHaveBeenCalledWith('get', '/store-group/transfers/goods?to=9&limit=30');
    await addCheese('12');
    expect(screen.getByTestId('draft-11')).toHaveTextContent('Є лише 10 шт');
    fireEvent.change(screen.getByLabelText('Скільки: Сир · брусок'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Примітка'), { target: { value: 'на вихідні' } });
    fireEvent.click(screen.getByTestId('transfer-preview'));
    expect(await screen.findByTestId('transfer-counts')).toHaveTextContent('1 піде');
    expect(screen.getByTestId('transfer-line-11')).toHaveTextContent('Прийде як «Сир · брусок», там є 2 шт');
    expect(posRequest).toHaveBeenCalledWith('post', '/store-group/transfers/preview', {
      to_store_id: 9,
      lines: [{ variant_id: 11, quantity: 3 }],
      links: {},
      note: 'на вихідні',
    });
    fireEvent.click(screen.getByTestId('transfer-apply'));
    const done = await screen.findByTestId('transfer-done');
    expect(done).toHaveTextContent('Переміщено в «Кухня»: 1 товар');
    expect(within(done).getByRole('link', { name: 'ПМ-000003' })).toHaveAttribute('href', '/admin/stock/documents/501');
    expect(done).toHaveTextContent('у «Кухня» — ПМ-000002');
    expect(applied).toMatchObject({ to_store_id: 9, lines: [{ variant_id: 11, quantity: 3 }], note: 'на вихідні' });
    expect(typeof applied!.client_uuid).toBe('string');
    // The draft is gone; the list is read again.
    expect(screen.queryByTestId('transfer-draft')).toBeNull();
    expect(posRequest.mock.calls.filter((c) => String(c[1]).startsWith('/store-group/transfers?')).length).toBe(2);
  });

  it('waits on a line the receiver has nothing for: link the suggestion, pick another, or make a copy', async () => {
    const waiting = transferLine({
      status: 'choose',
      matched_by: null,
      target: null,
      suggested: { ...TARGET, by: 'barcode' },
      reason: 'Оберіть: зв’язати з наявним товаром «Кухня» чи створити копію',
    });
    serve({
      goods: { items: [goodsRow({ target: null })], more: false },
      receiver: {
        store: { id: 9, name: 'Кухня' },
        items: [
          { ...TARGET, sku: null, barcode: null, linked_variant_id: null },
          { ...TARGET, variant_id: 41, label: 'кругла', sku: null, barcode: null, linked_variant_id: 77 },
        ],
      },
      preview: (body) => {
        const link = (body.links as Record<string, unknown>)['11'];
        if (link === 40) return preview([transferLine({ matched_by: 'chosen' })]);
        if (link === 'new') return preview([transferLine({ matched_by: 'new', target: { ...TARGET, variant_id: 99 } })]);
        return preview([waiting]);
      },
    });
    renderWithProviders(<TransfersPage />, { route: '/admin/stores/transfers' });
    expect(await screen.findByTestId('goods-11')).toHaveTextContent('у «Кухня» такого ще немає');
    await addCheese();
    fireEvent.click(screen.getByTestId('transfer-preview'));
    const line = await screen.findByTestId('transfer-line-11');
    expect(line).toHaveTextContent('Оберіть, куди');
    expect(line).toHaveTextContent('Схоже: «Сир · брусок» — той самий штрихкод');
    expect(screen.getByTestId('transfer-apply')).toBeDisabled();

    // Another of the receiver's goods: one that stands for something else is not offered.
    fireEvent.click(within(line).getByRole('button', { name: 'Обрати інший…' }));
    const picker = await screen.findByTestId('receiver-goods-11');
    expect(posRequest).toHaveBeenCalledWith('get', '/store-group/transfers/stores/9/goods?unit=%D1%88%D1%82&limit=30');
    const [free, other] = within(picker).getAllByRole('button', { name: 'Обрати' });
    expect(other).toBeDisabled();
    expect(picker).toHaveTextContent('уже відповідає іншому товару');
    fireEvent.click(free);
    await waitFor(() => expect(screen.getByTestId('transfer-line-11')).toHaveTextContent('обрано вами'));
    expect(screen.getByTestId('transfer-apply')).toBeEnabled();

    // «Скасувати вибір» asks again; «Створити копію» previews the copy.
    fireEvent.click(within(screen.getByTestId('transfer-line-11')).getByRole('button', { name: 'Скасувати вибір' }));
    await waitFor(() => expect(screen.getByTestId('transfer-line-11')).toHaveTextContent('Оберіть, куди'));
    fireEvent.click(within(screen.getByTestId('transfer-line-11')).getByRole('button', { name: 'Створити копію' }));
    await waitFor(() => expect(screen.getByTestId('transfer-line-11')).toHaveTextContent('У «Кухня» буде створено копію «Сир · брусок»'));
    expect(posRequest).toHaveBeenLastCalledWith('post', '/store-group/transfers/preview', expect.objectContaining({ links: { 11: 'new' } }));
  });

  it('offers no copy into a store of another type of business (Д20)', async () => {
    serve({
      list: { stores: [{ id: 9, name: 'Кухня', vertical: 'clothing', same_vertical: false }], items: [], total: 0 },
      preview: () =>
        preview(
          [transferLine({ status: 'choose', matched_by: null, target: null, reason: 'Оберіть: зв’язати з наявним товаром «Кухня» чи створити копію' })],
          false
        ),
    });
    renderWithProviders(<TransfersPage />, { route: '/admin/stores/transfers' });
    await addCheese();
    fireEvent.click(screen.getByTestId('transfer-preview'));
    const line = await screen.findByTestId('transfer-line-11');
    expect(within(line).queryByRole('button', { name: 'Створити копію' })).toBeNull();
    expect(line).toHaveTextContent('Копію можна створити лише в магазині того самого типу');
  });

  it('keeps the key after no answer, so the same press finds the transfer — and makes a new one after a refusal', async () => {
    const keys: unknown[] = [];
    let round = 0;
    serve({
      preview: () => preview(),
      apply: (body) => {
        keys.push(body.client_uuid);
        round += 1;
        if (round === 1) throw new Error('timeout');
        if (round === 2) throw { response: { status: 409, data: { error: '«Сир · брусок»: у «Парк» є лише 2 шт', code: 'not_enough' } } };
        return { ...transferView(), replay: false };
      },
    });
    renderWithProviders(<TransfersPage />, { route: '/admin/stores/transfers' });
    await addCheese();
    fireEvent.click(screen.getByTestId('transfer-preview'));
    await screen.findByTestId('transfer-counts');
    fireEvent.click(screen.getByTestId('transfer-apply'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Відповіді немає — перевірте «Останні переміщення»');
    fireEvent.click(screen.getByTestId('transfer-apply'));
    expect(await screen.findByRole('alert')).toHaveTextContent('у «Парк» є лише 2 шт');
    fireEvent.click(screen.getByTestId('transfer-apply'));
    await screen.findByTestId('transfer-done');
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it('keeps the key after a 5xx too: a gateway’s 502 may come after the server made the transfer', async () => {
    const keys: unknown[] = [];
    serve({
      preview: () => preview(),
      apply: (body) => {
        keys.push(body.client_uuid);
        if (keys.length === 1) throw { response: { status: 502, data: {} } };
        return { ...transferView(), replay: true };
      },
    });
    renderWithProviders(<TransfersPage />, { route: '/admin/stores/transfers' });
    await addCheese();
    fireEvent.click(screen.getByTestId('transfer-preview'));
    await screen.findByTestId('transfer-counts');
    fireEvent.click(screen.getByTestId('transfer-apply'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Відповіді немає');
    fireEvent.click(screen.getByTestId('transfer-apply'));
    expect(await screen.findByTestId('transfer-done')).toHaveTextContent('Це переміщення вже було зроблено');
    expect(keys[1]).toBe(keys[0]);
  });

  it('drops a preview that answers after the quantity changed, and reads the shelf again after a move', async () => {
    let release: (value: unknown) => void = () => undefined;
    let previews = 0;
    serve({
      preview: () => {
        previews += 1;
        if (previews === 1) return new Promise((resolve) => (release = resolve));
        return preview();
      },
      apply: () => ({ ...transferView(), replay: false }),
    });
    renderWithProviders(<TransfersPage />, { route: '/admin/stores/transfers' });
    await addCheese('3');
    fireEvent.click(screen.getByTestId('transfer-preview'));
    // The answer for «3» is still on its way when the owner types «5».
    fireEvent.change(screen.getByLabelText('Скільки: Сир · брусок'), { target: { value: '5' } });
    release(preview());
    await waitFor(() => expect(screen.getByTestId('transfer-preview')).not.toBeDisabled());
    // «Що станеться» for 3 pieces must not stand over a button that would send 5.
    expect(screen.queryByTestId('transfer-result')).toBeNull();
    fireEvent.click(screen.getByTestId('transfer-preview'));
    await screen.findByTestId('transfer-counts');
    const goodsReads = () => posRequest.mock.calls.filter((c) => String(c[1]).startsWith('/store-group/transfers/goods?')).length;
    const before = goodsReads();
    fireEvent.click(screen.getByTestId('transfer-apply'));
    await screen.findByTestId('transfer-done');
    await waitFor(() => expect(goodsReads()).toBe(before + 1));
  });

  it('says the server’s own sentence on a 5xx, sends one move for two clicks in a row, and tells when the goods list is cut', async () => {
    let applies = 0;
    serve({
      goods: { items: [goodsRow()], more: true },
      preview: () => preview(),
      apply: () => {
        applies += 1;
        if (applies === 1) throw { response: { status: 500, data: { error: 'Збій бази даних.' } } };
        return { ...transferView(), replay: false };
      },
    });
    renderWithProviders(<TransfersPage />, { route: '/admin/stores/transfers' });
    expect(await screen.findByTestId('transfer-goods-more')).toHaveTextContent('Показано перші 1 — уточніть пошук');
    await addCheese();
    fireEvent.click(screen.getByTestId('transfer-preview'));
    await screen.findByTestId('transfer-counts');
    fireEvent.click(screen.getByTestId('transfer-apply'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Збій бази даних. Перш ніж переміщувати знову, перевірте «Останні переміщення»');
    const button = screen.getByTestId('transfer-apply');
    fireEvent.click(button);
    fireEvent.click(button);
    expect(await screen.findByTestId('transfer-done')).toHaveTextContent('Переміщено в «Кухня»');
    expect(applies).toBe(2);
  });

  it('does not put a refused move’s lines over a draft changed while it was on its way', async () => {
    let refuse: (reason: unknown) => void = () => undefined;
    serve({
      preview: () => preview(),
      apply: () => new Promise((_resolve, reject) => (refuse = reject)),
    });
    renderWithProviders(<TransfersPage />, { route: '/admin/stores/transfers' });
    await addCheese('3');
    fireEvent.click(screen.getByTestId('transfer-preview'));
    await screen.findByTestId('transfer-counts');
    fireEvent.click(screen.getByTestId('transfer-apply'));
    fireEvent.change(screen.getByLabelText('Скільки: Сир · брусок'), { target: { value: '5' } });
    refuse({
      response: {
        status: 409,
        data: {
          error: '«Сир · брусок»: Цей товар в архіві',
          code: 'transfer_refused',
          lines: [transferLine({ status: 'refuse', reason: 'Цей товар в архіві' })],
          counts: { ok: 0, choose: 0, refuse: 1 },
        },
      },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Цей товар в архіві');
    expect(screen.queryByTestId('transfer-result')).toBeNull();
  });

  it('takes «Переміщено» away once that very transfer is undone below', async () => {
    serve({
      list: { ...ONE_STORE, items: [transferSummary()], total: 1 },
      preview: () => preview(),
      apply: () => ({ ...transferView(), replay: false }),
      reverse: () => ({ ...transferView({ status: 'reversed' }), already: false }),
    });
    renderWithProviders(<TransfersPage />, { route: '/admin/stores/transfers' });
    await addCheese();
    fireEvent.click(screen.getByTestId('transfer-preview'));
    await screen.findByTestId('transfer-counts');
    fireEvent.click(screen.getByTestId('transfer-apply'));
    await screen.findByTestId('transfer-done');
    const row = screen.getByTestId('transfer-3');
    fireEvent.click(within(row).getByRole('button', { name: 'Скасувати' }));
    fireEvent.click(within(row).getByRole('button', { name: 'Скасувати переміщення' }));
    await waitFor(() => expect(screen.getByTestId('transfer-3')).toHaveTextContent('скасовано'));
    expect(screen.queryByTestId('transfer-done')).toBeNull();
  });

  it('shows the server’s refused lines when a transfer cannot go after all', async () => {
    serve({
      preview: () => preview(),
      apply: () => {
        throw {
          response: {
            status: 409,
            data: {
              error: '«Сир · брусок»: Цей товар в архіві — поверніть його, щоб перемістити',
              code: 'transfer_refused',
              lines: [transferLine({ status: 'refuse', reason: 'Цей товар в архіві — поверніть його, щоб перемістити' })],
              counts: { ok: 0, choose: 0, refuse: 1 },
            },
          },
        };
      },
    });
    renderWithProviders(<TransfersPage />, { route: '/admin/stores/transfers' });
    await addCheese();
    fireEvent.click(screen.getByTestId('transfer-preview'));
    await screen.findByTestId('transfer-counts');
    fireEvent.click(screen.getByTestId('transfer-apply'));
    await waitFor(() => expect(screen.getByTestId('transfer-counts')).toHaveTextContent('1 не можна перемістити'));
    expect(screen.getByTestId('transfer-apply')).toBeDisabled();
    fireEvent.click(within(screen.getByTestId('transfer-line-11')).getByRole('button', { name: 'Прибрати з переміщення' }));
    expect(screen.queryByTestId('transfer-draft')).toBeNull();
  });

  it('lists the last transfers both ways and undoes one after a question, in the server’s words when it cannot', async () => {
    let refuse = true;
    serve({
      list: {
        ...ONE_STORE,
        items: [transferSummary(), transferSummary({ id: 4, direction: 'in', from: { id: 9, name: 'Кухня' }, to: { id: 7, name: 'Парк' } })],
        total: 2,
      },
      reverse: () => {
        if (refuse) {
          refuse = false;
          throw { response: { status: 409, data: { error: 'У «Кухня» уже немає стільки «Сир · брусок»', code: 'receiver_short' } } };
        }
        return {
          ...transferView({ status: 'reversed', reversed_person_name: 'Олег', reversal: { id: 502, doc_number: 'ПМ-000004' } }),
          already: false,
        };
      },
    });
    renderWithProviders(<TransfersPage />, { route: '/admin/stores/transfers' });
    const first = await screen.findByTestId('transfer-3');
    expect(first).toHaveTextContent('У «Кухня»');
    expect(within(first).getByRole('link', { name: 'ПМ-000003' })).toHaveAttribute('href', '/admin/stock/documents/501');
    expect(screen.getByTestId('transfer-4')).toHaveTextContent('З «Кухня»');

    fireEvent.click(within(first).getByRole('button', { name: 'Що переміщено' }));
    expect(await screen.findByTestId('transfer-items-3')).toHaveTextContent('Сир · брусок → «Сир · брусок» — 3 шт');

    fireEvent.click(within(first).getByRole('button', { name: 'Скасувати' }));
    const question = within(first).getByRole('group', { name: 'Скасувати переміщення' });
    expect(question).toHaveTextContent('Скасувати ПМ-000003? Товар повернеться в «Парк»');
    fireEvent.click(within(question).getByRole('button', { name: 'Скасувати переміщення' }));
    expect(await within(first).findByRole('alert')).toHaveTextContent('У «Кухня» уже немає стільки «Сир · брусок»');
    fireEvent.click(within(first).getByRole('button', { name: 'Скасувати переміщення' }));
    await waitFor(() => expect(screen.getByTestId('transfer-3')).toHaveTextContent('скасовано'));
    expect(screen.getByTestId('transfer-3')).toHaveTextContent('Скасовано');
    expect(screen.getByTestId('transfer-3')).toHaveTextContent('ПМ-000004');
    expect(within(screen.getByTestId('transfer-3')).queryByRole('button', { name: 'Скасувати' })).toBeNull();
  });

  it('chooses the receiver when there are several, and says so when there is none', async () => {
    serve({
      list: {
        stores: [
          { id: 9, name: 'Кухня', vertical: 'cafe', same_vertical: true },
          { id: 8, name: 'Бутік', vertical: 'clothing', same_vertical: false },
        ],
        items: [],
        total: 0,
      },
    });
    const { unmount } = renderWithProviders(<TransfersPage />, { route: '/admin/stores/transfers' });
    expect(await screen.findByText('Оберіть, куди переміщуєте.')).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('group', { name: 'Куди' })).getByRole('button', { name: 'Кухня' }));
    expect(await screen.findByTestId('goods-11')).toBeInTheDocument();
    unmount();

    serve({ list: { stores: [], items: [], total: 0 } });
    renderWithProviders(<TransfersPage />, { route: '/admin/stores/transfers' });
    expect(await screen.findByTestId('transfers-no-store')).toHaveTextContent('Немає іншого магазину');
    expect(screen.getByText('Переміщень ще не було.')).toBeInTheDocument();
  });

  it('says who may move goods when the list itself is refused — a co-owner who is not the group’s owner (Д15)', async () => {
    posRequest.mockRejectedValue({ response: { status: 404, data: { error: 'Магазин не знайдено' } } });
    renderWithProviders(<TransfersPage />, { route: '/admin/stores/transfers' });
    expect(await screen.findByRole('alert')).toHaveTextContent('Переміщувати товар може лише власник кількох магазинів');
    expect(screen.queryByText('Нове переміщення')).toBeNull();
  });
});
